import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import express, { type ErrorRequestHandler } from "express";
import cookieParser from "cookie-parser";
import { and, eq } from "drizzle-orm";
import {
  db, pool, lumeAccessCodes, lumeBoardGuestUsers, lumeBoardMemberships,
  lumeBoardRooms, lumeBoards, lumeUsers, lumeWorkspaceAuthorities,
} from "@workspace/db";
import router from "../routes/lume-invitation-codes";
import publicRouter from "../routes/lume-invitation-code-public";
import { HttpError, type Context } from "../lib/lume-context";
import { createInvitationCode, hashInvitationCode, INVITATION_CODE_COOKIE, normalizeInvitationCode } from "../lib/lume-invitation-codes";
import { canViewBoard } from "../lib/lume-board-access";

const scope = `test:invite-codes:${randomUUID()}`;
const owner = randomUUID();
const member = randomUUID();
const other = randomUUID();
const admin = randomUUID();
const roomId = randomUUID();
const boardId = randomUUID();
const testCookieSecret = randomUUID();
let server: ReturnType<ReturnType<typeof express>["listen"]>;
let base = "";
let liveCodeId: string | undefined;

const identity = (userId: string, workspaceRole: Context["workspaceRole"], email?: string): Context => ({
  scope, userId, workspaceRole, email, role: workspaceRole === "owner" || workspaceRole === "admin" ? "admin" : "participant",
  demo: false, name: "Invitation test", participantId: null, assignedIds: [],
});

// Isolated router harness only: production context always obtains identity from
// Clerk. No testing headers or cookie-creation routes are mounted in the app.
before(async () => {
  await db.insert(lumeUsers).values([owner, member, other, admin].map((id) => ({ id, name: "Invitation fixture" })));
  await db.insert(lumeWorkspaceAuthorities).values([
    { id: randomUUID(), scope, userId: owner, role: "owner", grantedBy: owner },
    { id: randomUUID(), scope, userId: admin, role: "admin", grantedBy: owner },
  ]);
  await db.insert(lumeBoardRooms).values({ id: roomId, scope, ownerId: owner, name: "Private fixture" });
  await db.insert(lumeBoards).values({ id: boardId, scope, roomId, name: "Shared fixture" });
  const app = express();
  app.use(express.json(), cookieParser(testCookieSecret), publicRouter);
  app.post("/fixture-cookie", (req, res) => {
    res.cookie(INVITATION_CODE_COOKIE, hashInvitationCode(req.body.code), { signed: true, httpOnly: true });
    res.sendStatus(204);
  });
  app.use((req, res, next) => {
    const who = req.get("x-fixture-user") ?? "owner";
    res.locals.lume = who === "owner" ? identity(owner, "owner", "owner@example.com")
      : who === "admin" ? identity(admin, "admin", "admin@example.com")
      : identity(who === "other" ? other : member, "member", who === "other" ? "other@example.com" : "member@example.com");
    next();
  }, router);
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
  if (liveCodeId) await db.delete(lumeAccessCodes).where(eq(lumeAccessCodes.id, liveCodeId));
  await db.delete(lumeAccessCodes).where(eq(lumeAccessCodes.scope, scope));
  await db.delete(lumeBoardMemberships).where(eq(lumeBoardMemberships.scope, scope));
  await db.delete(lumeBoardGuestUsers).where(eq(lumeBoardGuestUsers.scope, scope));
  await db.delete(lumeWorkspaceAuthorities).where(eq(lumeWorkspaceAuthorities.scope, scope));
  await db.delete(lumeBoards).where(eq(lumeBoards.scope, scope));
  await db.delete(lumeBoardRooms).where(eq(lumeBoardRooms.scope, scope));
  for (const userId of [owner, member, other, admin]) await db.delete(lumeUsers).where(eq(lumeUsers.id, userId));
  await pool.end();
});

async function api(path: string, options: { who?: string; body?: unknown; cookie?: string; method?: string } = {}) {
  const response = await fetch(`${base}${path}`, {
    method: options.method ?? "POST",
    headers: {
      "content-type": "application/json",
      "x-fixture-user": options.who ?? "owner",
      ...(options.cookie ? { cookie: options.cookie } : {}),
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  const text = await response.text();
  return { status: response.status, data: text && text !== "No Content" ? JSON.parse(text) : null, cookie: response.headers.get("set-cookie")?.split(";")[0] };
}

async function cookieFor(code: string) {
  const result = await api("/fixture-cookie", { body: { code: normalizeInvitationCode(code) } });
  assert.ok(result.cookie);
  return result.cookie;
}

test("codes have 16 random characters, normalize formatting and store only hashes", async () => {
  const generated = createInvitationCode();
  assert.equal(normalizeInvitationCode(generated.formatted.toLowerCase()), generated.raw);
  assert.equal(normalizeInvitationCode("invalid"), null);
  const result = await api(`/access-codes/boards/${boardId}`);
  assert.equal(result.status, 201);
  const [stored] = await db.select().from(lumeAccessCodes).where(eq(lumeAccessCodes.id, result.data.id));
  assert.equal(stored!.codeHash, hashInvitationCode(normalizeInvitationCode(result.data.code)!));
  assert.notEqual(stored!.codeHash, result.data.code);
  assert.ok(Math.abs(stored!.expiresAt.getTime() - Date.now() - 7 * 86400000) < 10_000);
  const listed = await api("/invitation-codes", { method: "GET" });
  assert.equal(listed.status, 200);
  assert.equal(JSON.stringify(listed.data).includes(result.data.code), false);
});

test("only global administrators issue codes; only owner issues ADM codes", async () => {
  assert.equal((await api(`/access-codes/boards/${boardId}`, { who: "member" })).status, 403);
  assert.equal((await api("/workspace/admin-access-codes", { who: "admin", body: { email: "other@example.com" } })).status, 403);
  assert.equal((await api("/workspace/admin-access-codes", { body: { email: "owner@example.com" } })).status, 400);
});

test("simultaneous redemption consumes a member code exactly once without granting global access", async () => {
  const created = await api(`/access-codes/boards/${boardId}`);
  const cookie = await cookieFor(created.data.code);
  const results = await Promise.all([
    api("/invitation-codes/redeem", { who: "member", cookie }),
    api("/invitation-codes/redeem", { who: "other", cookie }),
  ]);
  assert.deepEqual(results.map((result) => result.status).sort(), [200, 404]);
  const [code] = await db.select().from(lumeAccessCodes).where(eq(lumeAccessCodes.id, created.data.id));
  assert.ok(code!.redeemedBy);
  const memberships = await db.select().from(lumeBoardMemberships).where(and(
    eq(lumeBoardMemberships.scope, scope), eq(lumeBoardMemberships.userId, code!.redeemedBy!),
  ));
  assert.ok(memberships.some((entry) => entry.boardId === boardId && entry.memberType === "member"));
  const grants = await db.select().from(lumeWorkspaceAuthorities).where(and(
    eq(lumeWorkspaceAuthorities.scope, scope), eq(lumeWorkspaceAuthorities.userId, code!.redeemedBy!),
  ));
  assert.equal(grants.length, 0);
});

test("room codes snapshot boards and do not grant future boards or room-wide membership", async () => {
  const created = await api(`/access-codes/rooms/${roomId}`);
  const futureBoardId = randomUUID();
  await db.insert(lumeBoards).values({ id: futureBoardId, scope, roomId, name: "Future private board" });
  const redeemed = await api("/invitation-codes/redeem", { who: "member", cookie: await cookieFor(created.data.code) });
  assert.equal(redeemed.status, 200);
  const memberships = await db.select().from(lumeBoardMemberships).where(and(
    eq(lumeBoardMemberships.scope, scope), eq(lumeBoardMemberships.userId, member),
  ));
  assert.equal(memberships.some((entry) => entry.roomId === roomId), false);
  assert.equal(memberships.some((entry) => entry.boardId === futureBoardId), false);
  const [room] = await db.select().from(lumeBoardRooms).where(eq(lumeBoardRooms.id, roomId));
  const ctx = { ...identity(member, "member"), boardGuest: true, boardIds: memberships.flatMap((entry) => entry.boardId ? [entry.boardId] : []) };
  assert.equal(canViewBoard(ctx, room!, boardId), true);
  assert.equal(canViewBoard(ctx, room!, futureBoardId), false);
});

test("expired and revoked codes cannot be redeemed", async () => {
  for (const expired of [true, false]) {
    const created = await api(`/access-codes/boards/${boardId}`);
    const cookie = await cookieFor(created.data.code);
    if (expired) await db.update(lumeAccessCodes).set({ expiresAt: new Date(0) }).where(eq(lumeAccessCodes.id, created.data.id));
    else assert.equal((await api(`/access-codes/${created.data.id}/revoke`)).status, 204);
    assert.equal((await api("/invitation-codes/redeem", { who: "member", cookie })).status, 404);
  }
});

test("ADM code requires the exact verified context email and cannot transfer ownership", async () => {
  const created = await api("/workspace/admin-access-codes", { body: { email: "member@example.com" } });
  assert.equal(created.status, 201);
  const cookie = await cookieFor(created.data.code);
  assert.equal((await api("/invitation-codes/redeem", { who: "other", cookie })).status, 403);
  assert.equal((await api("/invitation-codes/redeem", { who: "member", cookie })).status, 200);
  const [grant] = await db.select().from(lumeWorkspaceAuthorities).where(and(
    eq(lumeWorkspaceAuthorities.scope, scope), eq(lumeWorkspaceAuthorities.userId, member),
  ));
  assert.equal(grant!.role, "admin");
  assert.equal((await api(`/workspace/admins/${owner}/revoke`, { who: "admin" })).status, 403);
  assert.equal((await api(`/workspace/admins/${owner}/revoke`)).status, 400);
  assert.equal((await api(`/workspace/admins/${member}/revoke`)).status, 204);
  const [revoked] = await db.select().from(lumeWorkspaceAuthorities).where(eq(lumeWorkspaceAuthorities.id, grant!.id));
  assert.ok(revoked!.revokedAt);
});

test("public preparation sets an HttpOnly signed cookie but does not grant membership", async () => {
  const generated = createInvitationCode();
  liveCodeId = randomUUID();
  await db.insert(lumeAccessCodes).values({
    id: liveCodeId, scope: "live", codeHash: generated.hash, kind: "member",
    createdBy: owner, expiresAt: new Date(Date.now() + 60_000),
  });
  const result = await fetch(`${base}/lume/invitation-codes/prepare`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: generated.formatted }),
  });
  assert.equal(result.status, 200);
  const cookie = result.headers.get("set-cookie")!;
  assert.ok(cookie.includes("HttpOnly"));
  assert.ok(cookie.includes("SameSite=Lax"));
  assert.equal(cookie.includes(generated.raw), false);
  const [stored] = await db.select().from(lumeAccessCodes).where(eq(lumeAccessCodes.id, liveCodeId));
  assert.equal(stored!.redeemedAt, null);
});
