import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type { AddressInfo } from "node:net";
import express from "express";
import { and, eq } from "drizzle-orm";
import { clerkClient } from "@clerk/express";
import {
  db, pool, lumeAssignments, lumeCareIncidents, lumeConsents, lumeEnrollments, lumeFloorCheckinAlerts,
  lumeFloorCheckins, lumeFloorDailyMessages, lumeFloorMessagePreferences, lumeFloorWeeklyCommitments,
  lumeBoardRooms, lumeBoards, lumeBoardSections, lumeLuaImages, lumeNotifications, lumeParticipants, lumeTasks, lumeUsers,
} from "@workspace/db";
import { ZodError } from "zod";
import type { Context } from "../lib/lume-context";
import { HttpError } from "../lib/lume-context";
import { businessDate } from "../lib/lume-catalog";
import { uniqueCareRecipients } from "../lib/lume-care-alerts";
import { containsCareRiskSignal, fixedFriendMessage, friendMessageAllowedToday, validateFriendMessage } from "../lib/lume-floor-messages";
import { weekStartInSaoPaulo } from "../lib/lume-floor-logic";
import floorMessageRoutes from "../routes/lume-floor-messages";
import attentionRoutes from "../routes/lume-attention";
import luaRoutes from "../routes/lume-lua";
import luaImageRoutes from "../routes/lume-lua-images";

const scope = `test-floor-message:${randomUUID()}`;
const demoScope = `test-floor-message-demo:${randomUUID()}`;
const participantId = randomUUID();
const otherParticipantId = randomUUID();
const isolatedParticipantId = randomUUID();
const demoParticipantId = randomUUID();
const privateImageId = randomUUID();
const luaRoomId = randomUUID();
const luaBoardId = randomUUID();
const luaSectionId = randomUUID();
const luaAdminTaskId = randomUUID();
const disabledParticipantId = randomUUID();
const mentorId = `mentor:${randomUUID()}`;
const adminId = `admin:${randomUUID()}`;
const operationalId = `operational:${randomUUID()}`;
const bannedOperationalId = `banned-operational:${randomUUID()}`;
const lockedOperationalId = `locked-operational:${randomUUID()}`;
const today = businessDate();
const actor = (role: Context["role"], participant: string | null, id: string, assignedIds: string[] = []): Context => ({
  scope, userId: id, name: `Conta de teste ${role}`, role, demo: false, participantId: participant, assignedIds,
});
const actors: Record<string, Context> = {
  participant: actor("participant", participantId, `participant:${participantId}`),
  otherParticipant: actor("participant", otherParticipantId, `participant:${otherParticipantId}`),
  isolatedParticipant: actor("participant", isolatedParticipantId, `participant:${isolatedParticipantId}`),
  mentor: actor("mentor", null, mentorId, [participantId]),
  stranger: actor("mentor", null, `mentor:stranger:${randomUUID()}`),
  admin: actor("admin", null, adminId),
  operational: actor("operational", null, operationalId),
  disabledParticipant: actor("participant", disabledParticipantId, `participant:${disabledParticipantId}`),
};
actors.demoParticipant = {
  ...actor("participant", demoParticipantId, `demo:${demoParticipantId}`),
  scope: demoScope,
  demo: true,
};
let server: ReturnType<ReturnType<typeof express>["listen"]>;
let base = "";
const realFetch = globalThis.fetch.bind(globalThis);
const usersApi = clerkClient.users as unknown as { getUserList: (...args: any[]) => Promise<any> };
const originalGetUserList = usersApi.getUserList;
let providerCalls = 0;
let providerDelayMs = 0;
let streamProviderFails = false;
let nextLuaToolCall: { name: string; arguments: unknown } | null = null;
let friendCandidate: unknown = { message: "{primeiro_nome}, {compromisso}, como foi?", usesCommitment: true };
let classifierRisk = true;
const providerInputs: string[] = [];
const providerTools: string[] = [];

const request = async (which: string, path: string, method = "GET", body?: unknown) => {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { "content-type": "application/json", "x-test-actor": which },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, data: await response.json() as any };
};
const requestStream = async (which: string, path: string, body: unknown) => {
  const response = await fetch(`${base}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "text/event-stream", "x-test-actor": which },
    body: JSON.stringify(body),
  });
  return { status: response.status, contentType: response.headers.get("content-type"), text: await response.text() };
};

before(async () => {
  await db.insert(lumeParticipants).values([
    { id: participantId, scope, ownerId: "owner:message-test", name: "Pessoa Fictícia", email: `${participantId}@example.invalid` },
    { id: otherParticipantId, scope, ownerId: "owner:message-other", name: "Conta de Teste", email: `${otherParticipantId}@example.invalid` },
    { id: isolatedParticipantId, scope, ownerId: "owner:message-isolated", name: "Conta Isolada", email: `${isolatedParticipantId}@example.invalid` },
    { id: disabledParticipantId, scope, ownerId: "owner:message-disabled", name: "Conta Lua Desligada", email: `${disabledParticipantId}@example.invalid` },
  ]);
  await db.insert(lumeConsents).values([participantId, otherParticipantId, isolatedParticipantId, disabledParticipantId].map((id) => ({
    id: randomUUID(), scope, userId: `participant:${id}`, participantId: null,
    termVersion: "beta-2027-01", acceptedAt: new Date(),
  })));
  await db.insert(lumeParticipants).values({
    id: demoParticipantId, scope: demoScope, ownerId: "owner:message-demo",
    name: "Demonstração Fictícia", email: `${demoParticipantId}@example.invalid`,
  });
  await db.insert(lumeBoardRooms).values({ id: luaRoomId, scope, ownerId: adminId, name: "Quadros de teste", visibility: "private" });
  await db.insert(lumeBoards).values({ id: luaBoardId, scope, roomId: luaRoomId, name: "Quadro fictício" });
  await db.insert(lumeBoardSections).values({ id: luaSectionId, scope, boardId: luaBoardId, name: "Hoje", status: "week" });
  await db.insert(lumeTasks).values({
    id: luaAdminTaskId, scope, ownerId: adminId, boardId: luaBoardId, sectionId: luaSectionId,
    title: "Tarefa fictícia privada", status: "week", visibility: "private",
  });
  await db.insert(lumeEnrollments).values([participantId, otherParticipantId, isolatedParticipantId, disabledParticipantId].map((id) => ({
    id: randomUUID(), scope, participantId: id, productId: "jornada", productName: "Jornada de Ascensão", productVersion: 1,
    snapshot: {}, mode: "initial" as const, ecosystemStart: today, ecosystemEnd: today,
    programStart: null, programEnd: null, sessionsTotal: 0, extraOnboarding: false,
    contractReference: "fixture", reason: "test", requestId: randomUUID(), authorId: "fixture:admin",
  })));
  await db.insert(lumeEnrollments).values({
    id: randomUUID(), scope: demoScope, participantId: demoParticipantId, productId: "jornada",
    productName: "Jornada de Ascensão", productVersion: 1, snapshot: {}, mode: "initial",
    ecosystemStart: today, ecosystemEnd: today, programStart: null, programEnd: null,
    sessionsTotal: 0, extraOnboarding: false, contractReference: "fixture-demo", reason: "test",
    requestId: randomUUID(), authorId: "fixture:admin",
  });
  await db.insert(lumeUsers).values([
    { id: mentorId, name: "Mentor Fictício", email: `${mentorId}@example.invalid` },
    { id: operationalId, name: "Operação Fictícia", email: `${operationalId}@example.invalid` },
  ]);
  await db.insert(lumeAssignments).values([
    { id: randomUUID(), scope, userId: mentorId, participantId, kind: "mentor" },
    // Fixture overlap verifies that an operations recipient who is also assigned
    // does not receive the same urgent notification twice.
    { id: randomUUID(), scope, userId: operationalId, participantId, kind: "mentor" },
  ]);

  usersApi.getUserList = async () => ({
    data: [
      { id: adminId, publicMetadata: { role: "admin" }, banned: false, locked: false },
      { id: operationalId, publicMetadata: { role: "operational" }, banned: false, locked: false },
      { id: bannedOperationalId, publicMetadata: { role: "operational" }, banned: true, locked: false },
      { id: lockedOperationalId, publicMetadata: { role: "operational" }, banned: false, locked: true },
    ],
    totalCount: 4,
  });
  process.env.LUME_AI_ENABLED = "true";
  process.env.LUME_OPENAI_API_KEY = "test-only-placeholder";
  globalThis.fetch = (async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url === "https://api.openai.com/v1/responses") {
      providerCalls += 1;
      const body = typeof init?.body === "string" ? JSON.parse(init.body) as { input?: unknown; tools?: Array<{ name?: string }>; stream?: boolean } : {};
      providerInputs.push(typeof body.input === "string" ? body.input : JSON.stringify(body.input));
      const toolName = body.tools?.[0]?.name ?? "";
      providerTools.push(toolName);
      if (providerDelayMs) await new Promise((resolve) => setTimeout(resolve, providerDelayMs));
      if (body.stream) {
        if (streamProviderFails) return new Response("{}", { status: 503 });
        return new Response([
          `event: response.output_text.delta\ndata: ${JSON.stringify({ type: "response.output_text.delta", delta: "Uma resposta em andamento." })}\n\n`,
          `event: response.completed\ndata: ${JSON.stringify({ type: "response.completed", response: { id: "stream-test", output_text: "Uma resposta em andamento." } })}\n\n`,
        ].join(""), { status: 200, headers: { "Content-Type": "text/event-stream" } });
      }
      if (toolName === "write_friend_message") {
        return new Response(JSON.stringify({ output: [{ type: "function_call", name: toolName, arguments: JSON.stringify(friendCandidate) }] }), {
          status: 200, headers: { "Content-Type": "application/json" },
        });
      }
      if (toolName === "classify_care_risk") {
        return new Response(JSON.stringify({ output: [{ type: "function_call", name: toolName, arguments: JSON.stringify({ risk: classifierRisk }) }] }), {
          status: 200, headers: { "Content-Type": "application/json" },
        });
      }
      if (nextLuaToolCall) {
        const action = nextLuaToolCall;
        nextLuaToolCall = null;
        return new Response(JSON.stringify({ id: "lua-tools-fixture", output: [{
          type: "function_call", call_id: "lua-fixture-call", name: action.name, arguments: JSON.stringify(action.arguments),
        }] }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({ output_text: "Vamos por partes." }), {
        status: 200, headers: { "Content-Type": "application/json" },
      });
    }
    return realFetch(input, init);
  }) as typeof fetch;

  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    res.locals.lume = actors[req.get("x-test-actor") ?? "stranger"];
    next();
  });
  app.use(floorMessageRoutes, attentionRoutes, luaRoutes, luaImageRoutes);
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = error instanceof HttpError ? error.status
      : error instanceof ZodError ? 400
        : (error as { code?: string })?.code === "23505" ? 409 : 500;
    res.status(status).json({ error: error instanceof Error ? error.message : "unknown" });
  });
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  globalThis.fetch = realFetch;
  usersApi.getUserList = originalGetUserList;
  delete process.env.LUME_AI_ENABLED;
  delete process.env.LUME_OPENAI_API_KEY;
  await db.delete(lumeNotifications).where(eq(lumeNotifications.scope, scope));
  await db.delete(lumeConsents).where(eq(lumeConsents.scope, scope));
  await db.delete(lumeCareIncidents).where(eq(lumeCareIncidents.scope, scope));
  await db.delete(lumeFloorDailyMessages).where(eq(lumeFloorDailyMessages.scope, scope));
  await db.delete(lumeFloorMessagePreferences).where(eq(lumeFloorMessagePreferences.scope, scope));
  await db.delete(lumeFloorCheckinAlerts).where(eq(lumeFloorCheckinAlerts.scope, scope));
  await db.delete(lumeFloorCheckins).where(eq(lumeFloorCheckins.scope, scope));
  await db.delete(lumeFloorWeeklyCommitments).where(eq(lumeFloorWeeklyCommitments.scope, scope));
  await db.delete(lumeAssignments).where(eq(lumeAssignments.scope, scope));
  await db.delete(lumeTasks).where(eq(lumeTasks.scope, scope));
  await db.delete(lumeBoardSections).where(eq(lumeBoardSections.scope, scope));
  await db.delete(lumeBoards).where(eq(lumeBoards.scope, scope));
  await db.delete(lumeBoardRooms).where(eq(lumeBoardRooms.scope, scope));
  await db.delete(lumeEnrollments).where(eq(lumeEnrollments.scope, scope));
  await db.delete(lumeParticipants).where(eq(lumeParticipants.scope, scope));
  await db.delete(lumeUsers).where(eq(lumeUsers.id, mentorId));
  await db.delete(lumeFloorDailyMessages).where(eq(lumeFloorDailyMessages.scope, demoScope));
  await db.delete(lumeLuaImages).where(eq(lumeLuaImages.scope, scope));
  await db.delete(lumeEnrollments).where(eq(lumeEnrollments.scope, demoScope));
  await db.delete(lumeParticipants).where(eq(lumeParticipants.scope, demoScope));
  await pool.end();
});

test("uploads temporários validam formato, tamanho, isolamento por conta e demo fechada", async () => {
  const wrongType = await request("participant", "/lua/images", "POST", {
    name: "foto.gif", size: 100, contentType: "image/gif",
  });
  assert.equal(wrongType.status, 400);
  const tooLarge = await request("participant", "/lua/images", "POST", {
    name: "foto.jpg", size: 10 * 1024 * 1024 + 1, contentType: "image/jpeg",
  });
  assert.equal(tooLarge.status, 400);
  const demoUpload = await request("demoParticipant", "/lua/images", "POST", {
    name: "foto.jpg", size: 100, contentType: "image/jpeg",
  });
  assert.equal(demoUpload.status, 403);

  await db.insert(lumeLuaImages).values({
    id: privateImageId,
    scope,
    ownerId: actors.participant!.userId,
    name: "fixture-private.jpg",
    size: 100,
    contentType: "image/jpeg",
    objectPath: "private/test-only/never-download.jpg",
    ready: false,
    expiresAt: new Date(Date.now() + 60_000),
  });
  const crossAccount = await request("otherParticipant", `/lua/images/${privateImageId}/complete`, "POST");
  assert.equal(crossAccount.status, 404, "outra conta não descobre nem conclui o anexo");
});

test("organizar o dia valida até cinco destinos e propostas de arquivo respeitam a conta", async () => {
  const task = (title: string) => ({
    title,
    description: "",
    boardId: luaBoardId,
    sectionId: luaSectionId,
    dueDate: null,
    dueTime: null,
    priority: "medium",
    status: "week",
  });
  nextLuaToolCall = {
    name: "prepare_day_plan",
    arguments: { tasks: [1, 2, 3, 4, 5].map((index) => task(`Passo fictício ${index}`)) },
  };
  const plan = await request("admin", "/lua/chat", "POST", { message: "Organizar meu dia em alguns passos." });
  assert.equal(plan.status, 200, JSON.stringify(plan.data));
  assert.equal(plan.data.proposal.kind, "organize_day");
  assert.equal(plan.data.proposal.tasks.length, 5);
  assert.equal((await db.select().from(lumeTasks).where(eq(lumeTasks.scope, scope))).length, 1, "preparar não cria tarefas");

  nextLuaToolCall = {
    name: "prepare_day_plan",
    arguments: { tasks: [1, 2, 3, 4, 5, 6].map((index) => task(`Passo fictício ${index}`)) },
  };
  const tooMany = await request("admin", "/lua/chat", "POST", { message: "Organizar seis passos." });
  assert.equal(tooMany.status, 200);
  assert.equal(tooMany.data.proposal, null);
  assert.equal((await db.select().from(lumeTasks).where(eq(lumeTasks.scope, scope))).length, 1);

  const archiveArgs = {
    kind: "archive", taskId: luaAdminTaskId, boardId: null, sectionId: null,
    title: null, description: null, dueDate: null, dueTime: null, priority: null, status: null,
  };
  nextLuaToolCall = { name: "prepare_task_action", arguments: archiveArgs };
  const archive = await request("admin", "/lua/chat", "POST", { message: "Arquive esta tarefa." });
  assert.equal(archive.status, 200);
  assert.equal(archive.data.proposal.kind, "archive");
  assert.equal((await db.select().from(lumeTasks).where(eq(lumeTasks.id, luaAdminTaskId)))[0]?.archived, false);

  classifierRisk = false;
  nextLuaToolCall = { name: "prepare_task_action", arguments: archiveArgs };
  const privateTask = await request("participant", "/lua/chat", "POST", { message: "Arquive a tarefa privada de outra conta." });
  classifierRisk = true;
  assert.equal(privateTask.status, 200);
  assert.equal(privateTask.data.proposal, null);
  assert.doesNotMatch(privateTask.data.message, /Tarefa fictícia privada/);
});

test("a mensagem inicial abre como fallback e fica em cache sem uma segunda chamada", async () => {
  const path = `/participants/${participantId}/floor/daily-message`;
  const beforeCalls = providerCalls;
  const initial = await request("participant", path);
  assert.equal(initial.status, 200, JSON.stringify(initial.data));
  assert.ok(initial.data.message);
  assert.equal(initial.data.shouldPrepare, true);
  providerDelayMs = 40;
  const [prepared, concurrent] = await Promise.all([
    request("participant", path, "POST"),
    request("participant", path, "POST"),
  ]);
  providerDelayMs = 0;
  assert.equal(prepared.status, 200, JSON.stringify(prepared.data));
  const aiResult = [prepared, concurrent].find((result) => result.data.source === "ai");
  assert.ok(aiResult, JSON.stringify([prepared.data, concurrent.data]));
  assert.equal(aiResult!.data.shouldPrepare, false);
  assert.match(aiResult!.data.message, /^Pessoa,/);
  assert.equal(providerCalls, beforeCalls + 1);
  const input = providerInputs.at(-1) ?? "";
  assert.equal(input.includes("Pessoa Fictícia"), false);
  assert.equal(input.includes(`${participantId}@example.invalid`), false);
  assert.equal(input.includes("Pessoa,"), false);
  const cached = await request("participant", path);
  assert.equal(cached.data.message, aiResult!.data.message);
  assert.equal(cached.data.source, "ai");
  assert.equal(cached.data.shouldPrepare, false);
  assert.equal(concurrent.status, 200);
  await request("participant", path, "POST");
  assert.equal(providerCalls, beforeCalls + 1, "preparação repetida não chama a Lua novamente");
  const rows = await db.select().from(lumeFloorDailyMessages).where(and(
    eq(lumeFloorDailyMessages.scope, scope), eq(lumeFloorDailyMessages.participantId, participantId),
    eq(lumeFloorDailyMessages.messageDate, today),
  ));
  assert.equal(rows.length, 1);
});

test("a demonstração usa apenas estado fictício e não chama a Lua", async () => {
  const beforeCalls = providerCalls;
  const path = `/participants/${demoParticipantId}/floor/daily-message`;
  const initial = await request("demoParticipant", path);
  assert.equal(initial.status, 200);
  assert.ok(initial.data.message);
  const prepared = await request("demoParticipant", path, "POST");
  assert.equal(prepared.status, 200);
  assert.equal(prepared.data.source, "fixed");
  assert.equal(prepared.data.shouldPrepare, false);
  assert.equal(providerCalls, beforeCalls);
  const rows = await db.select().from(lumeFloorDailyMessages).where(eq(lumeFloorDailyMessages.scope, demoScope));
  assert.equal(rows.length, 1);
});

test("mensagens fixas acolhem um dia difícil, celebram retorno e podem lembrar o compromisso", () => {
  const input = {
    date: "2026-12-18", firstName: "", privateName: "", floorItems: [], checkins: [],
    weeklyCommitment: "Falar com uma pessoa de confiança", previousResponse: null, commitmentAllowed: true,
  };
  const difficult = fixedFriendMessage({
    ...input, participantId: "fixture-difficult",
    checkins: [{ date: "2026-12-17", completed: false, state: "difficult" }],
  });
  assert.match(difficult.message, /ontem|hoje/i);
  assert.equal(difficult.usesCommitment, false);

  const returned = fixedFriendMessage({
    ...input, participantId: "fixture-return",
    checkins: [
      { date: "2026-12-13", completed: true, state: "well" },
      { date: "2026-12-16", completed: true, state: "well" },
    ],
  });
  assert.match(returned.message, /volt|retorn/i);
  assert.equal(returned.usesCommitment, false);

  const commitment = Array.from({ length: 1000 }, (_, index) => fixedFriendMessage({
    ...input, participantId: `fixture-commitment-${index}`,
  })).find((message) => message.usesCommitment);
  assert.ok(commitment);
  assert.match(commitment!.message, /combinou/);
});

test("Lua desativada mantém a mensagem fixa e não faz chamada externa", async () => {
  const beforeCalls = providerCalls;
  process.env.LUME_AI_ENABLED = "false";
  const path = `/participants/${disabledParticipantId}/floor/daily-message`;
  try {
    const initial = await request("disabledParticipant", path);
    assert.ok(initial.data.message);
    const prepared = await request("disabledParticipant", path, "POST");
    assert.equal(prepared.status, 200);
    assert.equal(prepared.data.source, "fixed");
    assert.equal(prepared.data.shouldPrepare, false);
    assert.equal(providerCalls, beforeCalls);
  } finally {
    process.env.LUME_AI_ENABLED = "true";
  }
});

test("tom proibido usa fallback e a semana limita menções ao compromisso", async () => {
  const unsafeId = isolatedParticipantId;
  friendCandidate = { message: "Você precisa se esforçar mais.", usesCommitment: false };
  const unsafePath = `/participants/${unsafeId}/floor/daily-message`;
  await request("isolatedParticipant", unsafePath);
  const unsafe = await request("isolatedParticipant", unsafePath, "POST");
  assert.equal(unsafe.status, 200);
  assert.equal(unsafe.data.source, "fixed");
  assert.doesNotMatch(unsafe.data.message, /precisa|deveria|culpa|falha/i);
  const beforeReply = providerCalls;
  const done = await request("isolatedParticipant", `${unsafePath}/${unsafe.data.id}/response`, "POST", { response: "done" });
  assert.equal(done.status, 200);
  assert.equal(done.data.replyText, "Que bom saber. Obrigada por me contar.");
  assert.equal(providerCalls, beforeReply, "resposta rápida não consulta a IA");

  const weekStart = weekStartInSaoPaulo(today);
  await db.insert(lumeFloorWeeklyCommitments).values({
    id: randomUUID(), scope, participantId: otherParticipantId, weekStart,
    text: "Conversar com alguém de confiança", version: 1, authorId: actors.otherParticipant!.userId,
    authorName: "Conta de teste",
  });
  const yesterday = new Date(`${today}T00:00:00.000Z`);
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  for (const day of [weekStart, yesterday.toISOString().slice(0, 10)]) {
    await db.insert(lumeFloorDailyMessages).values({
      id: randomUUID(), scope, participantId: otherParticipantId, messageDate: day,
      message: "Oi, como você está?", source: "fixed", usesCommitment: true,
      providerAttemptedAt: new Date(),
    }).onConflictDoNothing();
  }
  friendCandidate = { message: "{compromisso}, como foi?", usesCommitment: true };
  const beforeCalls = providerCalls;
  const cappedPath = `/participants/${otherParticipantId}/floor/daily-message`;
  await request("otherParticipant", cappedPath);
  const capped = await request("otherParticipant", cappedPath, "POST");
  assert.equal(capped.status, 200);
  assert.equal(providerCalls, beforeCalls + 1);
  assert.doesNotMatch(capped.data.message, /combinou|compromisso|passo da semana/i);
  assert.equal(providerInputs.at(-1)?.includes('"weeklyCommitment":null'), true);
  assert.equal(validateFriendMessage({ message: "E aquele passo que combinamos?", usesCommitment: false }, true), null);
});

test("preferências permitem dias úteis e pausa por sete dias", async () => {
  assert.equal(friendMessageAllowedToday("weekdays", null, "2026-12-19"), false);
  assert.equal(friendMessageAllowedToday("weekdays", null, "2026-12-21"), true);
  assert.equal(friendMessageAllowedToday("paused", "2026-12-25", "2026-12-24"), false);
  assert.equal(friendMessageAllowedToday("paused", "2026-12-25", "2026-12-25"), true);
  const path = `/participants/${isolatedParticipantId}/floor/message-preference`;
  const weekdays = await request("isolatedParticipant", path, "PUT", { mode: "weekdays" });
  assert.equal(weekdays.status, 200);
  assert.equal(weekdays.data.mode, "weekdays");
  const read = await request("isolatedParticipant", path);
  assert.equal(read.data.mode, "weekdays");
  const pause = await request("isolatedParticipant", path, "PUT", { mode: "pause_7_days" });
  assert.equal(pause.status, 200);
  assert.equal(pause.data.mode, "paused");
  assert.equal(pause.data.pausedUntil, (() => {
    const date = new Date(`${today}T00:00:00.000Z`); date.setUTCDate(date.getUTCDate() + 7); return date.toISOString().slice(0, 10);
  })());
  const message = await request("isolatedParticipant", `/participants/${isolatedParticipantId}/floor/daily-message`);
  assert.equal(message.data.message, null);
  assert.equal(message.data.shouldPrepare, false);
});

test("respostas rápidas são imediatas, conversas reutilizam o alerta diário e isolam contas", async () => {
  const path = `/participants/${participantId}/floor/daily-message`;
  const message = await request("participant", path);
  const beforeCalls = providerCalls;
  const response = await request("participant", `${path}/${message.data.id}/response`, "POST", { response: "want_to_talk" });
  assert.equal(response.status, 200, JSON.stringify(response.data));
  assert.equal(response.data.replyText, "Avisei a sua mentoria. Alguém vai te procurar.");
  assert.equal(providerCalls, beforeCalls, "resposta rápida não chama a Lua");
  const replay = await request("participant", `${path}/${message.data.id}/response`, "POST", { response: "want_to_talk" });
  assert.equal(replay.status, 200);
  const alerts = await db.select().from(lumeFloorCheckinAlerts).where(and(
    eq(lumeFloorCheckinAlerts.scope, scope), eq(lumeFloorCheckinAlerts.participantId, participantId),
    eq(lumeFloorCheckinAlerts.checkinDate, today),
  ));
  assert.equal(alerts.length, 1);
  const mentorNotifications = await db.select().from(lumeNotifications).where(and(
    eq(lumeNotifications.scope, scope), eq(lumeNotifications.recipientId, mentorId),
    eq(lumeNotifications.kind, "floor_checkin"),
  ));
  assert.equal(mentorNotifications.length, 1);
  assert.equal((await request("otherParticipant", `${path}/${message.data.id}/response`, "POST", { response: "not_yet" })).status, 404);

  const otherPath = `/participants/${otherParticipantId}/floor/daily-message`;
  const otherMessage = await request("otherParticipant", otherPath);
  const notYet = await request("otherParticipant", `${otherPath}/${otherMessage.data.id}/response`, "POST", { response: "not_yet" });
  assert.equal(notYet.status, 200);
  assert.equal(notYet.data.replyText, "Tudo bem. Ainda tem semana pela frente.");
  const done = await request("participant", `${path}/${message.data.id}/response`, "POST", { response: "done" });
  assert.equal(done.status, 409, "uma resposta já confirmada não é substituída por reenvio");
});

test("sinais por expressão e classificação criam alertas urgentes deduplicados e protegidos", async () => {
  assert.deepEqual(uniqueCareRecipients([adminId, operationalId], [operationalId, mentorId]), [adminId, operationalId, mentorId]);
  assert.equal(containsCareRiskSignal("Não quero mais viver"), true);
  assert.equal(containsCareRiskSignal("Quero me machucar"), true);
  assert.equal(containsCareRiskSignal("Hoje foi um dia difícil"), false);

  const beforeCalls = providerCalls;
  const explicit = await request("participant", "/lua/chat", "POST", { message: "Estou pensando em me matar." });
  assert.equal(explicit.status, 200, JSON.stringify(explicit.data));
  assert.equal(explicit.data.careUrgent, true);
  assert.match(explicit.data.message, /CVV.*188.*24 horas.*SAMU.*192/i);
  assert.equal(providerCalls, beforeCalls, "expressão direta interrompe antes do provedor");

  classifierRisk = true;
  const classified = await request("participant", "/lua/chat", "POST", { message: "Queria desaparecer para sempre." });
  assert.equal(classified.status, 200, JSON.stringify(classified.data));
  assert.equal(classified.data.careUrgent, true);
  assert.equal(providerTools.at(-1), "classify_care_risk");
  assert.equal(providerInputs.at(-1)?.includes("Pessoa Fictícia"), false);

  const incidents = await db.select().from(lumeCareIncidents).where(and(
    eq(lumeCareIncidents.scope, scope), eq(lumeCareIncidents.participantId, participantId),
  ));
  assert.equal(incidents.length, 1);
  const adminNotifications = await db.select().from(lumeNotifications).where(and(
    eq(lumeNotifications.scope, scope), eq(lumeNotifications.recipientId, adminId),
    eq(lumeNotifications.kind, "care_urgent"),
  ));
  assert.equal(adminNotifications.length, 1);
  const operationalNotifications = await db.select().from(lumeNotifications).where(and(
    eq(lumeNotifications.scope, scope), eq(lumeNotifications.recipientId, operationalId),
    eq(lumeNotifications.kind, "care_urgent"),
  ));
  assert.equal(operationalNotifications.length, 1, "operação recebe o alerta apenas uma vez mesmo com vínculo adicional");
  for (const inactiveId of [bannedOperationalId, lockedOperationalId]) {
    const inactiveNotifications = await db.select().from(lumeNotifications).where(and(
      eq(lumeNotifications.scope, scope), eq(lumeNotifications.recipientId, inactiveId),
      eq(lumeNotifications.kind, "care_urgent"),
    ));
    assert.equal(inactiveNotifications.length, 0, "contas bloqueadas ou banidas não recebem alertas");
  }
  const mentorRows = await request("mentor", "/notifications");
  assert.equal(mentorRows.status, 200);
  assert.equal(mentorRows.data[0].kind, "care_urgent");
  assert.equal(mentorRows.data[0].careStatus, "open");
  const operationalRows = await request("operational", "/notifications");
  assert.equal(operationalRows.status, 200);
  assert.equal(operationalRows.data[0].kind, "care_urgent");
  assert.equal(operationalRows.data[0].careStatus, "open");
  assert.equal((await request("stranger", "/notifications")).data.length, 0);

  const mentorNotification = (await db.select().from(lumeNotifications).where(and(
    eq(lumeNotifications.scope, scope), eq(lumeNotifications.recipientId, mentorId),
    eq(lumeNotifications.kind, "care_urgent"),
  )))[0]!;
  assert.equal((await request("stranger", `/notifications/${mentorNotification.id}/claim`, "POST")).status, 404);
  const claimed = await request("mentor", `/notifications/${mentorNotification.id}/claim`, "POST");
  assert.equal(claimed.status, 200, JSON.stringify(claimed.data));
  assert.equal(claimed.data.claimedByName, actors.mentor!.name);
  assert.ok(claimed.data.claimedAt);
  const replay = await request("mentor", `/notifications/${mentorNotification.id}/claim`, "POST");
  assert.equal(replay.status, 200, "a mesma pessoa pode repetir a confirmação sem sobrescrever");
  const otherClaim = (await db.select().from(lumeNotifications).where(and(
    eq(lumeNotifications.scope, scope), eq(lumeNotifications.recipientId, adminId),
    eq(lumeNotifications.kind, "care_urgent"),
  )))[0]!;
  assert.equal((await request("admin", `/notifications/${otherClaim.id}/claim`, "POST")).status, 409);

  const secondIncident = await request("otherParticipant", "/lua/chat", "POST", { message: "Estou pensando em me matar." });
  assert.equal(secondIncident.status, 200);
  const operationsIncidentNotice = (await db.select().from(lumeNotifications).where(and(
    eq(lumeNotifications.scope, scope), eq(lumeNotifications.recipientId, operationalId),
    eq(lumeNotifications.participantId, otherParticipantId), eq(lumeNotifications.kind, "care_urgent"),
  )))[0]!;
  const operationsClaim = await request("operational", `/notifications/${operationsIncidentNotice.id}/claim`, "POST");
  assert.equal(operationsClaim.status, 200, JSON.stringify(operationsClaim.data));
  assert.equal(operationsClaim.data.claimedByName, actors.operational!.name);
  assert.ok(operationsClaim.data.claimedAt);
  assert.equal((await request("operational", `/notifications/${operationsIncidentNotice.id}/read`, "POST")).status, 200);

  usersApi.getUserList = async () => ({ data: [], totalCount: 0 });
  const noTeam = await request("isolatedParticipant", "/lua/chat", "POST", { message: "Não quero mais viver." });
  assert.equal(noTeam.status, 200);
  assert.match(noTeam.data.message, /CVV.*188.*SAMU.*192/i);
  assert.match(noTeam.data.message, /não consegui avisar a equipe/i);
});

test("stream só começa depois da verificação de cuidado e transmite erro sem esconder a falha", async () => {
  const beforeExplicit = providerCalls;
  const explicit = await requestStream("participant", "/lua/chat/stream", { message: "Não quero mais viver." });
  assert.equal(explicit.status, 200);
  assert.match(explicit.contentType ?? "", /^text\/event-stream/);
  const explicitEvents = explicit.text.split(/\r?\n\r?\n/).filter(Boolean).map((block) =>
    JSON.parse(block.split(/\r?\n/).find((line) => line.startsWith("data:"))!.slice(5)) as Record<string, unknown>);
  assert.equal(explicitEvents.some((event) => event.type === "delta" || event.type === "status"), false);
  const explicitResult = explicitEvents.find((event) => event.type === "result");
  assert.equal(explicitResult?.careUrgent, true);
  assert.match(String(explicitResult?.message), /CVV.*188.*24 horas.*SAMU.*192/i);
  assert.equal(providerCalls, beforeExplicit, "expressão direta não chama IA antes da orientação");

  classifierRisk = true;
  const beforeClassified = providerCalls;
  const classified = await requestStream("participant", "/lua/chat/stream", { message: "Uma frase que depende da classificação." });
  const classifiedEvents = classified.text.split(/\r?\n\r?\n/).filter(Boolean).map((block) =>
    JSON.parse(block.split(/\r?\n/).find((line) => line.startsWith("data:"))!.slice(5)) as Record<string, unknown>);
  assert.equal(providerCalls, beforeClassified + 1, "a classificação de cuidado termina antes de qualquer evento");
  assert.equal(classifiedEvents.some((event) => event.type === "status" || event.type === "delta"), false);
  assert.equal(classifiedEvents.find((event) => event.type === "result")?.careUrgent, true);

  const normal = await requestStream("admin", "/lua/chat/stream", { message: "Me ajude com um próximo passo." });
  assert.equal(normal.status, 200);
  const normalEvents = normal.text.split(/\r?\n\r?\n/).filter(Boolean).map((block) =>
    JSON.parse(block.split(/\r?\n/).find((line) => line.startsWith("data:"))!.slice(5)) as Record<string, unknown>);
  assert.ok(normalEvents.some((event) => event.type === "status"));
  assert.equal(normalEvents.find((event) => event.type === "delta")?.text, "Uma resposta em andamento.");
  assert.ok(normalEvents.some((event) => event.type === "result"));

  streamProviderFails = true;
  try {
    const failed = await requestStream("admin", "/lua/chat/stream", { message: "Tente de novo." });
    const failedEvents = failed.text.split(/\r?\n\r?\n/).filter(Boolean).map((block) =>
      JSON.parse(block.split(/\r?\n/).find((line) => line.startsWith("data:"))!.slice(5)) as Record<string, unknown>);
    assert.ok(failedEvents.some((event) => event.type === "error"));
    assert.equal(failedEvents.some((event) => event.type === "result"), false);
  } finally {
    streamProviderFails = false;
  }
});
