import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { and, eq } from "drizzle-orm";
import {
  db,
  pool,
  lumeActivity,
  lumeBoardRooms,
  lumeBoards,
  lumeBoardSections,
  lumeContacts,
  lumeEnrollments,
  lumeGameEntries,
  lumeMeetings,
  lumeParticipants,
  lumeProducts,
  lumeSettings,
  lumeTasks,
} from "@workspace/db";
import type { Context, Role } from "../lib/lume-context";
import { HttpError, requireRole } from "../lib/lume-context";
import { canManageRoom, canViewRoom } from "../lib/lume-board-access";
import type { lumeBoardRooms as BoardRoomsTable } from "@workspace/db";
import { ensureWorkspace } from "../lib/lume-seed";
import app from "../app";

type Room = typeof BoardRoomsTable.$inferSelect;

const testContext = (role: Role, userId = "user-a"): Context => ({
  scope: "test",
  userId,
  name: "Test User",
  role,
  demo: false,
  participantId: null,
  assignedIds: [],
});

const makeRoom = (overrides: Partial<Room> = {}): Room => ({
  id: "room-test",
  scope: "test",
  ownerId: "user-a",
  name: "Test room",
  visibility: "private",
  position: 0,
  isDefault: false,
  version: 1,
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  ...overrides,
});

let server: ReturnType<typeof app.listen>;
let baseUrl = "";
let demoCookie: string | undefined;
let demoScope: string | undefined;

before(async () => {
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}/api`;
});

after(async () => {
  try {
    if (demoScope) {
      await db.transaction(async (tx) => {
        await tx.delete(lumeActivity).where(eq(lumeActivity.scope, demoScope!));
        await tx.delete(lumeContacts).where(eq(lumeContacts.scope, demoScope!));
        await tx.delete(lumeGameEntries).where(eq(lumeGameEntries.scope, demoScope!));
        await tx.delete(lumeMeetings).where(eq(lumeMeetings.scope, demoScope!));
        await tx.delete(lumeTasks).where(eq(lumeTasks.scope, demoScope!));
        await tx.delete(lumeEnrollments).where(eq(lumeEnrollments.scope, demoScope!));
        await tx.delete(lumeBoardSections).where(eq(lumeBoardSections.scope, demoScope!));
        await tx.delete(lumeBoards).where(eq(lumeBoards.scope, demoScope!));
        await tx.delete(lumeBoardRooms).where(eq(lumeBoardRooms.scope, demoScope!));
        await tx.delete(lumeParticipants).where(eq(lumeParticipants.scope, demoScope!));
        await tx.delete(lumeProducts).where(eq(lumeProducts.scope, demoScope!));
        await tx.delete(lumeSettings).where(eq(lumeSettings.scope, demoScope!));
      });
    }
  } finally {
    if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await pool.end();
  }
});

async function api(path: string, method = "GET", body?: unknown) {
  const headers = new Headers({ "x-lume-demo": "true" });
  if (demoCookie) headers.set("cookie", demoCookie);
  if (body !== undefined) headers.set("content-type", "application/json");
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const setCookie = response.headers.get("set-cookie");
  if (setCookie) {
    demoCookie = setCookie.split(";", 1)[0];
    const signedValue = decodeURIComponent(demoCookie.slice("lume_demo=".length));
    const signatureSeparator = signedValue.lastIndexOf(".");
    assert.ok(signedValue.startsWith("s:") && signatureSeparator > 2, "demo session cookie should be signed");
    demoScope = `demo:${signedValue.slice(2, signatureSeparator)}`;
  }
  const text = await response.text();
  let data: any;
  try { data = text ? JSON.parse(text) : null; }
  catch { data = text; }
  return { status: response.status, data };
}

function expectStatus(result: { status: number; data: any }, expected: number, label: string) {
  assert.equal(result.status, expected, `${label}: ${JSON.stringify(result.data)}`);
  return result.data;
}

test("board access policies restrict private and team rooms by role", () => {
  const privateRoom = makeRoom({ ownerId: "private-owner" });
  const teamRoom = makeRoom({ id: "room-team", ownerId: "team-owner", visibility: "team" });
  const defaultRoom = makeRoom({ id: "room-default", isDefault: true, ownerId: "system", visibility: "team" });
  const roles: Role[] = ["admin", "mentor", "professional", "operational", "participant"];

  for (const role of roles) {
    const ctx = testContext(role);
    assert.equal(canViewRoom(ctx, defaultRoom), true);
    assert.equal(canManageRoom(ctx, defaultRoom), role === "admin" || role === "operational");
  }

  assert.equal(canViewRoom(testContext("participant"), privateRoom), false);
  assert.equal(canManageRoom(testContext("participant"), privateRoom), false);
  assert.equal(canViewRoom(testContext("participant", "private-owner"), privateRoom), true);
  assert.equal(canManageRoom(testContext("participant", "private-owner"), privateRoom), true);
  assert.equal(canViewRoom(testContext("mentor"), teamRoom), false);
  assert.equal(canViewRoom(testContext("professional"), teamRoom), false);
  assert.equal(canViewRoom(testContext("participant"), teamRoom), false);
  assert.equal(canViewRoom(testContext("operational"), teamRoom), true);
  assert.equal(canManageRoom(testContext("admin"), teamRoom), true);

  assert.throws(
    () => requireRole(testContext("participant"), "admin", "operational"),
    (error: unknown) => error instanceof HttpError && error.status === 403,
  );
});

test("workspace migration creates Geral > Quadro atual and backfills existing tasks", async () => {
  const scope = `test:boards:migration:${randomUUID()}`;
  try {
    await db.insert(lumeSettings).values({ scope, boardSchemaVersion: 0 });
    const originalIds: string[] = ["week", "done"].map(() => randomUUID());
    await db.insert(lumeTasks).values((["week", "done"] as const).map((status, index) => ({
      id: originalIds[index]!,
      scope,
      ownerId: "test-user",
      title: `Existing ${status} task`,
      status,
    })));

    await ensureWorkspace(scope, false);
    const [settings] = await db.select().from(lumeSettings).where(eq(lumeSettings.scope, scope));
    const [room] = await db.select().from(lumeBoardRooms).where(and(eq(lumeBoardRooms.scope, scope), eq(lumeBoardRooms.isDefault, true)));
    const [board] = await db.select().from(lumeBoards).where(and(eq(lumeBoards.scope, scope), eq(lumeBoards.isDefault, true)));
    const defaultSections = await db.select().from(lumeBoardSections).where(eq(lumeBoardSections.scope, scope));
    const migrated = await db.select().from(lumeTasks).where(eq(lumeTasks.scope, scope));
    assert.equal(settings?.boardSchemaVersion, 1);
    assert.equal(room?.name, "Geral");
    assert.equal(board?.name, "Quadro atual");
    assert.deepEqual(defaultSections.map((section) => section.status).sort(), ["done", "later", "not_done", "progress", "week"]);
    assert.equal(migrated.length, 2);
    for (const task of migrated) {
      const matchingSection = defaultSections.find((section) => section.status === task.status);
      assert.equal(task.boardId, board?.id);
      assert.equal(task.sectionId, matchingSection?.id);
      assert.ok(originalIds.includes(task.id));
    }

    await ensureWorkspace(scope, false);
    const boardsAfterSecondRun = await db.select().from(lumeBoards).where(eq(lumeBoards.scope, scope));
    assert.equal(boardsAfterSecondRun.length, 1);
    assert.equal(boardsAfterSecondRun[0]?.id, board?.id);
  } finally {
    await db.transaction(async (tx) => {
      await tx.delete(lumeTasks).where(eq(lumeTasks.scope, scope));
      await tx.delete(lumeBoardSections).where(eq(lumeBoardSections.scope, scope));
      await tx.delete(lumeBoards).where(eq(lumeBoards.scope, scope));
      await tx.delete(lumeBoardRooms).where(eq(lumeBoardRooms.scope, scope));
      await tx.delete(lumeProducts).where(eq(lumeProducts.scope, scope));
      await tx.delete(lumeSettings).where(eq(lumeSettings.scope, scope));
    });
  }
});

test("board API preserves task placement and enforces room, board, and section caps", async () => {
  const initial = expectStatus(await api("/lume/board-rooms"), 200, "load initial rooms");
  assert.equal(initial.roomCount, 1);
  const defaultRoom = initial.rooms.find((room: any) => room.isDefault);
  assert.equal(defaultRoom?.name, "Geral");
  const defaultBoard = defaultRoom?.boards.find((board: any) => board.isDefault);
  assert.equal(defaultBoard?.name, "Quadro atual");
  assert.equal(defaultBoard?.sections.length, 5);

  const weekSection = defaultBoard.sections.find((section: any) => section.status === "week");
  const doneSection = defaultBoard.sections.find((section: any) => section.status === "done");
  const task = expectStatus(await api("/lume/tasks", "POST", {
    title: "Placement test task",
    boardId: defaultBoard.id,
    sectionId: weekSection.id,
    status: "week",
    visibility: "team",
  }), 201, "create task in default board");
  const moved = expectStatus(await api(`/lume/tasks/${task.id}`, "PATCH", {
    version: task.version,
    status: "done",
  }), 200, "move task by status");
  assert.equal(moved.status, "done");
  assert.equal(moved.boardId, defaultBoard.id);
  assert.equal(moved.sectionId, doneSection.id);
  const filteredTasks = expectStatus(await api(`/lume/tasks?boardId=${encodeURIComponent(defaultBoard.id)}`), 200, "filter tasks by board");
  assert.ok(filteredTasks.some((item: any) => item.id === task.id));

  const privateRoom = expectStatus(await api("/lume/board-rooms", "POST", {
    name: "Test private room",
    visibility: "private",
  }), 201, "create private room");
  for (let index = 0; index < 2; index++) {
    expectStatus(await api("/lume/board-rooms", "POST", {
      name: `Capacity room ${index + 1}`,
      visibility: "private",
    }), 201, `create room ${index + 2}`);
  }
  assert.equal((await api("/lume/board-rooms", "POST", { name: "Room over cap", visibility: "private" })).status, 409);

  const board = expectStatus(await api(`/lume/board-rooms/${privateRoom.id}/boards`, "POST", {
    name: "Capacity board",
    fireColor: "#C8713C",
  }), 201, "create first board");
  const customSection = expectStatus(await api(`/lume/boards/${board.id}/sections`, "POST", {
    name: "Review",
    status: "progress",
  }), 201, "create custom section");
  const customTask = expectStatus(await api("/lume/tasks", "POST", {
    title: "Custom section task",
    boardId: board.id,
    sectionId: customSection.id,
    status: "progress",
    visibility: "private",
  }), 201, "create task in custom section");
  assert.equal(customTask.sectionId, customSection.id);

  for (let index = 0; index < 4; index++) {
    expectStatus(await api(`/lume/boards/${board.id}/sections`, "POST", {
      name: `Extra section ${index + 1}`,
      status: "later",
    }), 201, `create session ${index + 7}`);
  }
  assert.equal((await api(`/lume/boards/${board.id}/sections`, "POST", { name: "Session over cap", status: "later" })).status, 409);

  for (let index = 0; index < 9; index++) {
    expectStatus(await api(`/lume/board-rooms/${privateRoom.id}/boards`, "POST", {
      name: `Extra board ${index + 2}`,
      fireColor: "#A45A36",
    }), 201, `create board ${index + 2}`);
  }
  assert.equal((await api(`/lume/board-rooms/${privateRoom.id}/boards`, "POST", {
    name: "Board over cap",
    fireColor: "#A45A36",
  })).status, 409);

  const finalRooms = expectStatus(await api("/lume/board-rooms"), 200, "reload rooms");
  const savedRoom = finalRooms.rooms.find((room: any) => room.id === privateRoom.id);
  assert.ok(savedRoom);
  assert.equal(savedRoom.boards.length, 10);
  assert.equal(savedRoom.boards[0].sections.length, 10);
  assert.equal(finalRooms.roomCount, 4);
  assert.equal(savedRoom.visibility, "private");
});
