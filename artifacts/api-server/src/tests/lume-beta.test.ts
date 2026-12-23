import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type { AddressInfo } from "node:net";
import express from "express";
import { and, eq } from "drizzle-orm";
import { db, lumeBetaLuaUsage, lumeConsents, pool } from "@workspace/db";
import { ZodError } from "zod";
import { businessDate } from "../lib/lume-catalog";
import { HttpError, type Context } from "../lib/lume-context";
import {
  aggregateBetaDashboard,
  betaActorHash,
  betaDateRanges,
  betaParticipantHash,
  LUME_BETA_START_DATE,
  type BetaInput,
  type BetaParticipantWindow,
} from "../lib/lume-beta-metrics";
import { saoPauloDateFromInstant } from "../lib/lume-floor-logic";
import { recordLuaLatencySamples } from "../lib/lume-lua-latency";
import betaRoutes from "../routes/lume-beta";
import luaRoutes from "../routes/lume-lua";

const scope = `test-beta:${randomUUID()}`;
const actors: Record<string, Context> = {
  admin: { scope, userId: `admin:${randomUUID()}`, name: "Admin fictício", role: "admin", demo: false, participantId: null, assignedIds: [] },
  operational: { scope, userId: `operational:${randomUUID()}`, name: "Operação fictícia", role: "operational", demo: false, participantId: null, assignedIds: [] },
  mentor: { scope, userId: `mentor:${randomUUID()}`, name: "Mentor fictício", role: "mentor", demo: false, participantId: null, assignedIds: [] },
  participant: { scope, userId: `participant:${randomUUID()}`, name: "Iluminado fictício", role: "participant", demo: false, participantId: randomUUID(), assignedIds: [] },
  stranger: { scope, userId: `stranger:${randomUUID()}`, name: "Visitante fictício", role: "professional", demo: false, participantId: null, assignedIds: [] },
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

before(async () => {
  const participant = actors.participant!;
  await db.insert(lumeConsents).values({
    id: crypto.randomUUID(),
    scope,
    userId: participant.userId,
    participantId: null,
    termVersion: "beta-2027-01b",
    acceptedAt: new Date(),
  });
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { res.locals.lume = actors[req.get("x-test-actor") ?? "stranger"]; next(); });
  app.use(betaRoutes, luaRoutes);
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = error instanceof HttpError ? error.status : error instanceof ZodError ? 400 : 500;
    res.status(status).json({ error: error instanceof Error ? error.message : "unknown" });
  });
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  await db.delete(lumeBetaLuaUsage).where(eq(lumeBetaLuaUsage.scope, scope));
  await db.delete(lumeConsents).where(eq(lumeConsents.scope, scope));
  await pool.end();
});

function fixture(activeCount: number): { input: BetaInput; windows: BetaParticipantWindow[] } {
  const windows = Array.from({ length: activeCount }, (_, index) => {
    const participantId = `participant-fixture-${index + 1}`;
    return {
      participantId,
      participantHash: betaParticipantHash(scope, participantId),
      floorStartedOn: "2027-01-04",
      enrollments: [{ startDate: "2027-01-04", endDate: "2027-12-31" }],
    };
  });
  const input: BetaInput = {
    windows,
    checkins: [],
    returns: [],
    messages: [],
    suggestions: [],
    careIncidents: [],
    luaUsage: [],
    voiceCalls: [],
  };
  return { input, windows };
}

test("datas do período seguem America/Sao_Paulo e a comparação usa a janela anterior inteira", () => {
  assert.notEqual(betaParticipantHash(scope, "same-id"), betaParticipantHash(`${scope}-other`, "same-id"));
  assert.notEqual(betaActorHash(scope, "same-user"), betaActorHash(`${scope}-other`, "same-user"));
  assert.equal(saoPauloDateFromInstant(new Date("2027-01-04T02:59:59.000Z")), "2027-01-03");
  assert.equal(saoPauloDateFromInstant(new Date("2027-01-04T03:00:00.000Z")), "2027-01-04");
  assert.deepEqual(betaDateRanges("7d", "2027-01-20"), {
    current: { startDate: "2027-01-14", endDate: "2027-01-20", days: 7 },
    previous: { startDate: "2027-01-07", endDate: "2027-01-13", days: 7 },
  });
  assert.deepEqual(betaDateRanges("since_beta", "2027-01-20"), {
    current: { startDate: LUME_BETA_START_DATE, endDate: "2027-01-20", days: 17 },
    previous: null,
  });
  assert.equal(betaDateRanges("7d", "2027-01-10").previous, null, "não compara com dias anteriores ao beta");
  assert.deepEqual(betaDateRanges("7d", "2026-12-19"), {
    current: { startDate: "2026-12-19", endDate: "2026-12-19", days: 0 },
    previous: null,
  });
});

test("painel agrega tendências sem devolver identidades e calcula pedidos, retornos e Lua", () => {
  const { input, windows } = fixture(3);
  for (const window of windows) {
    for (let offset = 0; offset < 7; offset++) {
      const date = new Date(Date.UTC(2027, 0, 7 + offset)).toISOString().slice(0, 10);
      input.checkins.push({ participantId: window.participantId, date, completed: offset < 5, state: null });
    }
    input.checkins.push({
      participantId: window.participantId,
      date: "2027-01-20",
      completed: window.participantId !== windows[2]!.participantId,
      state: window.participantId === windows[2]!.participantId ? "difficult" : null,
    });
  }
  input.checkins.push({ participantId: windows[1]!.participantId, date: "2027-01-20", completed: false, state: "want_to_talk" });
  input.returns.push(
    { participantId: windows[0]!.participantId, date: "2027-01-20", daysAway: 2 },
    { participantId: windows[1]!.participantId, date: "2027-01-08", daysAway: 1 },
    { participantId: windows[2]!.participantId, date: "2027-01-09", daysAway: 3 },
  );
  input.messages.push(
    { participantId: windows[0]!.participantId, date: "2027-01-20", response: "done" },
    { participantId: windows[1]!.participantId, date: "2027-01-20", response: "want_to_talk" },
    { participantId: windows[2]!.participantId, date: "2027-01-20", response: null },
  );
  input.suggestions.push(
    { participantId: windows[0]!.participantId, date: "2027-01-20", action: "mais_leve", status: "accepted" },
    { participantId: windows[1]!.participantId, date: "2027-01-20", action: "proximo_passo", status: "declined" },
    { participantId: windows[2]!.participantId, date: "2027-01-20", action: "proximo_passo", status: "pending" },
  );
  input.careIncidents.push(
    { participantId: windows[0]!.participantId, date: "2027-01-20", createdAt: new Date("2027-01-20T12:00:00Z"), claimedAt: new Date("2027-01-20T12:10:00Z") },
    { participantId: windows[1]!.participantId, date: "2027-01-20", createdAt: new Date("2027-01-20T12:00:00Z"), claimedAt: new Date("2027-01-20T12:30:00Z") },
  );
  input.luaUsage.push(
    { participantHash: windows[0]!.participantHash, date: "2027-01-20", kind: "conversation_started", proposalKind: null, outcome: "started" },
    { participantHash: windows[1]!.participantHash, date: "2027-01-20", kind: "conversation_started", proposalKind: null, outcome: "started" },
    { participantHash: windows[0]!.participantHash, date: "2027-01-20", kind: "task_proposal", proposalKind: "create", outcome: "confirmed" },
    { participantHash: windows[1]!.participantHash, date: "2027-01-20", kind: "task_proposal", proposalKind: "move", outcome: "cancelled" },
    { participantHash: null, date: "2027-01-20", kind: "conversation_started", proposalKind: null, outcome: "started" },
    { participantHash: windows[0]!.participantHash, date: "2027-01-20", kind: "latency", proposalKind: null, outcome: "started", metricName: "text_context_today", durationMs: 50 },
    { participantHash: windows[1]!.participantHash, date: "2027-01-20", kind: "latency", proposalKind: null, outcome: "started", metricName: "text_context_today", durationMs: 100 },
    { participantHash: windows[2]!.participantHash, date: "2027-01-20", kind: "latency", proposalKind: null, outcome: "started", metricName: "text_context_today", durationMs: 300 },
  );
  input.voiceCalls.push(
    { participantHash: windows[0]!.participantHash, date: "2027-01-20", durationSeconds: 120 },
    { participantHash: windows[1]!.participantHash, date: "2027-01-20", durationSeconds: 90 },
    { participantHash: windows[0]!.participantHash, date: "2027-01-13", durationSeconds: 30 },
  );

  const result = aggregateBetaDashboard(input, "7d", "2027-01-20");
  assert.equal(result.current.activeParticipants, 3);
  assert.equal(result.current.possibleDays, 21);
  assert.equal(result.current.daysWithCheckin, 3);
  assert.equal(result.current.checkinPercent, 14.3);
  assert.equal(result.current.daysWithFloorCompleted, 2);
  assert.equal(result.current.floorCompletedPercent, 9.5);
  assert.equal(result.current.returns, 1);
  assert.equal(result.current.averageReturnDays, 2);
  assert.equal(result.current.friendMessageResponsePercent, 66.7);
  assert.equal(result.current.friendResponseDone, 1);
  assert.equal(result.current.friendResponseWantToTalk, 1);
  assert.equal(result.current.floorSuggestions, 3);
  assert.equal(result.current.floorSuggestionAcceptancePercent, 50);
  assert.equal(result.current.lighterSuggestions.accepted, 1);
  assert.equal(result.current.lighterSuggestions.acceptancePercent, 100);
  assert.equal(result.current.nextStepSuggestions.declined, 1);
  assert.equal(result.current.nextStepSuggestions.declinePercent, 100);
  assert.equal(result.current.wantToTalkRequests, 1, "pedido repetido no mesmo dia é contado uma vez");
  assert.equal(result.current.totalSupportRequests, 2);
  assert.equal(result.current.urgentCareAlerts, 2);
  assert.equal(result.current.careClaimMedianMinutes, 20);
  assert.equal(result.current.careClaimMaxMinutes, 30);
  assert.equal(result.current.luaConversationsStarted, 2);
  assert.equal(result.current.luaTaskProposalsConfirmed, 1);
  assert.equal(result.current.luaTaskProposalsCancelled, 1);
  assert.deepEqual(result.current.luaLatencyStages, [
    { metricName: "text_context_today", p50Ms: 100, p90Ms: 300, samples: 3 },
  ]);
  assert.equal(result.current.voiceCalls, 2);
  assert.equal(result.current.voiceMinutes, 3.5);
  assert.equal(result.current.daysWithCheckin, 3, "eventos anteriores não alteram o total da semana corrente");
  assert.equal(result.comparisonAvailable, true);
  assert.equal(result.previous?.daysWithCheckin, 21);
  assert.equal(result.previous?.floorCompletedPercent, 71.4);
  assert.equal(result.previous?.voiceCalls, 1);
  assert.equal(result.previous?.voiceMinutes, 0.5);
  assert.equal("participants" in result, false);
  assert.equal(JSON.stringify(result).includes("participant-fixture"), false);
});

test("registra etapas com correlação opaca no mesmo armazenamento de latência", async () => {
  const traceId = `trace-${randomUUID()}`;
  await recordLuaLatencySamples(actors.participant!, [
    { metricName: "text_context_total", durationMs: 31.4 },
    { metricName: "text_tool_ver_agenda_round_1", durationMs: 12.8 },
  ], traceId);
  const rows = await db.select().from(lumeBetaLuaUsage).where(and(
    eq(lumeBetaLuaUsage.scope, scope),
    eq(lumeBetaLuaUsage.kind, "latency"),
  ));
  const recorded = rows.filter((row) => row.referenceId.startsWith(`lua-latency:${traceId}:`));
  assert.deepEqual(recorded.map((row) => row.metricName).sort(), [
    "text_context_total",
    "text_tool_ver_agenda_round_1",
  ]);
  assert.deepEqual(recorded.map((row) => row.durationMs).sort((a, b) => (a ?? 0) - (b ?? 0)), [13, 31]);
});

test("percentuais ficam como dados insuficientes com menos de três participantes", () => {
  const { input, windows } = fixture(2);
  input.checkins.push({ participantId: windows[0]!.participantId, date: "2027-01-20", completed: true, state: null });
  input.messages.push({ participantId: windows[0]!.participantId, date: "2027-01-20", response: "done" });
  input.suggestions.push({ participantId: windows[0]!.participantId, date: "2027-01-20", action: "mais_leve", status: "accepted" });
  const metrics = aggregateBetaDashboard(input, "7d", "2027-01-20").current;
  assert.equal(metrics.activeParticipants, 2);
  assert.equal(metrics.checkinPercent, null);
  assert.equal(metrics.floorCompletedPercent, null);
  assert.equal(metrics.friendMessageResponsePercent, null);
  assert.equal(metrics.floorSuggestionAcceptancePercent, null);
  assert.equal(metrics.lighterSuggestions.acceptancePercent, null);
  assert.equal(metrics.daysWithCheckin, 1);
  assert.equal(metrics.voiceCalls, 0);
  assert.equal(metrics.voiceMinutes, 0);
});

test("somente administração e operação leem o painel; a decisão da proposta é isolada e idempotente", async () => {
  assert.equal((await request("mentor", "/beta/dashboard")).status, 403);
  assert.equal((await request("participant", "/beta/dashboard")).status, 403);
  const admin = await request("admin", "/beta/dashboard?period=7d");
  assert.equal(admin.status, 200, JSON.stringify(admin.data));
  assert.equal(admin.data.current.activeParticipants, 0, "o beta futuro não inclui pessoas antes do início");
  assert.equal(admin.data.comparisonAvailable, false);
  assert.equal("participants" in admin.data, false);
  assert.equal((await request("operational", "/beta/dashboard?period=28d")).status, 200);
  assert.equal((await request("admin", "/beta/dashboard?period=invalid")).status, 400);

  const proposalId = randomUUID();
  await db.insert(lumeBetaLuaUsage).values({
    id: randomUUID(),
    scope,
    eventDate: businessDate(),
    kind: "task_proposal",
    referenceId: proposalId,
    actorHash: betaActorHash(scope, actors.participant!.userId),
    participantHash: betaParticipantHash(scope, actors.participant!.participantId!),
    proposalKind: "create",
    outcome: "pending",
  });
  assert.equal((await request("mentor", `/lua/proposals/${proposalId}/decision`, "POST", { decision: "confirmed" })).status, 404);
  assert.equal((await request("participant", `/lua/proposals/${proposalId}/decision`, "POST", { decision: "confirmed" })).status, 200);
  assert.equal((await request("participant", `/lua/proposals/${proposalId}/decision`, "POST", { decision: "confirmed" })).status, 200);
  assert.equal((await request("participant", `/lua/proposals/${proposalId}/decision`, "POST", { decision: "cancelled" })).status, 409);
});
