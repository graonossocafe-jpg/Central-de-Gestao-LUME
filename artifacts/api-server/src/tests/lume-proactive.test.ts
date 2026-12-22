import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type { AddressInfo } from "node:net";
import express from "express";
import { and, eq } from "drizzle-orm";
import { ZodError } from "zod";
import {
  db,
  lumeCareIncidents,
  lumeConsents,
  lumeLuaEpisodes,
  lumeLuaMemories,
  lumeLuaProactiveDeliveries,
  lumeLuaSettings,
  lumeParticipants,
  lumePushSubscriptions,
  lumeTasks,
} from "@workspace/db";
import { HttpError, type Context } from "../lib/lume-context";
import { registerEpisode, updateEpisode } from "../lib/ascension/episodes";
import { createDelivery, deliveryKey } from "../lib/scheduler/deliveries";
import {
  agendaNoticeTime,
  answerApproach,
  deliverApproach,
  isMeetingToPrepare,
  listApproaches,
  markSilentEpisodes,
  NOTICE_TEXT,
  proactiveSettings,
  resetOpenScanThrottleForTests,
  scanRetomada,
  setProactiveSettings,
  withinProactiveHours,
} from "../lib/proactive";
import { avisar, isAllowedPushEndpoint, removeSubscription, saveSubscription, setPushSenderForTests } from "../lib/notify";
import proactiveRoutes from "../routes/lume-proactive";

const scope = `proativa-${randomUUID()}`;
const person = (name = "Pessoa Teste"): Context => ({
  scope, userId: `user:${randomUUID()}`, name, role: "admin", demo: false, participantId: null, assignedIds: [],
});
// 10:00 em São Paulo.
const now = new Date("2026-12-28T13:00:00.000Z");
const minutes = (value: number) => new Date(now.getTime() + value * 60_000);
const pushes: Array<{ endpoint: string; payload: string }> = [];
const previousEnv = { enabled: process.env.LUME_AI_ENABLED, key: process.env.LUME_OPENAI_API_KEY, event: process.env.INNGEST_EVENT_KEY, signing: process.env.INNGEST_SIGNING_KEY, dev: process.env.INNGEST_DEV };

const intention = (overrides: Partial<Parameters<typeof registerEpisode>[1]> = {}) => ({
  intencao: "Lavar a roupa",
  tarefaId: null,
  obstaculo: "grande_demais" as const,
  barreiraRelatada: null,
  estrategia: 2,
  proximoPasso: "Juntar a roupa suja num cesto",
  checkinData: "2026-12-28",
  checkinHorario: "10:30",
  ...overrides,
});

async function deliveriesOf(userId: string) {
  return db.select().from(lumeLuaProactiveDeliveries)
    .where(and(eq(lumeLuaProactiveDeliveries.scope, scope), eq(lumeLuaProactiveDeliveries.userId, userId)));
}

before(() => {
  process.env.LUME_AI_ENABLED = "true";
  process.env.LUME_OPENAI_API_KEY = "test-only";
  // Sem agendador: os pedidos ficam guardados e a Central entrega ao abrir (plano C).
  delete process.env.INNGEST_EVENT_KEY; delete process.env.INNGEST_SIGNING_KEY; delete process.env.INNGEST_DEV;
  setPushSenderForTests(async (subscription, payload) => {
    if (subscription.endpoint.includes("gone")) throw Object.assign(new Error("gone"), { statusCode: 410 });
    pushes.push({ endpoint: subscription.endpoint, payload });
  });
});

after(async () => {
  setPushSenderForTests(null);
  for (const [name, value] of [["LUME_AI_ENABLED", previousEnv.enabled], ["LUME_OPENAI_API_KEY", previousEnv.key], ["INNGEST_EVENT_KEY", previousEnv.event], ["INNGEST_SIGNING_KEY", previousEnv.signing], ["INNGEST_DEV", previousEnv.dev]] as const) {
    if (value === undefined) delete process.env[name]; else process.env[name] = value;
  }
  await db.delete(lumeLuaProactiveDeliveries).where(eq(lumeLuaProactiveDeliveries.scope, scope));
  await db.delete(lumePushSubscriptions).where(eq(lumePushSubscriptions.scope, scope));
  await db.delete(lumeLuaEpisodes).where(eq(lumeLuaEpisodes.scope, scope));
  await db.delete(lumeLuaMemories).where(eq(lumeLuaMemories.scope, scope));
  await db.delete(lumeLuaSettings).where(eq(lumeLuaSettings.scope, scope));
  await db.delete(lumeCareIncidents).where(eq(lumeCareIncidents.scope, scope));
  await db.delete(lumeConsents).where(eq(lumeConsents.scope, scope));
  await db.delete(lumeTasks).where(eq(lumeTasks.scope, scope));
  await db.delete(lumeParticipants).where(eq(lumeParticipants.scope, scope));
});

test("regras puras: janelas de horário, reunião que vale preparar e quando avisar", () => {
  assert.equal(withinProactiveHours("checkin", new Date("2026-12-28T09:30:00Z")), true); // 6h30
  assert.equal(withinProactiveHours("agenda", new Date("2026-12-28T09:30:00Z")), false); // 6h30: cedo demais
  assert.equal(withinProactiveHours("retomada", new Date("2026-12-29T00:30:00Z")), false); // 21h30
  // Reunião às 16h: aviso às 14h.
  assert.equal(agendaNoticeTime(new Date("2026-12-28T19:00:00Z"), now)?.toISOString(), "2026-12-28T17:00:00.000Z");
  // Reunião às 9h vista às 6h: aviso às 8h.
  assert.equal(agendaNoticeTime(new Date("2026-12-28T12:00:00Z"), new Date("2026-12-28T09:05:00Z"))?.toISOString(), "2026-12-28T11:00:00.000Z");
  // Reunião às 8h15: não dá tempo de avisar com 30 min de folga dentro da janela.
  assert.equal(agendaNoticeTime(new Date("2026-12-28T11:15:00Z"), new Date("2026-12-28T09:05:00Z")), null);
  // Reunião às 22h: o aviso cairia às 20h, ainda dentro; às 23h30 cairia às 21h30, fora.
  assert.equal(agendaNoticeTime(new Date("2026-12-29T02:30:00Z"), now), null);
  const meeting = { id: "e1", start: { dateTime: "2026-12-28T19:00:00Z" }, attendees: [{ email: "a@x" }, { email: "b@x" }] };
  assert.equal(isMeetingToPrepare(meeting), true);
  assert.equal(isMeetingToPrepare({ ...meeting, attendees: [{ email: "a@x" }] }), false, "sem outras pessoas nem chamada");
  assert.equal(isMeetingToPrepare({ ...meeting, attendees: [{ email: "a@x" }], hangoutLink: "https://meet.google.com/x" }), true);
  assert.equal(isMeetingToPrepare({ ...meeting, start: { date: "2026-12-28" } }), false, "dia inteiro");
  assert.equal(isMeetingToPrepare({ ...meeting, extendedProperties: { private: { lumeApp: "central-lume" } } }), false, "bloco criado pela própria Central");
  assert.equal(isMeetingToPrepare({ ...meeting, attendees: [{ email: "a@x", responseStatus: "declined", self: true } as never, { email: "b@x" }] }), false);
  for (const notice of Object.values(NOTICE_TEXT)) assert.doesNotMatch(notice.body, /roupa|tarefa "|"/, "o aviso é genérico");
});

test("check-in combinado: agenda, remarca cancelando o antigo e some quando o episódio termina", async () => {
  const me = person();
  const first = await registerEpisode(me, intention(), "chat", now);
  assert.ok(first.registered);
  let rows = await deliveriesOf(me.userId);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.kind, "checkin");
  assert.equal(rows[0]!.targetId, first.id);
  assert.equal(rows[0]!.scheduledFor.toISOString(), "2026-12-28T13:30:00.000Z");
  // Mesma intenção, novo horário: o antigo é cancelado.
  await registerEpisode(me, intention({ checkinHorario: "11:00" }), "chat", now);
  rows = await deliveriesOf(me.userId);
  assert.deepEqual(rows.map((row) => row.status).sort(), ["agendado", "cancelado"]);
  await updateEpisode(me, first.id, { estado: "realizada" }, "pessoa", "chat", now);
  rows = await deliveriesOf(me.userId);
  assert.deepEqual(rows.map((row) => row.status), ["cancelado", "cancelado"]);
});

test("no horário: entrega no app, aviso genérico no navegador e respostas tocáveis", async () => {
  const me = person();
  await saveSubscription(scope, me.userId, { endpoint: `https://fcm.googleapis.com/fcm/send/${randomUUID()}`, keys: { p256dh: "p".repeat(20), auth: "a".repeat(12) } });
  const episode = await registerEpisode(me, intention(), "chat", now);
  assert.ok(episode.registered);
  const [row] = await deliveriesOf(me.userId);
  const before = pushes.length;
  assert.equal(await deliverApproach(scope, row!.dedupeKey, 0, minutes(30)), "entregue");
  assert.equal(pushes.length, before + 1);
  const payload = JSON.parse(pushes.at(-1)!.payload) as { body: string; url: string };
  assert.equal(payload.body, NOTICE_TEXT.checkin.body);
  assert.doesNotMatch(pushes.at(-1)!.payload, /roupa|cesto/i, "nada do combinado na tela bloqueada");
  assert.match(payload.url, new RegExp(row!.id));

  const list = await listApproaches(me, minutes(31));
  assert.equal(list.items.length, 1);
  assert.equal(list.items[0]!.kind, "checkin");
  assert.match(list.items[0]!.text, /Juntar a roupa suja num cesto/);
  assert.deepEqual(list.items[0]!.actions.map((action) => action.id), ["comecei", "feito", "ajuda", "depois"]);
  assert.equal(list.push.devices, 1);

  const answer = await answerApproach(me, list.items[0]!.id, "comecei", minutes(32));
  assert.equal(answer.answer, "aceita");
  const [stored] = await db.select().from(lumeLuaEpisodes).where(eq(lumeLuaEpisodes.id, episode.id));
  assert.equal(stored!.state, "iniciada");
  assert.equal(stored!.confirmedBy, "pessoa");
  assert.equal((await listApproaches(me, minutes(33))).items.length, 0, "respondida, sai da tela");
  await assert.rejects(() => answerApproach(person(), list.items[0]!.id, "feito", minutes(34)), (error: unknown) => error instanceof HttpError && error.status === 404);
});

test("\"ainda não\" abre a Lua com o combinado; \"me lembra em 1 hora\" remarca o check-in", async () => {
  const me = person();
  const episode = await registerEpisode(me, intention({ tarefaId: null }), "chat", now);
  assert.ok(episode.registered);
  const [row] = await deliveriesOf(me.userId);
  await deliverApproach(scope, row!.dedupeKey, 0, minutes(30));
  const help = await answerApproach(me, row!.id, "ajuda", minutes(31));
  assert.equal(help.answer, "aceita");
  assert.match(help.openLua!.prompt, /Lavar a roupa.*Juntar a roupa suja num cesto.*Me ajuda\?/);

  const other = person();
  const second = await registerEpisode(other, intention(), "chat", now);
  assert.ok(second.registered);
  const [first] = await deliveriesOf(other.userId);
  await deliverApproach(scope, first!.dedupeKey, 0, minutes(30));
  const later = await answerApproach(other, first!.id, "depois", minutes(31));
  assert.equal(later.answer, "adiada");
  assert.match(later.message!, /11:31/);
  const rows = await deliveriesOf(other.userId);
  const rescheduled = rows.find((item) => item.status === "agendado")!;
  assert.equal(rescheduled.scheduledFor.toISOString(), minutes(91).toISOString());
  assert.equal(await deliverApproach(scope, rescheduled.dedupeKey, 0, minutes(91)), "entregue");
});

test("as regras seguram a Lua: silêncio, desligado, encerrado, cuidado, consentimento e limite do dia", async () => {
  // Silêncio: check-in que roda às 23h30.
  const night = person();
  const ep = await registerEpisode(night, intention({ checkinHorario: "22:59" }), "chat", now);
  assert.ok(ep.registered);
  const [late] = await deliveriesOf(night.userId);
  assert.equal(await deliverApproach(scope, late!.dedupeKey, 0, new Date("2026-12-29T02:30:00Z")), "ignorado");
  assert.equal((await deliveriesOf(night.userId))[0]!.reason, "silencio");

  // Desligado pela pessoa.
  const off = person();
  await registerEpisode(off, intention(), "chat", now);
  const [scheduled] = await deliveriesOf(off.userId);
  await setProactiveSettings(off, { checkin: false });
  assert.equal((await deliveriesOf(off.userId))[0]!.status, "cancelado", "desligar cancela o que estava agendado");
  assert.equal((await proactiveSettings(scope, off.userId)).checkin, false);
  assert.equal(await deliverApproach(scope, scheduled!.dedupeKey, 0, minutes(30)), "cancelado");

  // Cuidado: um sinal ontem segura tudo.
  const care = person();
  const participantId = randomUUID();
  await db.insert(lumeParticipants).values({ id: participantId, scope, ownerId: care.userId, name: "Participante", email: `${participantId}@example.invalid` });
  await db.insert(lumeConsents).values({ id: randomUUID(), scope, userId: care.userId, participantId: null, termVersion: "beta-2027-01b", acceptedAt: now });
  await db.insert(lumeCareIncidents).values({ id: randomUUID(), scope, participantId, incidentDate: "2026-12-27" });
  await registerEpisode(care, intention(), "chat", now);
  const [careRow] = await deliveriesOf(care.userId);
  assert.equal(await deliverApproach(scope, careRow!.dedupeKey, 0, minutes(30)), "ignorado");
  assert.equal((await deliveriesOf(care.userId))[0]!.reason, "cuidado");

  // Sem consentimento do beta: participante não recebe nada.
  const noConsent = person();
  const otherParticipant = randomUUID();
  await db.insert(lumeParticipants).values({ id: otherParticipant, scope, ownerId: noConsent.userId, name: "Outra", email: `${otherParticipant}@example.invalid` });
  const target = `evento-${randomUUID()}@${minutes(240).toISOString()}`;
  const { key } = await createDelivery({ scope, kind: "agenda", userId: noConsent.userId, targetId: target, scheduledFor: minutes(10) });
  assert.equal(await deliverApproach(scope, key, 0, minutes(10)), "ignorado");
  assert.equal((await deliveriesOf(noConsent.userId))[0]!.reason, "sem_consentimento");

  // Limite: no máximo 2 abordagens por iniciativa da Lua no dia.
  const busy = person();
  const results = [];
  for (let index = 0; index < 3; index++) {
    const meeting = await createDelivery({ scope, kind: "agenda", userId: busy.userId, targetId: `reuniao-${index}@${minutes(300).toISOString()}`, scheduledFor: minutes(10 + index) });
    results.push(await deliverApproach(scope, meeting.key, 0, minutes(10 + index)));
  }
  assert.deepEqual(results, ["entregue", "entregue", "ignorado"]);
  assert.ok((await deliveriesOf(busy.userId)).some((row) => row.reason === "limite_do_dia"));
});

test("sem agendador, o que venceu aparece quando a pessoa abre o app (sem contar na prova)", async () => {
  resetOpenScanThrottleForTests();
  const me = person();
  await registerEpisode(me, intention(), "chat", now);
  assert.equal((await listApproaches(me, minutes(20))).items.length, 0, "antes da hora, nada");
  const list = await listApproaches(me, minutes(45));
  assert.equal(list.items.length, 1);
  assert.equal((await deliveriesOf(me.userId))[0]!.status, "entregue");
});

test("silêncio vira \"sem informação\" e, dias depois, uma retomada sem culpa (uma por dia)", async () => {
  const me = person();
  const episode = await registerEpisode(me, intention({ intencao: "Organizar a papelada" }), "chat", now);
  assert.ok(episode.registered);
  assert.equal(await markSilentEpisodes(scope, minutes(60 * 20), me.userId), 0, "antes de 24 h depois do check-in, nada");
  assert.equal(await markSilentEpisodes(scope, minutes(60 * 25), me.userId), 1);
  const [silent] = await db.select().from(lumeLuaEpisodes).where(eq(lumeLuaEpisodes.id, episode.id));
  assert.equal(silent!.state, "sem_informacao");
  // Dois dias depois de ficar sem notícia: retomada.
  const later = new Date(silent!.updatedAt.getTime() + 3 * 86_400_000);
  const tenAm = new Date(`${later.toISOString().slice(0, 10)}T13:13:00Z`);
  assert.equal(await scanRetomada(scope, tenAm, [me.userId]), 1);
  assert.equal(await scanRetomada(scope, new Date(tenAm.getTime() + 60_000), [me.userId]), 0, "uma por dia");
  const retomada = (await deliveriesOf(me.userId)).find((row) => row.kind === "retomada")!;
  assert.equal(retomada.targetId, episode.id);
  assert.equal(await deliverApproach(scope, retomada.dedupeKey, 0, tenAm), "entregue");
  const list = await listApproaches(me, new Date(tenAm.getTime() + 60_000));
  const item = list.items.find((approach) => approach.kind === "retomada")!;
  assert.match(item.text, /Organizar a papelada.*e tudo bem/);
  const answer = await answerApproach(me, item.id, "bora", new Date(tenAm.getTime() + 120_000));
  assert.match(answer.openLua!.prompt, /retomar "Organizar a papelada" sem culpa/);
});

test("Determinante passada da data e sem tentativa recente ganha retomada; nova tentativa impede", async () => {
  const me = person();
  const taskId = randomUUID();
  await db.insert(lumeTasks).values({ id: taskId, scope, ownerId: me.userId, title: "Enviar a proposta", isDeterminant: true, dueDate: "2026-12-20", visibility: "private" });
  const day = new Date("2026-12-28T13:13:00Z");
  assert.equal(await scanRetomada(scope, day, [me.userId]), 1);
  const [row] = (await deliveriesOf(me.userId)).filter((item) => item.kind === "retomada");
  assert.equal(row!.targetId, `task:${taskId}`);
  // Tentou de novo: a retomada agendada não fala mais nada.
  await registerEpisode(me, intention({ intencao: "Enviar a proposta", tarefaId: taskId, checkinData: null, checkinHorario: null }), "chat", day);
  await db.update(lumeTasks).set({ completed: true, status: "done" }).where(eq(lumeTasks.id, taskId));
  assert.equal(await deliverApproach(scope, row!.dedupeKey, 0, day), "ignorado");
});

test("avisos no navegador: só serviços de push reais, só da própria conta, e o navegador que saiu é esquecido", async () => {
  assert.equal(isAllowedPushEndpoint("https://fcm.googleapis.com/fcm/send/abc"), true);
  assert.equal(isAllowedPushEndpoint("https://web.push.apple.com/abc"), true);
  assert.equal(isAllowedPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/abc"), true);
  assert.equal(isAllowedPushEndpoint("http://fcm.googleapis.com/x"), false);
  assert.equal(isAllowedPushEndpoint("https://169.254.169.254/latest"), false);
  assert.equal(isAllowedPushEndpoint("https://fcm.googleapis.com.evil.example/x"), false);
  const me = person();
  await assert.rejects(() => saveSubscription(scope, me.userId, { endpoint: "https://evil.example/push", keys: { p256dh: "p".repeat(20), auth: "a".repeat(12) } }), (error: unknown) => error instanceof HttpError && error.status === 400);
  const endpoint = `https://fcm.googleapis.com/fcm/send/gone-${randomUUID()}`;
  await saveSubscription(scope, me.userId, { endpoint, keys: { p256dh: "p".repeat(20), auth: "a".repeat(12) } });
  await removeSubscription(scope, person().userId, endpoint);
  assert.equal((await db.select().from(lumePushSubscriptions).where(eq(lumePushSubscriptions.endpoint, endpoint))).length, 1, "outra conta não remove");
  const result = await avisar(scope, me.userId, { title: "Lua", body: "teste", url: "app", tag: "t" });
  assert.equal(result.sent, 0);
  assert.equal((await db.select().from(lumePushSubscriptions).where(eq(lumePushSubscriptions.endpoint, endpoint))).length, 0, "410: o navegador saiu, a inscrição some");
});

test("rotas: lista, chaves e respostas só da própria conta", async () => {
  const me = person();
  const stranger = person();
  const actors: Record<string, Context> = { me, stranger };
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { res.locals.lume = actors[req.get("x-test-actor") ?? "me"]; next(); });
  app.use(proactiveRoutes);
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(error instanceof HttpError ? error.status : error instanceof ZodError ? 400 : 500).json({ error: String(error) });
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = (path: string, init: RequestInit & { actor?: string } = {}) => fetch(base + path, {
    ...init, headers: { "content-type": "application/json", "x-test-actor": init.actor ?? "me" },
  });
  try {
    const episode = await registerEpisode(me, intention({ checkinData: null, checkinHorario: null }), "chat", now);
    assert.ok(episode.registered);
    const { key } = await createDelivery({ scope, kind: "checkin", userId: me.userId, targetId: episode.id, scheduledFor: new Date(Date.now() - 60_000) });
    await db.update(lumeLuaEpisodes).set({ checkinAt: new Date(Date.now() - 60_000) }).where(eq(lumeLuaEpisodes.id, episode.id));
    const delivered = await deliverApproach(scope, key, 0, new Date(Date.now() - 60_000), { push: false });
    const list = await call("/lua/approaches");
    assert.equal(list.status, 200);
    const body = await list.json() as { items: Array<{ id: string }>; settings: Record<string, boolean> };
    if (delivered === "entregue" && body.items.length) {
      const strangerAnswer = await call(`/lua/approaches/${body.items[0]!.id}/answer`, { method: "POST", actor: "stranger", body: JSON.stringify({ action: "feito" }) });
      assert.equal(strangerAnswer.status, 404);
      const bad = await call(`/lua/approaches/${body.items[0]!.id}/answer`, { method: "POST", body: JSON.stringify({ action: "apagar_tudo" }) });
      assert.equal(bad.status, 400);
    }
    const settings = await call("/lua/approaches/settings", { method: "PUT", body: JSON.stringify({ agenda: false }) });
    assert.deepEqual(await settings.json(), { checkin: true, agenda: false, retomada: true });
    const evil = await call("/lua/notify/subscriptions", { method: "POST", body: JSON.stringify({ endpoint: "https://evil.example/push/123", keys: { p256dh: "p".repeat(20), auth: "a".repeat(12) } }) });
    assert.equal(evil.status, 400);
    const good = await call("/lua/notify/subscriptions", { method: "POST", body: JSON.stringify({ endpoint: `https://fcm.googleapis.com/fcm/send/${randomUUID()}`, keys: { p256dh: "p".repeat(20), auth: "a".repeat(12) } }) });
    assert.equal(good.status, 204);
  } finally {
    server.close();
  }
});
