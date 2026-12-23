import { luaAlma } from "../lib/lua-alma";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type { AddressInfo } from "node:net";
import express from "express";
import { and, eq } from "drizzle-orm";
import { clerkClient } from "@clerk/express";
import {
  db, pool, lumeAssignments, lumeCareIncidents, lumeConsents, lumeEnrollments, lumeFloorCheckinAlerts, lumeLuaActions, lumePersonalReminders,
  lumeFloorCheckins, lumeFloorDailyMessages, lumeFloorMessagePreferences, lumeFloorWeeklyCommitments,
  lumeBoardRooms, lumeBoards, lumeBoardSections, lumeLuaImages, lumeNotifications, lumeParticipants, lumeTasks, lumeUsers,
  lumePersonalCalendarEvents,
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
import luaRoutes, { isSimpleLuaRequest } from "../routes/lume-lua";
import { luaToolDefinitions, parseLuaToolArguments } from "../lib/lume-lua-tools";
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
const luaSectionLaterId = randomUUID();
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
  noConsent: actor("participant", isolatedParticipantId, `no-consent:${isolatedParticipantId}`),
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
let nextLuaToolCall: { name: string; arguments: unknown; callId?: string } | null = null;
let nextLuaToolCalls: Array<{ name: string; arguments: unknown; callId: string }> | null = null;
let friendCandidate: unknown = { message: "{primeiro_nome}, {compromisso}, como foi?", usesCommitment: true };
let classifierRisk = true;
const providerInputs: string[] = [];
const providerTools: string[] = [];
const providerFunctionOutputOrder: string[] = [];
const providerFunctionOutputBodies: Array<{ callId: string; output: string }> = [];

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
    termVersion: "beta-2027-01b", acceptedAt: new Date(),
  })));
  await db.insert(lumeParticipants).values({
    id: demoParticipantId, scope: demoScope, ownerId: "owner:message-demo",
    name: "Demonstração Fictícia", email: `${demoParticipantId}@example.invalid`,
  });
  await db.insert(lumeBoardRooms).values({ id: luaRoomId, scope, ownerId: adminId, name: "Quadros de teste", visibility: "private", isPersonal: true });
  await db.insert(lumeBoards).values({ id: luaBoardId, scope, roomId: luaRoomId, name: "Quadro fictício", isDefault: true });
  await db.insert(lumeBoardSections).values({ id: luaSectionId, scope, boardId: luaBoardId, name: "Hoje", status: "week" });
  await db.insert(lumeBoardSections).values({ id: luaSectionLaterId, scope, boardId: luaBoardId, name: "Depois", status: "later", position: 1 });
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
      if (Array.isArray(body.input)) {
        for (const item of body.input) {
          if (!item || typeof item !== "object" || (item as { type?: unknown }).type !== "function_call_output" ||
              typeof (item as { call_id?: unknown }).call_id !== "string" ||
              typeof (item as { output?: unknown }).output !== "string") continue;
          const callId = (item as { call_id: string }).call_id;
          providerFunctionOutputOrder.push(callId);
          providerFunctionOutputBodies.push({ callId, output: (item as { output: string }).output });
        }
      }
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
          type: "function_call", call_id: action.callId ?? "lua-fixture-call", name: action.name, arguments: JSON.stringify(action.arguments),
        }] }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (nextLuaToolCalls) {
        const actions = nextLuaToolCalls;
        nextLuaToolCalls = null;
        return new Response(JSON.stringify({ id: "lua-tools-batch-fixture", output: actions.map((action) => ({
          type: "function_call",
          call_id: action.callId,
          name: action.name,
          arguments: JSON.stringify(action.arguments),
        })) }), { status: 200, headers: { "Content-Type": "application/json" } });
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
  await db.delete(lumePersonalReminders).where(eq(lumePersonalReminders.scope, scope));
  await db.delete(lumePersonalCalendarEvents).where(eq(lumePersonalCalendarEvents.scope, scope));
  await db.delete(lumeLuaActions).where(eq(lumeLuaActions.scope, scope));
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
  const task = (titulo: string) => ({ titulo, descricao: "", data: null, horario: null });
  nextLuaToolCall = {
    name: "organizar_dia",
    arguments: { tarefas: [1, 2, 3, 4, 5].map((index) => task(`Passo fictício ${index}`)) },
  };
  const plan = await request("admin", "/lua/chat", "POST", { message: "Organizar meu dia em alguns passos." });
  assert.equal(plan.status, 200, JSON.stringify(plan.data));
  assert.equal(plan.data.proposal.kind, "organize_day");
  assert.equal(plan.data.proposal.tasks.length, 5);
  assert.equal((await db.select().from(lumeTasks).where(eq(lumeTasks.scope, scope))).length, 1, "preparar não cria tarefas");

  nextLuaToolCall = {
    name: "mover_tarefa",
    arguments: { tarefaId: luaAdminTaskId, quadroId: luaBoardId, colunaId: luaSectionLaterId },
    callId: "move-task-proposal",
  };
  const move = await request("admin", "/lua/chat", "POST", { message: "Acho que essa tarefa ficaria melhor em Depois." });
  assert.equal(move.status, 200);
  assert.equal(move.data.proposal.kind, "move");
  assert.equal((await db.select().from(lumeTasks).where(eq(lumeTasks.id, luaAdminTaskId)))[0]?.sectionId, luaSectionId);

  nextLuaToolCall = {
    name: "organizar_dia",
    arguments: { tarefas: [1, 2, 3, 4, 5, 6].map((index) => task(`Passo fictício ${index}`)) },
  };
  const tooMany = await request("admin", "/lua/chat", "POST", { message: "Organizar seis passos." });
  assert.equal(tooMany.status, 200);
  assert.equal(tooMany.data.proposal, null);
  assert.equal((await db.select().from(lumeTasks).where(eq(lumeTasks.scope, scope))).length, 1);

  const archiveArgs = { tarefaId: luaAdminTaskId };
  nextLuaToolCall = { name: "arquivar_tarefa", arguments: archiveArgs };
  const archive = await request("admin", "/lua/chat", "POST", { message: "Arquive esta tarefa." });
  assert.equal(archive.status, 200);
  assert.equal(archive.data.proposal.kind, "archive");
  assert.equal((await db.select().from(lumeTasks).where(eq(lumeTasks.id, luaAdminTaskId)))[0]?.archived, false);

  classifierRisk = false;
  nextLuaToolCall = { name: "arquivar_tarefa", arguments: archiveArgs };
  const privateTask = await request("participant", "/lua/chat", "POST", { message: "Arquive a tarefa privada de outra conta." });
  classifierRisk = true;
  assert.equal(privateTask.status, 200);
  assert.equal(privateTask.data.proposal, null);
  assert.doesNotMatch(privateTask.data.message, /Tarefa fictícia privada/);
});

test("leituras da mesma rodada isolam falhas e devolvem resultados na ordem do modelo", async () => {
  providerFunctionOutputOrder.length = 0;
  providerFunctionOutputBodies.length = 0;
  nextLuaToolCall = null;
  nextLuaToolCalls = [
    {
      name: "ver_quadro",
      arguments: { boardId: "quadro-inexistente" },
      callId: "batch-board",
    },
    {
      name: "buscar_tarefas",
      arguments: {
        texto: null, status: null, periodo: "todas", coluna: null,
        atrasadas: false, hoje: false, semana: false,
      },
      callId: "batch-search",
    },
  ];
  const response = await request("admin", "/lua/chat", "POST", {
    message: "Veja minhas tarefas e meu quadro.",
  });
  assert.equal(response.status, 200, JSON.stringify(response.data));
  assert.deepEqual(providerFunctionOutputOrder.slice(-2), ["batch-board", "batch-search"]);
  const batchOutputs = providerFunctionOutputBodies.slice(-2);
  assert.match(batchOutputs[0]!.output, /Esse quadro não está disponível/);
  assert.match(batchOutputs[1]!.output, /tarefas/);
});

test("ações Lua explícitas são idempotentes, podem ser desfeitas e não atravessam contas", async () => {
  classifierRisk = false;
  const ownSearch = {
    texto: "Tarefa fictícia privada", status: null, periodo: null, coluna: null,
    atrasadas: false, hoje: false, semana: false,
  };
  nextLuaToolCall = { name: "buscar_tarefas", arguments: ownSearch };
  const hidden = await request("participant", "/lua/chat", "POST", { message: "Procure a tarefa fictícia privada." });
  assert.equal(hidden.status, 200, JSON.stringify(hidden.data));
  assert.doesNotMatch(providerInputs.at(-1) ?? "", /Tarefa fictícia privada/);

  const taskArgs = { titulo: "Ligar para a Aline", descricao: "", data: null, horario: null };
  nextLuaToolCall = { name: "criar_tarefa", arguments: taskArgs, callId: "create-aline-task" };
  const created = await request("participant", "/lua/chat", "POST", { message: "Cria uma tarefa para ligar para a Aline." });
  assert.equal(created.status, 200, JSON.stringify(created.data));
  assert.equal(created.data.actions.length, 1);
  const actionId = created.data.actions[0].id as string;
  const ownTask = await db.select().from(lumeTasks).where(and(
    eq(lumeTasks.scope, scope), eq(lumeTasks.ownerId, actors.participant!.userId),
  ));
  assert.equal(ownTask.length, 1);
  assert.equal(ownTask[0]?.visibility, "private");

  nextLuaToolCall = { name: "criar_tarefa", arguments: taskArgs, callId: "create-aline-task" };
  const replay = await request("participant", "/lua/chat", "POST", { message: "Cria uma tarefa para ligar para a Aline." });
  assert.equal(replay.status, 200);
  assert.equal((await db.select().from(lumeTasks).where(and(
    eq(lumeTasks.scope, scope), eq(lumeTasks.ownerId, actors.participant!.userId),
  ))).length, 1, "repetir o mesmo tool call não duplica a tarefa");

  nextLuaToolCall = { name: "criar_tarefa", arguments: { ...taskArgs, titulo: "Outra tarefa" }, callId: "create-aline-task" };
  const reused = await request("participant", "/lua/chat", "POST", { message: "Cria outra tarefa." });
  assert.equal(reused.status, 200);
  assert.equal((await db.select().from(lumeTasks).where(and(
    eq(lumeTasks.scope, scope), eq(lumeTasks.ownerId, actors.participant!.userId),
  ))).length, 1, "o mesmo ID não pode ser reutilizado com outros argumentos");

  const duplicateId = randomUUID();
  await db.insert(lumeTasks).values({
    id: duplicateId, scope, ownerId: actors.participant!.userId,
    title: taskArgs.titulo, status: "week", visibility: "private",
  });
  nextLuaToolCall = { name: "concluir_tarefa", arguments: { tarefaId: ownTask[0]!.id }, callId: "ambiguous-completion" };
  const ambiguous = await request("participant", "/lua/chat", "POST", { message: "Conclui a tarefa Ligar para a Aline." });
  assert.equal(ambiguous.status, 200);
  assert.match(providerInputs.at(-1) ?? "", /mesmo t[ií]tulo/);
  await db.delete(lumeTasks).where(eq(lumeTasks.id, duplicateId));

  const actions = await request("participant", "/lua/actions");
  assert.equal(actions.status, 200);
  assert.equal(actions.data[0]?.id, actionId);
  const undo = await request("participant", `/lua/actions/${actionId}/undo`, "POST");
  assert.equal(undo.status, 200);
  assert.equal(undo.data.undone, true);
  const archived = await db.select().from(lumeTasks).where(eq(lumeTasks.id, ownTask[0]!.id)).limit(1);
  assert.equal(archived[0]?.archived, true);

  nextLuaToolCall = {
    name: "criar_lembrete",
    arguments: { titulo: "Ligar para a Aline", descricao: "", data: today, horario: "12:00" },
    callId: "create-aline-reminder",
  };
  const reminder = await request("participant", "/lua/chat", "POST", {
    message: "Me lembra amanhã às 10 de ligar para a Aline.",
  });
  assert.equal(reminder.status, 200, JSON.stringify(reminder.data));
  assert.equal(reminder.data.actions.length, 1, JSON.stringify({ response: reminder.data, provider: providerInputs.slice(-3) }));
  const [savedReminder] = await db.select().from(lumePersonalReminders).where(eq(lumePersonalReminders.scope, scope));
  assert.ok(savedReminder);
  const tomorrow = new Date(`${today}T12:00:00Z`);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  const localParts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(savedReminder!.remindAt).map(({ type, value }) => [type, value]));
  assert.equal(`${localParts.year}-${localParts.month}-${localParts.day}`, tomorrow.toISOString().slice(0, 10));
  assert.equal(localParts.hour, "10", "o servidor substitui data e hora do modelo pelas referências explícitas da pessoa");
  await db.update(lumePersonalReminders).set({ remindAt: new Date(Date.now() - 60_000) })
    .where(eq(lumePersonalReminders.id, savedReminder!.id));
  const notificationList = await request("participant", "/notifications");
  const reminderNotice = notificationList.data.find((item: any) => item.kind === "reminder");
  assert.ok(reminderNotice);
  assert.match(reminderNotice.id, /^lua-reminder:/);
  assert.equal((await request("participant", `/notifications/${reminderNotice.id}/read`, "POST")).status, 200);
  assert.equal((await request("participant", `/lua/actions/${reminder.data.actions[0].id}/undo`, "POST")).status, 200);
  assert.equal((await db.select().from(lumePersonalReminders).where(eq(lumePersonalReminders.id, savedReminder!.id))).length, 0);

  await db.insert(lumePersonalCalendarEvents).values({
    id: randomUUID(),
    scope,
    userId: actors.participant!.userId,
    title: "Compromisso já marcado",
    description: "",
    startsAt: new Date(`${tomorrow.toISOString().slice(0, 10)}T13:30:00.000Z`),
    endsAt: new Date(`${tomorrow.toISOString().slice(0, 10)}T13:45:00.000Z`),
    status: "scheduled",
    version: 1,
  });
  nextLuaToolCall = {
    name: "criar_compromisso",
    arguments: { titulo: "Conversa com Aline", descricao: "", data: today, inicio: "12:00", fim: "13:00" },
    callId: "conflicting-calendar-call",
  };
  const conflict = await request("participant", "/lua/chat", "POST", {
    message: "Agenda uma conversa com a Aline amanhã das 10 às 11.",
  });
  assert.equal(conflict.status, 200);
  assert.match(providerInputs.at(-1) ?? "", /conflito.*pergunte.*hor[aá]rio/i);
  assert.equal((await db.select().from(lumePersonalCalendarEvents).where(and(
    eq(lumePersonalCalendarEvents.scope, scope), eq(lumePersonalCalendarEvents.userId, actors.participant!.userId),
  ))).length, 1, "conflito não cria bloco");

  nextLuaToolCall = { name: "concluir_tarefa", arguments: { tarefaId: luaAdminTaskId }, callId: "foreign-task-call" };
  const foreignTask = await request("participant", "/lua/chat", "POST", { message: "Concluir essa tarefa." });
  assert.equal(foreignTask.status, 200);
  assert.match(providerInputs.at(-1) ?? "", /Não encontrei essa tarefa no seu espaço/);
  assert.doesNotMatch(providerInputs.at(-1) ?? "", /Tarefa fictícia privada/);

  nextLuaToolCall = { name: "criar_tarefa", arguments: taskArgs, callId: "care-blocked-task" };
  const careBefore = await db.select().from(lumeTasks).where(eq(lumeTasks.scope, scope));
  classifierRisk = true;
  const care = await request("participant", "/lua/chat", "POST", { message: "Estou pensando em me machucar. Cria essa tarefa." });
  classifierRisk = false;
  assert.equal(care.status, 200);
  assert.equal(care.data.careUrgent, true);
  assert.equal((await db.select().from(lumeTasks).where(eq(lumeTasks.scope, scope))).length, careBefore.length);

  const noConsent = await request("noConsent", "/lua/chat", "POST", { message: "Cria uma tarefa." });
  assert.equal(noConsent.status, 403);
  assert.match(noConsent.data.error, /termo|consentimento/i);
  nextLuaToolCall = null;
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
  const shiftDays = (date: string, days: number) => {
    const shifted = new Date(`${date}T00:00:00.000Z`);
    shifted.setUTCDate(shifted.getUTCDate() + days);
    return shifted.toISOString().slice(0, 10);
  };
  // Two earlier mentions only fit in the same week from Wednesday on. On Monday and
  // Tuesday the test checks the other side of the rule: last week's mentions do not count.
  const capReachable = shiftDays(weekStart, 2) <= today;
  const earlierMentions = capReachable ? [weekStart, shiftDays(today, -1)] : [shiftDays(weekStart, -1), shiftDays(weekStart, -2)];
  for (const day of earlierMentions) {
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
  if (capReachable) {
    assert.doesNotMatch(capped.data.message, /combinou|compromisso|passo da semana/i);
    assert.equal(providerInputs.at(-1)?.includes('"weeklyCommitment":null'), true);
  } else {
    assert.equal(providerInputs.at(-1)?.includes('"weeklyCommitment":null'), false, "menções da semana passada não contam");
  }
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
  const toolsBeforeClassified = providerTools.length;
  const classified = await request("participant", "/lua/chat", "POST", { message: "Queria desaparecer para sempre." });
  assert.equal(classified.status, 200, JSON.stringify(classified.data));
  assert.equal(classified.data.careUrgent, true);
  assert.equal(classified.data.action, null, "com risco, nenhuma ação é executada");
  assert.ok(providerTools.slice(toolsBeforeClassified).includes("classify_care_risk"), "o classificador rodou em paralelo");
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

test("stream roda em paralelo à verificação de cuidado, troca a resposta quando há risco e transmite erro sem esconder a falha", async () => {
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
  assert.ok(providerCalls >= beforeClassified + 1, "a classificação de cuidado foi chamada");
  const classifiedResult = classifiedEvents.find((event) => event.type === "result");
  assert.equal(classifiedResult?.careUrgent, true);
  assert.match(String(classifiedResult?.message), /CVV.*188.*24 horas.*SAMU.*192/i);
  const replaceIndex = classifiedEvents.findIndex((event) => event.type === "replace" && event.careUrgent === true);
  assert.ok(replaceIndex >= 0, "o texto já exibido é substituído pela mensagem de cuidado");
  assert.equal(classifiedEvents.slice(replaceIndex + 1).some((event) => event.type === "delta"), false,
    "nada da resposta normal aparece depois da troca");
  assert.equal(classifiedEvents.some((event) => String(event.type).startsWith("action_")), false, "nenhuma ação com risco");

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

test("Lua move na hora quando o pedido é claro, desfaz e respeita o quadro aberto na tela", async () => {
  classifierRisk = false;
  nextLuaToolCall = {
    name: "mover_tarefa",
    arguments: { tarefaId: luaAdminTaskId, quadroId: luaBoardId, colunaId: luaSectionLaterId },
    callId: "move-task-now",
  };
  const moved = await request("admin", "/lua/chat", "POST", { message: "Manda essa tarefa pra coluna Depois." });
  assert.equal(moved.status, 200, JSON.stringify(moved.data));
  assert.equal(moved.data.proposal, null);
  assert.equal(moved.data.actions.length, 1);
  let task = (await db.select().from(lumeTasks).where(eq(lumeTasks.id, luaAdminTaskId)))[0]!;
  assert.equal(task.sectionId, luaSectionLaterId);
  assert.equal(task.status, "later");
  const undo = await request("admin", `/lua/actions/${moved.data.actions[0].id}/undo`, "POST");
  assert.equal(undo.status, 200, JSON.stringify(undo.data));
  task = (await db.select().from(lumeTasks).where(eq(lumeTasks.id, luaAdminTaskId)))[0]!;
  assert.equal(task.sectionId, luaSectionId);
  assert.equal(task.status, "week");
  assert.equal(task.archived, false, "desfazer um movimento não arquiva a tarefa");

  nextLuaToolCall = {
    name: "mover_tarefa",
    arguments: { tarefaId: luaAdminTaskId, quadroId: null, colunaId: null },
    callId: "move-task-inbox",
  };
  const inbox = await request("admin", "/lua/chat", "POST", { message: "Tira isso do quadro e joga na caixa de entrada." });
  assert.equal(inbox.status, 200, JSON.stringify(inbox.data));
  task = (await db.select().from(lumeTasks).where(eq(lumeTasks.id, luaAdminTaskId)))[0]!;
  assert.equal(task.boardId, null);
  assert.equal(task.sectionId, null);
  await request("admin", `/lua/actions/${inbox.data.actions[0].id}/undo`, "POST");
  task = (await db.select().from(lumeTasks).where(eq(lumeTasks.id, luaAdminTaskId)))[0]!;
  assert.equal(task.boardId, luaBoardId);

  nextLuaToolCall = {
    name: "mover_tarefa",
    arguments: { tarefaId: luaAdminTaskId, quadroId: luaBoardId, colunaId: luaSectionLaterId },
    callId: "move-other-account",
  };
  const foreign = await request("participant", "/lua/chat", "POST", { message: "Manda essa tarefa pra coluna Depois." });
  assert.equal(foreign.status, 200);
  assert.equal(foreign.data.actions.length, 0);
  assert.equal((await db.select().from(lumeTasks).where(eq(lumeTasks.id, luaAdminTaskId)))[0]?.sectionId, luaSectionId);

  nextLuaToolCall = {
    name: "criar_tarefa",
    arguments: { titulo: "Revisar post", descricao: "", data: null, horario: null, quadroId: null, colunaId: null },
    callId: "create-on-open-board",
  };
  const onBoard = await request("admin", "/lua/chat", "POST", { message: "Cria aqui: revisar post.", screen: "quadro", boardId: luaBoardId });
  assert.equal(onBoard.status, 200, JSON.stringify(onBoard.data));
  const [boardTask] = await db.select().from(lumeTasks).where(and(eq(lumeTasks.scope, scope), eq(lumeTasks.title, "Revisar post")));
  assert.equal(boardTask?.boardId, luaBoardId, "no quadro aberto, a tarefa nasce nele");
  assert.equal(boardTask?.origin, "lua");

  nextLuaToolCall = {
    name: "criar_tarefa",
    arguments: { titulo: "Comprar pão", descricao: "", data: null, horario: null, quadroId: null, colunaId: null },
    callId: "create-on-foreign-board",
  };
  const foreignBoard = await request("participant", "/lua/chat", "POST", { message: "Cria aqui: comprar pão.", screen: "quadro", boardId: luaBoardId });
  assert.equal(foreignBoard.status, 200, JSON.stringify(foreignBoard.data));
  const [inboxTask] = await db.select().from(lumeTasks).where(and(eq(lumeTasks.scope, scope), eq(lumeTasks.title, "Comprar pão")));
  assert.equal(inboxTask?.boardId, null, "quadro de outra pessoa é ignorado e a tarefa vai para a caixa de entrada");
  nextLuaToolCall = {
    name: "criar_tarefa",
    arguments: { titulo: "Pagar a conta de luz", descricao: "", data: null, horario: null, quadroId: null, colunaId: null },
    callId: "empty-head-item",
  };
  const emptied = await request("admin", "/lua/chat", "POST", { message: "a conta de luz que vence, o dentista, a Aline", screen: "esvaziar", boardId: luaBoardId });
  assert.equal(emptied.status, 200, JSON.stringify(emptied.data));
  assert.equal(emptied.data.proposal, null, "esvaziar a cabeça grava direto, com Desfazer");
  const [emptiedTask] = await db.select().from(lumeTasks).where(and(eq(lumeTasks.scope, scope), eq(lumeTasks.title, "Pagar a conta de luz")));
  assert.equal(emptiedTask?.boardId, null, "no esvaziar, tudo cai na caixa de entrada");
  await db.delete(lumeTasks).where(and(eq(lumeTasks.scope, scope), eq(lumeTasks.title, "Pagar a conta de luz")));
  await db.delete(lumeTasks).where(and(eq(lumeTasks.scope, scope), eq(lumeTasks.title, "Revisar post")));
  await db.delete(lumeTasks).where(and(eq(lumeTasks.scope, scope), eq(lumeTasks.title, "Comprar pão")));
  classifierRisk = true;
});

test("a Lua conhece a caminhada da pessoa e lembra da própria fala, sem nunca enviar o nome", async () => {
  classifierRisk = false;
  await db.update(lumeParticipants).set({
    pointA: "Pessoa vive adiando tudo e se cobra demais",
    pointB: "Terminar o curso com calma",
    membershipTenure: "one_to_three_months",
  }).where(and(eq(lumeParticipants.scope, scope), eq(lumeParticipants.id, participantId)));
  const before = providerInputs.length;
  const reply = await request("participant", "/lua/chat", "POST", {
    message: "Hoje não rendeu nada e estou desanimado.",
    screen: "inicio",
    history: [
      { role: "user", content: "Oi" },
      { role: "assistant", content: "Oi Pessoa, que bom te ver por aqui." },
    ],
  });
  assert.equal(reply.status, 200, JSON.stringify(reply.data));
  const chatInput = providerInputs.slice(before).find((input) => input.includes("sobreAPessoa")) ?? "";
  assert.match(chatInput, /Terminar o curso com calma/);
  assert.match(chatInput, /de um a três meses/);
  assert.match(chatInput, /\[nome removido\] vive adiando/);
  assert.match(chatInput, /"role":"assistant"/);
  assert.match(chatInput, /Oi \{\{PRIMEIRO_NOME\}\}, que bom/);
  const alma = luaAlma().join("\n");
  assert.match(alma, /Destrava/, "o método do Vitor faz parte da Lua");
  assert.match(alma, /Deixe ela falar primeiro/, "abre como amiga, sem menu");
  assert.match(alma, /tipo conquista, sem perguntar/, "a evidência é guardada na hora");
  assert.match(chatInput, /tomorrowTasks/, "a Lua vê o que vem amanhã para poder antecipar");
  assert.equal(chatInput.includes("Pessoa Fictícia"), false);
  assert.equal(chatInput.includes("Oi Pessoa"), false);
  assert.equal(chatInput.includes(`${participantId}@example.invalid`), false);
  await db.update(lumeParticipants).set({ pointA: "", pointB: "", membershipTenure: null })
    .where(and(eq(lumeParticipants.scope, scope), eq(lumeParticipants.id, participantId)));
  classifierRisk = true;
});

test("a Lua prepara um documento pronto: volta na resposta para virar PDF, com o nome trocado no servidor e nada gravado", async () => {
  classifierRisk = false;
  nextLuaToolCall = {
    name: "preparar_documento",
    arguments: { titulo: "Pauta de {{PRIMEIRO_NOME}} para a reunião", tipo: "pauta", secoes: [{ titulo: "O que levar", texto: null, itens: ["Notebook carregado", "Lista do beta"] }] },
  };
  const reply = await request("participant", "/lua/chat", "POST", { message: "Tenho reunião às 9. Prepara uma pauta em PDF pra mim?", screen: "inicio" });
  assert.equal(reply.status, 200, JSON.stringify(reply.data));
  const data = reply.data as { documents: Array<{ id: string; titulo: string; tipo: string; secoes: Array<{ itens: string[] }> }>; actions: unknown[]; proposal: unknown };
  assert.equal(data.documents.length, 1);
  assert.match(data.documents[0].titulo, /^Pauta de [^{\s]+ para a reunião$/, "o marcador vira o primeiro nome no servidor");
  assert.equal(data.documents[0].tipo, "pauta");
  assert.deepEqual(data.documents[0].secoes[0].itens, ["Notebook carregado", "Lista do beta"]);
  assert.equal(data.actions.length, 0, "preparar um documento não grava nada na Central");
  assert.equal(data.proposal, null);
  assert.equal(isSimpleLuaRequest("anota a pauta da reunião"), false, "documento vai para a Lua inteira");
  classifierRisk = true;
});

test("o documento só existe onde há tela: fica fora da ligação de voz e é validado no servidor", () => {
  assert.ok(luaToolDefinitions("chat").some(({ name }) => name === "preparar_documento"));
  assert.equal(luaToolDefinitions("voice").some(({ name }) => name === "preparar_documento"), false);
  assert.throws(() => parseLuaToolArguments("preparar_documento", { titulo: "Pauta", tipo: "pauta", secoes: [] }));
  assert.throws(() => parseLuaToolArguments("preparar_documento", { titulo: "Pauta", tipo: "contrato", secoes: [{ titulo: null, texto: "x", itens: [] }] }));
  assert.throws(() => parseLuaToolArguments("preparar_documento", { titulo: "Pauta", tipo: "pauta", secoes: [{ titulo: "Vazia", texto: null, itens: [] }] }));
});

test("só comando curto e direto vai para o modelo rápido; conversa usa a Lua inteira", () => {
  assert.equal(isSimpleLuaRequest("cria tarefa comprar pão amanhã"), true);
  assert.equal(isSimpleLuaRequest("Lua, move o dentista pro quadro pessoal"), true);
  assert.equal(isSimpleLuaRequest("oi"), false);
  assert.equal(isSimpleLuaRequest("Como tá meu dia?"), false);
  assert.equal(isSimpleLuaRequest("Não consegui fazer nada hoje"), false);
  assert.equal(isSimpleLuaRequest("coloca isso pra amanhã que hoje travei"), false);
  assert.equal(isSimpleLuaRequest("o que eu tenho hoje"), false);
});
