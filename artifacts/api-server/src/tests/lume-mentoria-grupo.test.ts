import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type { AddressInfo } from "node:net";
import express from "express";
import { and, eq } from "drizzle-orm";
import { ZodError } from "zod";
import {
  db, lumeActivity, lumeAiUsage, lumeGoogleCalendarConnections, lumeInboxItems, lumeMentoriaProposals, lumeMentoriaTranscripts,
  lumeParticipants, lumePushSubscriptions, lumeTaskDeliveries, lumeTasks, lumeUsers,
} from "@workspace/db";
import { flushAiUsage } from "../lib/ai";
import { encryptGoogleRefreshToken, GOOGLE_MEET_SCOPE, setGoogleRetryDelayForTests } from "../lib/google-calendar-provider";
import { HttpError, type Context } from "../lib/lume-context";
import { sanitizeGroupExtracted } from "../lib/lume-mentoria";
import { buildNameRedactor, planReading, resolveSpeakers, type MentoriaSpeaker } from "../lib/lume-mentoria-people";
import { MENTORIA_WEEK_CRON, noticeTime, runMentoriaWeek, weekNotice, type WeekStep } from "../lib/lume-mentoria-week";
import { setPushSenderForTests } from "../lib/notify";
import attentionRoutes from "../routes/lume-attention";
import mentoriaRoutes from "../routes/lume-mentoria-combinados";

const scope = `test-grupo:${randomUUID()}`;
const uid = randomUUID().slice(0, 8);
const [anaPaula, anaBeatriz, carlos, juliana, faltou] = Array.from({ length: 5 }, () => randomUUID()) as [string, string, string, string, string];
const mentorId = `mentor:${uid}`;
const geanId = `gean:${uid}`;
const actor = (role: Context["role"], userId: string, assignedIds: string[] = []): Context => ({ scope, userId, name: "Vitor Mentor", role, demo: false, participantId: null, assignedIds });
const actors: Record<string, Context> = {
  mentor: actor("admin", mentorId),
  otherMentor: actor("mentor", `outro:${uid}`, [anaPaula]),
};

type Room = Array<{ id: string; name: string; account?: string; phone?: boolean }>;
type Meeting = { rec: string; code: string; title: string; emails: string[]; room: Room; talk: Array<[string, string]>; answer: unknown[]; /** HTTP errors Google gives, in order, before it answers. */ broken?: number[]; brokenEntries?: number[] };
const startedAt = new Date(Date.now() - 20 * 60 * 60_000);
const email = (name: string) => `${name}-${uid}@example.invalid`;
const vitor = { id: "v", name: "Vitor L.", account: `g-vitor-${uid}` };
const gean = { id: "g", name: "Gean", account: `g-gean-${uid}` };
let meetings: Meeting[] = [];
let entryReads: string[] = [];
let openAiBodies: Array<{ input: string; store?: boolean; tools: Array<{ parameters: { properties: { combinados: { items: { properties: { responsavel: { enum: string[] } } } } } } }> }> = [];
let googleDown = false;
let calendarDown = false;
let notices: string[] = [];
let server: ReturnType<ReturnType<typeof express>["listen"]>;
let base = "";
const realFetch = globalThis.fetch.bind(globalThis);
const previousEnv = { ...process.env };

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
const call = async (who: string, method: string, path: string, body?: unknown) => {
  const response = await realFetch(`${base}${path}`, { method, headers: { "content-type": "application/json", "x-test-actor": who }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await response.text();
  return { status: response.status, data: text && response.status !== 204 ? JSON.parse(text) : null };
};
/** The screen: finds, then asks for one reading at a time. */
const searchAndRead = async () => {
  const { data } = await call("mentor", "POST", "/mentoria/buscar");
  for (const id of data.toRead) assert.equal((await call("mentor", "POST", `/mentoria/transcricoes/${id}/processar`, {})).status, 204);
  return data;
};
const meeting = (input: Partial<Meeting> & Pick<Meeting, "room" | "emails">): Meeting => {
  const code = randomUUID().slice(0, 12);
  return { rec: `conferenceRecords/${uid}${code}`, code, title: "Mentoria em grupo", talk: [["v", "Bom, vamos aos combinados de hoje, pessoal, um por um."]], answer: [], ...input };
};
const item = (titulo: string, responsavel: string, observacao = "", prazo = "") => ({ titulo, responsavel, prazo, observacao });
const rowOf = async (target: Meeting) => (await db.select().from(lumeMentoriaTranscripts).where(and(eq(lumeMentoriaTranscripts.scope, scope), eq(lumeMentoriaTranscripts.transcriptName, `${target.rec}/transcripts/t`))))[0]!;
const listed = async (target: Meeting) => {
  const { id } = await rowOf(target);
  return (await call("mentor", "GET", "/mentoria/transcricoes")).data.find((row: { id: string }) => row.id === id);
};
const fakeStep = (log: string[] = []): WeekStep => ({
  run: async (id, work) => { log.push(id); return JSON.parse(JSON.stringify((await work()) ?? null)); },
  sleep: async (id) => { log.push(id); },
  sleepUntil: async (id) => { log.push(id); },
});

before(async () => {
  Object.assign(process.env, {
    LUME_AI_ENABLED: "true", LUME_OPENAI_API_KEY: "test-only-placeholder", GOOGLE_OAUTH_CLIENT_ID: "test-client",
    GOOGLE_OAUTH_CLIENT_SECRET: "test-secret", GOOGLE_OAUTH_REDIRECT_URI: "https://example.invalid/api/lume/google-calendar/oauth/callback",
  });
  setGoogleRetryDelayForTests(0);
  setPushSenderForTests(async (_subscription, payload) => { notices.push(payload); });
  await db.insert(lumeUsers).values([{ id: mentorId, name: "Vitor Evangelista" }, { id: geanId, name: "Gean Operação" }]);
  await db.insert(lumeParticipants).values([
    { id: anaPaula, scope, name: "Ana Paula Lima", email: email("anapaula") },
    { id: anaBeatriz, scope, name: "Ana Beatriz Costa", email: email("anabeatriz") },
    { id: carlos, scope, name: "Carlos Rosa", email: email("carlos") },
    { id: juliana, scope, name: "Juliana Prado", email: email("juliana") },
    { id: faltou, scope, name: "Renata Alves", email: email("renata") },
  ]);
  const connection = (userId: string, subject: string, scopes: string) => ({
    id: randomUUID(), scope, userId, googleSubject: subject, email: `${subject}@example.invalid`, refreshTokenCiphertext: encryptGoogleRefreshToken("refresh-test"), grantedScopes: scopes,
  });
  await db.insert(lumeGoogleCalendarConnections).values([connection(mentorId, vitor.account, `openid ${GOOGLE_MEET_SCOPE}`), connection(geanId, gean.account, "openid")]);
  await db.insert(lumePushSubscriptions).values({ id: randomUUID(), scope, userId: mentorId, endpoint: `https://web.push.apple.com/${uid}`, p256dh: "x", auth: "y" });

  globalThis.fetch = (async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    if (url.href === "https://oauth2.googleapis.com/token") return googleDown ? json({}, 400) : json({ access_token: "access-test" });
    if (url.hostname === "meet.googleapis.com") {
      const path = url.pathname.replace(/^\/v2\//, "");
      if (path === "conferenceRecords") {
        // Two pages, so a busy week is not cut at the first one.
        const second = url.searchParams.get("pageToken") === "2";
        const half = Math.ceil(meetings.length / 2);
        const page = second ? meetings.slice(half) : meetings.slice(0, half);
        return json({
          conferenceRecords: page.map((m) => ({ name: m.rec, startTime: startedAt.toISOString(), endTime: new Date(startedAt.getTime() + 3600_000).toISOString(), space: `spaces/${m.code}` })),
          ...(second ? {} : { nextPageToken: "2" }),
        });
      }
      const m = meetings.find((one) => path.startsWith(one.rec) || path === `spaces/${one.code}`);
      if (!m) return json({}, 404);
      if (path.startsWith("spaces/")) return json({ meetingCode: m.code });
      const status = path.endsWith("/transcripts") ? m.broken?.shift() : path.endsWith("/entries") ? m.brokenEntries?.shift() : undefined;
      if (status) return json({ error: { status: "UNAVAILABLE", message: `segredo ${m.title}` } }, status);
      if (path.endsWith("/transcripts")) return json({ transcripts: [{ name: `${m.rec}/transcripts/t`, state: "FILE_GENERATED" }] });
      if (path.endsWith("/participants")) return json({ participants: m.room.map((person) => ({
        name: `${m.rec}/participants/${person.id}`,
        ...(person.account ? { signedinUser: { displayName: person.name, user: `users/${person.account}` } } : { anonymousUser: { displayName: person.name } }),
      })) });
      if (path.endsWith("/entries")) {
        entryReads.push(m.rec);
        return json({ transcriptEntries: m.talk.map(([who, text]) => ({ participant: `${m.rec}/participants/${who}`, text, startTime: startedAt.toISOString() })) });
      }
    }
    if (url.hostname === "www.googleapis.com" && calendarDown) return json({}, 503);
    if (url.hostname === "www.googleapis.com") return json({ items: meetings.map((m) => ({ id: m.code, summary: m.title, conferenceData: { conferenceId: m.code }, attendees: m.emails.map((address) => ({ email: address })) })) });
    if (url.href === "https://api.openai.com/v1/responses") {
      const body = JSON.parse(String(init?.body));
      openAiBodies.push(body);
      const current = meetings.find((m) => m.rec === entryReads.at(-1))!;
      return json({ id: "r", output: [{ type: "function_call", name: "registrar_combinados", arguments: JSON.stringify({ combinados: current.answer }) }], usage: { input_tokens: 900, output_tokens: 120 } });
    }
    return realFetch(input, init);
  }) as typeof fetch;

  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { res.locals.lume = actors[req.get("x-test-actor") ?? ""]; next(); });
  app.use(mentoriaRoutes, attentionRoutes);
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(error instanceof HttpError ? error.status : error instanceof ZodError ? 400 : 500).json({ error: error instanceof Error ? error.message : "unknown" });
  });
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  globalThis.fetch = realFetch;
  setPushSenderForTests(null);
  setGoogleRetryDelayForTests(null);
  await flushAiUsage();
  for (const key of ["LUME_AI_ENABLED", "LUME_OPENAI_API_KEY", "GOOGLE_OAUTH_CLIENT_ID", "GOOGLE_OAUTH_CLIENT_SECRET", "GOOGLE_OAUTH_REDIRECT_URI"]) {
    if (previousEnv[key] === undefined) delete process.env[key];
    else process.env[key] = previousEnv[key];
  }
  for (const table of [lumeTaskDeliveries, lumeTasks, lumeInboxItems, lumeActivity, lumeMentoriaProposals, lumeMentoriaTranscripts, lumeGoogleCalendarConnections, lumePushSubscriptions, lumeParticipants, lumeAiUsage]) {
    await db.delete(table).where(eq(table.scope, scope));
  }
  await db.delete(lumeUsers).where(eq(lumeUsers.id, mentorId));
  await db.delete(lumeUsers).where(eq(lumeUsers.id, geanId));
});

test("grupo com todos reconhecidos é lido sozinho, sem nenhum nome para a IA", async () => {
  const group = meeting({
    emails: [email("anapaula"), email("anabeatriz"), email("carlos"), email("renata")],
    room: [vitor, gean, { id: "p", name: "Ana Paula" }, { id: "b", name: "Ana Beatriz Costa" }, { id: "c", name: "Carlos Rosa" }],
    talk: [
      ["v", "Ana Paula, você manda o orçamento até sexta? E a Ana, o que ficou de fazer?"],
      ["b", `Eu vou montar o cronograma. Meu e-mail é ${email("anabeatriz")}.`],
      ["c", "A Renata Alves faltou. Vou ligar para o contador, e a parede rosa ficou boa."],
      ["g", "O Vitor e eu mandamos o material. Vitor Evangelista confirma."],
    ],
    answer: [
      item("Mandar o orçamento", "iluminado_1", "", ""),
      item("Montar o cronograma com Iluminado 1", "iluminado_2"),
      item("Escrever o objetivo do mês", "todos"),
      item("Mandar o material", "mentor"),
      item("Reservar a sala", "nao_sei"),
      item("Reservar a sala do lado", "iluminado_9"),
      item("Conversar com o psiquiatra", "iluminado_3"),
    ],
  });
  meetings = [group];
  const run = await searchAndRead();
  assert.deepEqual([run.found, run.toRead.length, run.awaiting], [1, 1, 0]);
  const body = openAiBodies.at(-1)!;
  assert.equal(body.store, false);
  assert.doesNotMatch(body.input, /\bAna\b|Paula|Beatriz|Carlos|Renata|Vitor|Gean|Alves|Costa|Evangelista|@/, "nenhum nome nem contato vai para a IA");
  assert.match(body.input, /Mentor: Iluminado 1, você manda o orçamento/);
  assert.match(body.input, /E a Iluminado 1 ou Iluminado 2, o que ficou/, "duas Anas: o texto não chuta");
  assert.match(body.input, /Iluminado 2: Eu vou montar/);
  assert.match(body.input, /A outra pessoa faltou\. .*parede rosa/, "quem faltou vira outra pessoa, e a cor rosa continua sendo cor");
  assert.match(body.input, /Equipe: O Mentor e eu/);
  assert.deepEqual(body.tools[0]!.parameters.properties.combinados.items.properties.responsavel.enum, ["iluminado_1", "iluminado_2", "iluminado_3", "todos", "mentor", "nao_sei"]);

  const card = await listed(group);
  assert.equal(card.status, "ready");
  assert.equal(card.group, true);
  assert.deepEqual(card.people.map((person: { id: string }) => person.id), [anaPaula, anaBeatriz, carlos], "Renata faltou e fica fora");
  assert.deepEqual(card.proposals.map((p: { title: string; owner: string; participantId: string | null }) => [p.title, p.owner, p.participantId]), [
    ["Mandar o orçamento", "iluminado", anaPaula],
    ["Montar o cronograma com colega do grupo", "iluminado", anaBeatriz],
    ["Escrever o objetivo do mês", "todos", null],
    ["Mandar o material", "mentor", null],
    ["Reservar a sala", "indefinido", null],
    ["Reservar a sala do lado", "indefinido", null],
  ], "saúde sai, e quem não está na sala vira 'não sei'");
  assert.deepEqual((await rowOf(group)).speakers, [], "os nomes do Meet somem depois da leitura");
});

test("aprovar em grupo: cada um recebe só o seu, 'todos' vira uma para cada, e repetir não duplica", async () => {
  const card = await listed(meetings[0]!);
  const [orcamento, cronograma, objetivo, material, sala] = card.proposals;
  const path = `/mentoria/transcricoes/${card.id}/aprovar`;
  const pick = (p: { id: string; title: string }, owner: string, participantId: string | null = null) => ({ id: p.id, title: p.title, owner, participantId, dueDate: null });

  assert.equal((await call("mentor", "POST", path, { items: [pick(sala, "iluminado")] })).status, 400, "'não sei' não passa sem escolher alguém");
  assert.equal((await call("mentor", "POST", path, { items: [pick(sala, "indefinido")] })).status, 400);
  assert.equal((await call("mentor", "POST", path, { items: [pick(sala, "iluminado", faltou)] })).status, 400, "quem não estava não recebe");
  assert.equal((await call("otherMentor", "POST", path, { items: [] })).status, 404);
  assert.equal((await db.select().from(lumeTasks).where(eq(lumeTasks.scope, scope))).length, 0, "nada foi criado nas recusas");

  const items = [pick(orcamento, "iluminado", anaPaula), pick(cronograma, "iluminado", anaBeatriz), pick(objetivo, "todos"), pick(material, "mentor"), pick(sala, "iluminado", carlos)];
  assert.deepEqual((await call("mentor", "POST", path, { items })).data, { tasks: 6, notes: 1, repeated: false });
  assert.deepEqual((await call("mentor", "POST", path, { items })).data, { tasks: 0, notes: 0, repeated: true });
  const created = await db.select().from(lumeTasks).where(eq(lumeTasks.scope, scope));
  const titles = (personId: string) => created.filter((task) => task.participantId === personId).map((task) => task.title).sort();
  assert.deepEqual(titles(anaPaula), ["Escrever o objetivo do mês", "Mandar o orçamento"]);
  assert.deepEqual(titles(anaBeatriz), ["Escrever o objetivo do mês", "Montar o cronograma com colega do grupo"]);
  assert.deepEqual(titles(carlos), ["Escrever o objetivo do mês", "Reservar a sala"]);
  assert.deepEqual(titles(faltou), []);
  const deliveries = await db.select().from(lumeTaskDeliveries).where(eq(lumeTaskDeliveries.scope, scope));
  assert.ok(deliveries.every((delivery) => created.find((task) => task.id === delivery.taskId)?.participantId === delivery.recipientId));
  assert.equal(deliveries.length, 6);
  const [note] = await db.select().from(lumeInboxItems).where(eq(lumeInboxItems.scope, scope));
  assert.equal(note!.title, "Mandar o material (mentoria em grupo)");
  const records = await db.select().from(lumeActivity).where(eq(lumeActivity.scope, scope));
  assert.deepEqual(records.map((row) => row.participantId).sort(), [anaPaula, anaBeatriz, carlos].sort(), "um registro por pessoa, sem falar das outras");
});

test("convite misto: quem entrou pelo link é só sugestão, e a leitura espera o mentor", async () => {
  const mixed = meeting({
    emails: [email("anapaula")],
    room: [vitor, { id: "p", name: "Ana Paula Lima" }, { id: "j", name: "iPhone da Ju" }, { id: "c", name: "Carlos" }, { id: "x", name: "Marcos Visitante" }],
    talk: [["v", "Ju, você manda a proposta? O Marcos ajuda."], ["j", "Mando sim, combinado, até segunda eu envio."]],
    answer: [item("Mandar a proposta", "iluminado_2")],
  });
  meetings = [mixed];
  const reads = entryReads.length;
  const run = await searchAndRead();
  assert.deepEqual([run.found, run.toRead.length, run.awaiting], [1, 0, 1]);
  assert.equal(entryReads.length, reads, "sem confirmação, a conversa não é lida");
  const card = await listed(mixed);
  assert.equal(card.status, "awaiting_participant");
  const speaker = (name: string) => card.speakers.find((one: { name: string }) => one.name === name);
  assert.deepEqual([speaker("Vitor L.").role, speaker("Vitor L.").sure], ["mentor", true]);
  assert.deepEqual([speaker("Ana Paula Lima").participantId, speaker("Ana Paula Lima").sure], [anaPaula, true]);
  assert.deepEqual([speaker("Carlos").participantId, speaker("Carlos").sure], [carlos, false], "nome parecido é sugestão, não certeza");
  assert.deepEqual([speaker("iPhone da Ju").role, speaker("iPhone da Ju").sure], [null, false]);

  const path = `/mentoria/transcricoes/${card.id}/processar`;
  const choices = [
    { key: speaker("Vitor L.").key, role: "mentor" }, { key: speaker("Ana Paula Lima").key, role: "iluminado", participantId: anaPaula },
    { key: speaker("iPhone da Ju").key, role: "iluminado", participantId: juliana }, { key: speaker("Carlos").key, role: "iluminado", participantId: carlos },
    { key: speaker("Marcos Visitante").key, role: "convidado" },
  ];
  assert.equal((await call("mentor", "POST", path, { speakers: choices.slice(1) })).status, 400, "todo mundo precisa de resposta");
  assert.equal((await call("mentor", "POST", path, { speakers: [...choices.slice(1), { key: "outra", role: "equipe" }] })).status, 400);
  assert.equal((await call("mentor", "POST", path, { speakers: choices.map((choice) => ({ ...choice, participantId: null })) })).status, 400);
  assert.equal((await call("otherMentor", "POST", path, { speakers: choices })).status, 404);
  assert.equal(entryReads.length, reads);
  assert.equal((await call("mentor", "POST", path, { speakers: choices })).status, 204);
  assert.match(openAiBodies.at(-1)!.input, /Mentor: Iluminado 2, você manda a proposta\? O Convidado ajuda\./, "o apelido do Meet e o visitante também saem");
  const after = await listed(mixed);
  assert.deepEqual(after.speakers, []);
  assert.deepEqual(after.proposals.map((p: { participantId: string }) => p.participantId), [juliana]);
});

test("um segundo Iluminado na sala nunca passa por mentoria individual", () => {
  const people = [{ id: "ana", name: "Ana Lima" }, { id: "bia", name: "Bianca Reis" }, { id: "ana2", name: "Ana Souza" }];
  const accounts = new Map([["v", { role: "mentor" as const }]]);
  const plan = (room: Array<[string, string | null]>, invitedIds: string[]) => planReading(resolveSpeakers(
    room.map(([name, googleUserId], index) => ({ key: `k${index}`, name, googleUserId })), { accounts, mentorName: "Vitor Evangelista", invitedIds, people }), invitedIds);
  assert.equal(plan([["Vitor", "v"], ["Ana Lima", null]], ["ana"]).kind, "um");
  assert.equal(plan([["Vitor", "v"], ["iPhone", null]], ["ana"]).kind, "um", "só os dois na sala: o outro é a convidada");
  assert.equal(plan([["Vitor", "v"], ["Bianca Reis", null]], ["ana"]).kind, "perguntar");
  assert.equal(plan([["Vitor", "v"], ["Ana Lima", null], ["Bianca Reis", null]], ["ana"]).kind, "perguntar");
  assert.equal(plan([["Vitor", "v"], ["Ana Lima", null], ["iPhone", null]], ["ana"]).kind, "perguntar", "um terceiro desconhecido precisa de resposta");
  assert.equal(plan([["Vitor", "v"], ["Ana", null], ["Bianca Reis", null]], ["ana", "bia"]).kind, "perguntar", "existe outra Ana na comunidade");
  assert.equal(plan([["Vitor Evangelista", null], ["Ana Lima", null], ["Bianca Reis", null]], ["ana", "bia"]).kind, "grupo");
  assert.equal(plan([], ["ana", "bia"]).kind, "perguntar");
});

test("troca de nomes: sobrenome comum, apelido e nome completo", () => {
  const redact = buildNameRedactor([
    { label: "Iluminado 1", names: ["Ana Paula Costa", "Nana"] }, { label: "Iluminado 2", names: ["Ana Souza"] },
    { label: "Mentor", names: ["Vitor"] }, { label: "outra pessoa", names: ["Clara Lima", "Ana Dias"] },
  ]);
  assert.equal(redact("Ana de Souza chegou"), "Iluminado 2 chegou");
  assert.equal(redact("Nana e Ana, tudo bem?"), "Iluminado 1 e Iluminado 1 ou Iluminado 2, tudo bem?");
  assert.equal(redact("Dor na costa. A Costa veio."), "Dor na costa. A Iluminado 1 veio.");
  assert.equal(redact("Ficou clara a ideia da Clara Lima"), "Ficou clara a ideia da outra pessoa");
  assert.equal(redact("A Ana Dias mandou"), "A outra pessoa mandou");
  assert.equal(redact("Banana, anagrama e vitória"), "Banana, anagrama e vitória");
});

test("resposta da IA fora do combinado nunca vira tarefa de alguém", () => {
  const items = sanitizeGroupExtracted({ combinados: [
    item("Enviar a planilha", "Iluminado 1"), item("Enviar o contrato", "iluminado_1"), item("Enviar o contrato", "iluminado_2"), item("Enviar o contrato", "iluminado_1"),
    { titulo: "Sem dono" }, item("Ligar para (11) 99999-1234", "todos"),
  ] }, "2026-02-20", new Map([["a", "Iluminado 1"], ["b", "Iluminado 2"]]));
  assert.deepEqual(items.map((one) => [one.title, one.owner, one.participantId]), [
    ["Enviar a planilha", "indefinido", null], ["Enviar o contrato", "iluminado", "a"], ["Enviar o contrato", "iluminado", "b"], ["Sem dono", "indefinido", null],
  ]);
});

test("terça às 8h: lê a semana toda, avisa uma vez só e sem nomes", async () => {
  const busy = Array.from({ length: 7 }, (_, index) => meeting({
    title: "Mentoria Carlos", emails: [email("carlos")], room: [vitor, { id: "c", name: "Carlos Rosa" }], answer: [item(`Tarefa número ${index}`, "iluminado")],
  }));
  const client = meeting({ title: "Fornecedor", emails: ["fora@example.invalid"], room: [vitor, { id: "f", name: "Fulano" }] });
  meetings = [...busy, client];
  notices = [];
  const log: string[] = [];
  await runMentoriaWeek(fakeStep(log), scope);
  for (const one of busy) assert.equal((await rowOf(one)).status, "ready");
  assert.equal((await rowOf(client)).status, "awaiting_participant");
  assert.equal(log.filter((id) => id.startsWith("ler-")).length, 7, "uma etapa por reunião");
  assert.ok(log.indexOf("oito-horas") > log.lastIndexOf(log.filter((id) => id.startsWith("ler-")).at(-1)!), "só avisa depois de ler tudo");
  assert.equal(notices.length, 1);
  assert.match(notices[0]!, /prontas para você revisar/);
  assert.doesNotMatch(notices[0]!, /Carlos|Tarefa|Fornecedor/);
  const bell = (await call("mentor", "GET", "/notifications")).data.filter((n: { kind: string }) => n.kind === "mentoria");
  assert.equal(bell.length, 1);
  assert.equal(bell[0].title, "Mentorias para revisar");
  assert.equal((await call("mentor", "POST", `/notifications/${bell[0].id}/read`)).status, 200);
  assert.equal((await call("otherMentor", "GET", "/notifications")).data.filter((n: { kind: string }) => n.kind === "mentoria").length, 0);
});

test("sem nada para revisar não há aviso; reunião de fornecedor não chama ninguém; Google caído avisa", async () => {
  for (const row of (await call("mentor", "GET", "/mentoria/transcricoes")).data.filter((one: { status: string; meetingTitle: string }) => one.meetingTitle !== "Fornecedor")) {
    assert.equal((await call("mentor", "POST", `/mentoria/transcricoes/${row.id}/descartar`)).status, 204);
  }
  notices = [];
  await runMentoriaWeek(fakeStep(), scope);
  assert.equal(notices.length, 0);
  assert.equal((await call("mentor", "GET", "/notifications")).data.filter((n: { kind: string }) => n.kind === "mentoria").length, 0);
  googleDown = true;
  const log: string[] = [];
  await runMentoriaWeek(fakeStep(log), scope);
  googleDown = false;
  assert.ok(log.includes("buscar-de-novo-0"), "tenta de novo antes de avisar");
  assert.equal(notices.length, 1);
  assert.match(notices[0]!, /conexão com o Google caiu/);
});

const single = (index: number, extra: Partial<Meeting> = {}) => meeting({
  title: `Mentoria Carlos ${index}`, emails: [email("carlos")], room: [vitor, { id: "c", name: "Carlos Rosa" }], answer: [item(`Combinado da reunião ${index}`, "iluminado")], ...extra,
});

test("uma reunião que o Google não entrega não derruba as outras, e a próxima busca tenta de novo", async () => {
  const shaky = single(1, { broken: [503, 429] });
  const broken = single(2, { broken: [500, 500, 500] });
  const fine = single(3);
  meetings = [broken, shaky, fine];
  const run = await searchAndRead();
  assert.deepEqual([run.meetings, run.found, run.failed], [3, 2, 1]);
  assert.match(run.problem, /Google Meet está fora do ar por um momento \(código 500\)/);
  assert.doesNotMatch(run.problem, /segredo|Carlos/);
  assert.equal((await rowOf(shaky)).status, "ready", "um tropeço passageiro nem aparece");
  assert.equal((await rowOf(fine)).status, "ready");
  const again = await searchAndRead();
  assert.deepEqual([again.found, again.failed, again.problem], [1, 0, null]);
  assert.equal((await rowOf(broken)).status, "ready");
});

test("Agenda fora do ar: a busca continua e pergunta quem estava", async () => {
  const lost = single(4, { room: [vitor, { id: "x", name: "iPhone" }] });
  meetings = [lost];
  calendarDown = true;
  const run = await searchAndRead();
  calendarDown = false;
  assert.deepEqual([run.found, run.awaiting, run.failed, run.withoutCalendar], [1, 1, 0, 1]);
  assert.match(run.problem, /A Agenda Google está fora do ar/);
  assert.equal((await rowOf(lost)).status, "awaiting_participant");
});

test("leitura que falha no Google diz o código e pode ser tentada de novo", async () => {
  const late = single(5, { brokenEntries: [503, 503, 503] });
  meetings = [late];
  await searchAndRead();
  const failed = await listed(late);
  assert.deepEqual([failed.status, failed.errorKind], ["error", "google:503"]);
  assert.equal((await call("mentor", "POST", `/mentoria/transcricoes/${failed.id}/processar`, {})).status, 204);
  assert.equal((await listed(late)).status, "ready");
});

test("'também para mim' vai para a pessoa e para a caixa do mentor, uma vez só", async () => {
  const both = single(6);
  meetings = [both];
  await searchAndRead();
  const card = await listed(both);
  const items = [{ id: card.proposals[0].id, title: "Montar a proposta juntos", owner: "iluminado", participantId: carlos, dueDate: null, alsoMe: true }];
  const path = `/mentoria/transcricoes/${card.id}/aprovar`;
  assert.deepEqual((await call("mentor", "POST", path, { items })).data, { tasks: 1, notes: 1, repeated: false });
  assert.deepEqual((await call("mentor", "POST", path, { items })).data, { tasks: 0, notes: 0, repeated: true });
  const notes = (await db.select().from(lumeInboxItems).where(eq(lumeInboxItems.scope, scope))).filter((row) => row.title.startsWith("Montar a proposta juntos"));
  assert.deepEqual(notes.map((row) => [row.title, row.ownerId]), [["Montar a proposta juntos (mentoria com Carlos)", mentorId]]);
});

test("reunião sem Iluminado: só é lida quando o mentor pede, e nada sai da caixa dele", async () => {
  const partner = meeting({
    title: "Café com parceiro", emails: ["fora@example.invalid"], room: [vitor, { id: "f", name: "Rogério Braga" }, { id: "s", name: "iPhone de Sílvia" }],
    talk: [["v", "Rogério, você manda o contrato? Eu reviso até sexta."], ["f", "Mando amanhã, Vitor. A Sílvia confere."]],
    answer: [item("Revisar o contrato", "mentor"), item("Enviar o contrato", "convidado_1", "Convidado 2 confere antes."), item("Marcar o próximo café", "nao_sei"), item("Buscar o laudo médico", "mentor")],
  });
  meetings = [partner];
  const reads = entryReads.length;
  const tasksBefore = (await db.select().from(lumeTasks).where(eq(lumeTasks.scope, scope))).length;
  assert.deepEqual((await searchAndRead()).toRead, []);
  await runMentoriaWeek(fakeStep(), scope);
  assert.equal(entryReads.length, reads, "nem a busca nem a terça leem sozinhas");
  const waiting = await listed(partner);
  assert.equal(waiting.onlyMe, false);
  const path = `/mentoria/transcricoes/${waiting.id}/processar`;
  const key = (name: string) => waiting.speakers.find((one: { name: string }) => one.name === name).key;
  const guests = [{ key: key("Rogério Braga"), role: "convidado" }, { key: key("iPhone de Sílvia"), role: "convidado" }];
  const speakers = [{ key: key("Vitor L."), role: "mentor" }, ...guests];
  assert.equal((await call("mentor", "POST", path, { onlyMe: true })).status, 400);
  assert.equal((await call("mentor", "POST", path, { speakers })).status, 400, "sem dizer que é só para o mentor, não lê");
  assert.equal((await call("mentor", "POST", path, { onlyMe: true, speakers: [{ key: key("Vitor L."), role: "convidado" }, ...guests] })).status, 400);
  assert.equal((await call("mentor", "POST", path, { onlyMe: true, speakers: [speakers[0], { key: key("Rogério Braga"), role: "iluminado", participantId: carlos }, guests[1]] })).status, 400);
  assert.equal((await call("otherMentor", "POST", path, { onlyMe: true, speakers })).status, 404);
  assert.equal(entryReads.length, reads);

  assert.equal((await call("mentor", "POST", path, { onlyMe: true, speakers })).status, 204);
  assert.doesNotMatch(openAiBodies.at(-1)!.input, /Rog[eé]rio|Braga|S[ií]lvia|Vitor/i, "os nomes não vão para a IA");
  assert.equal(openAiBodies.at(-1)!.store, false);
  const card = await listed(partner);
  assert.deepEqual([card.status, card.onlyMe, card.participantId, card.group], ["ready", true, null, false]);
  assert.deepEqual(card.proposals.map((p: { title: string; owner: string; note: string }) => [p.title, p.owner, p.note]), [
    ["Revisar o contrato", "mentor", ""], ["Rogério: Enviar o contrato", "acompanhar", "iPhone de Sílvia confere antes."], ["Marcar o próximo café", "acompanhar", ""],
  ]);
  const approve = `/mentoria/transcricoes/${card.id}/aprovar`;
  const pick = (index: number, owner: string, extra = {}) => ({ id: card.proposals[index].id, title: card.proposals[index].title, owner, dueDate: null, ...extra });
  assert.equal((await call("mentor", "POST", approve, { items: [pick(1, "iluminado", { participantId: carlos })] })).status, 400, "nada vai para outra pessoa");
  assert.equal((await call("mentor", "POST", approve, { items: [pick(1, "todos")] })).status, 400);
  assert.deepEqual((await call("mentor", "POST", approve, { items: [pick(0, "mentor"), pick(1, "acompanhar")] })).data, { tasks: 0, notes: 2, repeated: false });
  assert.equal((await db.select().from(lumeTasks).where(eq(lumeTasks.scope, scope))).length, tasksBefore);
  const titles = (await db.select().from(lumeInboxItems).where(eq(lumeInboxItems.scope, scope))).map((row) => row.title);
  assert.ok(titles.some((title) => /^Revisar o contrato \(reunião de \d\d\/\d\d\)$/.test(title)));
  assert.ok(titles.some((title) => /^Acompanhar: Rogério: Enviar o contrato \(reunião de \d\d\/\d\d\)$/.test(title)));
});

test("a terça avisa quando o Google não entregou uma reunião", async () => {
  for (const row of (await call("mentor", "GET", "/mentoria/transcricoes")).data) await call("mentor", "POST", `/mentoria/transcricoes/${row.id}/descartar`);
  meetings = [single(8, { broken: Array.from({ length: 6 }, () => 500) })];
  notices = [];
  const log: string[] = [];
  await runMentoriaWeek(fakeStep(log), scope);
  assert.ok(log.includes("buscar-de-novo-0"));
  assert.match(notices[0]!, /não entregou uma das reuniões/);
});

test("horário e texto do aviso", () => {
  assert.equal(MENTORIA_WEEK_CRON, "TZ=America/Sao_Paulo 30 7 * * 2");
  assert.equal(noticeTime(new Date("2027-01-12T10:30:00Z")).toISOString(), "2027-01-12T11:00:00.000Z");
  assert.equal(weekNotice({ ready: 0, toConfirm: 0, failed: 0 }, true), null);
  assert.match(weekNotice({ ready: 2, toConfirm: 1, failed: 0 }, true)!, /falta você dizer quem estava/);
  const speakers: MentoriaSpeaker[] = [];
  assert.equal(planReading(speakers, []).kind, "perguntar");
});
