import { Router } from "express";
import { createHash, randomBytes } from "node:crypto";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import {
  db,
  lumeAssignments as assignments,
  lumeFloorCheckinAlerts as checkinAlerts,
  lumeFloorCheckins as checkins,
  lumeFloorHistory as floorHistory,
  lumeFloorIncreaseIntents,
  lumeFloorItems as floorItems,
  lumeFloorProfiles as floorProfiles,
  lumeFloorReturns as floorReturns,
  lumeFloorSuggestions as floorSuggestions,
  lumeFloorWeeklyCommitments as floorWeeklyCommitments,
  lumeNotifications as notifications,
} from "@workspace/db";
import * as V from "@workspace/api-zod";
import { canSeePerson, context, HttpError, requireRole, type Context } from "../lib/lume-context";
import { businessDate } from "../lib/lume-catalog";
import { id, mustPerson } from "../lib/lume-data";
import { daysAwayAfterReturn, floorFlame, teamFloorFlame, weekStartInSaoPaulo } from "../lib/lume-floor-logic";
import { canManageFloor, requireCurrentJourney } from "../lib/lume-floor-access";
import { persistFloorItems } from "../lib/lume-floor-persistence";
import { requireBetaConsent } from "../lib/lume-consent";
import { adjustmentEndsOn, classifySelfFloorChange, isAdjustmentWeekOpen } from "../lib/lume-floor-self";

const router = Router();
type FloorItemSnapshot = { id: string; text: string; pillar: string; position: number };

async function loadFloor(c: Context, participantId: string, query: typeof db = db) {
  const [profiles, items, history] = await Promise.all([
    query.select().from(floorProfiles).where(and(
      eq(floorProfiles.scope, c.scope), eq(floorProfiles.participantId, participantId),
    )).limit(1),
    query.select().from(floorItems).where(and(
      eq(floorItems.scope, c.scope), eq(floorItems.participantId, participantId), eq(floorItems.active, true),
    )).orderBy(asc(floorItems.position), asc(floorItems.createdAt)),
    canManageFloor(c, participantId) ? query.select().from(floorHistory).where(and(
      eq(floorHistory.scope, c.scope), eq(floorHistory.participantId, participantId),
    )).orderBy(desc(floorHistory.createdAt)).limit(20) : Promise.resolve([]),
  ]);
  const [profile] = profiles;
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
      source: entry.source, createdAt: entry.createdAt.toISOString(),
    })),
    canManage: canManageFloor(c, participantId),
  };
}

async function todayDto(c: Context, participantId: string) {
  const today = businessDate();
  const weekStart = weekStartInSaoPaulo(today);
  const isSelf = c.role === "participant" && c.participantId === participantId;
  const [floor, checkinRows, commitmentRows, suggestionRows] = await Promise.all([
    loadFloor(c, participantId),
    db.select().from(checkins).where(and(
      eq(checkins.scope, c.scope), eq(checkins.participantId, participantId), eq(checkins.checkinDate, today),
    )).limit(1),
    db.select().from(floorWeeklyCommitments).where(and(
      eq(floorWeeklyCommitments.scope, c.scope),
      eq(floorWeeklyCommitments.participantId, participantId),
      eq(floorWeeklyCommitments.weekStart, weekStart),
    )).limit(1),
    isSelf ? db.select().from(floorSuggestions).where(and(
      eq(floorSuggestions.scope, c.scope),
      eq(floorSuggestions.participantId, participantId),
      eq(floorSuggestions.status, "pending"),
    )).orderBy(desc(floorSuggestions.createdAt)).limit(1) : Promise.resolve([]),
  ]);
  const { profile, items } = floor;
  const [checkin] = checkinRows;
  const [weeklyCommitment] = commitmentRows;
  const pendingSuggestion = suggestionRows[0]?.profileVersion === (profile?.version ?? 0) ? suggestionRows[0] : undefined;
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
    weeklyCommitment: weeklyCommitment ? {
      id: weeklyCommitment.id, participantId, weekStart: weeklyCommitment.weekStart, text: weeklyCommitment.text,
      version: weeklyCommitment.version, authorName: weeklyCommitment.authorName, updatedAt: weeklyCommitment.updatedAt.toISOString(),
    } : null,
    suggestion: pendingSuggestion ? {
      id: pendingSuggestion.id, action: pendingSuggestion.action, message: pendingSuggestion.message,
      items: pendingSuggestion.proposedItems, profileVersion: pendingSuggestion.profileVersion,
      status: pendingSuggestion.status, response: pendingSuggestion.response, createdAt: pendingSuggestion.createdAt.toISOString(),
      answeredAt: pendingSuggestion.answeredAt?.toISOString() ?? null,
    } : null,
    adjustmentEndsOn: isSelf && profile?.startedOn ? adjustmentEndsOn(profile.startedOn) : null,
    adjustmentOpen: isSelf && (items.length === 0 || isAdjustmentWeekOpen(profile?.startedOn, today)),
  };
}

router.get("/participants/:id/floor", async (req, res): Promise<void> => {
  const c = context(res);
  await requireBetaConsent(c);
  const { id: participantId } = V.GetParticipantFloorParams.parse(req.params);
  await mustPerson(c, participantId);
  await requireCurrentJourney(c, participantId);
  const { profile, items, history } = await loadFloor(c, participantId);
  res.json(V.GetParticipantFloorResponse.parse(floorDto(c, participantId, profile, items, history)));
});

router.put("/participants/:id/floor", async (req, res): Promise<void> => {
  const c = context(res);
  await requireBetaConsent(c);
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
    await persistFloorItems(tx, c, participantId, data.version, data.items);
  });
  const { profile, items, history } = await loadFloor(c, participantId);
  res.json(V.SetParticipantFloorResponse.parse(floorDto(c, participantId, profile, items, history)));
});

router.post("/participants/:id/floor/self/increase-intent", async (req, res): Promise<void> => {
  const c = context(res);
  await requireBetaConsent(c);
  requireRole(c, "participant");
  const { id: participantId } = V.CreateParticipantFloorIncreaseIntentParams.parse(req.params);
  if (c.participantId !== participantId) throw new HttpError(404, "Cadastro não encontrado ou sem acesso.");
  await mustPerson(c, participantId);
  await requireCurrentJourney(c, participantId);
  const today = businessDate();
  const token = randomBytes(32).toString("base64url");
  const requestedAt = new Date();
  const expiresAt = new Date(requestedAt.getTime() + 10 * 60_000);

  await db.transaction(async (tx) => {
    await tx.execute(sql`select id from lume_participants where id=${participantId} and scope=${c.scope} for update`);
    const [profile] = await tx.select().from(floorProfiles).where(and(
      eq(floorProfiles.scope, c.scope), eq(floorProfiles.participantId, participantId),
    )).limit(1);
    const activeItems = await tx.select().from(floorItems).where(and(
      eq(floorItems.scope, c.scope), eq(floorItems.participantId, participantId), eq(floorItems.active, true),
    ));
    if (activeItems.length === 0) throw new HttpError(409, "Monte primeiro seu piso. Você não precisa esperar para criar o início.");
    if (activeItems.length >= 3) throw new HttpError(409, "Seu piso já tem três comportamentos.");
    if (isAdjustmentWeekOpen(profile?.startedOn, today)) {
      throw new HttpError(409, "Você está na semana de ajuste e pode adicionar sem espera.");
    }
    await tx.delete(lumeFloorIncreaseIntents).where(and(
      eq(lumeFloorIncreaseIntents.scope, c.scope),
      eq(lumeFloorIncreaseIntents.participantId, participantId),
      eq(lumeFloorIncreaseIntents.userId, c.userId),
      isNull(lumeFloorIncreaseIntents.usedAt),
    ));
    await tx.insert(lumeFloorIncreaseIntents).values({
      id: id(),
      scope: c.scope,
      participantId,
      userId: c.userId,
      profileVersion: profile?.version ?? 0,
      tokenHash: createHash("sha256").update(token).digest("hex"),
      requestedAt,
      expiresAt,
      usedAt: null,
    });
  });

  res.status(201).json(V.CreateParticipantFloorIncreaseIntentResponse.parse({
    token,
    requestedAt: requestedAt.toISOString(),
    confirmAt: new Date(requestedAt.getTime() + 20_000).toISOString(),
    expiresAt: expiresAt.toISOString(),
  }));
});

router.put("/participants/:id/floor/self", async (req, res): Promise<void> => {
  const c = context(res);
  await requireBetaConsent(c);
  requireRole(c, "participant");
  const { id: participantId } = V.SetParticipantOwnFloorParams.parse(req.params);
  if (c.participantId !== participantId) throw new HttpError(404, "Cadastro não encontrado ou sem acesso.");
  const data = V.SetParticipantOwnFloorBody.parse(req.body);
  await mustPerson(c, participantId);
  await requireCurrentJourney(c, participantId);
  const today = businessDate();
  const tokenHash = data.intentToken
    ? createHash("sha256").update(data.intentToken).digest("hex")
    : null;

  await db.transaction(async (tx) => {
    await tx.execute(sql`select id from lume_participants where id=${participantId} and scope=${c.scope} for update`);
    const [profile] = await tx.select().from(floorProfiles).where(and(
      eq(floorProfiles.scope, c.scope), eq(floorProfiles.participantId, participantId),
    )).limit(1);
    const activeItems = await tx.select().from(floorItems).where(and(
      eq(floorItems.scope, c.scope), eq(floorItems.participantId, participantId), eq(floorItems.active, true),
    )).orderBy(asc(floorItems.position));
    const currentVersion = profile?.version ?? 0;
    if (data.version !== currentVersion) throw new HttpError(409, "O piso mudou em outra sessão. Recarregue antes de salvar.");
    const source = classifySelfFloorChange(activeItems, data.items, profile?.startedOn, today);
    if (!source) return;

    if (source === "participant_increase") {
      if (!tokenHash) throw new HttpError(409, "Antes de aumentar, faça a pausa consciente de 20 segundos.");
      const [intent] = await tx.select().from(lumeFloorIncreaseIntents).where(and(
        eq(lumeFloorIncreaseIntents.scope, c.scope),
        eq(lumeFloorIncreaseIntents.participantId, participantId),
        eq(lumeFloorIncreaseIntents.userId, c.userId),
        eq(lumeFloorIncreaseIntents.tokenHash, tokenHash),
      )).for("update").limit(1);
      if (!intent || intent.usedAt) throw new HttpError(409, "Essa confirmação não está mais disponível. Comece a pausa de novo.");
      if (intent.profileVersion !== currentVersion) throw new HttpError(409, "Seu piso mudou. Atualize a tela e comece uma nova pausa.");
      const elapsedMs = Date.now() - intent.requestedAt.getTime();
      if (elapsedMs < 20_000) throw new HttpError(409, "Aguarde os 20 segundos completos antes de confirmar.");
      if (elapsedMs > 10 * 60_000 || intent.expiresAt.getTime() < Date.now()) {
        throw new HttpError(409, "Essa confirmação expirou. Comece a pausa de novo quando estiver pronto.");
      }
      const [used] = await tx.update(lumeFloorIncreaseIntents).set({ usedAt: new Date() }).where(and(
        eq(lumeFloorIncreaseIntents.scope, c.scope),
        eq(lumeFloorIncreaseIntents.id, intent.id),
        isNull(lumeFloorIncreaseIntents.usedAt),
      )).returning({ id: lumeFloorIncreaseIntents.id });
      if (!used) throw new HttpError(409, "Essa confirmação já foi usada. Atualize a tela antes de continuar.");
    }

    await persistFloorItems(tx, c, participantId, data.version, data.items, source);
  });

  const { profile, items, history } = await loadFloor(c, participantId);
  res.json(V.SetParticipantOwnFloorResponse.parse(floorDto(c, participantId, profile, items, history)));
});

router.get("/participants/:id/floor/today", async (req, res): Promise<void> => {
  const c = context(res);
  await requireBetaConsent(c);
  const { id: participantId } = V.GetParticipantFloorTodayParams.parse(req.params);
  await mustPerson(c, participantId);
  await requireCurrentJourney(c, participantId);
  res.json(V.GetParticipantFloorTodayResponse.parse(await todayDto(c, participantId)));
});

router.put("/participants/:id/floor/today", async (req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, "participant");
  await requireBetaConsent(c);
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
