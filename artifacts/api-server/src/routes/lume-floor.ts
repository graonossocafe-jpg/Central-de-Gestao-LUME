import { Router } from "express";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import {
  db,
  lumeAssignments as assignments,
  lumeEnrollments as enrollments,
  lumeFloorCheckinAlerts as checkinAlerts,
  lumeFloorCheckins as checkins,
  lumeFloorHistory as floorHistory,
  lumeFloorItems as floorItems,
  lumeFloorProfiles as floorProfiles,
  lumeFloorReturns as floorReturns,
  lumeNotifications as notifications,
} from "@workspace/db";
import * as V from "@workspace/api-zod";
import { canSeePerson, context, HttpError, requireRole, type Context } from "../lib/lume-context";
import { businessDate } from "../lib/lume-catalog";
import { id, mustPerson } from "../lib/lume-data";
import { daysAwayAfterReturn, floorFlame, teamFloorFlame } from "../lib/lume-floor-logic";

const router = Router();
type FloorItemSnapshot = { id: string; text: string; pillar: string; position: number };
const canManageFloor = (c: Context, participantId: string) =>
  c.role === "admin" || c.role === "operational" || (c.role === "mentor" && c.assignedIds.includes(participantId));

async function requireCurrentJourney(c: Context, participantId: string) {
  const day = businessDate();
  const [enrollment] = await db.select({ id: enrollments.id }).from(enrollments).where(and(
    eq(enrollments.scope, c.scope),
    eq(enrollments.participantId, participantId),
    eq(enrollments.productId, "jornada"),
    sql`${enrollments.ecosystemStart} <= ${day}`,
    sql`${enrollments.ecosystemEnd} >= ${day}`,
  )).limit(1);
  if (!enrollment) throw new HttpError(403, "Este ciclo está disponível para participantes com matrícula vigente na Jornada de Ascensão.");
}

async function loadFloor(c: Context, participantId: string, query: typeof db = db) {
  const [profile] = await query.select().from(floorProfiles).where(and(
    eq(floorProfiles.scope, c.scope), eq(floorProfiles.participantId, participantId),
  )).limit(1);
  const items = await query.select().from(floorItems).where(and(
    eq(floorItems.scope, c.scope), eq(floorItems.participantId, participantId), eq(floorItems.active, true),
  )).orderBy(asc(floorItems.position), asc(floorItems.createdAt));
  const history = canManageFloor(c, participantId) ? await query.select().from(floorHistory).where(and(
    eq(floorHistory.scope, c.scope), eq(floorHistory.participantId, participantId),
  )).orderBy(desc(floorHistory.createdAt)).limit(20) : [];
  return { profile, items, history };
}

function floorDto(
  c: Context,
  participantId: string,
  profile: typeof floorProfiles.$inferSelect | undefined,
  items: typeof floorItems.$inferSelect[],
  history: typeof floorHistory.$inferSelect[] = [],
) {
  return {
    participantId,
    version: profile?.version ?? 0,
    startedOn: profile?.startedOn ?? null,
    items: items.map((item) => ({ id: item.id, text: item.behavior, pillar: item.pillar, position: item.position })),
    history: history.map((entry) => ({
      id: entry.id, actorId: entry.actorId, actorName: entry.actorName, beforeItems: entry.beforeItems, afterItems: entry.afterItems,
      createdAt: entry.createdAt.toISOString(),
    })),
    canManage: canManageFloor(c, participantId),
  };
}

async function todayDto(c: Context, participantId: string) {
  const today = businessDate();
  const { profile, items } = await loadFloor(c, participantId);
  const [checkin] = await db.select().from(checkins).where(and(
    eq(checkins.scope, c.scope), eq(checkins.participantId, participantId), eq(checkins.checkinDate, today),
  )).limit(1);
  const [returned] = checkin ? await db.select().from(floorReturns).where(and(
    eq(floorReturns.scope, c.scope), eq(floorReturns.checkinId, checkin.id),
  )).limit(1) : [];
  const completedSnapshots = (checkin?.completedItems ?? []) as FloorItemSnapshot[];
  const completedItemIds = completedSnapshots.map((item) => item.id).filter((itemId) => items.some((item) => item.id === itemId));
  const completed = items.length > 0 && items.every((item) => completedItemIds.includes(item.id));
  return {
    participantId,
    date: today,
    floorItems: items.map((item) => ({ id: item.id, text: item.behavior, pillar: item.pillar, position: item.position })),
    state: checkin?.state ?? null,
    completedItemIds,
    completed,
    flame: floorFlame(completed, Boolean(returned)),
    teamFlame: canManageFloor(c, participantId) ? teamFloorFlame(completed, Boolean(returned)) : null,
    returnDays: canManageFloor(c, participantId) ? returned?.daysAway ?? null : null,
    version: checkin?.version ?? 0,
    canManage: canManageFloor(c, participantId),
    canCheckIn: c.role === "participant" && c.participantId === participantId,
  };
}

router.get("/participants/:id/floor", async (req, res): Promise<void> => {
  const c = context(res);
  const { id: participantId } = V.GetParticipantFloorParams.parse(req.params);
  await mustPerson(c, participantId);
  await requireCurrentJourney(c, participantId);
  const { profile, items, history } = await loadFloor(c, participantId);
  res.json(V.GetParticipantFloorResponse.parse(floorDto(c, participantId, profile, items, history)));
});

router.put("/participants/:id/floor", async (req, res): Promise<void> => {
  const c = context(res);
  const { id: participantId } = V.SetParticipantFloorParams.parse(req.params);
  const data = V.SetParticipantFloorBody.parse(req.body);
  if (data.items.some((item) => !item.text.trim() || item.text.trim().length < 2)) {
    throw new HttpError(400, "Cada comportamento precisa ter um texto curto.");
  }
  if (new Set(data.items.flatMap((item) => item.id ? [item.id] : [])).size !== data.items.filter((item) => item.id).length) {
    throw new HttpError(400, "Um comportamento não pode aparecer duas vezes no mesmo piso.");
  }
  await mustPerson(c, participantId);
  if (!canManageFloor(c, participantId)) throw new HttpError(403, "Somente gestão, operação ou a mentoria atribuída pode definir este piso.");
  await requireCurrentJourney(c, participantId);

  await db.transaction(async (tx) => {
    await tx.execute(sql`select id from lume_participants where id=${participantId} and scope=${c.scope} for update`);
    const [profile] = await tx.select().from(floorProfiles).where(and(
      eq(floorProfiles.scope, c.scope), eq(floorProfiles.participantId, participantId),
    )).limit(1);
    const currentVersion = profile?.version ?? 0;
    if (currentVersion !== data.version) throw new HttpError(409, "O piso mudou em outra sessão. Recarregue antes de salvar.");
    const existing = await tx.select().from(floorItems).where(and(
      eq(floorItems.scope, c.scope), eq(floorItems.participantId, participantId),
    ));
    const existingById = new Map(existing.map((item) => [item.id, item]));
    for (const item of data.items) {
      if (item.id && !existingById.get(item.id)?.active) throw new HttpError(400, "Um comportamento informado não pertence ao piso ativo.");
    }
    const before = existing.filter((item) => item.active).sort((a, b) => a.position - b.position).map((item) => ({
      id: item.id, text: item.behavior, pillar: item.pillar, position: item.position,
    }));
    const after: FloorItemSnapshot[] = [];
    for (const [position, input] of data.items.entries()) {
      const previous = input.id ? existingById.get(input.id) : undefined;
      const text = input.text.trim();
      const changedMeaning = Boolean(previous && (previous.behavior !== text || previous.pillar !== input.pillar));
      const itemId = previous && !changedMeaning ? previous.id : id();
      const normalized = { id: itemId, text, pillar: input.pillar, position };
      after.push(normalized);
      if (previous && !changedMeaning) {
        await tx.update(floorItems).set({
          behavior: normalized.text, pillar: normalized.pillar, position, active: true, updatedAt: new Date(),
        }).where(and(eq(floorItems.scope, c.scope), eq(floorItems.participantId, participantId), eq(floorItems.id, itemId)));
      } else {
        await tx.insert(floorItems).values({
          id: itemId, scope: c.scope, participantId, behavior: normalized.text,
          pillar: normalized.pillar, position, active: true,
        });
      }
    }
    const keep = after.map((item) => item.id);
    for (const item of existing.filter((row) => row.active && !keep.includes(row.id))) {
      await tx.update(floorItems).set({ active: false, updatedAt: new Date() }).where(and(
        eq(floorItems.scope, c.scope), eq(floorItems.participantId, participantId), eq(floorItems.id, item.id),
      ));
    }
    const nextVersion = currentVersion + 1;
    if (profile) {
      await tx.update(floorProfiles).set({ version: nextVersion, changedBy: c.userId, updatedAt: new Date() })
        .where(and(eq(floorProfiles.scope, c.scope), eq(floorProfiles.participantId, participantId)));
    } else {
      await tx.insert(floorProfiles).values({
        id: id(), scope: c.scope, participantId, startedOn: businessDate(), version: nextVersion, changedBy: c.userId,
      });
    }
    await tx.insert(floorHistory).values({
      id: id(), scope: c.scope, participantId, actorId: c.userId, actorName: c.name, beforeItems: before, afterItems: after,
    });
  });
  const { profile, items, history } = await loadFloor(c, participantId);
  res.json(V.SetParticipantFloorResponse.parse(floorDto(c, participantId, profile, items, history)));
});

router.get("/participants/:id/floor/today", async (req, res): Promise<void> => {
  const c = context(res);
  const { id: participantId } = V.GetParticipantFloorTodayParams.parse(req.params);
  await mustPerson(c, participantId);
  await requireCurrentJourney(c, participantId);
  res.json(V.GetParticipantFloorTodayResponse.parse(await todayDto(c, participantId)));
});

router.put("/participants/:id/floor/today", async (req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, "participant");
  const { id: participantId } = V.UpdateParticipantFloorTodayParams.parse(req.params);
  if (c.participantId !== participantId) throw new HttpError(404, "Cadastro não encontrado ou sem acesso.");
  const data = V.UpdateParticipantFloorTodayBody.parse(req.body);
  if (data.version === undefined || (data.state === undefined && data.completedItemIds === undefined)) {
    throw new HttpError(400, "Escolha um estado ou atualize os itens do piso.");
  }
  await mustPerson(c, participantId);
  await requireCurrentJourney(c, participantId);
  const today = businessDate();

  await db.transaction(async (tx) => {
    await tx.execute(sql`select id from lume_participants where id=${participantId} and scope=${c.scope} for update`);
    const [profile] = await tx.select().from(floorProfiles).where(and(
      eq(floorProfiles.scope, c.scope), eq(floorProfiles.participantId, participantId),
    )).limit(1);
    const activeItems = await tx.select().from(floorItems).where(and(
      eq(floorItems.scope, c.scope), eq(floorItems.participantId, participantId), eq(floorItems.active, true),
    )).orderBy(asc(floorItems.position));
    const [existing] = await tx.select().from(checkins).where(and(
      eq(checkins.scope, c.scope), eq(checkins.participantId, participantId), eq(checkins.checkinDate, today),
    )).limit(1);
    if ((existing?.version ?? 0) !== data.version) throw new HttpError(409, "O check-in foi atualizado em outra sessão. Recarregue e tente novamente.");
    const activeIds = new Set(activeItems.map((item) => item.id));
    const previousSnapshots = (existing?.completedItems ?? []) as FloorItemSnapshot[];
    const completedIds = data.completedItemIds ?? previousSnapshots.map((item) => item.id).filter((itemId) => activeIds.has(itemId));
    if (completedIds.some((itemId) => !activeIds.has(itemId)) || new Set(completedIds).size !== completedIds.length) {
      throw new HttpError(400, "Atualize apenas comportamentos ativos do seu piso.");
    }
    const snapshots: FloorItemSnapshot[] = activeItems
      .filter((item) => completedIds.includes(item.id))
      .map((item) => ({ id: item.id, text: item.behavior, pillar: item.pillar, position: item.position }));
    const nextState = data.state === undefined ? existing?.state ?? null : data.state;
    const completed = activeItems.length > 0 && activeItems.every((item) => completedIds.includes(item.id));
    const [saved] = existing
      ? await tx.update(checkins).set({
          state: nextState, completedItems: snapshots, completed,
          version: sql`${checkins.version} + 1`, updatedAt: new Date(),
        }).where(and(eq(checkins.scope, c.scope), eq(checkins.id, existing.id), eq(checkins.version, data.version))).returning()
      : await tx.insert(checkins).values({
          id: id(), scope: c.scope, participantId, checkinDate: today, state: nextState,
          completedItems: snapshots, completed, version: 1,
        }).returning();
    if (!saved) throw new HttpError(409, "O check-in mudou em outra sessão. Atualize e tente novamente.");

    const [previousFull] = await tx.select({ date: checkins.checkinDate }).from(checkins).where(and(
      eq(checkins.scope, c.scope), eq(checkins.participantId, participantId), eq(checkins.completed, true),
      sql`${checkins.checkinDate} < ${today}`,
    )).orderBy(desc(checkins.checkinDate)).limit(1);
    const startedOn = profile?.startedOn ?? today;
    const daysAway = completed ? daysAwayAfterReturn(previousFull?.date ?? null, startedOn, today) : 0;
    if (completed && daysAway > 0) {
      await tx.insert(floorReturns).values({
        id: id(), scope: c.scope, participantId, checkinId: saved.id,
        previousCompletedDate: previousFull?.date ?? null, daysAway,
      }).onConflictDoNothing();
    }

    if (nextState === "difficult" || nextState === "want_to_talk") {
      const [alert] = await tx.insert(checkinAlerts).values({
        id: id(), scope: c.scope, participantId, checkinId: saved.id, checkinDate: today, state: nextState,
      }).onConflictDoNothing().returning();
      if (alert) {
        const assignedMentors = await tx.select({ userId: assignments.userId }).from(assignments).where(and(
          eq(assignments.scope, c.scope), eq(assignments.participantId, participantId),
          eq(assignments.kind, "mentor"), isNull(assignments.revokedAt),
        ));
        if (assignedMentors.length) {
          await tx.insert(notifications).values(assignedMentors.map(({ userId }) => ({
            id: id(), scope: c.scope, participantId, recipientId: userId, kind: "floor_checkin",
            floorAlertId: alert.id, eventId: null,
            whatsappStatus: c.demo ? "disabled_demo" : "configuration_pending",
          }))).onConflictDoNothing();
        }
      }
    }
  });
  res.json(V.UpdateParticipantFloorTodayResponse.parse(await todayDto(c, participantId)));
});

export default router;
