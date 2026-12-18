import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type { AddressInfo } from "node:net";
import express from "express";
import { and, eq } from "drizzle-orm";
import {
  db, pool, lumeAssignments, lumeEnrollments, lumeFloorCheckinAlerts, lumeFloorCheckins,
  lumeFloorHistory, lumeFloorItems, lumeFloorProfiles, lumeFloorReturns, lumeNotifications,
  lumeParticipants, lumeUsers,
} from "@workspace/db";
import { ZodError } from "zod";
import type { Context } from "../lib/lume-context";
import { HttpError } from "../lib/lume-context";
import { businessDate } from "../lib/lume-catalog";
import { calendarDaysBetween, daysAwayAfterReturn, floorFlame, teamFloorFlame } from "../lib/lume-floor-logic";
import floorRoutes from "../routes/lume-floor";
import attentionRoutes from "../routes/lume-attention";

const scope = `test-floor:${randomUUID()}`;
const participantId = randomUUID(), otherParticipantId = randomUUID(), mentorId = `mentor:${randomUUID()}`;
const enrollmentId = randomUUID();
const personContext = (role: Context["role"], id: string | null, assignedIds: string[] = []): Context => ({
  scope, userId: role === "participant" ? `participant:${id}` : role === "mentor" ? mentorId : `${role}:${randomUUID()}`,
  name: `Conta teste ${role}`, role, demo: false, participantId: id, assignedIds,
});
const actors: Record<string, Context> = {
  participant: personContext("participant", participantId),
  otherParticipant: personContext("participant", otherParticipantId),
  mentor: personContext("mentor", null, [participantId]),
  stranger: personContext("mentor", null),
  admin: personContext("admin", null),
  operational: personContext("operational", null),
};
let server: ReturnType<ReturnType<typeof express>["listen"]>;
let base = "";
const request = async (actor: string, path: string, method = "GET", body?: unknown) => {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { "content-type": "application/json", "x-test-actor": actor },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, data: await response.json() as any };
};
const offsetDay = (value: string, offset: number) => {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
};

before(async () => {
  const today = businessDate();
  await db.insert(lumeParticipants).values([
    { id: participantId, scope, ownerId: "owner:floor-test", name: "Participante fictício", email: `${participantId}@example.invalid` },
    { id: otherParticipantId, scope, ownerId: "owner:other-test", name: "Outro participante fictício", email: `${otherParticipantId}@example.invalid` },
  ]);
  await db.insert(lumeEnrollments).values({
    id: enrollmentId, scope, participantId, productId: "jornada", productName: "Jornada de Ascensão", productVersion: 1,
    snapshot: {}, mode: "initial", ecosystemStart: offsetDay(today, -10), ecosystemEnd: offsetDay(today, 10),
    programStart: null, programEnd: null, sessionsTotal: 0, extraOnboarding: false,
    contractReference: "teste isolado", reason: "fixture", requestId: randomUUID(), authorId: "test:admin",
  });
  await db.insert(lumeUsers).values({ id: mentorId, name: "Mentor teste", email: `${mentorId}@example.invalid` });
  await db.insert(lumeAssignments).values({ id: randomUUID(), scope, userId: mentorId, participantId, kind: "mentor" });

  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { res.locals.lume = actors[req.get("x-test-actor") ?? "stranger"]; next(); });
  app.use(floorRoutes, attentionRoutes);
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
  await db.delete(lumeNotifications).where(eq(lumeNotifications.scope, scope));
  await db.delete(lumeFloorCheckinAlerts).where(eq(lumeFloorCheckinAlerts.scope, scope));
  await db.delete(lumeFloorReturns).where(eq(lumeFloorReturns.scope, scope));
  await db.delete(lumeFloorCheckins).where(eq(lumeFloorCheckins.scope, scope));
  await db.delete(lumeFloorHistory).where(eq(lumeFloorHistory.scope, scope));
  await db.delete(lumeFloorItems).where(eq(lumeFloorItems.scope, scope));
  await db.delete(lumeFloorProfiles).where(eq(lumeFloorProfiles.scope, scope));
  await db.delete(lumeAssignments).where(eq(lumeAssignments.scope, scope));
  await db.delete(lumeEnrollments).where(eq(lumeEnrollments.scope, scope));
  await db.delete(lumeParticipants).where(eq(lumeParticipants.scope, scope));
  await db.delete(lumeUsers).where(eq(lumeUsers.id, mentorId));
  await pool.end();
});

test("retorno usa dias de calendário e a chama não exibe um estado de culpa", () => {
  assert.equal(calendarDaysBetween("2026-12-31", "2027-01-01"), 1);
  assert.equal(daysAwayAfterReturn("2026-12-29", "2026-12-01", "2027-01-01"), 2);
  assert.equal(daysAwayAfterReturn(null, "2026-12-31", "2027-01-01"), 0);
  assert.equal(floorFlame(false, false), "ready");
  assert.equal(floorFlame(true, false), "lit");
  assert.equal(floorFlame(true, true), "rekindled");
  assert.equal(teamFloorFlame(false, false), "low");
  assert.equal(teamFloorFlame(true, true), "rekindled");
});

test("piso respeita Jornada vigente, vínculo atual e mantém histórico de alterações", async () => {
  const path = `/participants/${participantId}/floor`;
  assert.equal((await request("stranger", path)).status, 404, "mentor sem atribuição não lê o piso");
  assert.equal((await request("participant", `/participants/${otherParticipantId}/floor`)).status, 404, "participante não lê outra conta");
  assert.equal((await request("participant", path, "PUT", { version: 0, items: [{ text: "Beber água", pillar: "body" }] })).status, 403);

  const initial = await request("mentor", path, "PUT", { version: 0, items: [
    { text: "Abrir a agenda", pillar: "agenda" },
    { text: "Tomar água", pillar: "body" },
  ] });
  assert.equal(initial.status, 200, JSON.stringify(initial.data));
  assert.equal(initial.data.items.length, 2);
  assert.equal(initial.data.history.length, 1);
  const firstId = initial.data.items[0].id;
  const edited = await request("operational", path, "PUT", { version: 1, items: [
    { id: firstId, text: "Abrir a agenda sem pressa", pillar: "agenda" },
  ] });
  assert.equal(edited.status, 200);
  assert.equal(edited.data.items.length, 1);
  assert.equal(edited.data.history.length, 2);
  assert.equal(edited.data.history[0].beforeItems.length, 2);
  assert.equal((await request("mentor", path, "PUT", { version: 1, items: [{ text: "Conflito", pillar: "other" }] })).status, 409);

  const today = businessDate();
  await db.insert(lumeParticipants).values({
    id: randomUUID(), scope, name: "Conta teste sem matrícula", email: `${randomUUID()}@example.invalid`,
  });
  const unentitled = await db.select({ id: lumeParticipants.id }).from(lumeParticipants)
    .where(and(eq(lumeParticipants.scope, scope), eq(lumeParticipants.name, "Conta teste sem matrícula"))).limit(1);
  assert.equal((await request("admin", `/participants/${unentitled[0]!.id}/floor`)).status, 403, `sem Jornada vigente em ${today}`);
});

test("check-in diário atualiza um registro, registra retorno uma vez e alerta mentores atribuídos", async () => {
  const today = businessDate();
  const floorPath = `/participants/${participantId}/floor`;
  const currentFloor = await request("admin", floorPath);
  const floor = await request("admin", floorPath, "PUT", {
    version: currentFloor.data.version,
    items: [
      { text: "Abrir a agenda", pillar: "agenda" },
      { text: "Tomar água", pillar: "body" },
    ],
  });
  assert.equal(floor.status, 200);
  await db.update(lumeFloorProfiles).set({ startedOn: offsetDay(today, -5) }).where(and(
    eq(lumeFloorProfiles.scope, scope), eq(lumeFloorProfiles.participantId, participantId),
  ));
  const todayPath = `/participants/${participantId}/floor/today`;
  const beforeTouch = await request("participant", todayPath);
  assert.equal(beforeTouch.data.flame, "ready");
  assert.equal(beforeTouch.data.teamFlame, null, "participante nunca recebe o estado baixo da equipe");
  const teamBeforeTouch = await request("admin", todayPath);
  assert.equal(teamBeforeTouch.data.flame, "ready");
  assert.equal(teamBeforeTouch.data.teamFlame, "low", "estado baixo fica restrito à equipe autorizada");
  const first = await request("participant", todayPath, "PUT", {
    version: 0, state: "want_to_talk", completedItemIds: [floor.data.items[0].id],
  });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.completed, false);
  assert.equal(first.data.flame, "ready");
  assert.equal(first.data.returnDays, null, "participant does not see missed-day counts");

  const returned = await request("participant", todayPath, "PUT", {
    version: 1, state: "well", completedItemIds: floor.data.items.map((item: { id: string }) => item.id),
  });
  assert.equal(returned.status, 200, JSON.stringify(returned.data));
  assert.equal(returned.data.completed, true);
  assert.equal(returned.data.flame, "rekindled");
  assert.equal(returned.data.returnDays, null);
  assert.equal(returned.data.teamFlame, null);
  const staff = await request("mentor", todayPath);
  assert.equal(staff.data.returnDays, 4);
  assert.equal(staff.data.teamFlame, "rekindled");

  const replay = await request("participant", todayPath, "PUT", {
    version: returned.data.version, completedItemIds: returned.data.completedItemIds,
  });
  assert.equal(replay.status, 200);
  assert.equal((await db.select().from(lumeFloorCheckins).where(and(
    eq(lumeFloorCheckins.scope, scope), eq(lumeFloorCheckins.participantId, participantId), eq(lumeFloorCheckins.checkinDate, today),
  ))).length, 1);
  assert.equal((await db.select().from(lumeFloorReturns).where(and(
    eq(lumeFloorReturns.scope, scope), eq(lumeFloorReturns.participantId, participantId),
  ))).length, 1);

  const notificationList = await request("mentor", "/notifications");
  assert.equal(notificationList.status, 200);
  assert.equal(notificationList.data.filter((item: { kind: string }) => item.kind === "floor_checkin").length, 1);
  assert.equal(notificationList.data.find((item: { kind: string }) => item.kind === "floor_checkin")?.participantId, participantId);
  assert.equal((await db.select().from(lumeFloorCheckinAlerts).where(and(
    eq(lumeFloorCheckinAlerts.scope, scope), eq(lumeFloorCheckinAlerts.participantId, participantId),
  ))).length, 1);
  assert.equal((await db.select().from(lumeNotifications).where(and(
    eq(lumeNotifications.scope, scope), eq(lumeNotifications.kind, "floor_checkin"),
  ))).length, 1);

  await db.update(lumeAssignments).set({ revokedAt: new Date() }).where(and(
    eq(lumeAssignments.scope, scope), eq(lumeAssignments.userId, mentorId), eq(lumeAssignments.participantId, participantId),
  ));
  actors.mentor!.assignedIds = [];
  assert.equal((await request("mentor", todayPath)).status, 404, "revoque imediato bloqueia leitura");
  assert.equal((await request("mentor", "/notifications")).data.some((item: { kind: string }) => item.kind === "floor_checkin"), false,
    "alerta deixa de expor o participante após revogação");
});
