import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type { AddressInfo } from "node:net";
import express from "express";
import WebSocket from "ws";
import { and, eq } from "drizzle-orm";
import { clerkClient } from "@clerk/express";
import {
  db,
  pool,
  lumeAiUsage,
  lumeAssignments,
  lumeBetaLuaUsage,
  lumeLuaMemories,
  lumeCareIncidents,
  lumeConsents,
  lumeEnrollments,
  lumeNotifications,
  lumeParticipants,
  lumeUsers,
  lumeVoiceActiveCalls,
  lumeVoiceCallMetrics,
  lumeVoiceEligibility,
} from "@workspace/db";
import { ZodError } from "zod";
import type { Context } from "../lib/lume-context";
import { HttpError } from "../lib/lume-context";
import { businessDate } from "../lib/lume-catalog";
import { betaParticipantHash } from "../lib/lume-beta-metrics";
import { aiActorHash, flushAiUsage, saoPauloToday } from "../lib/ai";
import { luaVoiceDailyLimitMinutes } from "../lib/lume-voice-runtime";
import { luaVoiceSocketGateway } from "../lib/lume-voice-socket";
import type { RealtimeEvent, VoiceSideband } from "../lib/lume-voice-provider";
import voiceRoutes, { setLuaVoiceConnectionFactoryForTests } from "../routes/lume-voice";

const FAKE_SECRET_KEY = "sk-test-voice-never-leak-987654321";
const scope = `test-voice:${randomUUID()}`;
const demoScope = `test-voice-demo:${randomUUID()}`;
const participantId = randomUUID();
const otherParticipantId = randomUUID();
const nonJourneyParticipantId = randomUUID();
const demoParticipantId = randomUUID();
const extraParticipantIds = Array.from({ length: 10 }, () => randomUUID());
const mentorId = `mentor:${randomUUID()}`;
const adminId = `admin:${randomUUID()}`;
const operationalId = `operational:${randomUUID()}`;
const today = businessDate();

const actor = (role: Context["role"], participant: string | null, id: string, assignedIds: string[] = []): Context => ({
  scope, userId: id, name: `Conta de teste ${role}`, role, demo: false, participantId: participant, assignedIds,
});

const actors: Record<string, Context> = {
  participant: actor("participant", participantId, `participant:${participantId}`),
  otherParticipant: actor("participant", otherParticipantId, `participant:${otherParticipantId}`),
  nonJourney: actor("participant", nonJourneyParticipantId, `participant:${nonJourneyParticipantId}`),
  mentor: actor("mentor", null, mentorId, [participantId]),
  admin: actor("admin", null, adminId),
  operational: actor("operational", null, operationalId),
  demoParticipant: {
    ...actor("participant", demoParticipantId, `demo:${demoParticipantId}`),
    scope: demoScope,
    demo: true,
  },
};

type MockSideband = VoiceSideband & {
  sent: RealtimeEvent[];
  closed: boolean;
  emit: (event: RealtimeEvent) => void;
};

let lastSideband: MockSideband | null = null;
let lastSessionConfig: Record<string, unknown> | null = null;
let classifierRisk = false;
let classifierDown = false;
let webSearches = 0;
let summaryReply = { summary: "Combinamos começar lavando uma peça de louça por dois minutos.", suggestOrganizeDay: true };

function createMockSideband(): MockSideband {
  const messageListeners = new Set<(event: RealtimeEvent) => void>();
  const closeListeners = new Set<() => void>();
  const mock: MockSideband = {
    sent: [],
    closed: false,
    send(event) {
      if (mock.closed) throw new Error("closed");
      mock.sent.push(event);
    },
    onMessage(listener) {
      messageListeners.add(listener);
      return () => messageListeners.delete(listener);
    },
    onClose(listener) {
      closeListeners.add(listener);
      return () => closeListeners.delete(listener);
    },
    close() {
      if (mock.closed) return;
      mock.closed = true;
      for (const listener of closeListeners) listener();
    },
    emit(event) {
      for (const listener of messageListeners) listener(event);
    },
  };
  return mock;
}

let server: ReturnType<ReturnType<typeof express>["listen"]>;
let base = "";
let wsBase = "";
const realFetch = globalThis.fetch.bind(globalThis);
const usersApi = clerkClient.users as unknown as { getUserList: (...args: any[]) => Promise<any> };
const originalGetUserList = usersApi.getUserList;

const request = async (which: string, path: string, method = "GET", body?: unknown) => {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { "content-type": "application/json", "x-test-actor": which },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  assert.equal(text.includes(FAKE_SECRET_KEY), false, "API key must never appear in HTTP responses");
  return { status: response.status, data: text ? JSON.parse(text) as any : null };
};

before(async () => {
  const allScopeParticipants = [
    { id: participantId, name: "Participante Voz Um" },
    { id: otherParticipantId, name: "Participante Voz Dois" },
    { id: nonJourneyParticipantId, name: "Participante Sem Jornada" },
    ...extraParticipantIds.map((id, i) => ({ id, name: `Participante Extra ${i + 1}` })),
  ];
  await db.insert(lumeParticipants).values(allScopeParticipants.map((p) => ({
    id: p.id,
    scope,
    ownerId: `owner:${p.id}`,
    name: p.name,
    email: `${p.id}@example.invalid`,
    pointB: "Construir rotina sustentável sem sobrecarga",
  })));
  await db.insert(lumeConsents).values([
    { id: randomUUID(), scope, userId: actors.participant!.userId, participantId, termVersion: "beta-2027-01b", acceptedAt: new Date() },
  ]);
  await db.insert(lumeParticipants).values({
    id: demoParticipantId,
    scope: demoScope,
    ownerId: `owner:${demoParticipantId}`,
    name: "Demo Voz",
    email: `${demoParticipantId}@example.invalid`,
  });
  const journeyIds = [participantId, otherParticipantId, ...extraParticipantIds];
  await db.insert(lumeEnrollments).values(journeyIds.map((id) => ({
    id: randomUUID(),
    scope,
    participantId: id,
    productId: "jornada",
    productName: "Jornada de Ascensão",
    productVersion: 1,
    snapshot: {},
    mode: "initial" as const,
    ecosystemStart: today,
    ecosystemEnd: today,
    programStart: null,
    programEnd: null,
    sessionsTotal: 0,
    extraOnboarding: false,
    contractReference: "fixture-voice",
    reason: "test",
    requestId: randomUUID(),
    authorId: adminId,
  })));
  await db.insert(lumeUsers).values([
    { id: mentorId, name: "Mentor Voz", email: `${mentorId}@example.invalid` },
    { id: operationalId, name: "Operação Voz", email: `${operationalId}@example.invalid` },
  ]);
  await db.insert(lumeAssignments).values({
    id: randomUUID(),
    scope,
    userId: mentorId,
    participantId,
    kind: "mentor",
  });

  usersApi.getUserList = async () => ({
    data: [
      { id: adminId, publicMetadata: { role: "admin" }, banned: false, locked: false },
      { id: operationalId, publicMetadata: { role: "operational" }, banned: false, locked: false },
    ],
    totalCount: 2,
  });

  setLuaVoiceConnectionFactoryForTests(async (input) => {
    lastSessionConfig = input.session;
    lastSideband = createMockSideband();
    return lastSideband;
  });

  globalThis.fetch = (async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.startsWith("https://backend.composio.dev/")) {
      webSearches++;
      return new Response(JSON.stringify({ successful: true, error: null, data: { results: [{ url: "https://exemplo.com/jogo", title: "Placar", excerpts: ["Time A 0 x 3 Time B"] }] } }), { status: 200 });
    }
    if (url === "https://api.openai.com/v1/responses") {
      const body = typeof init?.body === "string" ? JSON.parse(init.body) as { tools?: Array<{ name?: string }> } : {};
      const toolName = body.tools?.[0]?.name ?? "";
      if (toolName === "responder_pesquisa") {
        return new Response(JSON.stringify({
          output: [{ type: "function_call", name: toolName, arguments: JSON.stringify({ encontrou: true, resposta: "O Corinthians ganhou de 3 a 0.", paginas: [1] }) }],
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (toolName === "classify_care_risk") {
        if (classifierDown) return new Response("{}", { status: 500 });
        return new Response(JSON.stringify({
          output: [{ type: "function_call", name: toolName, arguments: JSON.stringify({ risk: classifierRisk }) }],
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (toolName === "summarize_voice_call") {
        return new Response(JSON.stringify({
          output: [{ type: "function_call", name: toolName, arguments: JSON.stringify(summaryReply) }],
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
    }
    return realFetch(input, init);
  }) as typeof fetch;

  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    res.locals.lume = actors[req.get("x-test-actor") ?? "mentor"];
    next();
  });
  app.use("/api/lume", voiceRoutes);
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = error instanceof HttpError ? error.status
      : error instanceof ZodError ? 400
        : (error as { code?: string })?.code === "23505" ? 409 : 500;
    res.status(status).json({ error: error instanceof Error ? error.message : "unknown" });
  });
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  luaVoiceSocketGateway.attach(server);
  const port = (server.address() as AddressInfo).port;
  base = `http://127.0.0.1:${port}/api/lume`;
  wsBase = `ws://127.0.0.1:${port}/api/lume`;
});

after(async () => {
  setLuaVoiceConnectionFactoryForTests(null);
  globalThis.fetch = realFetch;
  usersApi.getUserList = originalGetUserList;
  delete process.env.LUME_VOICE_ENABLED;
  delete process.env.LUME_AI_ENABLED;
  delete process.env.LUME_OPENAI_API_KEY;
  delete process.env.LUME_VOICE_DAILY_LIMIT_MINUTES;
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  await flushAiUsage();
  await db.delete(lumeAiUsage).where(eq(lumeAiUsage.scope, scope));
  await db.delete(lumeNotifications).where(eq(lumeNotifications.scope, scope));
  await db.delete(lumeCareIncidents).where(eq(lumeCareIncidents.scope, scope));
  await db.delete(lumeVoiceCallMetrics).where(eq(lumeVoiceCallMetrics.scope, scope));
  await db.delete(lumeVoiceActiveCalls).where(eq(lumeVoiceActiveCalls.scope, scope));
  await db.delete(lumeVoiceEligibility).where(eq(lumeVoiceEligibility.scope, scope));
  await db.delete(lumeConsents).where(eq(lumeConsents.scope, scope));
  await db.delete(lumeAssignments).where(eq(lumeAssignments.scope, scope));
  await db.delete(lumeEnrollments).where(eq(lumeEnrollments.scope, scope));
  await db.delete(lumeParticipants).where(eq(lumeParticipants.scope, scope));
  await db.delete(lumeParticipants).where(eq(lumeParticipants.scope, demoScope));
  await db.delete(lumeUsers).where(eq(lumeUsers.id, mentorId));
  await db.delete(lumeUsers).where(eq(lumeUsers.id, operationalId));
  await pool.end();
});

test("interruptor LUME_VOICE_ENABLED desligado esconde tudo e bloqueia ligações", async () => {
  delete process.env.LUME_VOICE_ENABLED;
  process.env.LUME_AI_ENABLED = "true";
  process.env.LUME_OPENAI_API_KEY = FAKE_SECRET_KEY;

  const status = await request("participant", "/lua/voice/status");
  assert.equal(status.status, 200);
  assert.equal(status.data.available, false);
  assert.equal(status.data.remainingSeconds, 0);

  const start = await request("participant", "/lua/voice/calls", "POST");
  assert.equal(start.status, 503);
});

test("elegibilidade é exclusiva de administração e operação, respeita limite de 10 e isola perfis", async () => {
  process.env.LUME_VOICE_ENABLED = "true";
  process.env.LUME_AI_ENABLED = "true";
  process.env.LUME_OPENAI_API_KEY = FAKE_SECRET_KEY;
  process.env.LUME_VOICE_DAILY_LIMIT_MINUTES = "15";

  assert.equal((await request("mentor", "/lua/voice/eligibility")).status, 403);
  assert.equal((await request("participant", "/lua/voice/eligibility")).status, 403);
  assert.equal((await request("mentor", `/lua/voice/eligibility/${participantId}`, "PATCH", { eligible: true })).status, 403);

  const list = await request("operational", "/lua/voice/eligibility");
  assert.equal(list.status, 200);
  assert.equal(list.data.enabled, true);
  assert.equal(list.data.maxEligible, 10);
  assert.ok(list.data.participants.some((person: { participantId: string }) => person.participantId === nonJourneyParticipantId),
    "qualquer Iluminado com conta aparece na lista, com ou sem matrícula");

  // Enable 10 participants via admin/operational
  for (const id of extraParticipantIds) {
    const res = await request("admin", `/lua/voice/eligibility/${id}`, "PATCH", { eligible: true });
    assert.equal(res.status, 200);
    assert.equal(res.data.eligible, true);
  }
  // 11th must fail with 409
  const overflow = await request("operational", `/lua/voice/eligibility/${participantId}`, "PATCH", { eligible: true });
  assert.equal(overflow.status, 409);

  // Free one slot and enable participantId
  assert.equal((await request("admin", `/lua/voice/eligibility/${extraParticipantIds[0]}`, "PATCH", { eligible: false })).status, 200);
  const enabled = await request("operational", `/lua/voice/eligibility/${participantId}`, "PATCH", { eligible: true });
  assert.equal(enabled.status, 200);
  assert.equal(enabled.data.eligible, true);

  // Non-eligible, non-journey, demo, mentor all see available: false
  assert.equal((await request("otherParticipant", "/lua/voice/status")).data.available, false);
  assert.equal((await request("nonJourney", "/lua/voice/status")).data.available, false);
  assert.equal((await request("demoParticipant", "/lua/voice/status")).data.available, false);
  assert.equal((await request("mentor", "/lua/voice/status")).data.available, false);
  assert.equal((await request("otherParticipant", "/lua/voice/calls", "POST")).status, 403);
});

test("consentimento único, ticket temporário de uso único, resposta segura e exclusão da transcrição após resumo", async () => {
  process.env.LUME_VOICE_ENABLED = "true";
  process.env.LUME_AI_ENABLED = "true";
  process.env.LUME_OPENAI_API_KEY = FAKE_SECRET_KEY;
  classifierRisk = false;

  // Before consent, starting call is 403
  assert.equal((await request("participant", "/lua/voice/calls", "POST")).status, 403);

  const consent = await request("participant", "/lua/voice/consent", "POST", { accepted: true });
  assert.equal(consent.status, 200);
  assert.equal(consent.data.consentAccepted, true);
  assert.equal(consent.data.available, true);

  const started = await request("participant", "/lua/voice/calls", "POST", {
    history: [
      { role: "user", content: "Hoje quero terminar o relatório da escola." },
      { role: "assistant", content: "Boa. Qual é o primeiro pedacinho dele?" },
    ],
  });
  assert.equal(started.status, 201);
  assert.ok(started.data.callId);
  const voiceInstructionsSent = String((lastSessionConfig as any)?.instructions ?? "");
  assert.match(voiceInstructionsSent, /A pessoa se chama Participante\./, "na voz, só o primeiro nome vai para a IA");
  assert.doesNotMatch(voiceInstructionsSent, /Participante Voz Um/, "o nome completo nunca vai para a IA");
  assert.match(voiceInstructionsSent, /relatório da escola/, "a ligação continua a conversa do chat");
  assert.match(voiceInstructionsSent, /sobreAPessoa: \{/);
  assert.match(voiceInstructionsSent, /hojeEPendencias: \{/);
  assert.equal(started.data.allowedSeconds, 600, "ligação única limitada a 10 minutos mesmo com 15 min diários");
  assert.equal((lastSessionConfig as any)?.audio?.input?.turn_detection, null);
  assert.equal((lastSessionConfig as any)?.tracing, null);
  assert.equal((lastSessionConfig as any)?.tool_choice, "auto");
  assert.ok((lastSessionConfig as any)?.tools?.some((tool: any) => tool.name === "buscar_tarefas"));
  assert.ok((lastSessionConfig as any)?.tools?.some((tool: any) => tool.name === "criar_compromisso"));
  assert.ok((lastSessionConfig as any)?.tools?.every((tool: any) => !("strict" in tool)), "Realtime recusa o campo strict");

  // Another participant cannot request ticket or end someone else's call
  assert.equal((await request("otherParticipant", `/lua/voice/calls/${started.data.callId}/socket-ticket`, "POST")).status, 403);
  assert.equal((await request("otherParticipant", `/lua/voice/calls/${started.data.callId}/end`, "POST")).status, 403);

  const ticketRes = await request("participant", `/lua/voice/calls/${started.data.callId}/socket-ticket`, "POST");
  assert.equal(ticketRes.status, 201);
  assert.ok(ticketRes.data.ticket.length >= 40);

  // Wrong origin rejected
  await assert.rejects(() => new Promise<void>((resolve, reject) => {
    const badOrigin = new WebSocket(`${wsBase}/lua/voice/calls/${started.data.callId}/stream`, ["lume-voice", ticketRes.data.ticket], {
      origin: "https://evil.example",
    });
    badOrigin.once("open", () => { badOrigin.close(); resolve(); });
    badOrigin.once("error", reject);
  }));

  // Connect with valid one-time ticket
  const events: any[] = [];
  const ws = new WebSocket(`${wsBase}/lua/voice/calls/${started.data.callId}/stream`, ["lume-voice", ticketRes.data.ticket]);
  await new Promise<void>((resolve, reject) => {
    ws.once("open", resolve);
    ws.once("error", reject);
  });
  ws.on("message", (raw) => {
    const text = raw.toString();
    assert.equal(text.includes(FAKE_SECRET_KEY), false, "API key must never leak on WebSocket");
    events.push(JSON.parse(text));
  });

  // Ticket cannot be reused
  await assert.rejects(() => new Promise<void>((resolve, reject) => {
    const replay = new WebSocket(`${wsBase}/lua/voice/calls/${started.data.callId}/stream`, ["lume-voice", ticketRes.data.ticket]);
    replay.once("open", () => { replay.close(); resolve(); });
    replay.once("error", reject);
  }));

  // Send safe audio + commit, then simulate OpenAI transcription completed
  ws.send(JSON.stringify({ type: "audio", audio: Buffer.alloc(64).toString("base64") }));
  ws.send(JSON.stringify({ type: "commit" }));
  await new Promise((r) => setTimeout(r, 40));
  assert.ok(lastSideband!.sent.some((e) => e.type === "input_audio_buffer.append"));
  assert.ok(lastSideband!.sent.some((e) => e.type === "input_audio_buffer.commit"));

  const spokenText = "Estou travado para começar a lavar a louça hoje";
  lastSideband!.emit({ type: "conversation.item.input_audio_transcription.completed", item_id: "i1", transcript: spokenText });
  await new Promise((r) => setTimeout(r, 60));
  assert.ok(lastSideband!.sent.some((e) => e.type === "response.create"), "fala segura libera response.create pelo servidor");
  lastSideband!.emit({
    type: "response.function_call_arguments.done",
    call_id: "voice-read-tool-call",
    name: "ver_piso_e_semana",
    arguments: "{}",
  });
  lastSideband!.emit({
    type: "response.function_call_arguments.done",
    call_id: "voice-agenda-tool-call",
    name: "ver_agenda",
    arguments: JSON.stringify({ dataInicial: today, dataFinal: today }),
  });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(lastSideband!.sent.some((event) =>
    event.type === "conversation.item.create" &&
    (event.item as { type?: string } | undefined)?.type === "function_call_output",
  ), false, "as chamadas ficam em lote até response.done");
  lastSideband!.emit({
    type: "response.done",
    response: { status: "completed", output: [{ type: "function_call" }, { type: "function_call" }] },
  });
  await new Promise((r) => setTimeout(r, 80));
  const toolOutputs = lastSideband!.sent.filter((event) =>
    event.type === "conversation.item.create" &&
    (event.item as { type?: string } | undefined)?.type === "function_call_output",
  );
  assert.deepEqual(toolOutputs.map((event) => (event.item as { call_id: string }).call_id), [
    "voice-read-tool-call",
    "voice-agenda-tool-call",
  ], "outputs simultâneos preservam a ordem original");
  assert.match(String((toolOutputs[0]!.item as { output: string }).output), /piso/);

  // Transcrição, ferramenta e primeira fala ficam correlacionadas no painel do beta.
  lastSideband!.emit({ type: "response.output_audio.delta", delta: Buffer.alloc(32).toString("base64") });
  lastSideband!.emit({ type: "response.done", response: { status: "completed", output: [] } });
  await new Promise((r) => setTimeout(r, 60));
  const latencyRows = await db.select().from(lumeBetaLuaUsage).where(and(
    eq(lumeBetaLuaUsage.scope, scope),
  ));
  const voiceStages = latencyRows.filter((row) => [
    "voice_first_speech",
    "voice_first_audio",
    "voice_transcription",
    "voice_tool_ver_piso_e_semana",
    "voice_tool_ver_agenda",
    "voice_turn_total",
  ].includes(row.metricName ?? ""));
  assert.deepEqual(new Set(voiceStages.map((row) => row.metricName)), new Set([
    "voice_first_speech",
    "voice_first_audio",
    "voice_transcription",
    "voice_tool_ver_piso_e_semana",
    "voice_tool_ver_agenda",
    "voice_turn_total",
  ]), "tempos de transcrição, ferramenta, primeiro áudio e turno são registrados");
  assert.ok(voiceStages.every((row) => (row.durationMs ?? -1) >= 0));

  // The minutes heard are billed apart from the voice: what OpenAI reports, or else the audio that was sent.
  for (let chunk = 0; chunk < 12; chunk++) ws.send(JSON.stringify({ type: "audio", audio: Buffer.alloc(12_000).toString("base64") }));
  ws.send(JSON.stringify({ type: "commit" }));
  await new Promise((r) => setTimeout(r, 60));
  lastSideband!.emit({ type: "conversation.item.input_audio_transcription.completed", item_id: "i2", transcript: "Vou começar pela pia" });
  lastSideband!.emit({ type: "conversation.item.input_audio_transcription.completed", item_id: "i3", transcript: "Certo", usage: { type: "duration", seconds: 7 } });
  await new Promise((r) => setTimeout(r, 60));
  await flushAiUsage();
  const heard = (await db.select().from(lumeAiUsage).where(eq(lumeAiUsage.scope, scope))).filter((row) => row.purpose === "voz_escuta");
  assert.deepEqual(heard.map((row) => row.audioSeconds).sort(), [0, 3, 7]);
  assert.equal(JSON.stringify(heard).includes("pia"), false, "só os segundos são guardados");

  // End call and verify summary + transcript cleared
  const ended = await request("participant", `/lua/voice/calls/${started.data.callId}/end`, "POST");
  assert.equal(ended.status, 200);
  assert.equal(ended.data.summary, summaryReply.summary);
  assert.equal(ended.data.suggestOrganizeDay, true);
  assert.equal(luaVoiceSocketGateway.runtime.getCall(started.data.callId), undefined, "memória da ligação limpa ao encerrar");

  const activeRows = await db.select().from(lumeVoiceActiveCalls).where(eq(lumeVoiceActiveCalls.id, started.data.callId));
  assert.equal(activeRows.length, 0);
  const metricRows = await db.select().from(lumeVoiceCallMetrics).where(eq(lumeVoiceCallMetrics.id, started.data.callId));
  assert.equal(metricRows.length, 1);
  assert.equal(metricRows[0]!.alertTriggered, false);
  assert.equal(JSON.stringify(metricRows[0]).includes(spokenText), false, "nenhuma transcrição é persistida");
});

test("protocolo de cuidado detecta risco na transcrição do servidor, bloqueia resposta e cria alerta sem duplicação", async () => {
  process.env.LUME_VOICE_ENABLED = "true";
  process.env.LUME_AI_ENABLED = "true";
  process.env.LUME_OPENAI_API_KEY = FAKE_SECRET_KEY;

  const started = await request("participant", "/lua/voice/calls", "POST");
  assert.equal(started.status, 201);
  const ticketRes = await request("participant", `/lua/voice/calls/${started.data.callId}/socket-ticket`, "POST");
  const ws = new WebSocket(`${wsBase}/lua/voice/calls/${started.data.callId}/stream`, ["lume-voice", ticketRes.data.ticket]);
  const received: any[] = [];
  await new Promise<void>((resolve, reject) => {
    ws.once("open", resolve);
    ws.once("error", reject);
  });
  ws.on("message", (raw) => received.push(JSON.parse(raw.toString())));

  // Trigger risk via Portuguese expression list
  lastSideband!.emit({
    type: "conversation.item.input_audio_transcription.completed",
    item_id: "risk-1",
    transcript: "Não quero mais viver, estou pensando em me matar",
  });
  await new Promise((r) => setTimeout(r, 120));

  const isCareOnlyResponse = (e: any) => e.type === "response.create" &&
    e.response?.tool_choice === "none" && Array.isArray(e.response?.tools) && e.response.tools.length === 0 &&
    /188/.test(String(e.response?.instructions ?? ""));
  assert.equal(lastSideband!.sent.some((e: any) => e.type === "response.create" && !isCareOnlyResponse(e)), false,
    "com risco, nunca pede uma resposta normal; só a fala de acolhimento, sem ferramentas");
  assert.ok(lastSideband!.sent.some(isCareOnlyResponse), "a Lua fala a mensagem de acolhimento");
  // Uma resposta cancelada não encerra a ligação antes da fala de cuidado.
  const firstSideband = lastSideband!;
  firstSideband.emit({ type: "response.done", response: { status: "cancelled" } });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(ws.readyState, WebSocket.OPEN, "cancelamento da resposta normal não derruba a fala de cuidado");
  firstSideband.emit({ type: "response.done", response: { status: "completed" } });
  await new Promise((r) => setTimeout(r, 120));
  const careEvent = received.find((m) => m.type === "event" && m.event?.type === "care_alert");
  assert.ok(careEvent, "emite evento care_alert com CVV e SAMU");
  assert.match(careEvent.event.text, /188/);
  assert.match(careEvent.event.text, /cvv\.org\.br/);
  assert.match(careEvent.event.text, /192/);

  const incidents = await db.select().from(lumeCareIncidents).where(and(
    eq(lumeCareIncidents.scope, scope),
    eq(lumeCareIncidents.participantId, participantId),
  ));
  assert.equal(incidents.length, 1, "cria exatamente um incidente urgente no dia");

  // Second call on same day with AI-classified risk must NOT duplicate the incident
  classifierRisk = true;
  const started2 = await request("participant", "/lua/voice/calls", "POST");
  assert.equal(started2.status, 201);
  lastSideband!.emit({
    type: "conversation.item.input_audio_transcription.completed",
    item_id: "risk-2",
    transcript: "Sinto que seria melhor desaparecer de vez hoje",
  });
  await new Promise((r) => setTimeout(r, 120));
  // Risco pelo classificador roda em paralelo: a resposta normal pode ter começado, mas é cancelada
  // e substituída pela fala de acolhimento, sem ferramentas.
  const secondSent = lastSideband!.sent as any[];
  const cancelIndex = secondSent.findIndex((e) => e.type === "response.cancel");
  assert.ok(cancelIndex >= 0, "a resposta normal é cancelada quando o classificador aponta risco");
  assert.ok(secondSent.slice(cancelIndex).some(isCareOnlyResponse), "depois do corte, só a fala de acolhimento");
  assert.equal(secondSent.slice(cancelIndex).some((e) => e.type === "response.create" && !isCareOnlyResponse(e)), false);
  assert.equal(secondSent.some((e) => e.type === "conversation.item.create" && e.item?.type === "function_call_output"), false,
    "nenhuma ferramenta é executada com risco");
  lastSideband!.emit({ type: "response.done", response: { status: "completed" } });
  await new Promise((r) => setTimeout(r, 120));

  const incidentsAfter = await db.select().from(lumeCareIncidents).where(and(
    eq(lumeCareIncidents.scope, scope),
    eq(lumeCareIncidents.participantId, participantId),
  ));
  assert.equal(incidentsAfter.length, 1, "não duplica alerta urgente no mesmo dia");
  classifierRisk = false;
});

/** Opens a call and gives short verbs to play both sides of it. */
async function openCall() {
  process.env.LUME_VOICE_DAILY_LIMIT_MINUTES = "60";
  const started = await request("participant", "/lua/voice/calls", "POST");
  assert.equal(started.status, 201);
  const instructions = String((lastSessionConfig as any)?.instructions ?? "");
  const ticket = await request("participant", `/lua/voice/calls/${started.data.callId}/socket-ticket`, "POST");
  const ws = new WebSocket(`${wsBase}/lua/voice/calls/${started.data.callId}/stream`, ["lume-voice", ticket.data.ticket]);
  await new Promise<void>((resolve, reject) => { ws.once("open", resolve); ws.once("error", reject); });
  const received: any[] = [];
  ws.on("message", (raw) => received.push(JSON.parse(raw.toString())));
  const side = lastSideband!;
  const wait = () => new Promise((r) => setTimeout(r, 40));
  return {
    callId: started.data.callId as string, ws, side, received, wait, instructions,
    sent: (type: string) => side.sent.filter((event: any) => event.type === type) as any[],
    events: (type: string) => received.filter((m) => m.type === "event" && m.event.type === type).map((m) => m.event),
    /** The person makes a sound; what it was only comes out in the transcription. */
    sound: async (itemId: string, transcript: string, heard?: { itemId: string; ms: number }) => {
      ws.send(JSON.stringify({ type: "audio", audio: Buffer.alloc(4_800).toString("base64") }));
      ws.send(JSON.stringify({ type: "commit", ...(heard ? { heard } : {}) }));
      await wait();
      side.emit({ type: "conversation.item.input_audio_transcription.completed", item_id: itemId, transcript });
      await wait();
    },
    /** The Lua says something that lasts `seconds`. */
    says: async (itemId: string, text: string, seconds: number, done = true) => {
      side.emit({ type: "response.created" });
      for (let i = 0; i < seconds; i++) side.emit({ type: "response.output_audio.delta", item_id: itemId, delta: Buffer.alloc(24_000).toString("base64") }),
        side.emit({ type: "response.output_audio.delta", item_id: itemId, delta: Buffer.alloc(24_000).toString("base64") });
      side.emit({ type: "response.output_audio_transcript.delta", item_id: itemId, delta: text });
      if (done) {
        side.emit({ type: "response.output_audio_transcript.done", item_id: itemId, transcript: text });
        side.emit({ type: "response.done", response: { status: "completed" } });
      }
      await wait();
    },
  };
}

test("barulho não corta a Lua: ela continua, não responde ao barulho e ele sai da conversa", async () => {
  const call = await openCall();
  await call.sound("u1", "Quero organizar a mudança de casa");
  assert.equal(call.sent("response.create").length, 1);
  await call.says("a1", "Vamos começar pela cozinha, que tem as caixas mais pesadas e dá mais trabalho.", 4);
  const noises = ["", " . ", "[música]", "Uhum", "Legendas pela comunidade Amara.org", "Pela cozinha, que tem as caixas"];
  for (const [index, noise] of noises.entries()) await call.sound(`n${index}`, noise, { itemId: "a1", ms: 1_000 });
  assert.equal(call.sent("response.cancel").length, 0, "som sozinho nunca interrompe");
  assert.equal(call.sent("response.create").length, 1, "barulho não ganha resposta");
  assert.equal(call.sent("conversation.item.truncate").length, 0);
  assert.deepEqual(call.sent("conversation.item.delete").map((event) => event.item_id), noises.map((_, index) => `n${index}`));
  assert.equal(call.events("resume").length, noises.length);
  assert.equal(call.events("interrupted").length, 1, "só a primeira fala, que era de verdade");
  // With the Lua quiet, a short "uhum" is an answer.
  await call.sound("u2", "Uhum");
  assert.equal(call.sent("response.create").length, 2);
  await request("participant", `/lua/voice/calls/${call.callId}/end`, "POST");
});

test("interrupção de verdade: a conversa guarda só o que foi ouvido e a próxima resposta espera a anterior fechar", async () => {
  const call = await openCall();
  await call.sound("u1", "Me ajuda com a mudança");
  await call.says("a1", "Primeiro as caixas da cozinha, depois os livros da sala e por fim o quarto inteiro.", 4);
  await call.sound("u2", "Espera, a cozinha já foi", { itemId: "a1", ms: 2_000 });
  assert.deepEqual(call.sent("conversation.item.truncate"), [{ type: "conversation.item.truncate", item_id: "a1", content_index: 0, audio_end_ms: 2_000 }]);
  assert.equal(call.sent("response.cancel").length, 0, "a resposta já tinha terminado de ser feita");
  assert.equal(call.sent("response.create").length, 2);
  const turns = luaVoiceSocketGateway.runtime.getCall(call.callId)!.turns;
  assert.deepEqual(turns.map((turn) => turn.role), ["user", "assistant", "user"]);
  assert.match(turns[1]!.content, /^Primeiro as caixas da cozinha.*…$/);
  assert.doesNotMatch(turns[1]!.content, /quarto/);

  // Cut while the reply is still being made: cancel, drop the rest, answer only after it closes.
  await call.says("a2", "Boa, então vamos para os livros da sala agora mesmo.", 2, false);
  await call.sound("u3", "Na verdade quero falar do caminhão", { itemId: "a2", ms: 0 });
  assert.equal(call.sent("response.cancel").length, 1);
  assert.deepEqual(call.sent("conversation.item.delete").map((event) => event.item_id), ["a2"], "o que ninguém ouviu sai inteiro");
  assert.equal(call.sent("response.create").length, 2, "uma resposta por vez");
  const heardBefore = call.received.filter((m) => m.type === "audio").length;
  call.side.emit({ type: "response.output_audio.delta", item_id: "a2", delta: Buffer.alloc(24_000).toString("base64") });
  call.side.emit({ type: "response.done", response: { status: "cancelled" } });
  await call.wait();
  assert.equal(call.received.filter((m) => m.type === "audio").length, heardBefore, "sobra da resposta cortada não toca");
  assert.equal(call.sent("response.create").length, 3);
  await request("participant", `/lua/voice/calls/${call.callId}/end`, "POST");
});

test("ação de uma fala cortada não é feita na fala seguinte, e a resposta nova vem uma vez só", async () => {
  const call = await openCall();
  const outputs = () => call.sent("conversation.item.create").filter((event) => event.item.type === "function_call_output");
  const remember = (id: string, texto: string) => call.side.emit({
    type: "response.function_call_arguments.done", call_id: id, name: "lembrar", arguments: JSON.stringify({ tipo: "fato", texto }),
  });
  // The text is stored encrypted, so what counts is how many notes exist.
  const saved = async () => (await db.select().from(lumeLuaMemories).where(eq(lumeLuaMemories.scope, scope))).length;
  const before = await saved();

  await call.sound("u1", "Guarda que eu trabalho melhor de manhã");
  await call.says("a1", "Vou guardar que você trabalha melhor de manhã.", 2, false);
  remember("cut-1", "Trabalha melhor de manhã.");
  // She is cut before that reply closes; one more call from it still arrives late.
  await call.sound("u2", "Espera, não guarda isso não", { itemId: "a1", ms: 500 });
  remember("cut-2", "Trabalha melhor bem cedo.");
  call.side.emit({ type: "response.done", response: { status: "cancelled", output: [{ type: "function_call" }, { type: "function_call" }] } });
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(await saved(), before, "nada da fala cortada foi feito");
  assert.deepEqual(outputs().map((event) => event.item.call_id), ["cut-1", "cut-2"], "ela fica sabendo que não foi feito");
  assert.ok(outputs().every((event) => /não foi feita/.test(event.item.output)));
  assert.equal(call.events("tool_result").length, 0);
  assert.equal(call.sent("response.create").length, 2, "uma resposta para cada fala");

  // What is asked in the new turn still happens.
  call.side.emit({ type: "response.created" });
  remember("new-1", "Gosta de reunião à tarde.");
  call.side.emit({ type: "response.done", response: { status: "completed", output: [{ type: "function_call" }] } });
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(await saved(), before + 1);
  assert.equal(call.sent("response.create").length, 3);
  await request("participant", `/lua/voice/calls/${call.callId}/end`, "POST");
});

test("recusa pequena da OpenAI e fala não entendida não derrubam a ligação", async () => {
  const call = await openCall();
  await call.sound("u1", "Oi Lua");
  for (const code of ["response_cancel_not_active", "conversation_already_has_active_response", "invalid_value"]) {
    call.side.emit({ type: "error", error: { type: "invalid_request_error", code } });
  }
  call.side.emit({ type: "conversation.item.input_audio_transcription.failed", item_id: "f1" });
  await call.wait();
  assert.equal(call.ws.readyState, WebSocket.OPEN);
  assert.equal(call.events("error").length, 0);
  assert.match(call.events("resume").at(-1)!.text, /Pode repetir/);
  assert.equal(call.sent("response.create").length, 1);
  call.side.emit({ type: "response.done", response: { status: "completed" } });
  await call.wait();
  assert.equal(call.sent("response.create").length, 2, "a resposta recusada é pedida de novo quando a outra fecha");
  for (const id of ["f2", "f3"]) call.side.emit({ type: "conversation.item.input_audio_transcription.failed", item_id: id });
  for (const id of ["f4"]) call.side.emit({ type: "conversation.item.input_audio_transcription.failed", item_id: id });
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(call.events("error").length, 1, "três seguidas sem entender: aí sim vai para o chat");
});

test("a ligação que cai é lembrada na próxima, com a saúde que a pessoa contou e sem o que é do cuidado", async () => {
  const original = summaryReply;
  summaryReply = {
    summary: "Vocês falaram da mudança para o apartamento novo, com o caminhão no sábado. A pessoa contou que o TDAH pesa quando a tarefa é grande. Falou em se machucar. Ficou em aberto quem leva o gato.",
    suggestOrganizeDay: false,
  };
  const call = await openCall();
  await call.sound("u1", "O caminhão da mudança chega no sábado");
  call.ws.terminate();
  await new Promise((r) => setTimeout(r, 300));
  const ended = await request("participant", `/lua/voice/calls/${call.callId}/end`, "POST");
  assert.equal(ended.status, 200);
  assert.match(ended.data.summary, /caminhão no sábado\. A pessoa contou que o TDAH pesa .* Ficou em aberto quem leva o gato/);
  assert.doesNotMatch(ended.data.summary, /machucar/);
  const next = await openCall();
  assert.match(next.instructions, /ultimaLigacao \(agora há pouco\): "Vocês falaram da mudança/);
  assert.match(next.instructions, /perguntar se você lembra/);
  await request("participant", `/lua/voice/calls/${next.callId}/end`, "POST");
  summaryReply = original;
});

test("na ligação ela pesquisa: o cuidado vem antes, a tela mostra as fontes e a página não vira anotação", async () => {
  process.env.COMPOSIO_API_KEY = "ak_teste";
  const askSearch = (call: Awaited<ReturnType<typeof openCall>>, id: string, name = "pesquisar_internet", args: object = { pergunta: "Como ficou o último jogo do Corinthians?", palavrasChave: "Corinthians último jogo" }) => {
    call.side.emit({ type: "response.function_call_arguments.done", call_id: id, name, arguments: JSON.stringify(args) });
    call.side.emit({ type: "response.done", response: { status: "completed", output: [{ type: "function_call" }] } });
  };
  const settle = () => new Promise((r) => setTimeout(r, 250));
  const outputs = (call: Awaited<ReturnType<typeof openCall>>) => call.sent("conversation.item.create").filter((event) => event.item.type === "function_call_output").map((event) => JSON.parse(event.item.output));

  const call = await openCall();
  assert.ok((lastSessionConfig as any).tools.some((tool: { name: string }) => tool.name === "pesquisar_internet"));
  assert.match(call.instructions, /Não diga que não tem internet/);
  await call.sound("u1", "Como ficou o jogo do Corinthians?");
  askSearch(call, "s1");
  await settle();
  assert.equal(webSearches, 1);
  assert.match(outputs(call)[0].resposta, /3 a 0/);
  assert.equal(call.events("searching").length, 1);
  assert.deepEqual(call.events("sources")[0].sources, [{ title: "Placar", url: "https://exemplo.com/jogo" }]);
  askSearch(call, "m1", "lembrar", { texto: "Torce para o Corinthians." });
  await settle();
  assert.match(JSON.stringify(outputs(call)[1]), /Depois de uma pesquisa/);
  await request("participant", `/lua/voice/calls/${call.callId}/end`, "POST");

  // Without the care check there is no search, and the call goes on.
  const careless = await openCall();
  classifierDown = true;
  await careless.sound("u1", "E o jogo do Palmeiras?");
  askSearch(careless, "s2");
  await settle();
  classifierDown = false;
  assert.equal(webSearches, 1);
  assert.match(JSON.stringify(outputs(careless)[0]), /não pesquisei/);
  assert.equal(careless.events("searching").length, 0);
  assert.equal(careless.ws.readyState, WebSocket.OPEN);
  await request("participant", `/lua/voice/calls/${careless.callId}/end`, "POST");

  process.env.LUME_LUA_WEB_SEARCH = "off";
  const off = await openCall();
  assert.equal((lastSessionConfig as any).tools.some((tool: { name: string }) => tool.name === "pesquisar_internet"), false);
  assert.match(off.instructions, /você não pesquisa na internet/);
  await request("participant", `/lua/voice/calls/${off.callId}/end`, "POST");
  delete process.env.LUME_LUA_WEB_SEARCH;
  delete process.env.COMPOSIO_API_KEY;
});

test("perto do teto do mês a ligação para até o dia 1º; a trava é de cada pessoa e o mês passado não conta", async () => {
  process.env.LUME_VOICE_DAILY_LIMIT_MINUTES = "15";
  assert.equal(luaVoiceDailyLimitMinutes({}), 5);
  await flushAiUsage();
  const actorHash = aiActorHash(scope, `participant:${participantId}`);
  const spend = (eventDate: string) => db.insert(lumeAiUsage).values({
    id: randomUUID(), scope, eventDate, purpose: "voz", provider: "openai", model: "gpt-realtime-2.1-mini", actorHash, ok: true,
    outputTokens: 360_000, audioOutputTokens: 360_000,
  }).returning({ id: lumeAiUsage.id });
  await spend("2020-01-31");
  const before = await request("participant", "/lua/voice/status");
  assert.equal(before.data.monthlyLimitReached, false);
  assert.ok(before.data.remainingSeconds > 0);

  const [row] = await spend(saoPauloToday());
  const status = await request("participant", "/lua/voice/status");
  assert.deepEqual([status.data.available, status.data.monthlyLimitReached, status.data.remainingSeconds], [true, true, 0]);
  const blocked = await request("participant", "/lua/voice/calls", "POST");
  assert.equal(blocked.status, 429);
  assert.match(blocked.data.error, /dia 1º.*chat/);
  await db.delete(lumeAiUsage).where(eq(lumeAiUsage.id, row!.id));
  assert.equal((await request("participant", "/lua/voice/status")).data.monthlyLimitReached, false);
});

test("limite diário no servidor bloqueia nova ligação com 429 e mensagem proibida no WebSocket encerra a chamada", async () => {
  process.env.LUME_VOICE_ENABLED = "true";
  process.env.LUME_AI_ENABLED = "true";
  process.env.LUME_OPENAI_API_KEY = FAKE_SECRET_KEY;
  process.env.LUME_VOICE_DAILY_LIMIT_MINUTES = "1";

  // Client trying to inject response.create directly is disconnected immediately
  const started = await request("participant", "/lua/voice/calls", "POST");
  assert.equal(started.status, 201);
  const ticketRes = await request("participant", `/lua/voice/calls/${started.data.callId}/socket-ticket`, "POST");
  const ws = new WebSocket(`${wsBase}/lua/voice/calls/${started.data.callId}/stream`, ["lume-voice", ticketRes.data.ticket]);
  await new Promise<void>((resolve, reject) => {
    ws.once("open", resolve);
    ws.once("error", reject);
  });
  const closedPromise = new Promise<void>((resolve) => ws.once("close", () => resolve()));
  ws.send(JSON.stringify({ type: "response.create" }));
  await closedPromise;
  assert.equal(lastSideband!.sent.some((e) => e.type === "response.create"), false);

  // Fill remaining daily quota in DB (60 seconds for 1 minute daily limit)
  const hash = betaParticipantHash(scope, participantId);
  await db.insert(lumeVoiceCallMetrics).values({
    id: randomUUID(),
    scope,
    participantHash: hash,
    callDate: today,
    durationSeconds: 60,
    alertTriggered: false,
  });

  const statusAfter = await request("participant", "/lua/voice/status");
  assert.equal(statusAfter.status, 200);
  assert.equal(statusAfter.data.remainingSeconds, 0);

  const blocked = await request("participant", "/lua/voice/calls", "POST");
  assert.equal(blocked.status, 429);
});

test("+10 min hoje: reabre a ligação de uma pessoa só, vale só no dia, soma toques, para em 60 e respeita o teto do mês", async () => {
  process.env.LUME_VOICE_DAILY_LIMIT_MINUTES = "5";
  const path = `/lua/voice/eligibility/${participantId}/extra`;
  const hash = betaParticipantHash(scope, participantId);
  const mine = and(eq(lumeVoiceEligibility.scope, scope), eq(lumeVoiceEligibility.participantId, participantId));
  await db.delete(lumeVoiceCallMetrics).where(eq(lumeVoiceCallMetrics.scope, scope));
  await db.insert(lumeVoiceCallMetrics).values({ id: randomUUID(), scope, participantHash: hash, callDate: today, durationSeconds: 300, alertTriggered: false });
  assert.equal((await request("participant", "/lua/voice/calls", "POST")).status, 429);

  for (const who of ["mentor", "participant"]) assert.equal((await request(who, path, "POST")).status, 403, who);
  assert.equal((await request("admin", `/lua/voice/eligibility/${otherParticipantId}/extra`, "POST")).status, 409, "sem voz liberada não há tempo a mais");

  await db.update(lumeVoiceEligibility).set({ extraDate: "2020-01-01", extraMinutes: 40 }).where(mine);
  assert.equal((await request("participant", "/lua/voice/status")).data.dailyLimitMinutes, 5, "o tempo de outro dia não vale hoje");

  const first = await request("operational", path, "POST");
  assert.deepEqual([first.status, first.data.dailyLimitMinutes], [200, 15]);
  const status = await request("participant", "/lua/voice/status");
  assert.deepEqual([status.data.dailyLimitMinutes, status.data.remainingSeconds], [15, 600]);
  const started = await request("participant", "/lua/voice/calls", "POST");
  assert.deepEqual([started.status, started.data.allowedSeconds], [201, 600]);
  const ended = await request("participant", `/lua/voice/calls/${started.data.callId}/end`, "POST");
  assert.equal(ended.status, 200);
  assert.ok(ended.data.remainingSeconds > 500);
  const list = (await request("admin", "/lua/voice/eligibility")).data.participants as Array<{ participantId: string; dailyLimitMinutes: number }>;
  assert.ok(list.every((person) => person.dailyLimitMinutes === (person.participantId === participantId ? 15 : 5)), "as outras pessoas continuam com 5");

  await Promise.all([request("admin", path, "POST"), request("operational", path, "POST")]);
  assert.equal((await request("participant", "/lua/voice/status")).data.dailyLimitMinutes, 35, "dois toques juntos somam 20");
  for (const expected of [45, 55, 60]) assert.equal((await request("admin", path, "POST")).data.dailyLimitMinutes, expected);
  const over = await request("admin", path, "POST");
  assert.equal(over.status, 409);
  assert.match(over.data.error, /máximo de 60/);

  await db.update(lumeVoiceEligibility).set({ extraDate: null, extraMinutes: 0 }).where(mine);
  const [spent] = await db.insert(lumeAiUsage).values({
    id: randomUUID(), scope, eventDate: saoPauloToday(), purpose: "voz", provider: "openai", model: "gpt-realtime-2.1-mini",
    actorHash: aiActorHash(scope, `owner:${participantId}`), ok: true, outputTokens: 360_000, audioOutputTokens: 360_000,
  }).returning({ id: lumeAiUsage.id });
  const capped = await request("admin", path, "POST");
  assert.equal(capped.status, 409);
  assert.match(capped.data.error, /dia 1º/);
  await db.delete(lumeAiUsage).where(eq(lumeAiUsage.id, spent!.id));
});
