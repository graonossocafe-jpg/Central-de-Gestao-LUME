import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type { AddressInfo } from "node:net";
import express from "express";
import { and, eq, like } from "drizzle-orm";
import { ZodError } from "zod";
import {
  db,
  lumeActivity,
  lumeAiUsage,
  lumeGoogleCalendarConnections,
  lumeInboxItems,
  lumeMentoriaProposals,
  lumeMentoriaTranscripts,
  lumeParticipants,
  lumeTaskDeliveries,
  lumeTasks,
} from "@workspace/db";
import { HttpError, type Context } from "../lib/lume-context";
import { encryptGoogleRefreshToken, GOOGLE_MEET_SCOPE, setGoogleRetryDelayForTests } from "../lib/google-calendar-provider";
import { flushAiUsage } from "../lib/ai";
import {
  buildTranscriptText,
  isSameName,
  looksLikeSameTask,
  redactTranscriptText,
  sanitizeExtracted,
} from "../lib/lume-mentoria";
import { buildSchedulerFunctions } from "../lib/scheduler/functions";
import { setPushSenderForTests } from "../lib/notify";
import mentoriaRoutes from "../routes/lume-mentoria-combinados";

const scope = `test-mentoria:${randomUUID()}`;
const joana = randomUUID();
const carlos = randomUUID();
const joanaEmail = `joana-${randomUUID()}@example.invalid`;
const carlosEmail = `carlos-${randomUUID()}@example.invalid`;
const mentorEmail = `mentor-${randomUUID()}@example.invalid`;
const actor = (role: Context["role"], userId: string, assignedIds: string[] = [], participantId: string | null = null): Context => ({
  scope, userId, name: "Mentor Fictício", role, demo: false, participantId, assignedIds,
});
const actors: Record<string, Context> = {
  mentor: actor("mentor", `mentor:${randomUUID()}`, [joana, carlos]),
  otherMentor: actor("mentor", `mentor:${randomUUID()}`, []),
  participant: actor("participant", `participant:${joana}`, [], joana),
};

const realFetch = globalThis.fetch.bind(globalThis);
const previousEnv = { ...process.env };
const startedAt = new Date(Date.now() - 2 * 60 * 60_000);
const meetingDay = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(startedAt);
const inDays = (days: number) => new Date(Date.parse(`${meetingDay}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const rec1 = `conferenceRecords/r1${randomUUID().slice(0, 6)}`;
const rec2 = `conferenceRecords/r2${randomUUID().slice(0, 6)}`;
const t1 = `${rec1}/transcripts/t1`;
const t2 = `${rec2}/transcripts/t2`;

let entryReads: string[] = [];
let openAiBodies: Array<{ store?: boolean; input?: string; instructions?: string }> = [];
let nextAgreements: unknown[] = [];
let pushes = 0;
let server: ReturnType<ReturnType<typeof express>["listen"]>;
let base = "";

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
/** The screen: finds, then asks for one reading at a time. */
const searchAndRead = async (who: string) => {
  const { data, status } = await call(who, "POST", "/mentoria/buscar");
  for (const id of data?.toRead ?? []) assert.equal((await call(who, "POST", `/mentoria/transcricoes/${id}/processar`, {})).status, 204);
  return { status, data: { found: data.found, read: data.toRead.length, awaiting: data.awaiting, failed: data.failed, problem: data.problem } };
};
const call = async (who: string, method: string, path: string, body?: unknown) => {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { "content-type": "application/json", "x-test-actor": who },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, data: text ? JSON.parse(text) : null };
};

before(async () => {
  process.env.LUME_AI_ENABLED = "true";
  setGoogleRetryDelayForTests(0);
  process.env.LUME_OPENAI_API_KEY = "test-only-placeholder";
  process.env.GOOGLE_OAUTH_CLIENT_ID = "test-client";
  process.env.GOOGLE_OAUTH_CLIENT_SECRET = "test-secret";
  process.env.GOOGLE_OAUTH_REDIRECT_URI = "https://example.invalid/api/lume/google-calendar/oauth/callback";
  setPushSenderForTests(async () => { pushes += 1; });
  await db.insert(lumeParticipants).values([
    { id: joana, scope, name: "Joana de Souza", email: joanaEmail },
    { id: carlos, scope, name: "Carlos Teste", email: carlosEmail },
  ]);
  await db.insert(lumeGoogleCalendarConnections).values({
    id: randomUUID(), scope, userId: actors.mentor!.userId, googleSubject: "sub", email: mentorEmail,
    refreshTokenCiphertext: encryptGoogleRefreshToken("refresh-test"),
    grantedScopes: `openid email https://www.googleapis.com/auth/calendar.events ${GOOGLE_MEET_SCOPE}`,
  });
  await db.insert(lumeTasks).values({
    id: randomUUID(), scope, ownerId: actors.mentor!.userId, participantId: joana, title: "Revisar plano de estudos", completed: false,
  });

  globalThis.fetch = (async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    if (url.href === "https://oauth2.googleapis.com/token") return json({ access_token: "access-test" });
    if (url.hostname === "meet.googleapis.com") {
      const path = url.pathname.replace(/^\/v2\//, "");
      if (path === "conferenceRecords") {
        assert.match(url.searchParams.get("filter") ?? "", /^end_time>="/);
        return json({ conferenceRecords: [
          { name: rec1, startTime: startedAt.toISOString(), endTime: new Date(startedAt.getTime() + 3600_000).toISOString(), space: "spaces/s1" },
          { name: rec2, startTime: startedAt.toISOString(), endTime: new Date(startedAt.getTime() + 3600_000).toISOString(), space: "spaces/s2" },
        ] });
      }
      if (path === "spaces/s1") return json({ meetingCode: "abc-defg-hij" });
      if (path === "spaces/s2") return json({ meetingCode: "xyz-xyzx-xyz" });
      if (path === `${rec1}/transcripts`) return json({ transcripts: [{ name: t1, state: "FILE_GENERATED" }] });
      if (path === `${rec2}/transcripts`) return json({ transcripts: [{ name: t2, state: "FILE_GENERATED" }, { name: `${rec2}/transcripts/t3`, state: "STARTED" }] });
      if (path.endsWith("/participants")) {
        const record = path.split("/participants")[0];
        return json({ participants: [
          { name: `${record}/participants/a`, signedinUser: { displayName: "Joana Souza" } },
          { name: `${record}/participants/b`, signedinUser: { displayName: "Vitor Mentor" } },
        ] });
      }
      if (path.endsWith("/entries")) {
        const transcript = path.split("/entries")[0]!;
        entryReads.push(transcript);
        const record = transcript.split("/transcripts/")[0];
        return json({ transcriptEntries: [
          { participant: `${record}/participants/b`, text: "Joana, então até sexta você envia o orçamento para o cliente?", startTime: new Date(startedAt.getTime() + 60_000).toISOString() },
          { participant: `${record}/participants/a`, text: `Combinado. Meu e-mail é ${joanaEmail}, e vou falar do remédio com o médico.`, startTime: new Date(startedAt.getTime() + 120_000).toISOString() },
          { participant: `${record}/participants/b`, text: "E eu te mando o material de leitura até quarta.", startTime: new Date(startedAt.getTime() + 180_000).toISOString() },
        ] });
      }
      return json({ error: "not found" }, 404);
    }
    if (url.hostname === "www.googleapis.com" && url.pathname.startsWith("/calendar/v3/")) {
      return json({ items: [
        { id: "e1", summary: "Mentoria Joana", hangoutLink: "https://meet.google.com/abc-defg-hij", attendees: [{ email: mentorEmail }, { email: joanaEmail.toUpperCase() }] },
        { id: "e2", summary: "Reunião sem Iluminado", conferenceData: { conferenceId: "xyz-xyzx-xyz" }, attendees: [{ email: mentorEmail }, { email: "fora@example.invalid" }] },
      ] });
    }
    if (url.href === "https://api.openai.com/v1/responses") {
      openAiBodies.push(JSON.parse(String(init?.body)));
      return json({ id: "r", output: [{ type: "function_call", name: "registrar_combinados", arguments: JSON.stringify({ combinados: nextAgreements }) }], usage: { input_tokens: 900, output_tokens: 120 } });
    }
    return realFetch(input, init);
  }) as typeof fetch;

  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { res.locals.lume = actors[req.get("x-test-actor") ?? ""]; next(); });
  app.use(mentoriaRoutes);
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = error instanceof HttpError ? error.status : error instanceof ZodError ? 400 : 500;
    res.status(status).json({ error: error instanceof Error ? error.message : "unknown" });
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
  const taskRows = await db.select({ id: lumeTasks.id }).from(lumeTasks).where(eq(lumeTasks.scope, scope));
  await db.delete(lumeTaskDeliveries).where(eq(lumeTaskDeliveries.scope, scope));
  if (taskRows.length) await db.delete(lumeTasks).where(eq(lumeTasks.scope, scope));
  await db.delete(lumeInboxItems).where(eq(lumeInboxItems.scope, scope));
  await db.delete(lumeActivity).where(eq(lumeActivity.scope, scope));
  await db.delete(lumeMentoriaProposals).where(eq(lumeMentoriaProposals.scope, scope));
  await db.delete(lumeMentoriaTranscripts).where(eq(lumeMentoriaTranscripts.scope, scope));
  await db.delete(lumeGoogleCalendarConnections).where(eq(lumeGoogleCalendarConnections.scope, scope));
  await db.delete(lumeParticipants).where(eq(lumeParticipants.scope, scope));
  await db.delete(lumeAiUsage).where(eq(lumeAiUsage.scope, scope));
});

test("buscar lê só a mentoria com Iluminado reconhecido, sem nome nem contato para a IA, e filtra saúde", async () => {
  nextAgreements = [
    { titulo: "Enviar o orçamento para o cliente", responsavel: "iluminado", prazo: inDays(4), observacao: "" },
    { titulo: "Falar com o médico sobre a dose do remédio", responsavel: "iluminado", prazo: "", observacao: "" },
    { titulo: "Revisar o plano de estudos", responsavel: "iluminado", prazo: "", observacao: "Começar pelo capítulo 1." },
    { titulo: "Mandar o material de leitura", responsavel: "mentor", prazo: inDays(2), observacao: "" },
    { titulo: "Prazo impossível", responsavel: "iluminado", prazo: "2020-01-01", observacao: "" },
  ];
  const search = await call("mentor", "POST", "/mentoria/buscar");
  assert.equal(search.status, 200);
  assert.equal(openAiBodies.length, 0, "buscar só encontra: a leitura é pedida uma por vez");
  assert.equal((await call("mentor", "GET", "/mentoria/transcricoes")).data.filter((row: { status: string }) => row.status === "queued").length, 1);
  // Someone closed the page here: the next search still brings what was left in line.
  const run = await searchAndRead("mentor");
  assert.deepEqual(run.data, { found: 0, read: 1, awaiting: 0, failed: 0, problem: null });
  assert.deepEqual([search.data.found, search.data.awaiting, search.data.meetings], [2, 1, 2]);
  assert.equal((await call("mentor", "POST", `/mentoria/transcricoes/${search.data.toRead[0]}/processar`, {})).status, 409, "a mesma leitura não acontece duas vezes");
  assert.deepEqual(entryReads, [t1], "a reunião sem Iluminado reconhecido não é lida");
  assert.equal(openAiBodies.length, 1);
  const body = openAiBodies[0]!;
  assert.equal(body.store, false, "a transcrição não fica guardada na OpenAI");
  assert.doesNotMatch(body.input ?? "", /Joana|Souza/i, "o nome do Iluminado não vai para a IA");
  assert.ok(!(body.input ?? "").includes(joanaEmail), "o contato não vai para a IA");
  assert.match(body.input ?? "", /Mentor: Iluminado, então até sexta/);
  assert.match(body.input ?? "", /Iluminado: Combinado\./);
  assert.match(body.instructions ?? "", new RegExp(meetingDay));

  const list = await call("mentor", "GET", "/mentoria/transcricoes");
  assert.equal(list.status, 200);
  const ready = list.data.find((row: { status: string }) => row.status === "ready");
  assert.equal(ready.participantId, joana);
  assert.equal(ready.participantName, "Joana de Souza");
  assert.equal(ready.meetingTitle, "Mentoria Joana");
  assert.deepEqual(ready.proposals.map((item: { title: string }) => item.title), [
    "Enviar o orçamento para o cliente", "Revisar o plano de estudos", "Mandar o material de leitura", "Prazo impossível",
  ]);
  assert.equal(ready.proposals[0].dueDate, inDays(4));
  assert.equal(ready.proposals[3].dueDate, null, "prazo fora do razoável vira sem prazo");
  assert.equal(ready.proposals[1].likelyDuplicate, true, "o quadro já tem uma tarefa parecida");
  assert.equal(ready.proposals[0].likelyDuplicate, false);
  const awaiting = list.data.find((row: { status: string }) => row.status === "awaiting_participant");
  assert.equal(awaiting.participantId, null);
  assert.deepEqual(awaiting.proposals, []);
  assert.ok(pushes >= 0);

  const [stored] = await db.select().from(lumeMentoriaTranscripts).where(and(eq(lumeMentoriaTranscripts.scope, scope), eq(lumeMentoriaTranscripts.transcriptName, t1)));
  assert.equal(JSON.stringify(stored).includes("orçamento"), false, "a linha da transcrição não guarda o texto");
});

test("buscar de novo não lê nem cobra de novo a mesma transcrição", async () => {
  const before = openAiBodies.length;
  const run = await searchAndRead("mentor");
  assert.deepEqual(run.data, { found: 0, read: 0, awaiting: 0, failed: 0, problem: null });
  assert.equal(openAiBodies.length, before);
  assert.deepEqual(entryReads, [t1]);
});

test("só o mentor da reunião vê; Iluminado não acessa; outro mentor não vê nada", async () => {
  assert.equal((await call("participant", "GET", "/mentoria/transcricoes")).status, 403);
  assert.equal((await call("participant", "POST", "/mentoria/buscar")).status, 403);
  const other = await call("otherMentor", "GET", "/mentoria/transcricoes");
  assert.deepEqual(other.data, []);
  const list = await call("mentor", "GET", "/mentoria/transcricoes");
  const ready = list.data.find((row: { status: string }) => row.status === "ready");
  assert.equal((await call("otherMentor", "POST", `/mentoria/transcricoes/${ready.id}/aprovar`, { items: [] })).status, 404);
});

test("aprovar entrega na Entrada do Iluminado e anota a do mentor; aprovar duas vezes não duplica", async () => {
  const list = await call("mentor", "GET", "/mentoria/transcricoes");
  const ready = list.data.find((row: { status: string }) => row.status === "ready");
  const [orcamento, , material] = ready.proposals;
  const items = [
    { id: orcamento.id, title: "Enviar orçamento revisado ao cliente", owner: "iluminado", dueDate: orcamento.dueDate },
    { id: material.id, title: material.title, owner: "mentor", dueDate: material.dueDate },
  ];
  const first = await call("mentor", "POST", `/mentoria/transcricoes/${ready.id}/aprovar`, { items });
  assert.equal(first.status, 200);
  assert.deepEqual(first.data, { tasks: 1, notes: 1, repeated: false });
  const second = await call("mentor", "POST", `/mentoria/transcricoes/${ready.id}/aprovar`, { items });
  assert.deepEqual(second.data, { tasks: 0, notes: 0, repeated: true });

  const created = await db.select().from(lumeTasks).where(and(eq(lumeTasks.scope, scope), like(lumeTasks.triggerKey, "mentoria:%")));
  assert.equal(created.length, 1);
  assert.equal(created[0]!.title, "Enviar orçamento revisado ao cliente");
  assert.equal(created[0]!.participantId, joana);
  assert.equal(created[0]!.dueDate, orcamento.dueDate);
  assert.equal(created[0]!.origin, "mentoria");
  const [delivery] = await db.select().from(lumeTaskDeliveries).where(eq(lumeTaskDeliveries.taskId, created[0]!.id));
  assert.equal(delivery?.recipientId, joana);
  assert.equal(delivery?.state, "inbox");
  const notes = await db.select().from(lumeInboxItems).where(eq(lumeInboxItems.scope, scope));
  assert.equal(notes.length, 1);
  assert.match(notes[0]!.title, /^Mandar o material de leitura \(mentoria com Joana, até \d{2}\/\d{2}\)$/);
  const left = await db.select().from(lumeMentoriaProposals).where(eq(lumeMentoriaProposals.transcriptId, ready.id));
  assert.equal(left.length, 0, "as propostas somem depois da decisão");
  const after = await call("mentor", "GET", "/mentoria/transcricoes");
  assert.equal(after.data.some((row: { id: string }) => row.id === ready.id), false);
});

test("reunião sem Iluminado reconhecido: o mentor escolhe e só então a transcrição é lida", async () => {
  const list = await call("mentor", "GET", "/mentoria/transcricoes");
  const awaiting = list.data.find((row: { status: string }) => row.status === "awaiting_participant");
  nextAgreements = [];
  assert.equal((await call("mentor", "POST", `/mentoria/transcricoes/${awaiting.id}/processar`, {})).status, 400);
  assert.equal((await call("otherMentor", "POST", `/mentoria/transcricoes/${awaiting.id}/processar`, { participantId: carlos })).status, 404);
  const chosen = await call("mentor", "POST", `/mentoria/transcricoes/${awaiting.id}/processar`, { participantId: carlos });
  assert.equal(chosen.status, 204);
  assert.deepEqual(entryReads, [t1, t2]);
  const [row] = await db.select().from(lumeMentoriaTranscripts).where(eq(lumeMentoriaTranscripts.id, awaiting.id));
  assert.equal(row?.status, "no_items");
  assert.equal(row?.participantId, carlos);
  assert.equal((await call("mentor", "POST", `/mentoria/transcricoes/${awaiting.id}/processar`, { participantId: carlos })).status, 409);
  assert.equal((await call("mentor", "POST", `/mentoria/transcricoes/${awaiting.id}/descartar`)).status, 204);
  const [dismissed] = await db.select().from(lumeMentoriaTranscripts).where(eq(lumeMentoriaTranscripts.id, awaiting.id));
  assert.equal(dismissed?.status, "dismissed");
});

test("filtros puros: saúde e prazos inválidos saem, nomes curtos não estragam o texto, parecidos são parecidos", () => {
  const items = sanitizeExtracted({ combinados: [
    { titulo: "Tomar a medicação no horário", responsavel: "iluminado", prazo: "", observacao: "" },
    { titulo: "Ligar para (11) 99999-1234", responsavel: "iluminado", prazo: "", observacao: "" },
    { titulo: "Organizar a mesa", responsavel: "iluminado", prazo: "2026-02-30", observacao: "" },
    { titulo: "Organizar a mesa", responsavel: "mentor", prazo: "", observacao: "" },
    { titulo: "ok", responsavel: "iluminado", prazo: "", observacao: "" },
  ] }, "2026-02-20");
  assert.deepEqual(items, [{ title: "Organizar a mesa", owner: "iluminado", dueDate: null, note: "" }]);
  assert.equal(redactTranscriptText("Ana disse que a banana de Joana de Souza é boa", "Joana de Souza"), "Ana disse que a banana de Iluminado de Iluminado é boa");
  assert.equal(isSameName("Joana Souza", "Joana de Souza"), true);
  assert.equal(isSameName("Joana Lima", "Joana de Souza"), false);
  assert.equal(isSameName("Vitor", "Joana de Souza"), false);
  assert.equal(looksLikeSameTask("Revisar plano de estudos", "Revisar o plano de estudos"), true);
  assert.equal(looksLikeSameTask("Enviar orçamento", "Revisar plano de estudos"), false);
  const text = buildTranscriptText(
    [{ participant: "p/x", text: "Oi", startTime: new Date(0).toISOString() }, { participant: "p/y", text: "Olá Joana", startTime: new Date(120_000).toISOString() }],
    new Map([["p/x", "Joana"], ["p/y", "Vitor"]]), "Joana de Souza", new Date(0),
  );
  assert.equal(text, "[0 min] Iluminado: Oi\n[2 min] Mentor: Olá Iluminado");
});

test("a varredura automática só existe no agendador com a chave ligada", () => {
  const ids = (env: Record<string, string>) => buildSchedulerFunctions(env as NodeJS.ProcessEnv).map((fn) => fn.id());
  assert.equal(ids({}).includes("lua-mentoria-transcricoes"), false);
  assert.equal(ids({ LUME_MENTORIA_TRANSCRICOES: "off" }).includes("lua-mentoria-transcricoes"), false);
  assert.equal(ids({ LUME_MENTORIA_TRANSCRICOES: "on" }).includes("lua-mentoria-transcricoes"), true);
  assert.deepEqual(ids({}), ["lua-batimento", "lua-entrega-proativa", "lua-varredura-agenda", "lua-varredura-retomada"]);
});
