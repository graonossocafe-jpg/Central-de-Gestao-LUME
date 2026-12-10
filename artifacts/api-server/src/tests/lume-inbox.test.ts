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
  lumeInboxItems,
  lumeTasks,
} from "@workspace/db";
import type { Context, Role } from "../lib/lume-context";
import { HttpError } from "../lib/lume-context";
import inboxRouter from "../routes/lume-inbox";

const scope = `test:lume-inbox:${randomUUID()}`;
const users = {
  owner: `inbox-owner-${randomUUID()}`,
  outsider: `inbox-outsider-${randomUUID()}`,
  nonContributor: `inbox-non-contributor-${randomUUID()}`,
};
const teamRoomId = randomUUID();
const teamBoardId = randomUUID();
const teamSectionId = randomUUID();
const doneSectionId = randomUUID();
const defaultRoomId = randomUUID();
const defaultBoardId = randomUUID();
const defaultSectionId = randomUUID();
let server: ReturnType<typeof express>["listen"] extends (...args: any[]) => infer T ? T : never;
let baseUrl = "";

before(async () => {
  await db.insert(lumeBoardRooms).values([
    { id: teamRoomId, scope, ownerId: users.owner, name: "Private room", visibility: "private" },
    { id: defaultRoomId, scope, ownerId: "another-owner", name: "Default room", visibility: "team", isDefault: true },
  ]);
  await db.insert(lumeBoards).values([
    { id: teamBoardId, scope, roomId: teamRoomId, name: "Team board" },
    { id: defaultBoardId, scope, roomId: defaultRoomId, name: "Default board" },
  ]);
  await db.insert(lumeBoardSections).values([
    { id: teamSectionId, scope, boardId: teamBoardId, name: "To do", status: "week", isDefault: true },
    { id: doneSectionId, scope, boardId: teamBoardId, name: "Feito", status: "done" },
    { id: defaultSectionId, scope, boardId: defaultBoardId, name: "To do", status: "week", isDefault: true },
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
    res.locals.lume = {
      scope,
      userId,
      name: `Synthetic ${userKey}`,
      role: "participant" as Role,
      demo: false,
      participantId: null,
      assignedIds: [],
      boardRoomIds: [],
      boardIds: [],
      boardGuest: false,
    } satisfies Context;
    next();
  }, inboxRouter);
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
      await tx.delete(lumeInboxItems).where(eq(lumeInboxItems.scope, scope));
      await tx.delete(lumeTasks).where(eq(lumeTasks.scope, scope));
      await tx.delete(lumeBoardSections).where(eq(lumeBoardSections.scope, scope));
      await tx.delete(lumeBoards).where(eq(lumeBoards.scope, scope));
      await tx.delete(lumeBoardRooms).where(eq(lumeBoardRooms.scope, scope));
    });
  } finally {
    if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    await pool.end();
  }
});

async function api(
  user: keyof typeof users,
  path: string,
  method = "GET",
  body?: unknown,
) {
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

test("inbox is private and moving creates a team task in the selected board section", async () => {
  const created = await api("owner", "/inbox", "POST", { title: "Planejar lançamento" });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.title, "Planejar lançamento");

  const outsiderItems = await api("outsider", "/inbox");
  assert.equal(outsiderItems.status, 200);
  assert.deepEqual(outsiderItems.data, []);
  const outsiderMove = await api("outsider", `/inbox/${created.data.id}/move`, "POST", {
    version: created.data.version,
    boardId: teamBoardId,
    sectionId: teamSectionId,
  });
  assert.equal(outsiderMove.status, 404);

  const moved = await api("owner", `/inbox/${created.data.id}/move`, "POST", {
    version: created.data.version,
    boardId: teamBoardId,
    sectionId: teamSectionId,
  });
  assert.equal(moved.status, 201, JSON.stringify(moved.data));
  assert.equal(moved.data.title, "Planejar lançamento");
  assert.equal(moved.data.boardId, teamBoardId);
  assert.equal(moved.data.sectionId, teamSectionId);
  assert.equal(moved.data.visibility, "team");

  const remainingItems = await api("owner", "/inbox");
  assert.deepEqual(remainingItems.data, []);
  const [savedTask] = await db.select().from(lumeTasks).where(and(
    eq(lumeTasks.scope, scope),
    eq(lumeTasks.id, moved.data.id),
  ));
  assert.equal(savedTask?.origin, "inbox");
});

test("an Iluminado cannot move an inbox card into Geral without explicit access", async () => {
  const created = await api("nonContributor", "/inbox", "POST", { title: "Continuar depois" });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const denied = await api("nonContributor", `/inbox/${created.data.id}/move`, "POST", {
    version: created.data.version,
    boardId: defaultBoardId,
    sectionId: defaultSectionId,
  });
  assert.equal(denied.status, 404, "the hidden default room is treated as inaccessible before contribution is considered");
  const items = await api("nonContributor", "/inbox");
  assert.equal(items.data.length, 1);
  assert.equal(items.data[0].id, created.data.id);
});

test("inbox title edits use versions and only the owner can delete a card", async () => {
  const created = await api("owner", "/inbox", "POST", { title: "Rascunho inicial" });
  assert.equal(created.status, 201, JSON.stringify(created.data));

  const updated = await api("owner", `/inbox/${created.data.id}`, "PATCH", {
    version: created.data.version,
    title: "Título atualizado",
  });
  assert.equal(updated.status, 200, JSON.stringify(updated.data));
  assert.equal(updated.data.title, "Título atualizado");
  assert.equal(updated.data.completed, false);
  assert.equal(updated.data.version, created.data.version + 1);

  const staleUpdate = await api("owner", `/inbox/${created.data.id}`, "PATCH", {
    version: created.data.version,
    title: "Edição desatualizada",
  });
  assert.equal(staleUpdate.status, 409);

  const outsiderDelete = await api("outsider", `/inbox/${created.data.id}`, "DELETE");
  assert.equal(outsiderDelete.status, 404);
  const deleted = await api("owner", `/inbox/${created.data.id}`, "DELETE");
  assert.equal(deleted.status, 204);
  const items = await api("owner", "/inbox");
  assert.equal(items.data.some((item: { id: string }) => item.id === created.data.id), false);
});

test("inbox tasks can be completed, reopened, and transferred without losing completion", async () => {
  const created = await api("owner", "/inbox", "POST", { title: "Revisar proposta" });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.completed, false);

  const completed = await api("owner", `/inbox/${created.data.id}`, "PATCH", {
    version: created.data.version,
    completed: true,
  });
  assert.equal(completed.status, 200, JSON.stringify(completed.data));
  assert.equal(completed.data.completed, true);
  assert.equal(completed.data.version, created.data.version + 1);

  const stale = await api("owner", `/inbox/${created.data.id}`, "PATCH", {
    version: created.data.version,
    completed: false,
  });
  assert.equal(stale.status, 409);

  const reloaded = await api("owner", "/inbox");
  assert.equal(reloaded.data.find((item: any) => item.id === created.data.id).completed, true);

  const reopened = await api("owner", `/inbox/${created.data.id}`, "PATCH", {
    version: completed.data.version,
    completed: false,
  });
  assert.equal(reopened.status, 200, JSON.stringify(reopened.data));
  assert.equal(reopened.data.completed, false);

  const completedAgain = await api("owner", `/inbox/${created.data.id}`, "PATCH", {
    version: reopened.data.version,
    completed: true,
  });
  assert.equal(completedAgain.status, 200);

  const wrongLane = await api("owner", `/inbox/${created.data.id}/move`, "POST", {
    version: completedAgain.data.version,
    boardId: teamBoardId,
    sectionId: teamSectionId,
  });
  assert.equal(wrongLane.status, 400);
  assert.equal((await api("owner", "/inbox")).data.some((item: any) => item.id === created.data.id), true);

  const moved = await api("owner", `/inbox/${created.data.id}/move`, "POST", {
    version: completedAgain.data.version,
    boardId: teamBoardId,
    sectionId: doneSectionId,
  });
  assert.equal(moved.status, 201, JSON.stringify(moved.data));
  assert.equal(moved.data.status, "done");
  assert.equal(moved.data.sectionId, doneSectionId);
});
