import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import express, { type ErrorRequestHandler } from "express";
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
  lumeTaskComments,
  lumeTaskChecklistItems,
  lumeTaskAttachments,
  lumeBoardMemberships,
  lumeAccessCodeResources,
  lumeAccessCodes,
  lumeBoardLabels,
  lumeTaskLabels,
  lumeTaskOccurrences,
  lumeUsers,
} from "@workspace/db";
import type { Context, Role } from "../lib/lume-context";
import { HttpError, requireRole } from "../lib/lume-context";
import { canCollaborateOnBoard, canManageRoom, canViewBoard, canViewRoom } from "../lib/lume-board-access";
import { businessDate } from "../lib/lume-catalog";
import { listTasksFor, mustTask } from "../lib/lume-data";
import type { lumeBoardRooms as BoardRoomsTable } from "@workspace/db";
import { ensureParticipantStarterBoard } from "../lib/lume-board-data";
import { ensureWorkspace } from "../lib/lume-seed";
import app from "../app";
import boardsRouter from "../routes/lume-boards";
import tasksRouter from "../routes/lume-work";
import collaborationRouter from "../routes/lume-collaboration";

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
  isPersonal: false,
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
  assert.equal(canViewBoard(testContext("participant", "outside-user"), defaultRoom, "default-board"), false);
  assert.equal(canCollaborateOnBoard(testContext("participant", "outside-user"), defaultRoom, "default-board"), false);
  const explicitDefaultMember = { ...testContext("participant", "outside-user"), boardRoomIds: [defaultRoom.id] };
  assert.equal(canViewRoom(explicitDefaultMember, defaultRoom), true);
  assert.equal(canViewBoard(explicitDefaultMember, defaultRoom, "default-board"), true);
  assert.equal(canCollaborateOnBoard(testContext("participant", privateRoom.ownerId), privateRoom, "owned-board"), true);
});

let server: ReturnType<typeof app.listen>;
let authenticatedFixtureServer: ReturnType<ReturnType<typeof express>["listen"]>;
let baseUrl = "";
let demoCookie: string | undefined;
let demoScope: string | undefined;
const authenticatedScope = `test:authenticated-board-access:${randomUUID()}`;
const authenticatedUsers = {
  owner: `fixture-owner-${randomUUID()}`,
  participant: `fixture-participant-${randomUUID()}`,
  mentor: `fixture-mentor-${randomUUID()}`,
  professional: `fixture-professional-${randomUUID()}`,
  operational: `fixture-operational-${randomUUID()}`,
  admin: `fixture-admin-${randomUUID()}`,
};
const authenticatedRoomIds = {
  private: randomUUID(),
  team: randomUUID(),
  participant: randomUUID(),
};
const authenticatedBoardIds = {
  private: randomUUID(),
  team: randomUUID(),
  participant: randomUUID(),
};
let deletionInvitationIssuerId: string | null = null;

before(async () => {
  await ensureWorkspace(authenticatedScope, false);
  await db.insert(lumeBoardRooms).values([
    { id: authenticatedRoomIds.private, scope: authenticatedScope, ownerId: authenticatedUsers.owner, name: "Private fixture", visibility: "private", position: 1 },
    { id: authenticatedRoomIds.team, scope: authenticatedScope, ownerId: "fixture-team-owner", name: "Team fixture", visibility: "team", position: 2 },
    { id: authenticatedRoomIds.participant, scope: authenticatedScope, ownerId: authenticatedUsers.participant, name: "Participant personal fixture", visibility: "private", isPersonal: true, position: 3 },
  ]);
  await db.insert(lumeBoards).values([
    { id: authenticatedBoardIds.private, scope: authenticatedScope, roomId: authenticatedRoomIds.private, name: "Private board" },
    { id: authenticatedBoardIds.team, scope: authenticatedScope, roomId: authenticatedRoomIds.team, name: "Team board" },
    { id: authenticatedBoardIds.participant, scope: authenticatedScope, roomId: authenticatedRoomIds.participant, name: "Participant board" },
  ]);
  await db.insert(lumeBoardSections).values([
    { id: randomUUID(), scope: authenticatedScope, boardId: authenticatedBoardIds.participant, name: "Esta semana", status: "week", position: 0, isDefault: true },
    { id: randomUUID(), scope: authenticatedScope, boardId: authenticatedBoardIds.participant, name: "Depois", status: "later", position: 1 },
  ]);

  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}/api`;

  // Isolated authenticated-route fixture: the production app still gets its
  // identity only from Clerk. This harness injects fixed synthetic accounts
  // directly into the real board router and is never mounted by the app.
  const fixtureApp = express();
  fixtureApp.use(express.json());
  fixtureApp.use((req, res, next) => {
    const fixtureKey = req.get("x-fixture-user") as keyof typeof authenticatedUsers | undefined;
    const userId = fixtureKey ? authenticatedUsers[fixtureKey] : undefined;
    if (!fixtureKey || !userId) {
      res.status(401).json({ error: "Unknown test identity." });
      return;
    }
    const role = fixtureKey === "mentor" ? "mentor"
      : fixtureKey === "professional" ? "professional"
      : fixtureKey === "operational" ? "operational"
      : fixtureKey === "admin" ? "admin"
      : "participant";
    res.locals.lume = {
      scope: authenticatedScope,
      userId,
      name: `Synthetic ${fixtureKey}`,
      role,
      demo: false,
      participantId: null,
      assignedIds: [],
      boardRoomIds: [],
      boardIds: [],
      boardGuest: false,
    } satisfies Context;
    next();
  }, boardsRouter, tasksRouter);
  const fixtureErrors: ErrorRequestHandler = (error, _req, res, _next) => {
    res.status(error instanceof HttpError ? error.status : 500).json({
      error: error instanceof Error ? error.message : "Unexpected test fixture error.",
    });
  };
  fixtureApp.use(fixtureErrors);
  authenticatedFixtureServer = fixtureApp.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    authenticatedFixtureServer.once("listening", resolve);
    authenticatedFixtureServer.once("error", reject);
  });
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
    try {
      await db.transaction(async (tx) => {
        await tx.delete(lumeTasks).where(eq(lumeTasks.scope, authenticatedScope));
        await tx.delete(lumeAccessCodes).where(eq(lumeAccessCodes.scope, authenticatedScope));
        await tx.delete(lumeBoardSections).where(eq(lumeBoardSections.scope, authenticatedScope));
        await tx.delete(lumeBoards).where(eq(lumeBoards.scope, authenticatedScope));
        await tx.delete(lumeBoardRooms).where(eq(lumeBoardRooms.scope, authenticatedScope));
        if (deletionInvitationIssuerId) {
          await tx.delete(lumeUsers).where(eq(lumeUsers.id, deletionInvitationIssuerId));
        }
        await tx.delete(lumeProducts).where(eq(lumeProducts.scope, authenticatedScope));
        await tx.delete(lumeSettings).where(eq(lumeSettings.scope, authenticatedScope));
      });
    } finally {
      if (authenticatedFixtureServer) {
        await new Promise<void>((resolve, reject) => authenticatedFixtureServer.close((error) => error ? reject(error) : resolve()));
      }
      if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      await pool.end();
    }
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

async function authenticatedApi(
  who: keyof typeof authenticatedUsers,
  path: string,
  method = "GET",
  body?: unknown,
) {
  const response = await fetch(`http://127.0.0.1:${(authenticatedFixtureServer.address() as AddressInfo).port}${path}`, {
    method,
    headers: {
      "x-fixture-user": who,
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  let data: any;
  try { data = text ? JSON.parse(text) : null; }
  catch { data = text; }
  return { status: response.status, data };
}

test("determinant marker defaults off, persists through moves and completion, and stays profile-scoped", async () => {
  const created = expectStatus(await authenticatedApi("participant", "/tasks", "POST", {
    title: "Tarefa fictícia para testar destaque",
    boardId: authenticatedBoardIds.participant,
    status: "week",
    visibility: "private",
  }), 201, "a participant can create a private fixture task");
  assert.equal(created.isDeterminant, false, "new tasks start without the determinant marker");

  const ownerTasks = expectStatus(await authenticatedApi("participant", "/tasks"), 200, "owner can list tasks");
  const original = ownerTasks.find((task: { id: string }) => task.id === created.id);
  assert.ok(original, "the owner can see the fixture task");
  assert.equal(original.isDeterminant, false, "existing card has the marker disabled");

  const anotherProfileTasks = expectStatus(await authenticatedApi("owner", "/tasks"), 200, "another profile can list its own tasks");
  assert.equal(anotherProfileTasks.some((task: { id: string }) => task.id === created.id), false, "private task is isolated from another profile");

  const marked = expectStatus(await authenticatedApi("participant", `/tasks/${created.id}`, "PATCH", {
    version: original.version,
    isDeterminant: true,
  }), 200, "owner can mark the task");
  assert.equal(marked.isDeterminant, true);

  const persisted = expectStatus(await authenticatedApi("participant", "/tasks"), 200, "owner can reload tasks");
  const reloaded = persisted.find((task: { id: string }) => task.id === created.id);
  assert.equal(reloaded?.isDeterminant, true, "marker persists after a fresh list request");

  const unmarked = expectStatus(await authenticatedApi("participant", `/tasks/${created.id}`, "PATCH", {
    version: marked.version,
    isDeterminant: false,
  }), 200, "owner can remove the highlight");
  assert.equal(unmarked.isDeterminant, false);
  const afterUnmark = expectStatus(await authenticatedApi("participant", "/tasks"), 200, "owner can refresh after removing the highlight");
  assert.equal(afterUnmark.find((task: { id: string }) => task.id === created.id)?.isDeterminant, false);
  const remarked = expectStatus(await authenticatedApi("participant", `/tasks/${created.id}`, "PATCH", {
    version: unmarked.version,
    isDeterminant: true,
  }), 200, "owner can mark the task again");

  const sections = await db.select().from(lumeBoardSections).where(eq(lumeBoardSections.boardId, authenticatedBoardIds.participant));
  const destination = sections.find((section) => section.status === "later");
  assert.ok(destination, "default fixture board has a destination session");

  const moved = expectStatus(await authenticatedApi("participant", `/tasks/${created.id}`, "PATCH", {
    version: remarked.version,
    sectionId: destination.id,
  }), 200, "owner can move the task to another column");
  assert.equal(moved.sectionId, destination.id);
  assert.equal(moved.isDeterminant, true, "moving columns preserves the marker");

  const completed = expectStatus(await authenticatedApi("participant", `/tasks/${created.id}`, "PATCH", {
    version: moved.version,
    completed: true,
  }), 200, "owner can complete the task");
  assert.equal(completed.isDeterminant, true, "completion does not erase the marker");
  assert.equal(completed.completed, true);
  assert.equal(completed.sectionId, moved.sectionId, "completion keeps the task in the same column");
  const completedList = expectStatus(await authenticatedApi("participant", "/tasks"), 200, "owner can refresh completed tasks");
  assert.equal(completedList.some((task: { id: string }) => task.id === created.id), true, "board list retains completed task");

  const reopened = expectStatus(await authenticatedApi("participant", `/tasks/${created.id}`, "PATCH", {
    version: completed.version,
    completed: false,
  }), 200, "owner can reopen the task");
  assert.equal(reopened.isDeterminant, true, "reopening preserves the marker");
  assert.equal(reopened.completed, false);
  assert.equal(reopened.sectionId, moved.sectionId, "reopening keeps the task in the same column");
  const reopenedList = expectStatus(await authenticatedApi("participant", "/tasks"), 200, "owner can reload reopened tasks");
  assert.equal(reopenedList.find((task: { id: string }) => task.id === created.id)?.isDeterminant, true);

  const denied = await authenticatedApi("owner", `/tasks/${created.id}`, "PATCH", {
    version: reopened.version,
    isDeterminant: false,
  });
  assert.equal(denied.status, 404, "a profile without access cannot edit the marker");

  const archived = expectStatus(await authenticatedApi("participant", `/tasks/${created.id}`, "PATCH", {
    version: reopened.version,
    archived: true,
  }), 200, "owner can archive the task");
  assert.equal(archived.isDeterminant, true, "archiving does not mutate the stored marker");
  const afterArchive = expectStatus(await authenticatedApi("participant", "/tasks"), 200, "owner can refresh the board");
  assert.equal(afterArchive.some((task: { id: string }) => task.id === created.id), false, "archived task disappears from the active list");
  await db.delete(lumeTasks).where(eq(lumeTasks.id, created.id));
});

test("recurring agenda reuses the card, records one occurrence, reopens it, and enforces access", async () => {
  const [board] = await db.select().from(lumeBoards).where(eq(lumeBoards.id, authenticatedBoardIds.participant));
  assert.ok(board, "fixture board is available");
  const sections = await db.select().from(lumeBoardSections).where(eq(lumeBoardSections.boardId, board.id));
  const section = sections.find((item) => item.status === "week");
  assert.ok(section, "fixture board has a week column");

  const created = expectStatus(await authenticatedApi("participant", "/tasks", "POST", {
    title: "Agenda recorrente fictícia",
    boardId: board.id,
    sectionId: section.id,
    status: "week",
    visibility: "private",
    agendaDate: "2027-01-30",
    agendaTime: "08:15",
    agendaFrequency: "daily",
    agendaInterval: 1,
    agendaUnit: "days",
    agendaWeekdays: [],
  }), 201, "participant creates a recurring card");
  assert.equal(created.agendaDate, "2027-01-30");
  assert.equal(created.agendaTime, "08:15");
  assert.equal(created.agendaConfigured, true);

  const completionAttempts = await Promise.all([
    authenticatedApi("participant", `/tasks/${created.id}`, "PATCH", { version: created.version, completed: true }),
    authenticatedApi("participant", `/tasks/${created.id}`, "PATCH", { version: created.version, completed: true }),
  ]);
  assert.deepEqual(completionAttempts.map((attempt) => attempt.status).sort(), [200, 409], "concurrent taps allow one completion only");
  const completed = completionAttempts.find((attempt) => attempt.status === 200)!.data;
  assert.equal(completed.id, created.id, "recurrence keeps the same task");
  assert.equal(completed.status, created.status);
  assert.equal(completed.sectionId, section.id, "completion does not move the card");
  assert.equal(completed.agendaDate, "2027-01-31", "completion schedules the next calendar day");

  let history = expectStatus(await authenticatedApi("participant", `/tasks/${created.id}/occurrences`), 200, "owner reads occurrence history");
  assert.equal(history.length, 1, "one completion creates exactly one occurrence");
  assert.equal(history[0].occurrenceDate, "2027-01-30");
  assert.equal(history[0].occurrenceTime, "08:15");

  const reopened = expectStatus(await authenticatedApi("participant", `/tasks/${created.id}`, "PATCH", {
    version: completed.version,
    completed: false,
  }), 200, "reopen the completed occurrence");
  assert.equal(reopened.agendaDate, "2027-01-30", "reopening restores the current occurrence");
  history = expectStatus(await authenticatedApi("participant", `/tasks/${created.id}/occurrences`), 200, "reopened history remains visible");
  assert.ok(history[0].reopenedAt, "reopening is recorded without deleting the occurrence");

  const anotherProfile = await authenticatedApi("owner", `/tasks/${created.id}/occurrences`);
  assert.equal(anotherProfile.status, 404, "another profile cannot read private occurrence history");
  const otherEdit = await authenticatedApi("owner", `/tasks/${created.id}`, "PATCH", {
    version: reopened.version,
    agendaFrequency: "none",
    agendaDate: null,
  });
  assert.equal(otherEdit.status, 404, "another profile cannot change a private Agenda");

  const legacy = expectStatus(await authenticatedApi("participant", "/tasks", "POST", {
    title: "Cartão legado fictício",
    boardId: authenticatedBoardIds.participant,
    visibility: "private",
    dueDate: "2026-12-18",
    dueTime: "14:00",
    plannedDate: "2026-12-20",
    plannedTime: "09:30",
  }), 201, "legacy client can create a task using the previous date fields");
  assert.equal(legacy.agendaConfigured, false);
  const titleOnly = expectStatus(await authenticatedApi("participant", `/tasks/${legacy.id}`, "PATCH", {
    version: legacy.version,
    title: "Cartão legado preservado",
  }), 200, "editing unrelated fields leaves the old dates untouched");
  assert.equal(titleOnly.dueDate, "2026-12-18");
  assert.equal(titleOnly.dueTime, "14:00");
  assert.equal(titleOnly.plannedDate, "2026-12-20");
  assert.equal(titleOnly.plannedTime, "09:30");
  const agendaEdited = expectStatus(await authenticatedApi("participant", `/tasks/${legacy.id}`, "PATCH", {
    version: titleOnly.version,
    agendaDate: "2027-02-01",
    agendaTime: "10:00",
    agendaFrequency: "none",
    agendaInterval: 1,
    agendaUnit: "days",
    agendaWeekdays: [],
  }), 200, "editing Agenda stores the new value without deleting legacy values");
  assert.equal(agendaEdited.agendaDate, "2027-02-01");
  assert.equal(agendaEdited.dueDate, "2026-12-18");
  assert.equal(agendaEdited.dueTime, "14:00");
  assert.equal(agendaEdited.plannedDate, "2026-12-20");
  assert.equal(agendaEdited.plannedTime, "09:30");

  const overdueDate = new Date(`${businessDate()}T00:00:00.000Z`);
  overdueDate.setUTCDate(overdueDate.getUTCDate() - 1);
  const yesterday = overdueDate.toISOString().slice(0, 10);
  const dueTask = expectStatus(await authenticatedApi("participant", "/tasks", "POST", {
    title: "Próxima ocorrência fictícia",
    boardId: board.id,
    sectionId: section.id,
    status: "week",
    visibility: "private",
    agendaDate: yesterday,
    agendaFrequency: "daily",
  }), 201, "create an already-due recurring card");
  const dueCompleted = expectStatus(await authenticatedApi("participant", `/tasks/${dueTask.id}`, "PATCH", {
    version: dueTask.version,
    completed: true,
  }), 200, "complete the overdue occurrence");
  assert.equal(dueCompleted.agendaDate, businessDate(), "the overdue task schedules its next date in the Central timezone");
  const refreshed = expectStatus(await authenticatedApi("participant", "/tasks"), 200, "list makes the next due occurrence pending");
  const released = refreshed.find((task: { id: string }) => task.id === dueTask.id);
  assert.equal(released?.completed, false, "a due next occurrence becomes pending after a fresh list request");
  assert.equal(released?.id, dueTask.id, "releasing an occurrence does not create another card");
  assert.equal(released?.sectionId, section.id);
  await db.delete(lumeTasks).where(eq(lumeTasks.id, created.id));
  await db.delete(lumeTasks).where(eq(lumeTasks.id, dueTask.id));
  await db.delete(lumeTasks).where(eq(lumeTasks.id, legacy.id));
  assert.equal((await db.select().from(lumeTaskOccurrences).where(eq(lumeTaskOccurrences.taskId, created.id))).length, 0, "task cleanup cascades its occurrence history");
});

test("board access policies restrict private and team rooms by role", () => {
  const privateRoom = makeRoom({ ownerId: "private-owner" });
  const teamRoom = makeRoom({ id: "room-team", ownerId: "team-owner", visibility: "team" });
  const defaultRoom = makeRoom({ id: "room-default", isDefault: true, ownerId: "system", visibility: "team" });
  const roles: Role[] = ["admin", "mentor", "professional", "operational", "participant"];

  for (const role of roles) {
    const ctx = testContext(role);
    assert.equal(canViewRoom(ctx, defaultRoom), role === "admin" || role === "operational");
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

test("authenticated board routes keep private rooms account-scoped and require explicit access to Geral", async () => {
  const ownerRooms = expectStatus(await authenticatedApi("owner", "/board-rooms"), 200, "private owner lists rooms");
  const ownerPrivate = ownerRooms.rooms.find((room: any) => room.id === authenticatedRoomIds.private);
  assert.ok(ownerPrivate, "the private-room owner should see their room");
  assert.equal(ownerPrivate.canManage, true);

  const renamed = expectStatus(await authenticatedApi("owner", `/board-rooms/${authenticatedRoomIds.private}`, "PATCH", {
    name: "Owner managed private room",
    version: ownerPrivate.version,
  }), 200, "private owner renames room");
  assert.equal(renamed.name, "Owner managed private room");
  const newBoard = expectStatus(await authenticatedApi("owner", `/board-rooms/${authenticatedRoomIds.private}/boards`, "POST", {
    name: "Owner-created board",
    fireColor: "#C8713C",
  }), 201, "private owner creates board");
  assert.equal(newBoard.roomId, authenticatedRoomIds.private);

  for (const who of ["participant", "mentor", "professional"] as const) {
    const listing = expectStatus(await authenticatedApi(who, "/board-rooms"), 200, `${who} lists rooms`);
    assert.equal(listing.rooms.some((room: any) => room.id === authenticatedRoomIds.private), false, `${who} must not see the private room`);

    const renameAttempt = await authenticatedApi(who, `/board-rooms/${authenticatedRoomIds.private}`, "PATCH", {
      name: `${who} unauthorized rename`,
      version: renamed.version,
    });
    assert.equal(renameAttempt.status, 404, `${who} should not be able to manage the private room`);
    const boardAttempt = await authenticatedApi(who, `/board-rooms/${authenticatedRoomIds.private}/boards`, "POST", {
      name: `${who} unauthorized board`,
      fireColor: "#C8713C",
    });
    assert.equal(boardAttempt.status, 404, `${who} should not be able to add boards to the private room`);
    const boardEditAttempt = await authenticatedApi(who, `/boards/${authenticatedBoardIds.private}`, "PATCH", {
      name: `${who} unauthorized board edit`,
      version: 1,
    });
    assert.equal(boardEditAttempt.status, 404, `${who} should not be able to edit a board in the private room`);
  }

  for (const who of ["owner", "participant", "mentor", "professional", "operational", "admin"] as const) {
    const listing = expectStatus(await authenticatedApi(who, "/board-rooms"), 200, `${who} sees Geral`);
    const geral = listing.rooms.find((room: any) => room.isDefault);
    const shouldSeeGeral = who === "operational" || who === "admin";
    assert.equal(Boolean(geral), shouldSeeGeral, "Geral is visible only to global managers unless a room is explicitly shared");
    if (geral) {
      assert.equal(geral.name, "Geral");
      assert.equal(geral.canManage, who === "operational" || who === "admin", `Geral management should follow admin and operational roles for ${who}`);
    }
    assert.equal(
      listing.rooms.some((room: any) => room.id === authenticatedRoomIds.team),
      who === "operational" || who === "admin",
      `team-room visibility should follow team room permissions for ${who}`,
    );
  }

  const initialAdminRooms = expectStatus(await authenticatedApi("admin", "/board-rooms"), 200, "admin loads untouched defaults");
  const initialDefaultBoard = initialAdminRooms.rooms.find((room: any) => room.isDefault)?.boards.find((board: any) => board.isDefault);
  assert.ok(initialDefaultBoard, "the default board remains stored even while hidden from participants");
  const untouchedProbeTaskId = randomUUID();
  await db.insert(lumeTasks).values({
    id: untouchedProbeTaskId,
    scope: authenticatedScope,
    ownerId: authenticatedUsers.owner,
    boardId: initialDefaultBoard.id,
    sectionId: initialDefaultBoard.sections[0].id,
    title: "Synthetic preservation probe",
    visibility: "private",
  });
  try {
    const personalizedRooms = expectStatus(await authenticatedApi("participant", "/board-rooms"), 200, "participant reloads a now-used default board");
    assert.equal(personalizedRooms.rooms.some((room: any) => room.isDefault), false, "adding tasks does not make Geral visible without explicit access");
  } finally {
    await db.delete(lumeTasks).where(eq(lumeTasks.id, untouchedProbeTaskId));
  }

  for (const who of ["participant", "mentor", "professional"] as const) {
    const teamEditAttempt = await authenticatedApi(who, `/board-rooms/${authenticatedRoomIds.team}`, "PATCH", {
      name: `${who} unauthorized team rename`,
      version: 1,
    });
    assert.equal(teamEditAttempt.status, 404, `${who} should not be able to manage the team room`);
  }

  const operationalRooms = expectStatus(await authenticatedApi("operational", "/board-rooms"), 200, "operational lists team room");
  const teamRoom = operationalRooms.rooms.find((room: any) => room.id === authenticatedRoomIds.team);
  assert.ok(teamRoom);
  assert.equal(teamRoom.canManage, true);
  expectStatus(await authenticatedApi("operational", `/board-rooms/${authenticatedRoomIds.team}`, "PATCH", {
    name: "Operational managed team room",
    version: teamRoom.version,
  }), 200, "operational manages team room");
  expectStatus(await authenticatedApi("admin", `/board-rooms/${authenticatedRoomIds.team}`, "PATCH", {
    name: "Admin managed team room",
    version: 2,
  }), 200, "admin manages team room");

  const [privateRoomAfterAttempts] = await db.select().from(lumeBoardRooms).where(eq(lumeBoardRooms.id, authenticatedRoomIds.private));
  const privateBoardsAfterAttempts = await db.select().from(lumeBoards).where(eq(lumeBoards.roomId, authenticatedRoomIds.private));
  assert.equal(privateRoomAfterAttempts?.name, "Owner managed private room", "unauthorized updates must leave the room unchanged");
  assert.equal(privateBoardsAfterAttempts.length, 2, "unauthorized board creation must leave the private room unchanged");
});

test("room, board, and session deletion previews exact counts and cascades for managers only", async () => {
  const room = expectStatus(await authenticatedApi("owner", "/board-rooms", "POST", {
    name: "Cascade fixture",
    visibility: "private",
  }), 201, "owner creates a room for deletion tests");
  const board = expectStatus(await authenticatedApi("owner", `/board-rooms/${room.id}/boards`, "POST", {
    name: "Cascade board",
    fireColor: "#C8713C",
    iconKey: "star",
  }), 201, "owner creates a board");
  assert.equal(board.iconKey, "star", "created board stores its selected symbol");
  const section = expectStatus(await authenticatedApi("owner", `/boards/${board.id}/sections`, "POST", {
    name: "Cascade session",
    color: "#C8713C",
    status: "week",
  }), 201, "owner creates a session");
  const taskId = randomUUID();
  const commentId = randomUUID();
  const checklistId = randomUUID();
  const attachmentId = randomUUID();
  await db.insert(lumeTasks).values({
    id: taskId,
    scope: authenticatedScope,
    ownerId: authenticatedUsers.owner,
    boardId: board.id,
    sectionId: section.id,
    title: "Card to cascade",
    status: section.status,
    visibility: "team",
  });
  await db.insert(lumeTaskComments).values({
    id: commentId, scope: authenticatedScope, taskId, authorId: authenticatedUsers.owner,
    authorName: "Fixture owner", body: "Comment to cascade", requestId: randomUUID(),
  });
  await db.insert(lumeTaskChecklistItems).values({
    id: checklistId, scope: authenticatedScope, taskId, kind: "task", title: "Checklist item to cascade",
  });
  await db.insert(lumeTaskAttachments).values({
    id: attachmentId, scope: authenticatedScope, taskId, ownerId: authenticatedUsers.owner,
    name: "attachment.png", size: 1, contentType: "image/png", objectPath: "invalid-fixture-path",
  });

  const sectionPath = `/board-structure/section/${section.id}`;
  const sectionPreview = expectStatus(await authenticatedApi("owner", `${sectionPath}/delete-preview`), 200, "owner previews session deletion");
  assert.deepEqual(sectionPreview.counts, {
    boards: 0, sections: 0, tasks: 1, comments: 1, checklistItems: 1, attachments: 1,
  });
  const strangerPreview = await authenticatedApi("participant", `${sectionPath}/delete-preview`);
  assert.equal(strangerPreview.status, 404, "a participant without management access cannot preview deletion");
  const changedPreview = await authenticatedApi("owner", sectionPath, "DELETE", {
    version: sectionPreview.version,
    expectedCounts: { ...sectionPreview.counts, tasks: 0 },
  });
  assert.equal(changedPreview.status, 409, "a changed count prevents deleting unseen content");
  assert.ok((await db.select().from(lumeTasks).where(eq(lumeTasks.id, taskId))).length, "count mismatch must leave the card intact");
  const deleteSection = await authenticatedApi("owner", sectionPath, "DELETE", {
    version: sectionPreview.version,
    expectedCounts: sectionPreview.counts,
  });
  assert.equal(deleteSection.status, 204, JSON.stringify(deleteSection.data));
  assert.equal((await db.select().from(lumeBoardSections).where(eq(lumeBoardSections.id, section.id))).length, 0);
  assert.equal((await db.select().from(lumeTasks).where(eq(lumeTasks.id, taskId))).length, 0);
  assert.equal((await db.select().from(lumeTaskComments).where(eq(lumeTaskComments.id, commentId))).length, 0);
  assert.equal((await db.select().from(lumeTaskChecklistItems).where(eq(lumeTaskChecklistItems.id, checklistId))).length, 0);
  assert.equal((await db.select().from(lumeTaskAttachments).where(eq(lumeTaskAttachments.id, attachmentId))).length, 0);

  const boardForRemoval = expectStatus(await authenticatedApi("owner", `/board-rooms/${room.id}/boards`, "POST", {
    name: "Board cascade",
    fireColor: "#D15A32",
  }), 201, "owner creates another board");
  assert.equal(boardForRemoval.iconKey, "flame", "older clients that omit a symbol keep the flame default");
  const updatedBoard = expectStatus(await authenticatedApi("owner", `/boards/${boardForRemoval.id}`, "PATCH", {
    version: boardForRemoval.version,
    iconKey: "heart",
  }), 200, "owner changes a board symbol");
  assert.equal(updatedBoard.iconKey, "heart");
  const boardSection = expectStatus(await authenticatedApi("owner", `/boards/${boardForRemoval.id}/sections`, "POST", {
    name: "Board session",
    color: "#D15A32",
    status: "progress",
  }), 201, "owner creates a board session");
  const boardTaskId = randomUUID();
  await db.insert(lumeTasks).values({
    id: boardTaskId, scope: authenticatedScope, ownerId: authenticatedUsers.owner,
    boardId: boardForRemoval.id, sectionId: boardSection.id, title: "Board card", status: boardSection.status,
  });
  const boardPath = `/board-structure/board/${boardForRemoval.id}`;
  const boardPreview = expectStatus(await authenticatedApi("owner", `${boardPath}/delete-preview`), 200, "owner previews board deletion");
  assert.deepEqual(boardPreview.counts, {
    boards: 0, sections: 1, tasks: 1, comments: 0, checklistItems: 0, attachments: 0,
  });
  assert.equal((await authenticatedApi("participant", boardPath, "DELETE", {
    version: boardPreview.version, expectedCounts: boardPreview.counts,
  })).status, 404, "a participant without management access cannot delete a board");
  expectStatus(await authenticatedApi("owner", boardPath, "DELETE", {
    version: boardPreview.version, expectedCounts: boardPreview.counts,
  }), 204, "owner deletes the board and its contents");
  assert.equal((await db.select().from(lumeBoardRooms).where(eq(lumeBoardRooms.id, room.id))).length, 1, "deleting a board leaves its room");
  assert.equal((await db.select().from(lumeBoardSections).where(eq(lumeBoardSections.id, boardSection.id))).length, 0);
  assert.equal((await db.select().from(lumeTasks).where(eq(lumeTasks.id, boardTaskId))).length, 0);

  const roomBoard = expectStatus(await authenticatedApi("owner", `/board-rooms/${room.id}/boards`, "POST", {
    name: "Room cascade board",
    fireColor: "#B45A35",
  }), 201, "owner creates a board inside the room");
  const roomSection = expectStatus(await authenticatedApi("owner", `/boards/${roomBoard.id}/sections`, "POST", {
    name: "Room cascade session",
    color: "#B45A35",
    status: "done",
  }), 201, "owner creates a session inside the room");
  const roomTaskId = randomUUID();
  await db.insert(lumeTasks).values({
    id: roomTaskId, scope: authenticatedScope, ownerId: authenticatedUsers.owner,
    boardId: roomBoard.id, sectionId: roomSection.id, title: "Room card", status: roomSection.status,
  });
  const invitationIssuerId = randomUUID();
  const singleResourceCodeId = randomUUID();
  const sharedResourceCodeId = randomUUID();
  const [defaultBoardForInvite] = await db.select().from(lumeBoards).where(and(
    eq(lumeBoards.scope, authenticatedScope),
    eq(lumeBoards.isDefault, true),
  ));
  assert.ok(defaultBoardForInvite, "default board exists for the shared invitation fixture");
  deletionInvitationIssuerId = invitationIssuerId;
  await db.insert(lumeUsers).values({ id: invitationIssuerId, name: "Deletion invitation fixture" });
  await db.insert(lumeAccessCodes).values([singleResourceCodeId, sharedResourceCodeId].map((id) => ({
    id, scope: authenticatedScope, kind: "member", codeHash: randomUUID(), createdBy: invitationIssuerId,
    expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
  })));
  await db.insert(lumeAccessCodeResources).values([
    { id: randomUUID(), scope: authenticatedScope, accessCodeId: singleResourceCodeId, roomId: null, boardId: roomBoard.id },
    { id: randomUUID(), scope: authenticatedScope, accessCodeId: sharedResourceCodeId, roomId: null, boardId: roomBoard.id },
    { id: randomUUID(), scope: authenticatedScope, accessCodeId: sharedResourceCodeId, roomId: null, boardId: defaultBoardForInvite.id },
  ]);
  const roomPath = `/board-structure/room/${room.id}`;
  const roomPreview = expectStatus(await authenticatedApi("owner", `${roomPath}/delete-preview`), 200, "owner previews room deletion");
  assert.deepEqual(roomPreview.counts, {
    boards: 2, sections: 1, tasks: 1, comments: 0, checklistItems: 0, attachments: 0,
  });
  assert.equal((await authenticatedApi("participant", roomPath, "DELETE", {
    version: roomPreview.version, expectedCounts: roomPreview.counts,
  })).status, 404, "a participant without management access cannot delete a room");
  expectStatus(await authenticatedApi("owner", roomPath, "DELETE", {
    version: roomPreview.version, expectedCounts: roomPreview.counts,
  }), 204, "owner deletes a room and all of its contents");
  assert.equal((await db.select().from(lumeBoardRooms).where(eq(lumeBoardRooms.id, room.id))).length, 0);
  assert.equal((await db.select().from(lumeBoards).where(eq(lumeBoards.roomId, room.id))).length, 0);
  assert.equal((await db.select().from(lumeBoardSections).where(eq(lumeBoardSections.boardId, roomBoard.id))).length, 0);
  assert.equal((await db.select().from(lumeTasks).where(eq(lumeTasks.id, roomTaskId))).length, 0);
  const [singleResourceCode] = await db.select().from(lumeAccessCodes).where(eq(lumeAccessCodes.id, singleResourceCodeId));
  const [sharedResourceCode] = await db.select().from(lumeAccessCodes).where(eq(lumeAccessCodes.id, sharedResourceCodeId));
  assert.ok(singleResourceCode.revokedAt, "an invite with no remaining resources is revoked");
  assert.equal(sharedResourceCode.revokedAt, null, "an invite for another remaining board stays active");
  assert.equal((await db.select().from(lumeAccessCodeResources).where(eq(
    lumeAccessCodeResources.accessCodeId, sharedResourceCodeId,
  ))).length, 1);

  const workspace = expectStatus(await authenticatedApi("admin", "/board-rooms"), 200, "admin loads default structure");
  const defaultRoom = workspace.rooms.find((item: any) => item.isDefault);
  const defaultBoard = defaultRoom.boards.find((item: any) => item.isDefault);
  const defaultSection = defaultBoard.sections.find((item: any) => item.isDefault);
  for (const [kind, id] of [["room", defaultRoom.id], ["board", defaultBoard.id], ["section", defaultSection.id]] as const) {
    assert.equal((await authenticatedApi("admin", `/board-structure/${kind}/${id}/delete-preview`)).status, 409, `default ${kind} cannot be deleted`);
  }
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
    assert.equal(settings?.boardSchemaVersion, 3);
    assert.equal(room?.name, "Geral");
    assert.equal(board?.name, "Quadro atual");
    assert.deepEqual(defaultSections.map((section) => section.status).sort(), ["done", "later", "not_done", "progress", "week"]);
    const seededLabels = await db.select().from(lumeBoardLabels).where(eq(lumeBoardLabels.scope, scope));
    assert.deepEqual(seededLabels.map(({ name, color }) => ({ name, color })).sort((a, b) => a.name.localeCompare(b.name)), [
      { name: "Importante", color: "#F2C14E" },
      { name: "Não importante", color: "#6B7280" },
      { name: "Urgente", color: "#D1495B" },
    ]);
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

test("label migration adds priority labels to existing boards without removing custom labels", async () => {
  const scope = `test:boards:labels-v3:${randomUUID()}`;
  const roomId = randomUUID();
  const boardId = randomUUID();
  const sectionId = randomUUID();
  const taskId = randomUUID();
  const existingUrgentId = randomUUID();
  const customLabelId = randomUUID();
  const oldSystemLabelId = randomUUID();
  try {
    await db.insert(lumeSettings).values({ scope, boardSchemaVersion: 2 });
    await db.insert(lumeBoardRooms).values({
      id: roomId, scope, ownerId: "test-owner", name: "Trabalho",
      visibility: "private", position: 0, isDefault: false,
    });
    await db.insert(lumeBoards).values({
      id: boardId, scope, roomId, name: "Quadro legado",
      fireColor: "#E8641E", position: 0, isDefault: false,
    });
    await db.insert(lumeBoardSections).values({
      id: sectionId, scope, boardId, name: "Esta semana", color: "#E8641E",
      status: "week", position: 0, isDefault: true,
    });
    await db.insert(lumeBoardLabels).values([
      { id: existingUrgentId, scope, boardId, name: "Urgente", color: "#D1495B", createdBy: "system" },
      { id: customLabelId, scope, boardId, name: "Projeto prioritário", color: "#C4A36B", createdBy: "test-user" },
      { id: oldSystemLabelId, scope, boardId, name: "Aguardando", color: "#7C9ABF", createdBy: "system" },
    ]);
    await db.insert(lumeTasks).values({
      id: taskId, scope, ownerId: "test-owner", boardId, sectionId,
      title: "Tarefa com etiquetas anteriores", status: "week",
    });
    await db.insert(lumeTaskLabels).values([
      { id: randomUUID(), scope, taskId, labelId: customLabelId },
      { id: randomUUID(), scope, taskId, labelId: oldSystemLabelId },
    ]);

    await ensureWorkspace(scope, false);

    const [settings] = await db.select().from(lumeSettings).where(eq(lumeSettings.scope, scope));
    assert.equal(settings?.boardSchemaVersion, 3);
    const labelsAfterMigration = await db.select().from(lumeBoardLabels)
      .where(and(eq(lumeBoardLabels.scope, scope), eq(lumeBoardLabels.boardId, boardId)));
    const byName = new Map(labelsAfterMigration.map((label) => [label.name, label]));
    assert.deepEqual(
      ["Urgente", "Importante", "Não importante"].map((name) => ({
        name,
        color: byName.get(name)?.color,
      })),
      [
        { name: "Urgente", color: "#D1495B" },
        { name: "Importante", color: "#F2C14E" },
        { name: "Não importante", color: "#6B7280" },
      ],
    );
    assert.equal(byName.get("Projeto prioritário")?.id, customLabelId, "custom label identity is preserved");
    assert.equal(byName.get("Aguardando")?.id, oldSystemLabelId, "older system labels are not deleted");

    const taskLabelsAfterMigration = await db.select().from(lumeTaskLabels)
      .where(and(eq(lumeTaskLabels.scope, scope), eq(lumeTaskLabels.taskId, taskId)));
    assert.deepEqual(new Set(taskLabelsAfterMigration.map((item) => item.labelId)), new Set([customLabelId, oldSystemLabelId]));

    await ensureWorkspace(scope, false);
    const labelsAfterSecondRun = await db.select().from(lumeBoardLabels)
      .where(and(eq(lumeBoardLabels.scope, scope), eq(lumeBoardLabels.boardId, boardId)));
    assert.equal(labelsAfterSecondRun.length, 5, "rerunning the migration must not create duplicate labels");
  } finally {
    await db.transaction(async (tx) => {
      await tx.delete(lumeTaskLabels).where(eq(lumeTaskLabels.scope, scope));
      await tx.delete(lumeTasks).where(eq(lumeTasks.scope, scope));
      await tx.delete(lumeBoardSections).where(eq(lumeBoardSections.scope, scope));
      await tx.delete(lumeBoardLabels).where(eq(lumeBoardLabels.scope, scope));
      await tx.delete(lumeBoards).where(eq(lumeBoards.scope, scope));
      await tx.delete(lumeBoardRooms).where(eq(lumeBoardRooms.scope, scope));
      await tx.delete(lumeSettings).where(eq(lumeSettings.scope, scope));
    });
  }
});

test("board API preserves task placement and enforces room, board, and section caps under concurrency", async () => {
  const initial = expectStatus(await api("/lume/board-rooms"), 200, "load initial rooms");
  assert.equal(initial.roomCount, 1);
  const defaultRoom = initial.rooms.find((room: any) => room.isDefault);
  assert.equal(defaultRoom?.name, "Geral");
  const defaultBoard = defaultRoom?.boards.find((board: any) => board.isDefault);
  assert.equal(defaultBoard?.name, "Quadro atual");
  assert.equal(defaultBoard?.sections.length, 5);
  assert.ok(defaultBoard.sections.every((section: any) => section.color === "#E8641E"), "existing default sessions receive the default accent");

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
  assert.ok(filteredTasks.every((item: any) => item.boardId === defaultBoard.id), "board filtering is applied before returning task rows");
  const singleTask = expectStatus(await api(`/lume/tasks?taskId=${encodeURIComponent(task.id)}`), 200, "load one accessible task");
  assert.equal(singleTask.length, 1);
  assert.equal(singleTask[0].id, task.id);
  const hiddenTask = expectStatus(await api(`/lume/tasks?taskId=${encodeURIComponent(randomUUID())}`), 200, "hide inaccessible task IDs");
  assert.equal(hiddenTask.length, 0);

  const roomAttempts = await Promise.all(Array.from({ length: 12 }, (_, index) =>
    api("/lume/board-rooms", "POST", {
      name: `Concurrent room ${index + 1}`,
      visibility: "private",
    })));
  assert.equal(roomAttempts.filter((result) => result.status === 201).length, 3, "only the three remaining room slots should be created");
  assert.equal(roomAttempts.filter((result) => result.status === 409).length, 9, "all other concurrent room requests should hit the cap");
  assert.ok(roomAttempts.every((result) => result.status === 201 || result.status === 409), "room requests should either succeed or report the cap");
  const createdRoom = roomAttempts.find((result) => result.status === 201)!.data;
  const roomsAfterConcurrentCreation = expectStatus(await api("/lume/board-rooms"), 200, "reload rooms after concurrent creation");
  assert.equal(roomsAfterConcurrentCreation.roomCount, 4, "the room count should remain at its cap");

  const boardAttempts = await Promise.all(Array.from({ length: 12 }, (_, index) =>
    api(`/lume/board-rooms/${createdRoom.id}/boards`, "POST", {
      name: `Concurrent board ${index + 1}`,
      fireColor: "#C8713C",
    })));
  assert.equal(boardAttempts.filter((result) => result.status === 201).length, 10, "only ten concurrent boards should be created");
  assert.equal(boardAttempts.filter((result) => result.status === 409).length, 2, "the remaining concurrent board requests should hit the cap");
  assert.ok(boardAttempts.every((result) => result.status === 201 || result.status === 409), "board requests should either succeed or report the cap");
  const board = boardAttempts.find((result) => result.status === 201)!.data;
  assert.equal(board.sections.length, 0, "new boards start without sessions");
  const newBoardLabels = await db.select().from(lumeBoardLabels).where(eq(lumeBoardLabels.boardId, board.id));
  assert.deepEqual(newBoardLabels.map(({ name, color }) => ({ name, color })).sort((a, b) => a.name.localeCompare(b.name)), [
    { name: "Importante", color: "#F2C14E" },
    { name: "Não importante", color: "#6B7280" },
    { name: "Urgente", color: "#D1495B" },
  ], "new boards start with three colored priority labels");

  const sectionAttempts = await Promise.all(Array.from({ length: 12 }, (_, index) =>
    api(`/lume/boards/${board.id}/sections`, "POST", {
      name: `Concurrent session ${index + 1}`,
      color: "#478DCE",
      status: "progress",
    })));
  assert.equal(sectionAttempts.filter((result) => result.status === 201).length, 10, "only ten concurrent sessions should be created");
  assert.equal(sectionAttempts.filter((result) => result.status === 409).length, 2, "the remaining concurrent session requests should hit the cap");
  assert.ok(sectionAttempts.every((result) => result.status === 201 || result.status === 409), "session requests should either succeed or report the cap");
  const customSection = sectionAttempts.find((result) => result.status === 201)!.data;
  assert.equal(customSection.color, "#478DCE", "a custom color is saved when the session is created");
  const recoloredSection = expectStatus(await api(`/lume/board-sections/${customSection.id}`, "PATCH", {
    version: customSection.version,
    color: "#5D72E8",
  }), 200, "customize session color");
  assert.equal(recoloredSection.color, "#5D72E8");
  const repositionedSection = expectStatus(await api(`/lume/board-sections/${customSection.id}`, "PATCH", {
    version: recoloredSection.version,
    position: 0,
  }), 200, "save session order");
  assert.equal(repositionedSection.position, 0, "session positions can be persisted by the existing versioned update route");
  const customTask = expectStatus(await api("/lume/tasks", "POST", {
    title: "Custom section task",
    boardId: board.id,
    sectionId: customSection.id,
    status: "progress",
    visibility: "private",
    dueDate: "2026-12-17",
    dueTime: "09:45",
    plannedDate: "2026-12-18",
    plannedTime: "14:30",
  }), 201, "create task in custom section");
  assert.equal(customTask.sectionId, customSection.id);
  assert.equal(customTask.dueTime, "09:45");
  assert.equal(customTask.plannedTime, "14:30");
  const rescheduled = expectStatus(await api(`/lume/tasks/${customTask.id}`, "PATCH", {
    version: customTask.version,
    dueTime: "10:15",
    plannedTime: "15:00",
  }), 200, "update task times");
  assert.equal(rescheduled.dueTime, "10:15");
  assert.equal(rescheduled.plannedTime, "15:00");
  const secondCustomTask = expectStatus(await api("/lume/tasks", "POST", {
    title: "Second card in custom session",
    boardId: board.id,
    sectionId: customSection.id,
    status: "progress",
    visibility: "private",
  }), 201, "create second task in custom section");
  assert.ok(secondCustomTask.position > customTask.position, "new cards are added after the existing cards");
  const reordered = expectStatus(await api(`/lume/board-sections/${customSection.id}/tasks/order`, "PATCH", {
    taskIds: [secondCustomTask.id, customTask.id],
  }), 200, "save card order in session");
  assert.deepEqual(reordered.taskIds, [secondCustomTask.id, customTask.id]);
  const orderedTasks = expectStatus(await api(`/lume/tasks?boardId=${encodeURIComponent(board.id)}`), 200, "reload ordered tasks")
    .filter((item: any) => item.sectionId === customSection.id)
    .sort((a: any, b: any) => a.position - b.position);
  assert.deepEqual(orderedTasks.map((item: any) => item.id), [secondCustomTask.id, customTask.id]);
  const overlappingReorders = await Promise.all([
    api(`/lume/board-sections/${customSection.id}/tasks/order`, "PATCH", {
      taskIds: [customTask.id, secondCustomTask.id],
    }),
    api(`/lume/board-sections/${customSection.id}/tasks/order`, "PATCH", {
      taskIds: [secondCustomTask.id, customTask.id],
    }),
  ]);
  assert.deepEqual(
    overlappingReorders.map((response) => response.status).sort(),
    [200, 200],
    "overlapping reorder actions should serialize instead of rejecting the later move",
  );
  assert.equal((await api(`/lume/board-sections/${customSection.id}/tasks/order`, "PATCH", {
    taskIds: [secondCustomTask.id],
  })).status, 409, "incomplete orders are rejected without changing the board");
  assert.equal((await api("/lume/tasks", "POST", { title: "Invalid orphaned time", dueTime: "09:00" })).status, 400, "a time needs a date");

  const finalRooms = expectStatus(await api("/lume/board-rooms"), 200, "reload all resources after concurrent creation");
  const savedRoom = finalRooms.rooms.find((room: any) => room.id === createdRoom.id);
  assert.ok(savedRoom);
  assert.equal(savedRoom.boards.length, 10);
  assert.equal(savedRoom.boards.find((item: any) => item.id === board.id)?.sections.length, 10);
  assert.equal(savedRoom.boards.find((item: any) => item.id === board.id)?.sections.find((item: any) => item.id === customSection.id)?.color, "#5D72E8", "custom colors should persist in the room listing");
  assert.ok(savedRoom.boards.every((item: any) => item.sections.length <= 10), "no board should exceed ten sessions");
  assert.ok(finalRooms.rooms.every((room: any) => room.boards.length <= 10), "no room should exceed ten boards");
  assert.ok(finalRooms.rooms.every((room: any) => room.boards.every((item: any) => item.sections.length <= 10)), "no session count should exceed its board cap");
  assert.equal(finalRooms.roomCount, 4);
  assert.equal(savedRoom.visibility, "private");
});

test("task labels stay on their board and responsibilities stay within the room", async () => {
  const workspace = expectStatus(await api("/lume/board-rooms"), 200, "load workspace");
  const board = workspace.rooms.find((room: any) => room.isDefault).boards.find((item: any) => item.isDefault);
  const section = board.sections[0];
  const customFieldId = randomUUID();
  const retainedCustomFieldId = randomUUID();
  const boardWithField = expectStatus(await api(`/lume/boards/${board.id}`, "PATCH", {
    version: board.version,
    customFields: [
      { id: customFieldId, name: "Referência", type: "text" },
      { id: retainedCustomFieldId, name: "Categoria", type: "text" },
    ],
  }), 200, "create a reusable custom field");
  assert.equal(boardWithField.customFields[0].id, customFieldId);
  assert.equal(boardWithField.customFields[1].id, retainedCustomFieldId);
  const presetLabels = expectStatus(await api(`/lume/boards/${board.id}/labels`), 200, "list preset labels");
  assert.ok(["Urgente", "Importante", "Não importante"].every((name) => presetLabels.some((item: any) => item.name === name)), "the three priority labels are available on the existing board");
  const label = expectStatus(await api(`/lume/boards/${board.id}/labels`, "POST", {
    name: "Projeto de teste",
    color: "#D1495B",
  }), 201, "create board label");
  assert.equal(label.boardId, board.id);
  assert.equal((await api(`/lume/boards/${board.id}/labels`, "POST", { name: "Inválida", color: "#123456" })).status, 400);

  const userId = `room-collaborator-${randomUUID()}`;
  const boardOnlyUserId = `board-only-collaborator-${randomUUID()}`;
  const otherRoomUserId = `other-room-collaborator-${randomUUID()}`;
  const unregisteredRoomOwnerId = `unregistered-room-owner-${randomUUID()}`;
  const otherRoomId = randomUUID();
  const [originalRoom] = await db.select({ ownerId: lumeBoardRooms.ownerId }).from(lumeBoardRooms)
    .where(eq(lumeBoardRooms.id, board.roomId));
  assert.ok(originalRoom, "the default board room exists");
  await db.insert(lumeUsers).values({ id: userId, name: "Colaboradora" });
  await db.insert(lumeUsers).values({ id: boardOnlyUserId, name: "Pessoa de outro quadro" });
  await db.insert(lumeUsers).values({ id: otherRoomUserId, name: "Pessoa de outra sala" });
  await db.update(lumeBoardRooms).set({ ownerId: unregisteredRoomOwnerId }).where(eq(lumeBoardRooms.id, board.roomId));
  try {
    await db.insert(lumeBoardRooms).values({
      id: otherRoomId,
      scope: demoScope!,
      ownerId: "test-manager",
      name: "Outra sala",
      visibility: "private",
      position: 99,
      isDefault: false,
    });
    await db.insert(lumeBoardMemberships).values({
      id: randomUUID(), scope: demoScope!, userId, roomId: board.roomId, boardId: null,
      memberType: "member", addedBy: "test-manager",
    });
    await db.insert(lumeBoardMemberships).values({
      id: randomUUID(), scope: demoScope!, userId: boardOnlyUserId, roomId: null, boardId: board.id,
      memberType: "member", addedBy: "test-manager",
    });
    await db.insert(lumeBoardMemberships).values({
      id: randomUUID(), scope: demoScope!, userId: otherRoomUserId, roomId: otherRoomId, boardId: null,
      memberType: "member", addedBy: "test-manager",
    });
    const members = expectStatus(await api(`/lume/boards/${board.id}/members`), 200, "list board members");
    assert.ok(members.members.some((member: any) => member.userId === userId && member.source === "room"));
    assert.ok(members.members.some((member: any) => member.userId === boardOnlyUserId && member.source === "board"));
    assert.equal(members.members.some((member: any) => member.userId === otherRoomUserId), false, "members of another room are not offered as board responsibilities");
    assert.equal(members.members.some((member: any) => member.userId === unregisteredRoomOwnerId), false, "a room owner without a LUME account is not offered as a task assignee");
    const nicknamed = expectStatus(await api(`/lume/boards/${board.id}/members/${userId}`, "PATCH", { nickname: "  Vitorzinho  " }), 200, "save member nickname");
    assert.equal(nicknamed.members.find((member: any) => member.userId === userId)?.nickname, "Vitorzinho");

    const task = expectStatus(await api("/lume/tasks", "POST", {
      title: "Delegated task",
      boardId: board.id,
      sectionId: section.id,
      status: section.status,
      visibility: "team",
      assigneeIds: [userId],
      labelIds: [label.id],
      customFieldValues: { [customFieldId]: "REF-101", [retainedCustomFieldId]: "Operação" },
    }), 201, "create task with responsible person and label");
    assert.deepEqual(task.assigneeIds, [userId]);
    assert.equal(task.assignees[0].name, "Colaboradora");
    assert.equal(task.assignees[0].nickname, "Vitorzinho");
    assert.deepEqual(task.labels.map((item: any) => item.id), [label.id]);
    assert.equal(task.customFieldValues[customFieldId], "REF-101");
    assert.equal(task.customFieldValues[retainedCustomFieldId], "Operação");
    expectStatus(await api("/lume/tasks", "POST", {
      title: "Reject assignee from outside room",
      boardId: board.id,
      sectionId: section.id,
      status: section.status,
      visibility: "team",
      assigneeIds: [boardOnlyUserId],
    }), 400, "reject a board-only member as responsible");
    expectStatus(await api("/lume/tasks", "POST", {
      title: "Reject assignee from another room",
      boardId: board.id,
      sectionId: section.id,
      status: section.status,
      visibility: "team",
      assigneeIds: [otherRoomUserId],
    }), 400, "reject a member from another room as responsible");
    expectStatus(await api("/lume/tasks", "POST", {
      title: "Reject a room owner without an account",
      boardId: board.id,
      sectionId: section.id,
      status: section.status,
      visibility: "team",
      assigneeIds: [unregisteredRoomOwnerId],
    }), 400, "reject a room owner id that is not a LUME account");
    const customFieldUpdated = expectStatus(await api(`/lume/tasks/${task.id}`, "PATCH", {
      version: task.version,
      customFieldValues: { [customFieldId]: "REF-202", [retainedCustomFieldId]: "Financeiro" },
    }), 200, "save a custom value on a card");
    assert.equal(customFieldUpdated.customFieldValues[customFieldId], "REF-202");
    assert.equal(customFieldUpdated.customFieldValues[retainedCustomFieldId], "Financeiro");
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
    expectStatus(await api(`/lume/tasks/${privateTask.id}`, "PATCH", {
      version: privateTask.version,
      visibility: "team",
      assigneeIds: [otherRoomUserId],
    }), 400, "reject assigning a member from another room while editing");
    const unchangedAfterCrossRoomAttempt = expectStatus(await api(`/lume/tasks?boardId=${encodeURIComponent(board.id)}`), 200, "reload task after rejected cross-room edit")
      .find((item: any) => item.id === privateTask.id);
    assert.equal(unchangedAfterCrossRoomAttempt.visibility, "private");
    assert.deepEqual(unchangedAfterCrossRoomAttempt.assigneeIds, []);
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

    expectStatus(await api(`/lume/board-rooms/${board.roomId}/members/${userId}`, "DELETE"), 204, "revoke room membership");
    const rejected = await api(`/lume/tasks/${task.id}`, "PATCH", { version: customFieldUpdated.version, assigneeIds: [userId] });
    expectStatus(rejected, 400, "reject assignment after board access is removed");
    const unchanged = expectStatus(await api(`/lume/tasks?boardId=${encodeURIComponent(board.id)}`), 200, "reload task after rejected delegation")
      .find((item: any) => item.id === task.id);
    assert.deepEqual(unchanged.assigneeIds, []);

    expectStatus(await api(`/lume/board-labels/${label.id}`, "DELETE"), 204, "delete board label");
    const afterDelete = expectStatus(await api(`/lume/tasks?boardId=${encodeURIComponent(board.id)}`), 200, "reload task after label deletion")
      .find((item: any) => item.id === task.id);
    assert.deepEqual(afterDelete.labels, []);

    const secondTaskWithFields = expectStatus(await api("/lume/tasks", "POST", {
      title: "Second card with custom fields",
      boardId: board.id,
      sectionId: section.id,
      status: section.status,
      visibility: "team",
      customFieldValues: { [customFieldId]: "REF-303", [retainedCustomFieldId]: "Operação" },
    }), 201, "create another card with reusable custom field values");
    const freshWorkspace = expectStatus(await api("/lume/board-rooms"), 200, "reload board before removing a field");
    const freshBoard = freshWorkspace.rooms.flatMap((room: any) => room.boards).find((item: any) => item.id === board.id);
    const boardAfterFieldRemoval = expectStatus(await api(`/lume/boards/${board.id}`, "PATCH", {
      version: freshBoard.version,
      customFields: [{ id: retainedCustomFieldId, name: "Categoria", type: "text" }],
    }), 200, "remove a custom field from the whole board");
    assert.deepEqual(boardAfterFieldRemoval.customFields.map((field: any) => field.id), [retainedCustomFieldId]);
    const tasksAfterFieldRemoval = expectStatus(await api(`/lume/tasks?boardId=${encodeURIComponent(board.id)}`), 200, "reload cards after removing a custom field");
    const updatedTask = tasksAfterFieldRemoval.find((item: any) => item.id === task.id);
    const updatedSecondTask = tasksAfterFieldRemoval.find((item: any) => item.id === secondTaskWithFields.id);
    assert.equal(Object.hasOwn(updatedTask.customFieldValues, customFieldId), false);
    assert.equal(updatedTask.customFieldValues[retainedCustomFieldId], "Financeiro");
    assert.equal(Object.hasOwn(updatedSecondTask.customFieldValues, customFieldId), false);
    assert.equal(updatedSecondTask.customFieldValues[retainedCustomFieldId], "Operação");
    assert.ok(updatedTask.version > customFieldUpdated.version, "removing a field advances affected card versions");
    assert.ok(updatedSecondTask.version > secondTaskWithFields.version, "removing a field advances every affected card version");
  } finally {
    await db.update(lumeBoardRooms).set({ ownerId: originalRoom.ownerId }).where(eq(lumeBoardRooms.id, board.roomId));
    await db.delete(lumeBoardMemberships).where(eq(lumeBoardMemberships.userId, userId));
    await db.delete(lumeBoardMemberships).where(eq(lumeBoardMemberships.userId, boardOnlyUserId));
    await db.delete(lumeBoardMemberships).where(eq(lumeBoardMemberships.userId, otherRoomUserId));
    await db.delete(lumeBoardRooms).where(eq(lumeBoardRooms.id, otherRoomId));
    await db.delete(lumeUsers).where(eq(lumeUsers.id, userId));
    await db.delete(lumeUsers).where(eq(lumeUsers.id, boardOnlyUserId));
    await db.delete(lumeUsers).where(eq(lumeUsers.id, otherRoomUserId));
  }
});

test("task comments and nested checklists persist safely within task access", async () => {
  const workspace = expectStatus(await api("/lume/board-rooms"), 200, "get workspace for details");
  const board = workspace.rooms.find((room: any) => room.isDefault).boards.find((entry: any) => entry.isDefault);
  const task = expectStatus(await api("/lume/tasks", "POST", { title: "Details regression", boardId: board.id, visibility: "private" }), 201, "create details task");
  const path = `/lume/tasks/${task.id}`;
  assert.deepEqual(expectStatus(await api(`${path}/details`), 200, "empty details"), { comments: [], checklistItems: [] });
  const imageId = randomUUID();
  await db.insert(lumeTaskAttachments).values({
    id: imageId,
    scope: demoScope!,
    taskId: task.id,
    ownerId: `demo-user:${demoScope!.slice(5)}`,
    name: "captura.png",
    size: 1024,
    contentType: "image/png",
    objectPath: `/objects/${randomUUID()}`,
    ready: true,
  });
  const requestId = randomUUID();
  const comment = expectStatus(await api(`${path}/comments`, "POST", {
    body: "  Primeiro combinado\nSegunda linha  ",
    requestId,
    attachmentIds: [imageId],
    authorName: "Forged name",
    createdAt: "2000-01-01",
  }), 201, "comment with image");
  assert.equal(comment.authorName, "Gean");
  assert.equal(comment.body, "Primeiro combinado\nSegunda linha");
  assert.deepEqual(comment.attachments.map((file: any) => file.id), [imageId]);
  assert.equal(comment.attachments[0].downloadUrl, `/api${path}/attachments/${imageId}`);
  assert.ok(Math.abs(Date.now() - Date.parse(comment.createdAt)) < 10000);
  const repeated = expectStatus(await api(`${path}/comments`, "POST", { body: comment.body, requestId, attachmentIds: [imageId] }), 201, "retry comment");
  assert.equal(repeated.id, comment.id);
  expectStatus(await api(`${path}/comments`, "POST", { body: "Changed payload", requestId }), 409, "reject reused comment key");
  expectStatus(await api(`${path}/comments`, "POST", { body: " ", requestId: randomUUID() }), 400, "reject empty comment without image");
  assert.deepEqual(expectStatus(await api(`${path}/attachments`), 200, "list task files without comment images"), [], "comment images stay in the chat instead of the task file list");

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

test("two new participants get private empty boards and can save a first task without a section", async () => {
  const scope = `test:participant-starter:${randomUUID()}`;
  const ownerId = `participant-owner-${randomUUID()}`;
  const ownerParticipantId = randomUUID();
  const outsiderId = `participant-outsider-${randomUUID()}`;
  const outsiderParticipantId = randomUUID();
  const personalRoomAdminId = `personal-room-admin-${randomUUID()}`;
  const legacyOwnerId = `legacy-owner-${randomUUID()}`;
  const legacyRoomId = randomUUID();
  const legacyBoardId = randomUUID();
  const legacySectionId = randomUUID();
  const legacyTaskId = randomUUID();
  const http = express();
  http.use(express.json());
  http.use((req, res, next) => {
    const isOwner = req.get("x-participant-test-user") === ownerId;
    const userId = isOwner ? ownerId : outsiderId;
    res.locals.lume = {
      scope,
      userId,
      name: isOwner ? "Novo Iluminado" : "Outro Iluminado",
      role: "participant",
      demo: false,
      participantId: isOwner ? ownerParticipantId : outsiderParticipantId,
      assignedIds: [],
      boardRoomIds: [],
      boardIds: [],
      boardGuest: false,
    } satisfies Context;
    next();
  }, boardsRouter, tasksRouter, collaborationRouter);
  const localErrors: ErrorRequestHandler = (error, _req, res, _next) => {
    res.status(error instanceof HttpError ? error.status : 500).json({
      error: error instanceof Error ? error.message : "Unexpected participant fixture error.",
    });
  };
  http.use(localErrors);
  const localServer = http.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    localServer.once("listening", resolve);
    localServer.once("error", reject);
  });
  const base = `http://127.0.0.1:${(localServer.address() as AddressInfo).port}`;

  const request = async (userId: string, path: string, method = "GET", body?: unknown) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        "x-participant-test-user": userId,
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await response.text();
    return { status: response.status, data: text ? JSON.parse(text) as any : null };
  };
  const ok = (result: { status: number; data: any }, status: number, message: string) => {
    assert.equal(result.status, status, `${message}: ${JSON.stringify(result.data)}`);
    return result.data;
  };

  try {
    await db.insert(lumeUsers).values([
      { id: ownerId, name: "Novo Iluminado", email: `${ownerId}@example.invalid` },
      { id: outsiderId, name: "Outro Iluminado", email: `${outsiderId}@example.invalid` },
      { id: personalRoomAdminId, name: "Admin de teste", email: `${personalRoomAdminId}@example.invalid` },
      { id: legacyOwnerId, name: "Conta antiga", email: `${legacyOwnerId}@example.invalid` },
    ]);
    await db.insert(lumeParticipants).values([
      { id: ownerParticipantId, scope, ownerId, name: "Novo Iluminado", email: `${ownerId}@example.invalid`, status: "active" },
      { id: outsiderParticipantId, scope, ownerId: outsiderId, name: "Outro Iluminado", email: `${outsiderId}@example.invalid`, status: "active" },
    ]);

    await Promise.all([
      ...Array.from({ length: 8 }, () => db.transaction((tx) => ensureParticipantStarterBoard(tx, scope, ownerId))),
      ...Array.from({ length: 4 }, () => db.transaction((tx) => ensureParticipantStarterBoard(tx, scope, outsiderId))),
    ]);
    const starterRooms = await db.select().from(lumeBoardRooms).where(and(
      eq(lumeBoardRooms.scope, scope),
      eq(lumeBoardRooms.ownerId, ownerId),
      eq(lumeBoardRooms.isPersonal, true),
    ));
    const outsiderStarterRooms = await db.select().from(lumeBoardRooms).where(and(
      eq(lumeBoardRooms.scope, scope),
      eq(lumeBoardRooms.ownerId, outsiderId),
      eq(lumeBoardRooms.isPersonal, true),
    ));
    assert.equal(starterRooms.length, 1, "concurrent account initialization creates one personal room");
    assert.equal(outsiderStarterRooms.length, 1, "a second new account receives a separate personal room");
    const starterBoards = await db.select().from(lumeBoards).where(eq(lumeBoards.roomId, starterRooms[0]!.id));
    const outsiderStarterBoards = await db.select().from(lumeBoards).where(eq(lumeBoards.roomId, outsiderStarterRooms[0]!.id));
    assert.equal(starterBoards.length, 1);
    assert.equal(starterBoards[0]?.name, "Quadro atual");
    assert.equal(starterBoards[0]?.isDefault, true);
    assert.equal((await db.select().from(lumeBoardSections).where(eq(lumeBoardSections.boardId, starterBoards[0]!.id))).length, 0);
    assert.equal((await db.select().from(lumeTasks).where(eq(lumeTasks.boardId, starterBoards[0]!.id))).length, 0);
    assert.equal(outsiderStarterBoards.length, 1);
    assert.equal(outsiderStarterBoards[0]?.name, "Quadro atual");
    assert.equal((await db.select().from(lumeBoardSections).where(eq(lumeBoardSections.boardId, outsiderStarterBoards[0]!.id))).length, 0);
    assert.notEqual(outsiderStarterBoards[0]?.id, starterBoards[0]?.id);

    await db.insert(lumeBoardRooms).values({
      id: legacyRoomId, scope, ownerId: legacyOwnerId, name: "Quadro legado",
      visibility: "private", position: 0,
    });
    await db.insert(lumeBoards).values({ id: legacyBoardId, scope, roomId: legacyRoomId, name: "Registro legado" });
    await db.insert(lumeBoardSections).values({
      id: legacySectionId, scope, boardId: legacyBoardId, name: "Manter",
      status: "week", position: 0,
    });
    await db.insert(lumeTasks).values({
      id: legacyTaskId, scope, ownerId: legacyOwnerId, boardId: legacyBoardId,
      sectionId: legacySectionId, title: "Card antigo", visibility: "private",
    });
    const skippedLegacyBootstrap = await db.transaction((tx) => ensureParticipantStarterBoard(tx, scope, legacyOwnerId));
    assert.equal(skippedLegacyBootstrap, null, "an account with existing owned rooms is not reinitialized");
    assert.equal((await db.select().from(lumeTasks).where(eq(lumeTasks.id, legacyTaskId))).length, 1);
    assert.equal((await db.select().from(lumeBoardSections).where(eq(lumeBoardSections.id, legacySectionId))).length, 1);

    const ownerRooms = ok(await request(ownerId, "/board-rooms"), 200, "new participant opens Quadros");
    assert.equal(ownerRooms.rooms.length, 1);
    assert.equal(ownerRooms.rooms[0].name, "Pessoal");
    assert.equal(ownerRooms.rooms[0].boards.length, 1);
    assert.equal(ownerRooms.rooms[0].boards[0].sections.length, 0);
    assert.equal(ownerRooms.roomCount, 0, "the personal starter room does not consume the user-created room allowance");
    const boardId = ownerRooms.rooms[0].boards[0].id;
    await db.insert(lumeBoardMemberships).values({
      id: randomUUID(), scope, userId: personalRoomAdminId, roomId: starterRooms[0]!.id,
      boardId: null, memberType: "member", addedBy: ownerId,
    });
    const boardMembers = ok(await request(ownerId, `/boards/${boardId}/members`), 200, "load personal board assignees");
    assert.equal(boardMembers.ownerOnlyAssignees, true);
    assert.ok(boardMembers.members.some((member: any) => member.userId === ownerId && member.isOwner));
    assert.ok(boardMembers.members.some((member: any) => member.userId === personalRoomAdminId), "an explicitly listed admin can still be managed as a member");

    const untouchedTasks = ok(await request(ownerId, `/tasks?boardId=${encodeURIComponent(boardId)}`), 200, "confirm cancelled form has no server-side effect");
    assert.equal(untouchedTasks.length, 0);
    const firstTask = ok(await request(ownerId, "/tasks", "POST", {
      title: "Primeira tarefa",
      boardId,
      status: "week",
      priority: "medium",
      visibility: "private",
      agendaDate: "2026-12-10",
      agendaFrequency: "daily",
      assigneeIds: [ownerId],
    }), 201, "save the first task and session together");
    assert.equal(firstTask.boardId, boardId);
    assert.equal(firstTask.sectionId, null, "the first task can be saved without creating a section");
    assert.deepEqual(firstTask.assigneeIds, [ownerId], "the Iluminado can assign the card to themself");
    assert.equal(firstTask.agendaDate, "2026-12-10");
    assert.equal(firstTask.agendaFrequency, "daily");

    const rejectedAdminAssignment = await request(ownerId, "/tasks", "POST", {
      title: "Admin não é responsável pessoal",
      boardId,
      status: "week",
      priority: "medium",
      visibility: "private",
      assigneeIds: [personalRoomAdminId],
    });
    assert.equal(rejectedAdminAssignment.status, 400, "personal task assignment is owner-only on the server");

    const reloadedRooms = ok(await request(ownerId, "/board-rooms"), 200, "reload the board structure");
    const reloadedBoard = reloadedRooms.rooms[0].boards[0];
    assert.equal(reloadedRooms.rooms.length, 1);
    assert.equal(reloadedBoard.sections.length, 0, "a saved first task does not silently create a session");
    const reloadedTasks = ok(await request(ownerId, `/tasks?boardId=${encodeURIComponent(boardId)}`), 200, "reload the first card");
    assert.equal(reloadedTasks.length, 1);
    assert.equal(reloadedTasks[0].id, firstTask.id);
    assert.equal(reloadedTasks[0].sectionId, null);
    assert.deepEqual(reloadedTasks[0].assigneeIds, [ownerId]);
    assert.equal(reloadedTasks[0].agendaFrequency, "daily");

    const secondSection = ok(await request(ownerId, `/boards/${boardId}/sections`, "POST", {
      name: "Próximos passos",
      status: "later",
    }), 201, "create another section on the existing board");
    const secondTask = ok(await request(ownerId, "/tasks", "POST", {
      title: "Tarefa em seção existente",
      boardId,
      sectionId: secondSection.id,
      status: secondSection.status,
      visibility: "private",
    }), 201, "create a task in an existing section");
    assert.equal(secondTask.sectionId, secondSection.id);
    const afterSectionAdded = ok(await request(ownerId, `/tasks?boardId=${encodeURIComponent(boardId)}`), 200, "reload cards after adding a section");
    assert.ok(afterSectionAdded.some((task: any) => task.id === firstTask.id && task.sectionId === null), "the unsectioned first task remains visible to the board query");

    const newBoard = ok(await request(ownerId, `/board-rooms/${starterRooms[0]!.id}/boards`, "POST", {
      name: "Outro quadro",
      fireColor: "#E8641E",
    }), 201, "Iluminado creates another board in the personal room");
    assert.equal(newBoard.name, "Outro quadro");
    assert.equal(newBoard.sections.length, 0, "new boards remain empty until the user adds their own sections");

    const outsiderRooms = ok(await request(outsiderId, "/board-rooms"), 200, "another Iluminado lists only authorized rooms");
    assert.equal(outsiderRooms.rooms.length, 1);
    assert.equal(outsiderRooms.rooms[0].boards.length, 1);
    assert.equal(outsiderRooms.rooms[0].boards[0].id, outsiderStarterBoards[0]!.id);
    assert.equal(outsiderRooms.rooms[0].boards[0].sections.length, 0);
    const outsiderTasks = ok(await request(outsiderId, `/tasks?boardId=${encodeURIComponent(outsiderStarterBoards[0]!.id)}`), 200, "another Iluminado can query only their own empty board");
    assert.equal(outsiderTasks.length, 0);
    assert.equal((await request(outsiderId, `/tasks?boardId=${encodeURIComponent(boardId)}`, "GET")).data.length, 0);
    assert.equal((await request(outsiderId, "/tasks", "POST", {
      title: "Acesso negado",
      boardId,
      visibility: "private",
    })).status, 404);
  } finally {
    await new Promise<void>((resolve, reject) => localServer.close((error) => error ? reject(error) : resolve()));
    await db.transaction(async (tx) => {
      await tx.delete(lumeBoardMemberships).where(eq(lumeBoardMemberships.scope, scope));
      await tx.delete(lumeTasks).where(eq(lumeTasks.scope, scope));
      await tx.delete(lumeBoardSections).where(eq(lumeBoardSections.scope, scope));
      await tx.delete(lumeBoardLabels).where(eq(lumeBoardLabels.scope, scope));
      await tx.delete(lumeBoards).where(eq(lumeBoards.scope, scope));
      await tx.delete(lumeBoardRooms).where(eq(lumeBoardRooms.scope, scope));
      await tx.delete(lumeActivity).where(eq(lumeActivity.scope, scope));
      await tx.delete(lumeParticipants).where(eq(lumeParticipants.scope, scope));
      await tx.delete(lumeUsers).where(eq(lumeUsers.id, ownerId));
      await tx.delete(lumeUsers).where(eq(lumeUsers.id, outsiderId));
      await tx.delete(lumeUsers).where(eq(lumeUsers.id, personalRoomAdminId));
      await tx.delete(lumeUsers).where(eq(lumeUsers.id, legacyOwnerId));
    });
  }
});
