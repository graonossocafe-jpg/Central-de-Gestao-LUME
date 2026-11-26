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
  lumeTaskChecklistItems,
  lumeBoardMemberships,
  lumeBoardLabels,
  lumeUsers,
} from "@workspace/db";
import type { Context, Role } from "../lib/lume-context";
import { HttpError, requireRole } from "../lib/lume-context";
import { canCollaborateOnBoard, canManageRoom, canViewBoard, canViewRoom } from "../lib/lume-board-access";
import { listTasksFor, mustTask } from "../lib/lume-data";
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

test("resource guests see only the room or boards explicitly assigned to them", () => {
  const defaultRoom = makeRoom({ id: "room-default", isDefault: true });
  const privateRoom = makeRoom({ id: "room-private", ownerId: "owner" });
  const boardGuest: Context = {
    ...testContext("participant", "guest-user"),
    boardGuest: true,
    boardRoomIds: [],
    boardIds: ["board-shared"],
  };

  assert.equal(canViewRoom(boardGuest, defaultRoom), false);
  assert.equal(canViewBoard(boardGuest, defaultRoom, "board-shared"), true);
  assert.equal(canViewBoard(boardGuest, defaultRoom, "board-neighbor"), false);
  assert.equal(canViewRoom(boardGuest, privateRoom), false);
  assert.equal(canViewBoard({ ...boardGuest, boardIds: [], boardRoomIds: [privateRoom.id] }, privateRoom, "child-board"), true);
  assert.equal(canManageRoom(boardGuest, defaultRoom), false);
  assert.equal(canCollaborateOnBoard(boardGuest, defaultRoom, "board-shared"), true);
  assert.equal(canViewBoard(testContext("participant", "outside-user"), defaultRoom, "default-board"), true);
  assert.equal(canCollaborateOnBoard(testContext("participant", "outside-user"), defaultRoom, "default-board"), false);
  assert.equal(canCollaborateOnBoard(testContext("participant", privateRoom.ownerId), privateRoom, "owned-board"), true);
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
  assert.equal(board.sections.length, 0, "new boards start without sessions");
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

  for (let index = 0; index < 9; index++) {
    expectStatus(await api(`/lume/boards/${board.id}/sections`, "POST", {
      name: `Extra section ${index + 1}`,
      status: "later",
    }), 201, `create session ${index + 2}`);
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
  assert.ok(savedRoom.boards.slice(1).every((item: any) => item.sections.length === 0), "all newly created boards start without sessions");
  assert.equal(finalRooms.roomCount, 4);
  assert.equal(savedRoom.visibility, "private");
});

test("board labels and task delegation stay within the authorized board", async () => {
  const workspace = expectStatus(await api("/lume/board-rooms"), 200, "load workspace");
  const board = workspace.rooms.find((room: any) => room.isDefault).boards.find((item: any) => item.isDefault);
  const section = board.sections[0];
  const label = expectStatus(await api(`/lume/boards/${board.id}/labels`, "POST", {
    name: "Urgente",
    color: "#D1495B",
  }), 201, "create board label");
  assert.equal(label.boardId, board.id);
  assert.equal((await api(`/lume/boards/${board.id}/labels`, "POST", { name: "Inválida", color: "#123456" })).status, 400);

  const userId = `collaborator-${randomUUID()}`;
  await db.insert(lumeUsers).values({ id: userId, name: "Colaboradora" });
  try {
    await db.insert(lumeBoardMemberships).values({
      id: randomUUID(), scope: demoScope!, userId, roomId: null, boardId: board.id,
      memberType: "member", addedBy: "test-manager",
    });
    const members = expectStatus(await api(`/lume/boards/${board.id}/members`), 200, "list board members");
    assert.ok(members.members.some((member: any) => member.userId === userId && member.source === "board"));

    const task = expectStatus(await api("/lume/tasks", "POST", {
      title: "Delegated task",
      boardId: board.id,
      sectionId: section.id,
      status: section.status,
      visibility: "team",
      assigneeIds: [userId],
      labelIds: [label.id],
    }), 201, "create task with responsible person and label");
    assert.deepEqual(task.assigneeIds, [userId]);
    assert.equal(task.assignees[0].name, "Colaboradora");
    assert.deepEqual(task.labels.map((item: any) => item.id), [label.id]);
    expectStatus(await api("/lume/tasks", "POST", {
      title: "Delegated private task",
      boardId: board.id,
      sectionId: section.id,
      status: section.status,
      visibility: "private",
      assigneeIds: [userId],
    }), 400, "require team visibility for delegated tasks");
    const privateTask = expectStatus(await api("/lume/tasks", "POST", {
      title: "Task to delegate",
      boardId: board.id,
      sectionId: section.id,
      status: section.status,
      visibility: "private",
    }), 201, "create private task before delegation");
    const delegatedTask = expectStatus(await api(`/lume/tasks/${privateTask.id}`, "PATCH", {
      version: privateTask.version,
      visibility: "team",
      assigneeIds: [userId],
    }), 200, "make task visible to its new responsible person");
    assert.equal(delegatedTask.visibility, "team");
    assert.deepEqual(delegatedTask.assigneeIds, [userId]);
    const outsideCollaborator = { ...testContext("participant", "outside-collaborator"), scope: demoScope!, boardRoomIds: [], boardIds: [] };
    assert.equal((await listTasksFor(outsideCollaborator)).some((item) => item.id === task.id), false);
    await assert.rejects(mustTask(outsideCollaborator, task.id), (error: unknown) =>
      error instanceof HttpError && error.status === 404);
    const authorizedCollaborator = { ...outsideCollaborator, boardIds: [board.id] };
    assert.ok((await listTasksFor(authorizedCollaborator)).some((item) => item.id === task.id));

    expectStatus(await api(`/lume/boards/${board.id}/members/${userId}`, "DELETE"), 204, "revoke board membership");
    const rejected = await api(`/lume/tasks/${task.id}`, "PATCH", { version: task.version, assigneeIds: [userId] });
    expectStatus(rejected, 400, "reject assignment after board access is removed");
    const unchanged = expectStatus(await api(`/lume/tasks?boardId=${encodeURIComponent(board.id)}`), 200, "reload task after rejected delegation")
      .find((item: any) => item.id === task.id);
    assert.deepEqual(unchanged.assigneeIds, []);

    expectStatus(await api(`/lume/board-labels/${label.id}`, "DELETE"), 204, "delete board label");
    const afterDelete = expectStatus(await api(`/lume/tasks?boardId=${encodeURIComponent(board.id)}`), 200, "reload task after label deletion")
      .find((item: any) => item.id === task.id);
    assert.deepEqual(afterDelete.labels, []);
  } finally {
    await db.delete(lumeBoardMemberships).where(eq(lumeBoardMemberships.userId, userId));
    await db.delete(lumeUsers).where(eq(lumeUsers.id, userId));
  }
});

test("task comments and nested checklists persist safely within task access", async () => {
  const workspace = expectStatus(await api("/lume/board-rooms"), 200, "get workspace for details");
  const board = workspace.rooms.find((room: any) => room.isDefault).boards.find((entry: any) => entry.isDefault);
  const task = expectStatus(await api("/lume/tasks", "POST", { title: "Details regression", boardId: board.id, visibility: "private" }), 201, "create details task");
  const path = `/lume/tasks/${task.id}`;
  assert.deepEqual(expectStatus(await api(`${path}/details`), 200, "empty details"), { comments: [], checklistItems: [] });
  const requestId = randomUUID();
  const comment = expectStatus(await api(`${path}/comments`, "POST", { body: "  Primeiro combinado\nSegunda linha  ", requestId, authorName: "Forged name", createdAt: "2000-01-01" }), 201, "comment");
  assert.equal(comment.authorName, "Gean");
  assert.equal(comment.body, "Primeiro combinado\nSegunda linha");
  assert.ok(Math.abs(Date.now() - Date.parse(comment.createdAt)) < 10000);
  const repeated = expectStatus(await api(`${path}/comments`, "POST", { body: comment.body, requestId }), 201, "retry comment");
  assert.equal(repeated.id, comment.id);
  expectStatus(await api(`${path}/comments`, "POST", { body: "Changed payload", requestId }), 409, "reject reused comment key");
  expectStatus(await api(`${path}/comments`, "POST", { body: " ", requestId: randomUUID() }), 400, "reject empty comment");

  const root = expectStatus(await api(`${path}/checklist-items`, "POST", { title: "Preparação", kind: "checklist" }), 201, "create root checklist");
  const child = expectStatus(await api(`${path}/checklist-items`, "POST", { title: "Etapa interna", parentId: root.id, kind: "checklist" }), 201, "nested checklist");
  const leaf = expectStatus(await api(`${path}/checklist-items`, "POST", { title: "Microtarefa", parentId: child.id, kind: "item", durationMinutes: 90, scheduledDate: "2026-12-04", scheduledTime: "09:30" }), 201, "timed microtask");
  expectStatus(await api(`${path}/checklist-items`, "POST", { title: "Missing date", parentId: child.id, kind: "item", scheduledTime: "09:30" }), 400, "time needs calendar date");
  expectStatus(await api(`${path}/checklist-items/${root.id}`, "DELETE", { version: root.version }), 409, "unseen descendants prevent branch deletion");
  expectStatus(await api(`${path}/checklist-items/${leaf.id}`, "PATCH", { version: leaf.version, scheduledDate: "2026-02-30" }), 400, "reject impossible date");
  expectStatus(await api(`${path}/checklist-items/${leaf.id}`, "PATCH", { version: leaf.version, durationMinutes: -1 }), 400, "reject negative duration");
  const completed = expectStatus(await api(`${path}/checklist-items/${leaf.id}`, "PATCH", { version: leaf.version, completed: true }), 200, "complete microtask");
  expectStatus(await api(`${path}/checklist-items/${leaf.id}`, "PATCH", { version: leaf.version, title: "Stale edit" }), 409, "reject stale update");
  assert.equal(completed.completed, true);
  assert.equal(completed.scheduledDate, "2026-12-04");
  assert.equal(completed.scheduledTime, "09:30");
  expectStatus(await api(`${path}/checklist-items/${leaf.id}`, "PATCH", { version: completed.version, scheduledTime: "25:61" }), 400, "reject impossible time");
  const edited = expectStatus(await api(`${path}/checklist-items/${leaf.id}`, "PATCH", { version: completed.version, title: "Revisada", durationMinutes: null, scheduledDate: null }), 200, "clear timing");
  assert.equal(edited.durationMinutes, null);
  assert.equal(edited.scheduledDate, null);
  assert.equal(edited.scheduledTime, null, "clearing the date also clears its time");
  const rescheduled = expectStatus(await api(`${path}/checklist-items/${leaf.id}`, "PATCH", { version: edited.version, scheduledDate: "2026-12-05", scheduledTime: "14:45" }), 200, "edit date and time");
  assert.equal(rescheduled.scheduledTime, "14:45");
  expectStatus(await api(`${path}/checklist-items/${leaf.id}`, "PATCH", { version: rescheduled.version, scheduledDate: null, scheduledTime: "14:45" }), 400, "reject time when removing date");

  const otherTask = expectStatus(await api("/lume/tasks", "POST", { title: "Another task", boardId: board.id, visibility: "private" }), 201, "another task");
  expectStatus(await api(`/lume/tasks/${otherTask.id}/checklist-items`, "POST", { title: "Wrong parent", parentId: root.id, kind: "item" }), 400, "reject cross-task parent");
  expectStatus(await api(`/lume/tasks/${otherTask.id}/checklist-items/${leaf.id}`, "PATCH", { version: edited.version, completed: false }), 404, "reject cross-task editing");

  let parentId = child.id;
  for (let depth = 3; depth <= 8; depth++) {
    parentId = expectStatus(await api(`${path}/checklist-items`, "POST", { title: `Depth ${depth}`, parentId, kind: "checklist" }), 201, `nest level ${depth}`).id;
  }
  expectStatus(await api(`${path}/checklist-items`, "POST", { title: "Too deep", parentId, kind: "item" }), 409, "enforce depth");
  let details = expectStatus(await api(`${path}/details`), 200, "reload details");
  assert.equal(details.comments.length, 1);
  assert.equal(details.checklistItems.find((entry: any) => entry.id === leaf.id).title, "Revisada");
  assert.equal(details.checklistItems.find((entry: any) => entry.id === leaf.id).scheduledTime, "14:45");
  const currentRoot = details.checklistItems.find((entry: any) => entry.id === root.id);
  expectStatus(await api(`${path}/checklist-items/${root.id}`, "DELETE", { version: currentRoot.version }), 204, "remove confirmed branch");
  assert.equal(expectStatus(await api(`${path}/details`), 200, "branch removed").checklistItems.length, 0);

  await db.insert(lumeTaskChecklistItems).values(Array.from({ length: 200 }, (_, position) => ({
    id: randomUUID(), scope: demoScope!, taskId: task.id, title: `Capacity ${position}`, kind: "checklist", position,
  })));
  expectStatus(await api(`${path}/checklist-items`, "POST", { title: "Too many", kind: "checklist" }), 409, "enforce node cap");

  // Same authenticated context and scope, but another user's private room.
  const privateRoom = workspace.rooms.find((room: any) => !room.isDefault && room.visibility === "private");
  assert.ok(privateRoom);
  const hiddenTaskId = randomUUID();
  await db.insert(lumeTasks).values({ id: hiddenTaskId, scope: demoScope!, ownerId: `demo-user:${demoScope!.slice(5)}`, boardId: privateRoom.boards[0].id, title: "Hidden room task", visibility: "team" });
  const [originalRoom] = await db.select().from(lumeBoardRooms).where(eq(lumeBoardRooms.id, privateRoom.id));
  await db.update(lumeBoardRooms).set({ ownerId: "another-user" }).where(eq(lumeBoardRooms.id, privateRoom.id));
  try {
    expectStatus(await api(`/lume/tasks/${hiddenTaskId}/details`), 200, "global admin can open private board details");
    expectStatus(await api(`/lume/tasks/${hiddenTaskId}/comments`, "POST", { body: "Global admin access", requestId: randomUUID() }), 201, "global admin can comment across boards");
  } finally {
    await db.update(lumeBoardRooms).set({ ownerId: originalRoom!.ownerId }).where(eq(lumeBoardRooms.id, privateRoom.id));
  }
  await api(path, "PATCH", { version: task.version, archived: true });
  expectStatus(await api(`${path}/details`), 404, "archived details hidden");
});
