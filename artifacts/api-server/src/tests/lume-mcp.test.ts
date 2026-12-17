import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import express from "express";
import { and, eq } from "drizzle-orm";
import { ZodError } from "zod";
import {
  db,
  lumeBoardRooms,
  lumeBoards,
  lumeBoardSections,
  lumeMeetings,
  lumeMcpCredentials,
  lumeParticipants,
  lumeTaskOccurrences,
  lumeTasks,
  lumeUsers,
  lumeWorkspaceAuthorities,
} from "@workspace/db";
import { businessDate } from "../lib/lume-catalog";
import type { Context } from "../lib/lume-context";
import { HttpError } from "../lib/lume-context";
import { authenticateMcpToken, createMcpToken, hashMcpToken } from "../lib/lume-mcp-auth";
import { createMcpRouter } from "../routes/lume-mcp";

const scopeA = `fixture:mcp:${randomUUID()}`;
const scopeB = `fixture:mcp:${randomUUID()}`;
const adminA = `fixture-mcp-admin-a:${randomUUID()}`;
const adminB = `fixture-mcp-admin-b:${randomUUID()}`;
const ctxA: Context = {
  scope: scopeA, userId: adminA, name: "Administradora fictícia A", role: "admin",
  demo: false, participantId: null, assignedIds: [], boardRoomIds: [], boardIds: [],
};
const ctxB: Context = {
  scope: scopeB, userId: adminB, name: "Administradora fictícia B", role: "admin",
  demo: false, participantId: null, assignedIds: [], boardRoomIds: [], boardIds: [],
};
const readToken = createMcpToken().token;
const writeToken = createMcpToken().token;
const otherToken = createMcpToken().token;
const revokedToken = createMcpToken().token;
const expiresAfterUseToken = createMcpToken().token;
let expiresAfterUseCount = 0;
const credentialMap = new Map([
  [readToken, { context: ctxA, credentialId: "fixture-read", allowTaskWrites: false }],
  [writeToken, { context: ctxA, credentialId: "fixture-write", allowTaskWrites: true }],
  [otherToken, { context: ctxB, credentialId: "fixture-other", allowTaskWrites: true }],
  [revokedToken, { context: ctxA, credentialId: "fixture-revoked", allowTaskWrites: false }],
]);
const authToken = (token: string) => `Bearer ${token}`;
const jsonHeaders = (token?: string) => ({
  accept: "application/json, text/event-stream",
  "content-type": "application/json",
  ...(token ? { authorization: authToken(token) } : {}),
});
const protocolPost = (id: number, method: string, params: Record<string, unknown> = {}) => ({
  jsonrpc: "2.0", id, method, params,
});

const roomId = randomUUID();
const boardId = randomUUID();
const laterSectionId = randomUUID();
const weekSectionId = randomUUID();
const participantId = randomUUID();
const participantBId = randomUUID();
const authFixtureUserId = randomUUID();
const liveExpireCredentialId = randomUUID();
const liveRevokeCredentialId = randomUUID();
let server: ReturnType<ReturnType<typeof express>["listen"]>;
let base = "";

test("MCP Streamable HTTP lê e grava somente dados fictícios autorizados", async (t) => {
  await db.insert(lumeBoardRooms).values({
    id: roomId, scope: scopeA, ownerId: adminA, name: "Sala MCP fictícia",
    visibility: "private", position: 0,
  });
  await db.insert(lumeBoards).values({
    id: boardId, scope: scopeA, roomId, name: "Quadro MCP fictício",
    fireColor: "#E8641E", iconKey: "flame", customFields: [], position: 0,
  });
  await db.insert(lumeBoardSections).values([
    { id: laterSectionId, scope: scopeA, boardId, name: "Depois", status: "later", position: 0 },
    { id: weekSectionId, scope: scopeA, boardId, name: "Esta semana", status: "week", position: 1 },
  ]);
  await db.insert(lumeParticipants).values([
    {
      id: participantId, scope: scopeA, name: "Iluminado fictício MCP",
      email: `mcp-test-${participantId}@example.invalid`, goal: "Ponto B fictício",
      pointA: "Ponto A fictício", pointB: "Ponto B fictício",
    },
    {
      id: participantBId, scope: scopeB, name: "Outro perfil fictício MCP",
      email: `mcp-test-${participantBId}@example.invalid`, goal: "Outro objetivo fictício",
    },
  ]);
  await db.insert(lumeMeetings).values([
    {
      id: randomUUID(), scope: scopeA, participantId, enrollmentId: null, calendarOwnerId: adminA,
      title: "Encontro fictício passado", type: "individual", startsAt: new Date(Date.now() - 86400000),
      duration: 45, mentor: "Mentor fictício", status: "completed", summary: "NOTA CONFIDENCIAL FICTÍCIA",
      requestId: `past-${randomUUID()}`,
    },
    {
      id: randomUUID(), scope: scopeA, participantId, enrollmentId: null, calendarOwnerId: adminA,
      title: "Encontro fictício futuro", type: "individual", startsAt: new Date(Date.now() + 86400000),
      duration: 50, mentor: "Mentor fictício", status: "scheduled", summary: "NOTA FUTURA FICTÍCIA",
      requestId: `future-${randomUUID()}`,
    },
  ]);

  const app = express();
  app.use(express.json());
  app.use("/api/mcp", createMcpRouter({
    authenticate: async (token) => {
      if (token === expiresAfterUseToken) {
        expiresAfterUseCount += 1;
        return expiresAfterUseCount === 1
          ? { context: ctxA, credentialId: "fixture-expiring", allowTaskWrites: false }
          : null;
      }
      return credentialMap.get(token) ?? null;
    },
  }));
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = error instanceof HttpError ? error.status : error instanceof ZodError ? 400 : 500;
    res.status(status).json({ error: error instanceof Error ? error.message : "Erro" });
  });
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  t.after(async () => {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await db.delete(lumeTaskOccurrences).where(eq(lumeTaskOccurrences.scope, scopeA));
    await db.delete(lumeTasks).where(eq(lumeTasks.scope, scopeA));
    await db.delete(lumeMeetings).where(eq(lumeMeetings.scope, scopeA));
    await db.delete(lumeMeetings).where(eq(lumeMeetings.scope, scopeB));
    await db.delete(lumeParticipants).where(and(
      eq(lumeParticipants.scope, scopeA),
      eq(lumeParticipants.id, participantId),
    ));
    await db.delete(lumeParticipants).where(and(
      eq(lumeParticipants.scope, scopeB),
      eq(lumeParticipants.id, participantBId),
    ));
    await db.delete(lumeBoardSections).where(eq(lumeBoardSections.scope, scopeA));
    await db.delete(lumeBoards).where(eq(lumeBoards.scope, scopeA));
    await db.delete(lumeBoardRooms).where(eq(lumeBoardRooms.scope, scopeA));
    await db.delete(lumeMcpCredentials).where(eq(lumeMcpCredentials.userId, authFixtureUserId));
    await db.delete(lumeWorkspaceAuthorities).where(eq(lumeWorkspaceAuthorities.userId, authFixtureUserId));
    await db.delete(lumeUsers).where(eq(lumeUsers.id, authFixtureUserId));
  });

  async function request(body: unknown, token?: string) {
    const response = await fetch(`${base}/api/mcp`, {
      method: "POST", headers: jsonHeaders(token), body: JSON.stringify(body),
    });
    return { status: response.status, body: response.status === 202 ? null : await response.json() as Record<string, any> };
  }
  async function call(token: string, id: number, name: string, args: Record<string, unknown> = {}) {
    const response = await request(protocolPost(id, "tools/call", { name, arguments: args }), token);
    const result = response.body?.result as { structuredContent?: any; isError?: boolean } | undefined;
    return { status: response.status, ...result };
  }

  await t.test("exige Bearer, inicializa um cliente MCP e diferencia chave só de leitura", async () => {
    const unauthenticated = await request(protocolPost(1, "initialize", {
      protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "fixture-client", version: "1" },
    }));
    assert.equal(unauthenticated.status, 401);

    const initialized = await request(protocolPost(2, "initialize", {
      protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "fixture-client", version: "1" },
    }), readToken);
    assert.equal(initialized.status, 200);
    assert.equal(initialized.body?.result?.protocolVersion, "2025-11-25");

    const notification = await request({ jsonrpc: "2.0", method: "notifications/initialized" }, readToken);
    assert.equal(notification.status, 202);

    const listed = await request(protocolPost(3, "tools/list"), readToken);
    const names = (listed.body?.result?.tools ?? []).map((tool: { name: string }) => tool.name);
    assert.ok(names.includes("buscar_tarefas"));
    assert.ok(names.includes("consultar_iluminado"));
    assert.ok(!names.includes("criar_tarefa"));

    const denied = await call(readToken, 4, "criar_tarefa", {
      boardId, title: "Não deve gravar", idempotencyKey: `readonly-${randomUUID()}`,
    });
    assert.equal(denied.isError, true);
    assert.match(denied.structuredContent.error, /somente leitura/i);
  });

  await t.test("isola quadros, tarefas e Iluminados pelo escopo vinculado à chave", async () => {
    const boardsA = await call(readToken, 5, "listar_quadros");
    assert.equal(boardsA.structuredContent.boards.length, 1);
    assert.equal(boardsA.structuredContent.boards[0].id, boardId);

    const boardsB = await call(otherToken, 6, "listar_quadros");
    assert.deepEqual(boardsB.structuredContent.boards, []);

    const crossBoard = await call(otherToken, 7, "buscar_tarefas", { boardId });
    assert.equal(crossBoard.isError, true);

    const peopleA = await call(readToken, 8, "buscar_iluminados", { query: "MCP" });
    assert.deepEqual(peopleA.structuredContent.illuminados.map((person: { participantId: string }) => person.participantId), [participantId]);
    assert.ok(!JSON.stringify(peopleA.structuredContent).includes("@example.invalid"));

    const context = await call(readToken, 9, "consultar_iluminado", { participantId });
    assert.equal(context.structuredContent.pointA, "Ponto A fictício");
    assert.equal(context.structuredContent.pointB, "Ponto B fictício");
    assert.equal(context.structuredContent.lastCompletedMeeting.type, "individual");
    assert.ok(context.structuredContent.lastCompletedMeeting.startsAt);
    assert.equal(context.structuredContent.upcomingMeetings.length, 1);
    const serializedContext = JSON.stringify(context.structuredContent);
    assert.ok(!serializedContext.includes("NOTA CONFIDENCIAL"));
    assert.ok(!serializedContext.includes("NOTA FUTURA"));
    const deniedPerson = await call(otherToken, 10, "consultar_iluminado", { participantId });
    assert.equal(deniedPerson.isError, true);
  });

  await t.test("cria, edita, move e conclui tarefa recorrente pela rota existente, sem duplicar", async () => {
    const idempotencyKey = `mcp-create-${randomUUID()}`;
    const startDate = businessDate();
    const createArgs = {
      boardId, sectionId: laterSectionId, title: "Card MCP fictício",
      description: "Descrição fictícia", status: "later", priority: "high",
      agendaDate: startDate, agendaFrequency: "daily", idempotencyKey,
    };
    const created = await call(writeToken, 11, "criar_tarefa", createArgs);
    assert.equal(created.isError, undefined);
    assert.equal(created.structuredContent.title, "Card MCP fictício");
    const taskId = created.structuredContent.id as string;
    const initialVersion = created.structuredContent.version as number;

    const repeatedCreate = await call(writeToken, 12, "criar_tarefa", createArgs);
    assert.equal(repeatedCreate.structuredContent.id, taskId);
    const storedBeforeMove = await db.select().from(lumeTasks).where(and(
      eq(lumeTasks.scope, scopeA), eq(lumeTasks.id, taskId),
    ));
    assert.equal(storedBeforeMove.length, 1);

    const edited = await call(writeToken, 13, "editar_tarefa", {
      taskId, version: initialVersion, title: "Card MCP fictício editado",
    });
    assert.equal(edited.structuredContent.title, "Card MCP fictício editado");
    const moved = await call(writeToken, 14, "mover_tarefa", {
      taskId, version: edited.structuredContent.version, sectionId: weekSectionId,
    });
    assert.equal(moved.structuredContent.sectionId, weekSectionId);

    const completed = await call(writeToken, 15, "concluir_tarefa", {
      taskId, version: moved.structuredContent.version,
    });
    assert.equal(completed.structuredContent.completed, true);
    assert.equal(completed.structuredContent.frequency, "daily");
    assert.notEqual(completed.structuredContent.date, startDate);

    const repeatedComplete = await call(writeToken, 16, "concluir_tarefa", {
      taskId, version: moved.structuredContent.version,
    });
    assert.equal(repeatedComplete.structuredContent.id, taskId);
    const persisted = await call(readToken, 17, "buscar_tarefas", { boardId });
    const savedTask = persisted.structuredContent.tasks.find((task: { id: string }) => task.id === taskId);
    assert.equal(savedTask?.sectionId, weekSectionId);
    assert.equal(savedTask?.completed, true);
    assert.equal(savedTask?.frequency, "daily");
    assert.equal(savedTask?.date, completed.structuredContent.date);
    const occurrences = await db.select().from(lumeTaskOccurrences).where(and(
      eq(lumeTaskOccurrences.scope, scopeA), eq(lumeTaskOccurrences.taskId, taskId),
    ));
    assert.equal(occurrences.length, 1);
  });

  await t.test("chaves ausentes, revogadas e expiradas são recusadas em chamadas posteriores", async () => {
    const noKey = await request(protocolPost(18, "tools/list"));
    assert.equal(noKey.status, 401);
    const unknownKey = await request(protocolPost(19, "tools/list"), createMcpToken().token);
    assert.equal(unknownKey.status, 401);

    const firstRevokedUse = await request(protocolPost(20, "tools/list"), revokedToken);
    assert.equal(firstRevokedUse.status, 200);
    credentialMap.delete(revokedToken);
    const revoked = await request(protocolPost(21, "tools/list"), revokedToken);
    assert.equal(revoked.status, 401);

    const firstExpiringUse = await request(protocolPost(22, "tools/list"), expiresAfterUseToken);
    assert.equal(firstExpiringUse.status, 200);
    const expiredAfterUse = await request(protocolPost(23, "tools/list"), expiresAfterUseToken);
    assert.equal(expiredAfterUse.status, 401);

    const expiresAfterDatabaseUse = createMcpToken().token;
    const revokeAfterDatabaseUse = createMcpToken().token;
    const now = new Date();
    await db.insert(lumeUsers).values({ id: authFixtureUserId, name: "Conta de teste MCP expirada" });
    await db.insert(lumeWorkspaceAuthorities).values({
      id: randomUUID(), scope: "live", userId: authFixtureUserId, role: "admin", grantedBy: "test-fixture",
    });
    await db.insert(lumeMcpCredentials).values([
      {
        id: liveExpireCredentialId, scope: "live", userId: authFixtureUserId, label: "Expira após uso fictício",
        secretHash: hashMcpToken(expiresAfterDatabaseUse), allowTaskWrites: false,
        createdAt: now, expiresAt: new Date(now.getTime() + 60_000),
      },
      {
        id: liveRevokeCredentialId, scope: "live", userId: authFixtureUserId, label: "Revogada após uso fictícia",
        secretHash: hashMcpToken(revokeAfterDatabaseUse), allowTaskWrites: false,
        createdAt: now, expiresAt: new Date(now.getTime() + 60_000),
      },
    ]);
    const fakeIdentity = async (userId: string) => ({
      role: "admin" as const,
      name: "Conta de teste MCP",
      email: "mcp-test@example.invalid",
      initialAdminGranted: true,
      publicTrialSignup: false,
    });

    const beforeExpiry = await authenticateMcpToken(expiresAfterDatabaseUse, fakeIdentity);
    assert.ok(beforeExpiry);
    assert.equal(beforeExpiry.context.userId, authFixtureUserId);
    await db.update(lumeMcpCredentials).set({ expiresAt: new Date(Date.now() - 1_000) })
      .where(eq(lumeMcpCredentials.id, liveExpireCredentialId));
    assert.equal(await authenticateMcpToken(expiresAfterDatabaseUse, fakeIdentity), null);

    const beforeRevocation = await authenticateMcpToken(revokeAfterDatabaseUse, fakeIdentity);
    assert.ok(beforeRevocation);
    await db.update(lumeMcpCredentials).set({ revokedAt: new Date() })
      .where(eq(lumeMcpCredentials.id, liveRevokeCredentialId));
    assert.equal(await authenticateMcpToken(revokeAfterDatabaseUse, fakeIdentity), null);
  });
});
