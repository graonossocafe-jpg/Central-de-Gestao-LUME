import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import express, { type ErrorRequestHandler } from "express";
import { and, eq } from "drizzle-orm";
import {
  db, pool, lumeParticipants, lumeTrialAccounts, lumeUsers, lumeBoardRooms, lumeBoards,
  lumeBoardSections, lumeBoardLabels, lumeTasks,
} from "@workspace/db";
import type { clerkClient } from "@clerk/express";
import { HttpError, requireActiveTrial } from "../lib/lume-context";
import { createPublicSignupRouter, normalizeWhatsApp } from "../routes/lume-public-signup";

const scope = `test:public-trial:${randomUUID()}`;
const existingPerson = randomUUID();
const createdIds: string[] = [];
const calls: { users: number; sessions: number; createParams: unknown[] } = { users: 0, sessions: 0, createParams: [] };
let server: ReturnType<ReturnType<typeof express>["listen"]>;
let base = "";

const provider = {
  users: {
    createUser: async (params: unknown) => {
      calls.users++;
      calls.createParams.push(params);
      const id = `fixture:${randomUUID()}`;
      createdIds.push(id);
      return { id } as Awaited<ReturnType<typeof clerkClient.users.createUser>>;
    },
    deleteUser: async () => ({}),
  },
  sessions: {
    createSession: async ({ userId }: { userId: string }) => {
      calls.sessions++;
      return { id: `session:${userId}` } as Awaited<ReturnType<typeof clerkClient.sessions.createSession>>;
    },
    revokeSession: async () => ({}),
  },
} as unknown as typeof clerkClient;

before(async () => {
  await db.insert(lumeParticipants).values({
    id: existingPerson,
    scope,
    name: "Perfil existente",
    email: "existing@example.com",
  });
  const app = express();
  app.use(express.json());
  app.use(createPublicSignupRouter({
    database: db,
    identityProvider: provider,
    scope,
    now: () => new Date("2026-12-09T12:00:00.000Z"),
  }));
  app.use("/trial-test", (req, res, next) => {
    res.locals.lume = { trialExpired: true };
    next();
  }, requireActiveTrial, (req, res) => {
    res.json({ ok: true });
  });
  const errors: ErrorRequestHandler = (error, _req, res, _next) => {
    res.status(error instanceof HttpError ? error.status : 500).json({ error: error.message });
  };
  app.use(errors);
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  for (const id of createdIds) {
    await db.delete(lumeTrialAccounts).where(eq(lumeTrialAccounts.userId, id));
    await db.delete(lumeParticipants).where(and(eq(lumeParticipants.scope, scope), eq(lumeParticipants.ownerId, id)));
    await db.delete(lumeUsers).where(eq(lumeUsers.id, id));
  }
  await db.delete(lumeTasks).where(eq(lumeTasks.scope, scope));
  await db.delete(lumeBoardSections).where(eq(lumeBoardSections.scope, scope));
  await db.delete(lumeBoardLabels).where(eq(lumeBoardLabels.scope, scope));
  await db.delete(lumeBoards).where(eq(lumeBoards.scope, scope));
  await db.delete(lumeBoardRooms).where(eq(lumeBoardRooms.scope, scope));
  await db.delete(lumeParticipants).where(and(eq(lumeParticipants.scope, scope), eq(lumeParticipants.id, existingPerson)));
  await pool.end();
});

async function signup(input: unknown) {
  const response = await fetch(`${base}/lume/public-signup`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) as Record<string, unknown> : null };
}

test("normalizes Brazilian WhatsApp numbers without accepting short values", () => {
  assert.equal(normalizeWhatsApp("(11) 99999-1234"), "+5511999991234");
  assert.equal(normalizeWhatsApp("+55 11 99999-1234"), "+5511999991234");
  assert.equal(normalizeWhatsApp("12345"), null);
});

test("creates an isolated participant session with a fixed 15-day trial", async () => {
  const before = calls.users;
  const result = await signup({
    name: "  Pessoa   de Teste ",
    email: "  Trial.Example@example.com ",
    whatsapp: "(11) 99999-1234",
    membershipTenure: "new",
  });
  assert.equal(result.status, 201, JSON.stringify(result));
  assert.equal(result.body?.sessionId, `session:${createdIds.at(-1)}`);
  assert.equal(result.body?.trialStartedAt, "2026-12-09T12:00:00.000Z");
  assert.equal(result.body?.trialExpiresAt, "2026-12-24T12:00:00.000Z");
  assert.equal(calls.users, before + 1);
  assert.equal(calls.sessions, 1);
  assert.deepEqual(calls.createParams.at(-1), {
    emailAddress: ["trial.example@example.com"],
    emailAddressIdentificationStatus: ["reserved"],
    firstName: "Pessoa de Teste",
    skipPasswordRequirement: true,
    publicMetadata: { role: "participant" },
    privateMetadata: { lumePublicTrialSignup: true },
  });

  const userId = createdIds.at(-1)!;
  const [user] = await db.select().from(lumeUsers).where(eq(lumeUsers.id, userId));
  const [participant] = await db.select().from(lumeParticipants).where(and(
    eq(lumeParticipants.scope, scope),
    eq(lumeParticipants.ownerId, userId),
  ));
  const [trial] = await db.select().from(lumeTrialAccounts).where(eq(lumeTrialAccounts.userId, userId));
  const rooms = await db.select().from(lumeBoardRooms).where(and(
    eq(lumeBoardRooms.scope, scope),
    eq(lumeBoardRooms.ownerId, userId),
  ));
  const boards = rooms.length
    ? await db.select().from(lumeBoards).where(eq(lumeBoards.roomId, rooms[0]!.id))
    : [];
  const sections = boards.length
    ? await db.select().from(lumeBoardSections).where(eq(lumeBoardSections.boardId, boards[0]!.id))
    : [];
  const tasks = boards.length
    ? await db.select().from(lumeTasks).where(eq(lumeTasks.boardId, boards[0]!.id))
    : [];
  assert.equal(user?.welcomeEligible, false);
  assert.equal(user?.email, "trial.example@example.com");
  assert.equal(participant?.status, "active");
  assert.equal(participant?.membershipTenure, "new");
  assert.equal(participant?.email, user?.email);
  assert.equal(trial?.whatsapp, "+5511999991234");
  assert.equal(trial?.expiresAt.getTime() - trial?.startedAt.getTime(), 15 * 24 * 60 * 60 * 1000);
  assert.equal(rooms.length, 1, "the new Iluminado receives one personal room");
  assert.equal(rooms[0]?.name, "Pessoal");
  assert.equal(rooms[0]?.visibility, "private");
  assert.equal(rooms[0]?.isPersonal, true);
  assert.equal(boards.length, 1, "the personal room starts with one board");
  assert.equal(boards[0]?.name, "Quadro atual");
  assert.equal(sections.length, 0, "new personal board starts without sections");
  assert.equal(tasks.length, 0, "new personal board starts without cards");
});

test("repeat signup does not create or reset a trial, and existing profiles are never claimed", async () => {
  const before = calls.users;
  const input = { name: "Trial", email: "trial.example@example.com", whatsapp: "(11) 99999-1234", membershipTenure: "over_three_months" };
  const first = await signup(input);
  assert.equal(first.status, 409);
  assert.equal(first.body?.error, "Não foi possível criar a conta. Se você já tem acesso, entre; caso contrário, confira os dados e tente novamente.");
  assert.equal(calls.users, before);

  const existing = await signup({ name: "Outra pessoa", email: "existing@example.com", whatsapp: "(11) 99999-9999", membershipTenure: "new" });
  assert.equal(existing.status, 409);
  assert.equal(calls.users, before);
  const [person] = await db.select().from(lumeParticipants).where(and(
    eq(lumeParticipants.scope, scope), eq(lumeParticipants.id, existingPerson),
  ));
  assert.equal(person?.ownerId, null);
});

test("validates current tenure selections while keeping older clients in the entry flow", async () => {
  const before = calls.users;
  const result = await signup({ name: "Pessoa de teste", email: "not-an-email", whatsapp: "123", membershipTenure: "invalid" });
  assert.equal(result.status, 400);
  assert.equal(calls.users, before);
  const missingAnswer = await signup({ name: "Pessoa de teste", email: "valid@example.invalid", whatsapp: "(11) 99999-1234" });
  assert.equal(missingAnswer.status, 201, "older clients can still create an account and answer after entering");
  const legacyUserId = createdIds.at(-1)!;
  const [legacyParticipant] = await db.select().from(lumeParticipants).where(and(
    eq(lumeParticipants.scope, scope), eq(lumeParticipants.ownerId, legacyUserId),
  ));
  assert.equal(legacyParticipant?.membershipTenure, null);
  assert.equal(calls.users, before + 1);
});

test("expired trials can read their status but cannot use other API actions", async () => {
  const status = await fetch(`${base}/trial-test/me`);
  const denied = await fetch(`${base}/trial-test/tasks`, { method: "POST" });
  assert.equal(status.status, 200);
  assert.equal(denied.status, 403);
  assert.deepEqual(await denied.json(), { error: "Seu teste grátis terminou." });
});
