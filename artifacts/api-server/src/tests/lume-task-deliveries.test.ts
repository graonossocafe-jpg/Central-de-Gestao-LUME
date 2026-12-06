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
  lumeParticipants,
  lumeProducts,
  lumeSettings,
  lumeTaskDeliveries,
  lumeTasks,
} from "@workspace/db";
import type { Context, Role } from "../lib/lume-context";
import { HttpError } from "../lib/lume-context";
import { ensureWorkspace } from "../lib/lume-seed";
import inboxRouter from "../routes/lume-inbox";
import boardsRouter from "../routes/lume-boards";
import workRouter from "../routes/lume-work";

const scope = `test:lume-task-deliveries:${randomUUID()}`;
const users = {
  mentor: `delivery-mentor-${randomUUID()}`,
  unassignedMentor: `delivery-unassigned-${randomUUID()}`,
  recipient: `delivery-recipient-${randomUUID()}`,
  outsider: `delivery-outsider-${randomUUID()}`,
  noBoard: `delivery-no-board-${randomUUID()}`,
};
const personId = randomUUID();
const outsiderPersonId = randomUUID();
const noBoardPersonId = randomUUID();
const recipientRoomId = randomUUID();
const recipientBoardId = randomUUID();
const recipientSectionId = randomUUID();
const mentorRoomId = randomUUID();
const mentorBoardId = randomUUID();
const mentorSectionId = randomUUID();
let server: ReturnType<typeof express>["listen"] extends (...args: any[]) => infer T ? T : never;
let baseUrl = "";

before(async () => {
  await ensureWorkspace(scope, false, false);
  await db.insert(lumeParticipants).values([
    { id: personId, scope, ownerId: users.recipient, name: "Perfil de teste", email: `${personId}@example.invalid` },
    { id: outsiderPersonId, scope, ownerId: users.outsider, name: "Outro perfil de teste", email: `${outsiderPersonId}@example.invalid` },
    { id: noBoardPersonId, scope, ownerId: users.noBoard, name: "Perfil sem quadro", email: `${noBoardPersonId}@example.invalid` },
  ]);
  await db.insert(lumeBoardRooms).values([
    { id: recipientRoomId, scope, ownerId: users.recipient, name: "Quadros pessoais", visibility: "private" },
    { id: mentorRoomId, scope, ownerId: users.mentor, name: "Quadros do mentor", visibility: "private" },
  ]);
  await db.insert(lumeBoards).values([
    { id: recipientBoardId, scope, roomId: recipientRoomId, name: "Meu quadro" },
    { id: mentorBoardId, scope, roomId: mentorRoomId, name: "Rascunhos" },
  ]);
  await db.insert(lumeBoardSections).values([
    { id: recipientSectionId, scope, boardId: recipientBoardId, name: "A fazer", status: "later" },
    { id: mentorSectionId, scope, boardId: mentorBoardId, name: "Rascunhos", status: "week" },
  ]);

  const fixtureApp = express();
  fixtureApp.use(express.json());
  fixtureApp.use((req, res, next) => {
    const userKey = req.get("x-fixture-user") as keyof typeof users | undefined;
    const userId = userKey ? users[userKey] : undefined;
    if (!userKey || !userId) {
      res.status(401).json({ error: "Unknown test identity." });
      return;
    }
    const role: Role = userKey === "mentor" || userKey === "unassignedMentor" ? "mentor" : "participant";
    res.locals.lume = {
      scope,
      userId,
      name: userKey === "mentor" ? "Vitor Evangelista" : `Perfil fictício ${userKey}`,
      role,
      demo: false,
      participantId: userKey === "recipient" ? personId : userKey === "outsider" ? outsiderPersonId : userKey === "noBoard" ? noBoardPersonId : null,
      assignedIds: userKey === "mentor" ? [personId] : [],
      boardRoomIds: [],
      boardIds: [],
      boardGuest: false,
    } satisfies Context;
    next();
  }, boardsRouter, workRouter, inboxRouter);
  const errors: ErrorRequestHandler = (error, _req, res, _next) => {
    res.status(error instanceof HttpError ? error.status : 500).json({
      error: error instanceof Error ? error.message : "Unexpected test fixture error.",
    });
  };
  fixtureApp.use(errors);
  server = fixtureApp.listen(0, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  try {
    await db.transaction(async (tx) => {
      await tx.delete(lumeActivity).where(eq(lumeActivity.scope, scope));
      await tx.delete(lumeTaskDeliveries).where(eq(lumeTaskDeliveries.scope, scope));
      await tx.delete(lumeTasks).where(eq(lumeTasks.scope, scope));
      await tx.delete(lumeBoardSections).where(eq(lumeBoardSections.scope, scope));
      await tx.delete(lumeBoards).where(eq(lumeBoards.scope, scope));
      await tx.delete(lumeBoardRooms).where(eq(lumeBoardRooms.scope, scope));
      await tx.delete(lumeParticipants).where(eq(lumeParticipants.scope, scope));
      await tx.delete(lumeProducts).where(eq(lumeProducts.scope, scope));
      await tx.delete(lumeSettings).where(eq(lumeSettings.scope, scope));
    });
  } finally {
    if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await pool.end();
  }
});

async function api(user: keyof typeof users, path: string, method = "GET", body?: unknown) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      "x-fixture-user": user,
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

test("delivery creates one shared card and leaves private drafts and other recipients isolated", async () => {
  const request = {
    title: "Revisar o próximo passo",
    description: "Um card fictício enviado pela ficha.",
    participantId: personId,
    dueDate: "2026-12-10",
    sendToInbox: true,
    deliveryRequestId: randomUUID(),
  };
  const first = await api("mentor", "/tasks", "POST", request);
  assert.equal(first.status, 201, JSON.stringify(first.data));
  assert.equal(first.data.boardId, null);
  assert.equal(first.data.sectionId, null);
  assert.equal(first.data.visibility, "shared");
  assert.equal(first.data.sentByName, "Vitor Evangelista");
  assert.equal(first.data.deliveryState, "inbox");
  assert.equal(first.data.completed, false);

  const retry = await api("mentor", "/tasks", "POST", request);
  assert.equal(retry.status, 201, JSON.stringify(retry.data));
  assert.equal(retry.data.id, first.data.id);
  const sameTasks = await db.select().from(lumeTasks).where(and(
    eq(lumeTasks.scope, scope), eq(lumeTasks.triggerKey, `delivery:${request.deliveryRequestId}`),
  ));
  assert.equal(sameTasks.length, 1);

  const inbox = await api("recipient", "/inbox/deliveries");
  assert.equal(inbox.status, 200, JSON.stringify(inbox.data));
  assert.deepEqual(inbox.data.map((task: any) => task.id), [first.data.id]);
  const directStageChange = await api("recipient", `/tasks/${first.data.id}`, "PATCH", {
    version: first.data.version,
    status: "done",
  });
  assert.equal(directStageChange.status, 400, "an inbox delivery must use the organize action to change columns");
  const privateVisibility = await api("recipient", `/tasks/${first.data.id}`, "PATCH", {
    version: first.data.version,
    visibility: "private",
  });
  assert.equal(privateVisibility.status, 400, "the delivery remains available in the authorized mentor profile");

  const otherInbox = await api("outsider", "/inbox/deliveries");
  assert.equal(otherInbox.status, 200);
  assert.deepEqual(otherInbox.data, []);
  const otherTaskList = await api("outsider", "/tasks");
  assert.equal(otherTaskList.data.some((task: any) => task.id === first.data.id), false);
  const unassigned = await api("unassignedMentor", `/tasks?participantId=${personId}`);
  assert.equal(unassigned.data.some((task: any) => task.id === first.data.id), false);

  const draft = await api("mentor", "/tasks", "POST", {
    title: "Rascunho privado",
    participantId: personId,
    boardId: mentorBoardId,
    sectionId: mentorSectionId,
    visibility: "private",
  });
  assert.equal(draft.status, 201, JSON.stringify(draft.data));
  assert.equal(draft.data.visibility, "private");
  assert.equal(draft.data.deliveryState, null);
  const recipientTasks = await api("recipient", "/tasks");
  assert.equal(recipientTasks.data.some((task: any) => task.id === draft.data.id), false);
});

test("same delivered task completes, reopens, and moves without losing its sender or determinant", async () => {
  const created = await api("mentor", "/tasks", "POST", {
    title: "Organizar o compromisso",
    participantId: personId,
    dueDate: "2026-12-12",
    sendToInbox: true,
    deliveryRequestId: randomUUID(),
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));

  const marked = await api("recipient", `/tasks/${created.data.id}`, "PATCH", {
    version: created.data.version,
    isDeterminant: true,
  });
  assert.equal(marked.status, 200, JSON.stringify(marked.data));
  assert.equal(marked.data.isDeterminant, true);
  assert.equal(marked.data.boardId, null);

  const completed = await api("recipient", `/tasks/${created.data.id}`, "PATCH", {
    version: marked.data.version,
    completed: true,
  });
  assert.equal(completed.status, 200, JSON.stringify(completed.data));
  assert.equal(completed.data.completed, true);
  assert.equal(completed.data.deliveryState, "inbox");
  assert.equal(completed.data.boardId, null);
  assert.equal((await api("recipient", "/inbox/deliveries")).data.some((task: any) => task.id === created.data.id), true);

  const reopened = await api("recipient", `/tasks/${created.data.id}`, "PATCH", {
    version: completed.data.version,
    completed: false,
  });
  assert.equal(reopened.status, 200, JSON.stringify(reopened.data));
  assert.equal(reopened.data.completed, false);
  assert.equal(reopened.data.boardId, null);

  const moved = await api("recipient", `/tasks/${created.data.id}/organize`, "POST", {
    version: reopened.data.version,
    boardId: recipientBoardId,
    sectionId: recipientSectionId,
  });
  assert.equal(moved.status, 200, JSON.stringify(moved.data));
  assert.equal(moved.data.id, created.data.id);
  assert.equal(moved.data.boardId, recipientBoardId);
  assert.equal(moved.data.sectionId, recipientSectionId);
  assert.equal(moved.data.deliveryState, "organized");
  assert.equal(moved.data.sentByName, "Vitor Evangelista");
  assert.equal(moved.data.isDeterminant, true);
  assert.equal(moved.data.dueDate, "2026-12-12");
  assert.equal((await api("recipient", "/inbox/deliveries")).data.some((task: any) => task.id === created.data.id), false);

  const mentorTasks = await api("mentor", `/tasks?participantId=${personId}`);
  assert.equal(mentorTasks.data.some((task: any) => task.id === created.data.id), true);
  const privateTask = await db.insert(lumeTasks).values({
    id: randomUUID(),
    scope,
    ownerId: users.recipient,
    boardId: recipientBoardId,
    sectionId: recipientSectionId,
    title: "Outro card privado",
    status: "later",
    visibility: "private",
  }).returning();
  const refreshedMentorTasks = await api("mentor", `/tasks?participantId=${personId}`);
  assert.equal(refreshedMentorTasks.data.some((task: any) => task.id === privateTask[0]?.id), false);

  const completedAgain = await api("recipient", `/tasks/${created.data.id}`, "PATCH", {
    version: moved.data.version,
    completed: true,
  });
  assert.equal(completedAgain.status, 200, JSON.stringify(completedAgain.data));
  assert.equal(completedAgain.data.boardId, recipientBoardId);
  assert.equal(completedAgain.data.sectionId, recipientSectionId);
  const reopenedAgain = await api("recipient", `/tasks/${created.data.id}`, "PATCH", {
    version: completedAgain.data.version,
    completed: false,
  });
  assert.equal(reopenedAgain.status, 200, JSON.stringify(reopenedAgain.data));
  assert.equal(reopenedAgain.data.boardId, recipientBoardId);
  assert.equal(reopenedAgain.data.sectionId, recipientSectionId);
});

test("an account without boards can create a blank board and a custom destination column", async () => {
  const initial = await api("noBoard", "/board-rooms");
  assert.equal(initial.status, 200, JSON.stringify(initial.data));
  assert.deepEqual(initial.data.rooms, []);

  const room = await api("noBoard", "/board-rooms", "POST", { name: "Meus quadros", visibility: "private" });
  assert.equal(room.status, 201, JSON.stringify(room.data));
  const board = await api("noBoard", `/board-rooms/${room.data.id}/boards`, "POST", {
    name: "Meu primeiro quadro",
    fireColor: "#E8641E",
    iconKey: "flame",
  });
  assert.equal(board.status, 201, JSON.stringify(board.data));
  assert.deepEqual(board.data.sections, []);

  const column = await api("noBoard", `/boards/${board.data.id}/sections`, "POST", {
    name: "Escolhas da pessoa",
    status: "later",
    color: "#E8641E",
  });
  assert.equal(column.status, 201, JSON.stringify(column.data));
  const destinations = await api("noBoard", "/inbox/destinations");
  assert.equal(destinations.status, 200, JSON.stringify(destinations.data));
  assert.equal(destinations.data.some((item: any) => item.boardId === board.data.id && item.sectionId === column.data.id), true);
});
