import test, { after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import { and, eq } from "drizzle-orm";
import {
  db, pool, lumeActivity, lumeBoardRooms, lumeBoards, lumeBoardSections, lumeEnrollments,
  lumeMeetings, lumeParticipants, lumeTasks,
} from "@workspace/db";
import { ensureDefaultBoard } from "../lib/lume-board-data";
import { syncCircleSessionSchedulingTasks } from "../lib/lume-scheduling-tasks";
import type { Context } from "../lib/lume-context";
import { HttpError } from "../lib/lume-context";
import work from "../routes/lume-work";

const scope = `test-scheduling:${randomUUID()}`;
const actor: Context = {
  scope, userId: "test:scheduler", name: "Mentora Teste", role: "admin",
  demo: false, participantId: null, assignedIds: [],
};
const ids: string[] = [];
const keyPrefix = (participantId: string) => `circle-session:${participantId}:`;

async function participant(productId = "circulo", sessionsTotal = 3, start = "2000-01-01", end = "2999-12-31", programStart = start, programEnd = end) {
  const personId = randomUUID(), enrollmentId = randomUUID();
  ids.push(personId, enrollmentId);
  await db.insert(lumeParticipants).values({ id: personId, scope, name: `Iluminado ${personId.slice(0, 6)}`, email: `${personId}@example.invalid`, status: "active" });
  await db.insert(lumeEnrollments).values({
    id: enrollmentId, scope, participantId: personId, productId, productName: productId, productVersion: 1,
    snapshot: {}, mode: "initial", ecosystemStart: start, ecosystemEnd: end, programStart, programEnd,
    sessionsTotal, extraOnboarding: false, contractReference: "synthetic", reason: "isolated test",
    requestId: randomUUID(), authorId: actor.userId,
  });
  return { personId, enrollmentId };
}

async function tasksFor(personId: string) {
  return db.select().from(lumeTasks).where(and(eq(lumeTasks.scope, scope), eq(lumeTasks.participantId, personId), eq(lumeTasks.origin, "enrollment")));
}

test("Círculo scheduling reminder stays unique in the default board's Depois lane", async () => {
  await db.transaction(async tx => { await ensureDefaultBoard(tx, scope); });
  const { personId, enrollmentId } = await participant();
  await db.transaction(tx => syncCircleSessionSchedulingTasks(tx, actor, personId));
  let rows = await tasksFor(personId);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.status, "later");
  assert.equal(rows[0]!.participantId, personId);
  assert.equal(rows[0]!.visibility, "team");
  assert.match(rows[0]!.triggerKey!, new RegExp(`^${keyPrefix(personId)}${enrollmentId}:1$`));
  const board = await db.select().from(lumeBoards).where(eq(lumeBoards.id, rows[0]!.boardId!));
  assert.equal(board[0]!.isDefault, true);
  const section = await db.select().from(lumeBoardSections).where(eq(lumeBoardSections.id, rows[0]!.sectionId!));
  assert.equal(section[0]!.status, "later");
  await Promise.all([
    db.transaction(tx => syncCircleSessionSchedulingTasks(tx, actor, personId)),
    db.transaction(tx => syncCircleSessionSchedulingTasks(tx, actor, personId)),
  ]);
  rows = await tasksFor(personId);
  assert.equal(rows.length, 1);
});

test("booking closes one reminder, cancellation reopens it, and completion creates the next credit task", async () => {
  const { personId, enrollmentId } = await participant();
  await db.transaction(tx => syncCircleSessionSchedulingTasks(tx, actor, personId));
  const [firstTask] = await tasksFor(personId);
  const startsAt = new Date(Date.now() + 86_400_000);
  const meetingId = randomUUID();
  await db.insert(lumeMeetings).values({
    id: meetingId, scope, participantId: personId, enrollmentId, title: "Sessão 1",
    type: "individual", startsAt, duration: 60, mentor: actor.name, requestId: randomUUID(),
  });
  await db.transaction(tx => syncCircleSessionSchedulingTasks(tx, actor, personId));
  let rows = await tasksFor(personId);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.status, "later");
  assert.equal(rows[0]!.completed, true);

  await db.update(lumeMeetings).set({ status: "cancelled" }).where(eq(lumeMeetings.id, meetingId));
  await db.transaction(tx => syncCircleSessionSchedulingTasks(tx, actor, personId));
  rows = await tasksFor(personId);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.id, firstTask!.id);
  assert.equal(rows[0]!.status, "later");
  assert.equal(rows[0]!.completed, false);

  await db.update(lumeMeetings).set({ status: "completed", startsAt: new Date(Date.now() - 86_400_000) }).where(eq(lumeMeetings.id, meetingId));
  await db.transaction(tx => syncCircleSessionSchedulingTasks(tx, actor, personId));
  rows = await tasksFor(personId);
  assert.equal(rows.length, 2);
  assert.equal(rows.filter(row => !row.completed && !row.archived).length, 1);
  assert.equal(rows.find(row => row.id === firstTask!.id)?.completed, true);
  assert.equal(rows.find(row => row.triggerKey?.endsWith(":2"))?.status, "later");
});

test("backfill skips expired, future, consumed, and non-Círculo contracts", async () => {
  const active = await participant("circulo", 1);
  const future = await participant("circulo", 12, "2998-01-01", "2999-12-31");
  const expired = await participant("circulo", 12, "2000-01-01", "2001-12-31");
  const black = await participant("black", 12);
  const jornada = await participant("jornada", 0);
  const futureProgram = await participant("circulo", 12, "2000-01-01", "2999-12-31", "2998-01-01", "2999-12-31");
  const endedProgram = await participant("circulo", 12, "2000-01-01", "2999-12-31", "2000-01-01", "2001-12-31");
  await db.insert(lumeMeetings).values({
    id: randomUUID(), scope, participantId: active.personId, enrollmentId: active.enrollmentId,
    title: "Crédito consumido", type: "individual", startsAt: new Date(Date.now() - 86_400_000),
    duration: 60, mentor: actor.name, status: "completed", requestId: randomUUID(),
  });
  await db.transaction(tx => syncCircleSessionSchedulingTasks(tx, actor));
  for (const person of [active, future, expired, black, jornada, futureProgram, endedProgram]) assert.equal((await tasksFor(person.personId)).length, 0);
});

test("demo mode never writes to the shared scheduling board", async () => {
  const { personId } = await participant();
  await db.transaction(tx => syncCircleSessionSchedulingTasks(tx, { ...actor, demo: true }, personId));
  assert.equal((await tasksFor(personId)).length, 0);
});

test("a mentor cannot trigger a scheduling task for an unassigned participant", async () => {
  const { personId } = await participant();
  await db.transaction(tx => syncCircleSessionSchedulingTasks(tx, { ...actor, role: "mentor", assignedIds: [] }, personId));
  assert.equal((await tasksFor(personId)).length, 0);
});

test("opening the real task list backfills eligible Círculo participants and returns the new card", async () => {
  await db.transaction(async tx => { await ensureDefaultBoard(tx, scope); });
  const { personId } = await participant();
  const app = express();
  app.use((_req, res, next) => { res.locals.lume = actor; next(); });
  app.use(work);
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(error instanceof HttpError ? error.status : 500).json({ error: error instanceof Error ? error.message : "unknown" });
  });
  const server = app.listen(0, "127.0.0.1");
  try {
    await new Promise<void>(resolve => server.once("listening", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const response = await fetch(`http://127.0.0.1:${address.port}/tasks`);
    assert.equal(response.status, 200);
    const rows = await response.json() as { participantId: string; title: string; status: string; completed: boolean }[];
    assert.ok(rows.some(task => task.participantId === personId && task.title.includes("Agendar próximo encontro") && task.status === "later"));
    assert.equal((await tasksFor(personId)).length, 1);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

after(async () => {
  await db.delete(lumeActivity).where(eq(lumeActivity.scope, scope));
  await db.delete(lumeTasks).where(eq(lumeTasks.scope, scope));
  await db.delete(lumeMeetings).where(eq(lumeMeetings.scope, scope));
  await db.delete(lumeEnrollments).where(eq(lumeEnrollments.scope, scope));
  await db.delete(lumeBoardSections).where(eq(lumeBoardSections.scope, scope));
  await db.delete(lumeBoards).where(eq(lumeBoards.scope, scope));
  await db.delete(lumeBoardRooms).where(eq(lumeBoardRooms.scope, scope));
  await db.delete(lumeParticipants).where(eq(lumeParticipants.scope, scope));
  await pool.end();
});
