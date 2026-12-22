import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type { AddressInfo } from "node:net";
import express from "express";
import { and, desc, eq } from "drizzle-orm";
import {
  db, pool, lumeAssignments, lumeEnrollments, lumeFloorCheckinAlerts, lumeFloorCheckins, lumeFloorIncreaseIntents,
  lumeFloorHistory, lumeFloorItems, lumeFloorProfiles, lumeFloorReturns, lumeNotifications,
  lumeFloorSuggestions, lumeFloorWeeklyCommitments,
  lumeParticipants, lumeUsers, lumeConsents,
} from "@workspace/db";
import { ZodError } from "zod";
import type { Context } from "../lib/lume-context";
import { HttpError } from "../lib/lume-context";
import { businessDate } from "../lib/lume-catalog";
import { calendarDaysBetween, daysAwayAfterReturn, floorFlame, teamFloorFlame, weekStartInSaoPaulo } from "../lib/lume-floor-logic";
import floorRoutes from "../routes/lume-floor";
import floorWeeklyRoutes from "../routes/lume-floor-weekly";
import attentionRoutes from "../routes/lume-attention";

const scope = `test-floor:${randomUUID()}`;
const participantId = randomUUID(), otherParticipantId = randomUUID(), selfParticipantId = randomUUID(), mentorId = `mentor:${randomUUID()}`;
const thirdParticipantId = randomUUID();
const enrollmentIds = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
const personContext = (role: Context["role"], id: string | null, assignedIds: string[] = []): Context => ({
  scope, userId: role === "participant" ? `participant:${id}` : role === "mentor" ? mentorId : `${role}:${randomUUID()}`,
  name: `Conta teste ${role}`, role, demo: false, participantId: id, assignedIds,
});
const actors: Record<string, Context> = {
  participant: personContext("participant", participantId),
  otherParticipant: personContext("participant", otherParticipantId),
  selfParticipant: personContext("participant", selfParticipantId),
  thirdParticipant: personContext("participant", thirdParticipantId),
  mentor: personContext("mentor", null, [participantId]),
  stranger: personContext("mentor", null),
  admin: personContext("admin", null),
  operational: personContext("operational", null),
};
let server: ReturnType<ReturnType<typeof express>["listen"]>;
let base = "";
const request = async (actor: string, path: string, method = "GET", body?: unknown) => {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { "content-type": "application/json", "x-test-actor": actor },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, data: await response.json() as any };
};
const offsetDay = (value: string, offset: number) => {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
};
const realFetch = globalThis.fetch.bind(globalThis);
let providerCalls = 0;
let providerCandidate: unknown = { action: "mais_leve", message: "Vamos deixar isso mais leve?", items: [{ text: "Abrir a agenda", pillar: "agenda" }] };
let providerDelayMs = 0;
const providerInputs: string[] = [];

before(async () => {
  const today = businessDate();
  await db.insert(lumeParticipants).values([
    { id: participantId, scope, ownerId: "owner:floor-test", name: "Participante fictício", email: `${participantId}@example.invalid` },
    { id: otherParticipantId, scope, ownerId: "owner:other-test", name: "Outro participante fictício", email: `${otherParticipantId}@example.invalid` },
    { id: thirdParticipantId, scope, ownerId: "owner:third-test", name: "Terceiro participante fictício", email: `${thirdParticipantId}@example.invalid` },
    { id: selfParticipantId, scope, ownerId: "owner:self-test", name: "Participante do piso próprio", email: `${selfParticipantId}@example.invalid` },
  ]);
  await db.insert(lumeConsents).values([participantId, otherParticipantId, thirdParticipantId].map((id) => ({
    id: randomUUID(), scope, userId: `participant:${id}`, participantId: null,
    termVersion: "beta-2027-01b", acceptedAt: new Date(),
  })));
  await db.insert(lumeEnrollments).values([participantId, otherParticipantId, thirdParticipantId].map((personId, index) => ({
    id: enrollmentIds[index], scope, participantId: personId, productId: "jornada", productName: "Jornada de Ascensão", productVersion: 1,
    snapshot: {}, mode: "initial" as const, ecosystemStart: offsetDay(today, -10), ecosystemEnd: offsetDay(today, 10),
    programStart: null, programEnd: null, sessionsTotal: 0, extraOnboarding: false,
    contractReference: "teste isolado", reason: "fixture", requestId: randomUUID(), authorId: "test:admin",
  })));
  await db.insert(lumeUsers).values({ id: mentorId, name: "Mentor teste", email: `${mentorId}@example.invalid` });
  await db.insert(lumeAssignments).values({ id: randomUUID(), scope, userId: mentorId, participantId, kind: "mentor" });
  process.env.LUME_AI_ENABLED = "false";
  delete process.env.LUME_OPENAI_API_KEY;
  globalThis.fetch = (async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url === "https://api.openai.com/v1/responses") {
      providerCalls += 1;
      const requestBody = typeof init?.body === "string" ? JSON.parse(init.body) as { input?: string } : {};
      providerInputs.push(typeof requestBody.input === "string" ? requestBody.input : "");
      if (providerDelayMs) await new Promise((resolve) => setTimeout(resolve, providerDelayMs));
      return new Response(JSON.stringify({
        output: [{ type: "function_call", name: "propose_floor_adjustment", arguments: JSON.stringify(providerCandidate) }],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return realFetch(input, init);
  }) as typeof fetch;

  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { res.locals.lume = actors[req.get("x-test-actor") ?? "stranger"]; next(); });
  app.use(floorRoutes, floorWeeklyRoutes, attentionRoutes);
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = error instanceof HttpError ? error.status
      : error instanceof ZodError ? 400
        : (error as { code?: string })?.code === "23505" ? 409 : 500;
    res.status(status).json({
      error: error instanceof Error ? error.message : "unknown",
      ...((error as { code?: string })?.code ? { code: (error as { code: string }).code } : {}),
    });
  });
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  globalThis.fetch = realFetch;
  delete process.env.LUME_AI_ENABLED;
  delete process.env.LUME_OPENAI_API_KEY;
  await db.delete(lumeFloorSuggestions).where(eq(lumeFloorSuggestions.scope, scope));
  await db.delete(lumeFloorIncreaseIntents).where(eq(lumeFloorIncreaseIntents.scope, scope));
  await db.delete(lumeFloorWeeklyCommitments).where(eq(lumeFloorWeeklyCommitments.scope, scope));
  await db.delete(lumeNotifications).where(eq(lumeNotifications.scope, scope));
  await db.delete(lumeFloorCheckinAlerts).where(eq(lumeFloorCheckinAlerts.scope, scope));
  await db.delete(lumeFloorReturns).where(eq(lumeFloorReturns.scope, scope));
  await db.delete(lumeFloorCheckins).where(eq(lumeFloorCheckins.scope, scope));
  await db.delete(lumeFloorHistory).where(eq(lumeFloorHistory.scope, scope));
  await db.delete(lumeFloorItems).where(eq(lumeFloorItems.scope, scope));
  await db.delete(lumeFloorProfiles).where(eq(lumeFloorProfiles.scope, scope));
  await db.delete(lumeConsents).where(eq(lumeConsents.scope, scope));
  await db.delete(lumeAssignments).where(eq(lumeAssignments.scope, scope));
  await db.delete(lumeEnrollments).where(eq(lumeEnrollments.scope, scope));
  await db.delete(lumeParticipants).where(eq(lumeParticipants.scope, scope));
  await db.delete(lumeUsers).where(eq(lumeUsers.id, mentorId));
  await pool.end();
});

test("retorno usa dias de calendário e a chama não exibe um estado de culpa", () => {
  assert.equal(calendarDaysBetween("2026-12-31", "2027-01-01"), 1);
  assert.equal(daysAwayAfterReturn("2026-12-29", "2026-12-01", "2027-01-01"), 2);
  assert.equal(daysAwayAfterReturn(null, "2026-12-31", "2027-01-01"), 0);
  assert.equal(floorFlame(false, false), "ready");
  assert.equal(floorFlame(true, false), "lit");
  assert.equal(floorFlame(true, true), "rekindled");
  assert.equal(teamFloorFlame(false, false), "low");
  assert.equal(teamFloorFlame(true, true), "rekindled");
});

test("piso respeita Jornada vigente, vínculo atual e mantém histórico de alterações", async () => {
  const path = `/participants/${participantId}/floor`;
  assert.equal((await request("stranger", path)).status, 404, "mentor sem atribuição não lê o piso");
  assert.equal((await request("participant", `/participants/${otherParticipantId}/floor`)).status, 404, "participante não lê outra conta");
  assert.equal((await request("participant", path, "PUT", { version: 0, items: [{ text: "Beber água", pillar: "body" }] })).status, 403);

  const initial = await request("mentor", path, "PUT", { version: 0, items: [
    { text: "Abrir a agenda", pillar: "agenda" },
    { text: "Tomar água", pillar: "body" },
  ] });
  assert.equal(initial.status, 200, JSON.stringify(initial.data));
  assert.equal(initial.data.items.length, 2);
  assert.equal(initial.data.history.length, 1);
  const firstId = initial.data.items[0].id;
  const edited = await request("operational", path, "PUT", { version: 1, items: [
    { id: firstId, text: "Abrir a agenda sem pressa", pillar: "agenda" },
  ] });
  assert.equal(edited.status, 200);
  assert.equal(edited.data.items.length, 1);
  assert.equal(edited.data.history.length, 2);
  assert.equal(edited.data.history[0].beforeItems.length, 2);
  assert.equal((await request("mentor", path, "PUT", { version: 1, items: [{ text: "Conflito", pillar: "other" }] })).status, 409);
  for (const personId of [otherParticipantId, thirdParticipantId]) {
    const created = await request("admin", `/participants/${personId}/floor`, "PUT", {
      version: 0, items: [{ text: "Respirar e abrir a agenda", pillar: "morning_ritual" }],
    });
    assert.equal(created.status, 200, JSON.stringify(created.data));
  }

  const today = businessDate();
  await db.insert(lumeParticipants).values({
    id: randomUUID(), scope, name: "Conta teste sem matrícula", email: `${randomUUID()}@example.invalid`,
  });
  const unentitled = await db.select({ id: lumeParticipants.id }).from(lumeParticipants)
    .where(and(eq(lumeParticipants.scope, scope), eq(lumeParticipants.name, "Conta teste sem matrícula"))).limit(1);
  assert.equal((await request("admin", `/participants/${unentitled[0]!.id}/floor`)).status, 403, `sem Jornada vigente em ${today}`);
});

test("compromisso semanal registra autoria e o resumo respeita atribuição e ordena fatos", async () => {
  const today = businessDate();
  const commitmentPath = `/participants/${participantId}/floor/weekly-commitment`;
  const created = await request("participant", commitmentPath, "PUT", { version: 0, text: "Separar um passo possível" });
  assert.equal(created.status, 200, JSON.stringify(created.data));
  assert.equal(created.data.text, "Separar um passo possível");
  const savedAuthor = await db.select().from(lumeFloorWeeklyCommitments).where(and(
    eq(lumeFloorWeeklyCommitments.scope, scope), eq(lumeFloorWeeklyCommitments.participantId, participantId),
  )).limit(1);
  assert.equal(savedAuthor[0]?.authorId, actors.participant!.userId);
  assert.equal((await request("otherParticipant", commitmentPath, "PUT", { version: 1, text: "Acessar outra conta" })).status, 404);
  assert.equal((await request("stranger", commitmentPath, "PUT", { version: 1, text: "Sem atribuição" })).status, 404);
  const edited = await request("mentor", commitmentPath, "PUT", { version: 1, text: "Fechar um pequeno ciclo" });
  assert.equal(edited.status, 200);
  assert.equal(edited.data.version, 2);
  assert.equal(edited.data.authorName, actors.mentor!.name);
  const thirdCommitmentPath = `/participants/${thirdParticipantId}/floor/weekly-commitment`;
  assert.equal((await request("admin", thirdCommitmentPath, "PUT", { version: 0, text: "Guardar uma ideia para segunda" })).status, 200);
  const operationsEdit = await request("operational", thirdCommitmentPath, "PUT", { version: 1, text: "Escolher um passo que caiba" });
  assert.equal(operationsEdit.status, 200);
  assert.equal(operationsEdit.data.authorName, actors.operational!.name);
  const otherCommitmentPath = `/participants/${otherParticipantId}/floor/weekly-commitment`;
  const concurrentCommitments = await Promise.all([
    request("otherParticipant", otherCommitmentPath, "PUT", { version: 0, text: "Uma coisa de cada vez" }),
    request("otherParticipant", otherCommitmentPath, "PUT", { version: 0, text: "Um próximo passo possível" }),
  ]);
  assert.deepEqual(concurrentCommitments.map((result) => result.status).sort(), [200, 409]);
  assert.equal((await db.select().from(lumeFloorWeeklyCommitments).where(and(
    eq(lumeFloorWeeklyCommitments.scope, scope), eq(lumeFloorWeeklyCommitments.participantId, otherParticipantId),
  ))).length, 1, "há um único compromisso na semana");
  const todayView = await request("participant", `/participants/${participantId}/floor/today`);
  assert.equal(todayView.data.weeklyCommitment.text, "Fechar um pequeno ciclo");

  const difficultDate = offsetDay(today, -1);
  const returnedDate = weekStartInSaoPaulo(today);
  const difficultCheckinId = randomUUID();
  const returnedCheckinId = randomUUID();
  await db.insert(lumeFloorCheckins).values([
    { id: difficultCheckinId, scope, participantId: otherParticipantId, checkinDate: difficultDate, state: "difficult", completedItems: [], completed: false },
    { id: returnedCheckinId, scope, participantId: thirdParticipantId, checkinDate: returnedDate, state: "well", completedItems: [], completed: true },
  ]);
  await db.insert(lumeFloorReturns).values({
    id: randomUUID(), scope, participantId: thirdParticipantId, checkinId: returnedCheckinId,
    previousCompletedDate: offsetDay(returnedDate, -4), daysAway: 3,
  });
  const adminSummary = await request("admin", "/floor/weekly-summary");
  assert.equal(adminSummary.status, 200, JSON.stringify(adminSummary.data));
  assert.deepEqual(adminSummary.data.participants.map((person: { participantId: string }) => person.participantId), [
    otherParticipantId, thirdParticipantId, participantId,
  ]);
  assert.equal(adminSummary.data.participants[0].difficultCount, 1);
  assert.equal(adminSummary.data.participants[1].daysCompleted, 1);
  assert.equal(adminSummary.data.participants[1].returnsThisWeek, 1);
  assert.equal(adminSummary.data.participants[2].commitment.text, "Fechar um pequeno ciclo");

  const assignedSummary = await request("mentor", "/floor/weekly-summary");
  assert.equal(assignedSummary.status, 200);
  assert.deepEqual(assignedSummary.data.participants.map((person: { participantId: string }) => person.participantId), [participantId]);
  const noAssignments = await request("stranger", "/floor/weekly-summary");
  assert.equal(noAssignments.status, 200);
  assert.deepEqual(noAssignments.data.participants, []);
  assert.equal((await request("participant", "/floor/weekly-summary")).status, 403);
});

test("avaliação da sugestão não chama a Lua quando ela está desligada", async () => {
  process.env.LUME_AI_ENABLED = "false";
  delete process.env.LUME_OPENAI_API_KEY;
  const beforeCalls = providerCalls;
  const result = await request("participant", `/participants/${participantId}/floor/suggestion/evaluate`, "POST", {});
  assert.equal(result.status, 200, JSON.stringify(result.data));
  assert.deepEqual(result.data, { suggestion: null, evaluated: false });
  assert.equal(providerCalls, beforeCalls);
});

test("sugestões respeitam intervalo, limite diário, dias difíceis e resposta do participante", async () => {
  const today = businessDate();
  process.env.LUME_AI_ENABLED = "true";
  process.env.LUME_OPENAI_API_KEY = "fixture-only-not-a-credential";
  providerDelayMs = 25;
  await db.update(lumeFloorWeeklyCommitments).set({ text: "Fechar um pequeno ciclo, contato pessoa-teste@example.invalid" }).where(and(
    eq(lumeFloorWeeklyCommitments.scope, scope), eq(lumeFloorWeeklyCommitments.participantId, participantId),
  ));

  await db.update(lumeFloorProfiles).set({ updatedAt: new Date(`${offsetDay(today, -4)}T12:00:00-03:00`) })
    .where(and(eq(lumeFloorProfiles.scope, scope), eq(lumeFloorProfiles.participantId, participantId)));
  providerCandidate = { action: "mais_leve", message: "Vamos deixar isso mais leve?", items: [{ text: "Abrir a agenda", pillar: "agenda" }] };
  const beforeConcurrentCalls = providerCalls;
  const evaluationPath = `/participants/${participantId}/floor/suggestion/evaluate`;
  const simultaneous = await Promise.all([
    request("participant", evaluationPath, "POST", {}),
    request("participant", evaluationPath, "POST", {}),
  ]);
  assert.deepEqual(simultaneous.map((result) => result.status), [200, 200], JSON.stringify(simultaneous));
  assert.equal(providerCalls, beforeConcurrentCalls + 1, "uma chamada de IA por pessoa e dia");
  const pendingResult = await request("participant", evaluationPath, "POST", {});
  assert.equal(pendingResult.data.suggestion?.status, "pending");
  assert.equal(providerCalls, beforeConcurrentCalls + 1);
  assert.equal(providerInputs.at(-1)?.includes("Fechar um pequeno ciclo"), true, "a IA recebe o compromisso atual");
  assert.equal(providerInputs.at(-1)?.includes("[contato removido]"), true);
  assert.equal(providerInputs.at(-1)?.includes("pessoa-teste@example.invalid"), false);
  assert.equal(providerInputs.at(-1)?.includes("Participante fictício"), false);
  assert.equal(providerInputs.at(-1)?.includes("@example.invalid"), false);

  const suggestionId = pendingResult.data.suggestion.id;
  const responsePath = `/participants/${participantId}/floor/suggestions/${suggestionId}/response`;
  const accepted = await request("participant", responsePath, "POST", { decision: "accepted" });
  assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
  assert.equal(accepted.data.status, "accepted");
  const updatedProfile = await db.select().from(lumeFloorProfiles).where(and(
    eq(lumeFloorProfiles.scope, scope), eq(lumeFloorProfiles.participantId, participantId),
  )).limit(1);
  assert.equal(updatedProfile[0]?.version, 3);
  const history = await db.select().from(lumeFloorHistory).where(and(
    eq(lumeFloorHistory.scope, scope), eq(lumeFloorHistory.participantId, participantId),
  )).orderBy(desc(lumeFloorHistory.createdAt));
  assert.equal(history[0]?.source, "lua_accepted");
  assert.equal((await request("participant", responsePath, "POST", { decision: "accepted" })).status, 200);
  const afterReplay = await db.select().from(lumeFloorProfiles).where(and(
    eq(lumeFloorProfiles.scope, scope), eq(lumeFloorProfiles.participantId, participantId),
  )).limit(1);
  assert.equal(afterReplay[0]?.version, 3, "reenvio não reaplica o aceite");

  await db.update(lumeFloorProfiles).set({ updatedAt: new Date(`${offsetDay(today, -4)}T12:00:00-03:00`) })
    .where(and(eq(lumeFloorProfiles.scope, scope), eq(lumeFloorProfiles.participantId, otherParticipantId)));
  providerCandidate = { action: "proximo_passo", message: "Vamos testar um próximo passo?", items: [{ text: "Planejar o primeiro bloco", pillar: "agenda" }] };
  const beforeDifficultCall = providerCalls;
  const blocked = await request("otherParticipant", `/participants/${otherParticipantId}/floor/suggestion/evaluate`, "POST", {});
  assert.equal(blocked.status, 200);
  assert.equal(blocked.data.suggestion, null, "a sugestão de próximo passo é bloqueada após dificuldade recente");
  assert.equal(providerCalls, beforeDifficultCall + 1);
  const blockedRows = await db.select().from(lumeFloorSuggestions).where(and(
    eq(lumeFloorSuggestions.scope, scope), eq(lumeFloorSuggestions.participantId, otherParticipantId),
  ));
  assert.equal(blockedRows.at(-1)?.action, "nenhuma");

  await db.update(lumeFloorProfiles).set({ updatedAt: new Date(`${offsetDay(today, -2)}T12:00:00-03:00`) })
    .where(and(eq(lumeFloorProfiles.scope, scope), eq(lumeFloorProfiles.participantId, thirdParticipantId)));
  const beforeFloorCooldown = providerCalls;
  const floorCooldown = await request("thirdParticipant", `/participants/${thirdParticipantId}/floor/suggestion/evaluate`, "POST", {});
  assert.deepEqual(floorCooldown.data, { suggestion: null, evaluated: false });
  assert.equal(providerCalls, beforeFloorCooldown, "mudança no piso recente inicia intervalo de três dias");

  await db.update(lumeFloorProfiles).set({ updatedAt: new Date(`${offsetDay(today, -10)}T12:00:00-03:00`) })
    .where(and(eq(lumeFloorProfiles.scope, scope), eq(lumeFloorProfiles.participantId, thirdParticipantId)));
  const oldSuggestionId = randomUUID();
  const oldAnswerDate = new Date(`${offsetDay(today, -2)}T12:00:00-03:00`);
  await db.insert(lumeFloorSuggestions).values({
    id: oldSuggestionId, scope, participantId: thirdParticipantId, evaluatedOn: offsetDay(today, -5),
    profileVersion: 1, action: "mais_leve", message: "Uma ideia simples.", proposedItems: [{ text: "Abrir a agenda", pillar: "agenda" }],
    status: "declined", response: "declined", answeredBy: actors.thirdParticipant!.userId,
    answeredByName: actors.thirdParticipant!.name, answeredAt: oldAnswerDate,
  });
  const beforeAnswerCooldown = providerCalls;
  const answerCooldown = await request("thirdParticipant", `/participants/${thirdParticipantId}/floor/suggestion/evaluate`, "POST", {});
  assert.deepEqual(answerCooldown.data, { suggestion: null, evaluated: false });
  assert.equal(providerCalls, beforeAnswerCooldown, "resposta há dois dias ainda respeita o intervalo");
  await db.update(lumeFloorSuggestions).set({ answeredAt: new Date(`${offsetDay(today, -3)}T12:00:00-03:00`) })
    .where(eq(lumeFloorSuggestions.id, oldSuggestionId));
  providerCandidate = { action: "mais_leve", message: "Um ajuste leve, se fizer sentido.", items: [{ text: "Separar um minuto para a agenda", pillar: "agenda" }] };
  const eligible = await request("thirdParticipant", `/participants/${thirdParticipantId}/floor/suggestion/evaluate`, "POST", {});
  assert.equal(eligible.status, 200);
  assert.equal(eligible.data.suggestion?.status, "pending", "após três dias completos pode surgir nova sugestão");
  const beforeDeclineProfile = await db.select().from(lumeFloorProfiles).where(and(
    eq(lumeFloorProfiles.scope, scope), eq(lumeFloorProfiles.participantId, thirdParticipantId),
  )).limit(1);
  const beforeDeclineHistory = await db.select().from(lumeFloorHistory).where(and(
    eq(lumeFloorHistory.scope, scope), eq(lumeFloorHistory.participantId, thirdParticipantId),
  ));
  const declined = await request("thirdParticipant", `/participants/${thirdParticipantId}/floor/suggestions/${eligible.data.suggestion.id}/response`, "POST", { decision: "declined" });
  assert.equal(declined.status, 200);
  assert.equal(declined.data.response, "declined");
  const afterDeclineProfile = await db.select().from(lumeFloorProfiles).where(and(
    eq(lumeFloorProfiles.scope, scope), eq(lumeFloorProfiles.participantId, thirdParticipantId),
  )).limit(1);
  const afterDeclineHistory = await db.select().from(lumeFloorHistory).where(and(
    eq(lumeFloorHistory.scope, scope), eq(lumeFloorHistory.participantId, thirdParticipantId),
  ));
  assert.equal(afterDeclineProfile[0]?.version, beforeDeclineProfile[0]?.version);
  assert.equal(afterDeclineHistory.length, beforeDeclineHistory.length, "recusar não altera o piso nem cria histórico");
});

test("check-in diário atualiza um registro, registra retorno uma vez e alerta mentores atribuídos", async () => {
  const today = businessDate();
  const floorPath = `/participants/${participantId}/floor`;
  const currentFloor = await request("admin", floorPath);
  const floor = await request("admin", floorPath, "PUT", {
    version: currentFloor.data.version,
    items: [
      { text: "Abrir a agenda", pillar: "agenda" },
      { text: "Tomar água", pillar: "body" },
    ],
  });
  assert.equal(floor.status, 200);
  await db.update(lumeFloorProfiles).set({ startedOn: offsetDay(today, -5) }).where(and(
    eq(lumeFloorProfiles.scope, scope), eq(lumeFloorProfiles.participantId, participantId),
  ));
  const todayPath = `/participants/${participantId}/floor/today`;
  const beforeTouch = await request("participant", todayPath);
  assert.equal(beforeTouch.data.flame, "ready");
  assert.equal(beforeTouch.data.teamFlame, null, "participante nunca recebe o estado baixo da equipe");
  const teamBeforeTouch = await request("admin", todayPath);
  assert.equal(teamBeforeTouch.data.flame, "ready");
  assert.equal(teamBeforeTouch.data.teamFlame, "low", "estado baixo fica restrito à equipe autorizada");
  const first = await request("participant", todayPath, "PUT", {
    version: 0, state: "want_to_talk", completedItemIds: [floor.data.items[0].id],
  });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.completed, false);
  assert.equal(first.data.flame, "ready");
  assert.equal(first.data.returnDays, null, "participant does not see missed-day counts");

  const returned = await request("participant", todayPath, "PUT", {
    version: 1, state: "well", completedItemIds: floor.data.items.map((item: { id: string }) => item.id),
  });
  assert.equal(returned.status, 200, JSON.stringify(returned.data));
  assert.equal(returned.data.completed, true);
  assert.equal(returned.data.flame, "rekindled");
  assert.equal(returned.data.returnDays, null);
  assert.equal(returned.data.teamFlame, null);
  const staff = await request("mentor", todayPath);
  assert.equal(staff.data.returnDays, 4);
  assert.equal(staff.data.teamFlame, "rekindled");

  const replay = await request("participant", todayPath, "PUT", {
    version: returned.data.version, completedItemIds: returned.data.completedItemIds,
  });
  assert.equal(replay.status, 200);
  assert.equal((await db.select().from(lumeFloorCheckins).where(and(
    eq(lumeFloorCheckins.scope, scope), eq(lumeFloorCheckins.participantId, participantId), eq(lumeFloorCheckins.checkinDate, today),
  ))).length, 1);
  assert.equal((await db.select().from(lumeFloorReturns).where(and(
    eq(lumeFloorReturns.scope, scope), eq(lumeFloorReturns.participantId, participantId),
  ))).length, 1);

  const notificationList = await request("mentor", "/notifications");
  assert.equal(notificationList.status, 200);
  assert.equal(notificationList.data.filter((item: { kind: string }) => item.kind === "floor_checkin").length, 1);
  assert.equal(notificationList.data.find((item: { kind: string }) => item.kind === "floor_checkin")?.participantId, participantId);
  assert.equal((await db.select().from(lumeFloorCheckinAlerts).where(and(
    eq(lumeFloorCheckinAlerts.scope, scope), eq(lumeFloorCheckinAlerts.participantId, participantId),
  ))).length, 1);
  assert.equal((await db.select().from(lumeNotifications).where(and(
    eq(lumeNotifications.scope, scope), eq(lumeNotifications.kind, "floor_checkin"),
  ))).length, 1);

  await db.update(lumeAssignments).set({ revokedAt: new Date() }).where(and(
    eq(lumeAssignments.scope, scope), eq(lumeAssignments.userId, mentorId), eq(lumeAssignments.participantId, participantId),
  ));
  actors.mentor!.assignedIds = [];
  assert.equal((await request("mentor", todayPath)).status, 404, "revoque imediato bloqueia leitura");
  assert.equal((await request("mentor", "/notifications")).data.some((item: { kind: string }) => item.kind === "floor_checkin"), false,
    "alerta deixa de expor o participante após revogação");
});

test("participante monta e ajusta o próprio piso, e o aumento exige intent único com 20 segundos", async () => {
  const floorPath = `/participants/${selfParticipantId}/floor/self`;
  const intentPath = `${floorPath}/increase-intent`;
  const todayPath = `/participants/${selfParticipantId}/floor/today`;
  const consent = {
    id: randomUUID(), scope, userId: actors.selfParticipant!.userId, participantId: selfParticipantId,
    termVersion: "beta-2027-01b", acceptedAt: new Date(),
  };

  const blockedIntent = await request("selfParticipant", intentPath, "POST");
  assert.equal(blockedIntent.status, 403);
  assert.equal(blockedIntent.data.code, "consent_required");
  const blockedSave = await request("selfParticipant", floorPath, "PUT", { version: 0, items: [{ text: "Beber água", pillar: "morning_ritual" }] });
  assert.equal(blockedSave.status, 403);
  assert.equal(blockedSave.data.code, "consent_required");

  await db.insert(lumeConsents).values(consent);
  await db.insert(lumeEnrollments).values({
    id: enrollmentIds[3]!, scope, participantId: selfParticipantId, productId: "jornada",
    productName: "Jornada de Ascensão", productVersion: 1, snapshot: {}, mode: "initial",
    ecosystemStart: offsetDay(businessDate(), -10), ecosystemEnd: offsetDay(businessDate(), 10),
    programStart: null, programEnd: null, sessionsTotal: 0, extraOnboarding: false,
    contractReference: "teste isolado", reason: "fixture", requestId: randomUUID(), authorId: "test:admin",
  });
  const emptyToday = await request("selfParticipant", todayPath);
  assert.equal(emptyToday.status, 200, JSON.stringify(emptyToday.data));
  assert.equal(emptyToday.data.floorItems.length, 0);
  assert.equal(emptyToday.data.adjustmentOpen, true);
  assert.equal(emptyToday.data.adjustmentEndsOn, null);

  const initial = await request("selfParticipant", floorPath, "PUT", {
    version: 0, items: [{ text: "Beber um copo de água ao acordar", pillar: "morning_ritual" }],
  });
  assert.equal(initial.status, 200, JSON.stringify(initial.data));
  assert.equal(initial.data.version, 1);
  const initialHistory = await db.select().from(lumeFloorHistory).where(and(
    eq(lumeFloorHistory.scope, scope), eq(lumeFloorHistory.participantId, selfParticipantId),
  ));
  assert.equal(initialHistory[0]?.source, "participant_initial");
  const startedOn = await db.select().from(lumeFloorProfiles).where(and(
    eq(lumeFloorProfiles.scope, scope), eq(lumeFloorProfiles.participantId, selfParticipantId),
  )).limit(1);
  assert.equal(startedOn[0]?.startedOn, businessDate());

  const firstId = initial.data.items[0].id as string;
  const inWeek = await request("selfParticipant", floorPath, "PUT", {
    version: 1,
    items: [
      { id: firstId, text: "Beber um copo de água ao acordar", pillar: "morning_ritual" },
      { text: "Olhar a agenda por 1 minuto", pillar: "agenda" },
      { text: "Alongar 2 minutos", pillar: "body" },
    ],
  });
  assert.equal(inWeek.status, 200, JSON.stringify(inWeek.data));
  assert.equal(inWeek.data.version, 2);
  const ids = inWeek.data.items.map((item: { id: string }) => item.id as string);
  const reordered = await request("selfParticipant", floorPath, "PUT", {
    version: 2,
    items: [
      { id: ids[2], text: "Alongar 2 minutos", pillar: "body" },
      { id: ids[0], text: "Beber um copo de água ao acordar", pillar: "morning_ritual" },
      { id: ids[1], text: "Olhar a agenda por 1 minuto", pillar: "agenda" },
    ],
  });
  assert.equal(reordered.status, 200, JSON.stringify(reordered.data));
  const duringWeek = await request("selfParticipant", todayPath);
  assert.equal(duringWeek.data.adjustmentOpen, true);
  assert.equal(duringWeek.data.adjustmentEndsOn.slice(0, 10), offsetDay(businessDate(), 6));

  await db.update(lumeFloorProfiles).set({ startedOn: offsetDay(businessDate(), -7) }).where(and(
    eq(lumeFloorProfiles.scope, scope), eq(lumeFloorProfiles.participantId, selfParticipantId),
  ));
  const afterWeek = await request("selfParticipant", todayPath);
  assert.equal(afterWeek.data.adjustmentOpen, false);
  const reducedFirst = await request("selfParticipant", floorPath, "PUT", {
    version: 3,
    items: [
      { id: ids[0], text: "Beber um copo de água ao acordar", pillar: "morning_ritual" },
      { id: ids[1], text: "Olhar a agenda por 1 minuto", pillar: "agenda" },
    ],
  });
  assert.equal(reducedFirst.status, 200, JSON.stringify(reducedFirst.data));
  assert.equal(reducedFirst.data.version, 4, "removing the first behavior after the week is allowed");
  const reducedAndChanged = await request("selfParticipant", floorPath, "PUT", {
    version: 4,
    items: [
      { id: ids[0], text: "Beber água antes do café", pillar: "morning_ritual" },
      { id: ids[1], text: "Olhar a agenda por 1 minuto", pillar: "agenda" },
    ],
  });
  assert.equal(reducedAndChanged.status, 200, JSON.stringify(reducedAndChanged.data));
  assert.equal(reducedAndChanged.data.version, 5);

  const attemptedIncrease = [
    ...reducedAndChanged.data.items.map(({ id, text, pillar }: { id: string; text: string; pillar: string }) => ({ id, text, pillar })),
    { text: "Respirar por um minuto", pillar: "body" },
  ];
  const beforeIntent = await request("selfParticipant", floorPath, "PUT", { version: 5, items: attemptedIncrease });
  assert.equal(beforeIntent.status, 409);
  assert.match(beforeIntent.data.error, /pausa consciente de 20 segundos/i);

  const earlyIntent = await request("selfParticipant", intentPath, "POST");
  assert.equal(earlyIntent.status, 201, JSON.stringify(earlyIntent.data));
  const hashToken = (value: string) => createHash("sha256").update(value).digest("hex");
  await db.update(lumeFloorIncreaseIntents).set({ requestedAt: new Date(Date.now() - 5_000) }).where(and(
    eq(lumeFloorIncreaseIntents.scope, scope), eq(lumeFloorIncreaseIntents.tokenHash, hashToken(earlyIntent.data.token)),
  ));
  const tooEarly = await request("selfParticipant", floorPath, "PUT", {
    version: 5, items: attemptedIncrease, intentToken: earlyIntent.data.token,
  });
  assert.equal(tooEarly.status, 409);
  assert.match(tooEarly.data.error, /20 segundos completos/i);

  await db.update(lumeFloorIncreaseIntents).set({ requestedAt: new Date(Date.now() - 21_000) }).where(and(
    eq(lumeFloorIncreaseIntents.scope, scope), eq(lumeFloorIncreaseIntents.tokenHash, hashToken(earlyIntent.data.token)),
  ));
  const increased = await request("selfParticipant", floorPath, "PUT", {
    version: 5, items: attemptedIncrease, intentToken: earlyIntent.data.token,
  });
  assert.equal(increased.status, 200, JSON.stringify(increased.data));
  assert.equal(increased.data.version, 6);

  const reducedAgain = await request("selfParticipant", floorPath, "PUT", {
    version: 6, items: increased.data.items.slice(0, 2).map(({ id, text, pillar }: { id: string; text: string; pillar: string }) => ({ id, text, pillar })),
  });
  assert.equal(reducedAgain.status, 200);
  const reusedIntent = await request("selfParticipant", floorPath, "PUT", {
    version: 7,
    items: [
      ...reducedAgain.data.items.map(({ id, text, pillar }: { id: string; text: string; pillar: string }) => ({ id, text, pillar })),
      { text: "Respirar por um minuto", pillar: "body" },
    ],
    intentToken: earlyIntent.data.token,
  });
  assert.equal(reusedIntent.status, 409);
  assert.match(reusedIntent.data.error, /não está mais disponível/i);

  const expiredIntent = await request("selfParticipant", intentPath, "POST");
  assert.equal(expiredIntent.status, 201);
  await db.update(lumeFloorIncreaseIntents).set({ requestedAt: new Date(Date.now() - 601_000) }).where(and(
    eq(lumeFloorIncreaseIntents.scope, scope), eq(lumeFloorIncreaseIntents.tokenHash, hashToken(expiredIntent.data.token)),
  ));
  const expired = await request("selfParticipant", floorPath, "PUT", {
    version: 7,
    items: [
      ...reducedAgain.data.items.map(({ id, text, pillar }: { id: string; text: string; pillar: string }) => ({ id, text, pillar })),
      { text: "Respirar por um minuto", pillar: "body" },
    ],
    intentToken: expiredIntent.data.token,
  });
  assert.equal(expired.status, 409);
  assert.match(expired.data.error, /expirou/i);

  const minItems = await request("selfParticipant", floorPath, "PUT", { version: 7, items: [] });
  assert.equal(minItems.status, 400);
  const maxItems = await request("selfParticipant", floorPath, "PUT", {
    version: 7, items: [{ text: "A", pillar: "body" }, { text: "B", pillar: "body" }, { text: "C", pillar: "body" }, { text: "D", pillar: "body" }],
  });
  assert.equal(maxItems.status, 400);
  assert.equal((await request("selfParticipant", `/participants/${otherParticipantId}/floor/self`, "PUT", { version: 0, items: [{ text: "Outro piso", pillar: "body" }] })).status, 404);
  assert.equal((await request("selfParticipant", `/participants/${otherParticipantId}/floor/self/increase-intent`, "POST")).status, 404);

  const history = await db.select().from(lumeFloorHistory).where(and(
    eq(lumeFloorHistory.scope, scope), eq(lumeFloorHistory.participantId, selfParticipantId),
  )).orderBy(desc(lumeFloorHistory.createdAt));
  assert.deepEqual(new Set(history.map((entry) => entry.source)), new Set([
    "participant_initial", "participant_adjust_week", "participant_reduce", "participant_increase",
  ]));
  const consumed = await db.select().from(lumeFloorIncreaseIntents).where(and(
    eq(lumeFloorIncreaseIntents.scope, scope), eq(lumeFloorIncreaseIntents.tokenHash, hashToken(earlyIntent.data.token)),
  )).limit(1);
  assert.ok(consumed[0]?.usedAt, "o intent usado fica consumido mesmo depois de uma redução");
});
