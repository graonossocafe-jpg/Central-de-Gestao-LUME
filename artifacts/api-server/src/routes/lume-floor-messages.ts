import { Router } from "express";
import { and, asc, desc, eq, gte, isNull, lte, lt, sql } from "drizzle-orm";
import {
  db,
  lumeAssignments,
  lumeFloorCheckinAlerts,
  lumeFloorCheckins,
  lumeFloorDailyMessages,
  lumeFloorItems,
  lumeFloorMessagePreferences,
  lumeNotifications,
  lumeParticipants,
  lumeFloorWeeklyCommitments,
} from "@workspace/db";
import * as V from "@workspace/api-zod";
import { context, HttpError, requireRole, type Context } from "../lib/lume-context";
import { businessDate } from "../lib/lume-catalog";
import { id, mustPerson } from "../lib/lume-data";
import { requireCurrentJourney } from "../lib/lume-floor-access";
import { weekStartInSaoPaulo } from "../lib/lume-floor-logic";
import { getLuaApiKey } from "../lib/lume-lua-provider";
import { fixedFriendMessage, renderFriendMessage, requestFriendMessage, friendMessageAllowedToday, type FriendMessageContext } from "../lib/lume-floor-messages";
import { requireBetaConsent } from "../lib/lume-consent";

const router = Router();
const notYetReply = "Tudo bem. Ainda tem semana pela frente.";
const wantToTalkReply = "Avisei a sua mentoria. Alguém vai te procurar.";
const doneReply = "Que bom saber. Obrigada por me contar.";

function offsetDay(date: string, days: number): string {
  const shifted = new Date(`${date}T00:00:00.000Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
}

async function requireSelfJourney(c: Context, participantId: string) {
  requireRole(c, "participant");
  await requireBetaConsent(c);
  if (c.participantId !== participantId) throw new HttpError(404, "Cadastro não encontrado ou sem acesso.");
  await mustPerson(c, participantId);
  await requireCurrentJourney(c, participantId);
}

async function preferenceFor(c: Context, participantId: string, today: string) {
  const [row] = await db.select().from(lumeFloorMessagePreferences).where(and(
    eq(lumeFloorMessagePreferences.scope, c.scope),
    eq(lumeFloorMessagePreferences.participantId, participantId),
  )).limit(1);
  const rawPauseDate: unknown = row?.pausedUntil;
  const storedPauseDate = rawPauseDate instanceof Date
    ? rawPauseDate.toISOString().slice(0, 10)
    : typeof rawPauseDate === "string" ? rawPauseDate.slice(0, 10) : null;
  const paused = row?.mode === "paused" && Boolean(storedPauseDate && storedPauseDate > today);
  const mode = paused ? "paused" : row?.mode === "weekdays" ? "weekdays" : "daily";
  const allowedToday = friendMessageAllowedToday(mode, storedPauseDate, today);
  return { mode, pausedUntil: paused ? storedPauseDate : null, allowedToday };
}

async function messageContext(c: Context, participantId: string, today: string): Promise<FriendMessageContext & { message: string; usesCommitment: boolean }> {
  const [personRows, items, checkins, commitmentRows, previousRows] = await Promise.all([
    db.select({ name: lumeParticipants.name }).from(lumeParticipants).where(and(
      eq(lumeParticipants.scope, c.scope), eq(lumeParticipants.id, participantId),
    )).limit(1),
    db.select({ text: lumeFloorItems.behavior, pillar: lumeFloorItems.pillar }).from(lumeFloorItems).where(and(
      eq(lumeFloorItems.scope, c.scope), eq(lumeFloorItems.participantId, participantId), eq(lumeFloorItems.active, true),
    )).orderBy(asc(lumeFloorItems.position)).limit(3),
    db.select({ date: lumeFloorCheckins.checkinDate, completed: lumeFloorCheckins.completed, state: lumeFloorCheckins.state })
      .from(lumeFloorCheckins).where(and(
        eq(lumeFloorCheckins.scope, c.scope), eq(lumeFloorCheckins.participantId, participantId),
        gte(lumeFloorCheckins.checkinDate, offsetDay(today, -13)), lte(lumeFloorCheckins.checkinDate, today),
      )).orderBy(desc(lumeFloorCheckins.checkinDate)),
    db.select({ text: lumeFloorWeeklyCommitments.text }).from(lumeFloorWeeklyCommitments).where(and(
      eq(lumeFloorWeeklyCommitments.scope, c.scope), eq(lumeFloorWeeklyCommitments.participantId, participantId),
      eq(lumeFloorWeeklyCommitments.weekStart, weekStartInSaoPaulo(today)),
    )).limit(1),
    db.select({ response: lumeFloorDailyMessages.response }).from(lumeFloorDailyMessages).where(and(
      eq(lumeFloorDailyMessages.scope, c.scope), eq(lumeFloorDailyMessages.participantId, participantId),
      lt(lumeFloorDailyMessages.messageDate, today),
    )).orderBy(desc(lumeFloorDailyMessages.messageDate)).limit(1),
  ]);
  const mentionRows = await db.select({ id: lumeFloorDailyMessages.id }).from(lumeFloorDailyMessages).where(and(
    eq(lumeFloorDailyMessages.scope, c.scope),
    eq(lumeFloorDailyMessages.participantId, participantId),
    eq(lumeFloorDailyMessages.usesCommitment, true),
    gte(lumeFloorDailyMessages.messageDate, weekStartInSaoPaulo(today)),
    lte(lumeFloorDailyMessages.messageDate, today),
  ));
  const fullName = personRows[0]?.name ?? "";
  const fallback = fixedFriendMessage({
    participantId,
    date: today,
    firstName: fullName.split(/\s+/)[0] ?? "",
    privateName: fullName,
    floorItems: items,
    checkins,
    weeklyCommitment: commitmentRows[0]?.text ?? null,
    previousResponse: previousRows[0]?.response ?? null,
    commitmentAllowed: mentionRows.length < 2,
  });
  return {
    participantId,
    date: today,
    firstName: fullName.split(/\s+/)[0] ?? "",
    privateName: fullName,
    floorItems: items,
    checkins,
    weeklyCommitment: commitmentRows[0]?.text ?? null,
    previousResponse: previousRows[0]?.response ?? null,
    commitmentAllowed: mentionRows.length < 2,
    ...fallback,
  };
}

async function dailyMessageDto(c: Context, participantId: string, today = businessDate()) {
  const preference = await preferenceFor(c, participantId, today);
  let [row] = await db.select().from(lumeFloorDailyMessages).where(and(
    eq(lumeFloorDailyMessages.scope, c.scope),
    eq(lumeFloorDailyMessages.participantId, participantId),
    eq(lumeFloorDailyMessages.messageDate, today),
  )).limit(1);
  if (!preference.allowedToday) {
    return {
      id: row?.id ?? "paused",
      participantId,
      date: today,
      message: null,
      source: row?.source ?? "fixed",
      shouldPrepare: false,
      response: row?.response ?? null,
      respondedAt: row?.respondedAt?.toISOString() ?? null,
    };
  }
  let fallbackMessage = "";
  if (!row) {
    const input = await messageContext(c, participantId, today);
    const fallback = fixedFriendMessage(input);
    fallbackMessage = renderFriendMessage(fallback.message, input.firstName);
    await db.insert(lumeFloorDailyMessages).values({
      id: id(), scope: c.scope, participantId, messageDate: today,
      message: fallbackMessage,
      source: "fixed", usesCommitment: fallback.usesCommitment,
    }).onConflictDoNothing();
    [row] = await db.select().from(lumeFloorDailyMessages).where(and(
      eq(lumeFloorDailyMessages.scope, c.scope), eq(lumeFloorDailyMessages.participantId, participantId),
      eq(lumeFloorDailyMessages.messageDate, today),
    )).limit(1);
  }
  return {
    id: row?.id ?? "pending",
    participantId,
    date: today,
    message: row?.message ?? fallbackMessage,
    source: row?.source ?? "fixed",
    shouldPrepare: !row?.providerAttemptedAt,
    response: row?.response ?? null,
    respondedAt: row?.respondedAt?.toISOString() ?? null,
  };
}

async function saveMessagePreference(c: Context, participantId: string, mode: "daily" | "weekdays" | "pause_7_days") {
  const today = businessDate();
  const storedMode = mode === "pause_7_days" ? "paused" : mode;
  const pausedUntil = mode === "pause_7_days" ? offsetDay(today, 7) : null;
  const [existing] = await db.select({ id: lumeFloorMessagePreferences.id }).from(lumeFloorMessagePreferences).where(and(
    eq(lumeFloorMessagePreferences.scope, c.scope),
    eq(lumeFloorMessagePreferences.participantId, participantId),
  )).limit(1);
  if (existing) {
    await db.update(lumeFloorMessagePreferences).set({ mode: storedMode, pausedUntil, updatedAt: new Date() }).where(and(
      eq(lumeFloorMessagePreferences.scope, c.scope),
      eq(lumeFloorMessagePreferences.participantId, participantId),
    ));
  } else {
    await db.insert(lumeFloorMessagePreferences).values({
      id: id(), scope: c.scope, participantId, mode: storedMode, pausedUntil,
    }).onConflictDoUpdate({
      target: [lumeFloorMessagePreferences.scope, lumeFloorMessagePreferences.participantId],
      set: { mode: storedMode, pausedUntil, updatedAt: new Date() },
    });
  }
  const preference = await preferenceFor(c, participantId, today);
  return { participantId, mode: preference.mode, pausedUntil: preference.pausedUntil };
}

router.get("/participants/:id/floor/daily-message", async (req, res): Promise<void> => {
  const c = context(res);
  const { id: participantId } = V.GetParticipantFloorDailyMessageParams.parse(req.params);
  await requireSelfJourney(c, participantId);
  res.json(V.GetParticipantFloorDailyMessageResponse.parse(await dailyMessageDto(c, participantId)));
});

router.post("/participants/:id/floor/daily-message", async (req, res): Promise<void> => {
  const c = context(res);
  const { id: participantId } = V.PrepareParticipantFloorDailyMessageParams.parse(req.params);
  await requireSelfJourney(c, participantId);
  const today = businessDate();
  const preference = await preferenceFor(c, participantId, today);
  if (!preference.allowedToday) {
    res.json(V.PrepareParticipantFloorDailyMessageResponse.parse(await dailyMessageDto(c, participantId, today)));
    return;
  }

  const input = await messageContext(c, participantId, today);
  const fallback = fixedFriendMessage(input);
  const fixedText = renderFriendMessage(fallback.message, input.firstName);
  let reserved: typeof lumeFloorDailyMessages.$inferSelect | undefined;
  let shouldCallProvider = false;
  await db.transaction(async (tx) => {
    await tx.execute(sql`select id from lume_participants where id=${participantId} and scope=${c.scope} for update`);
    const [current] = await tx.select().from(lumeFloorDailyMessages).where(and(
      eq(lumeFloorDailyMessages.scope, c.scope), eq(lumeFloorDailyMessages.participantId, participantId),
      eq(lumeFloorDailyMessages.messageDate, today),
    )).limit(1);
    if (current?.providerAttemptedAt) {
      reserved = current;
      return;
    }
    if (current) {
      shouldCallProvider = true;
      [reserved] = await tx.update(lumeFloorDailyMessages).set({
        providerAttemptedAt: new Date(), updatedAt: new Date(),
      }).where(and(eq(lumeFloorDailyMessages.scope, c.scope), eq(lumeFloorDailyMessages.id, current.id))).returning();
      return;
    }
    shouldCallProvider = true;
    [reserved] = await tx.insert(lumeFloorDailyMessages).values({
      id: id(), scope: c.scope, participantId, messageDate: today, message: fixedText,
      source: "fixed", usesCommitment: fallback.usesCommitment, providerAttemptedAt: new Date(),
    }).onConflictDoNothing().returning();
    if (!reserved) {
      [reserved] = await tx.select().from(lumeFloorDailyMessages).where(and(
        eq(lumeFloorDailyMessages.scope, c.scope), eq(lumeFloorDailyMessages.participantId, participantId),
        eq(lumeFloorDailyMessages.messageDate, today),
      )).limit(1);
    }
  });

  if (!reserved) throw new HttpError(503, "Não foi possível preparar a mensagem de hoje.");
  if (!shouldCallProvider || reserved.source === "ai") {
    res.json(V.PrepareParticipantFloorDailyMessageResponse.parse(await dailyMessageDto(c, participantId, today)));
    return;
  }
  const apiKey = c.demo ? null : getLuaApiKey();
  if (apiKey) {
    try {
      const candidate = await requestFriendMessage(apiKey, input);
      if (candidate) {
        let allowed = false;
        await db.transaction(async (tx) => {
          await tx.execute(sql`select id from lume_participants where id=${participantId} and scope=${c.scope} for update`);
          const weekMentionRows = await tx.select({ id: lumeFloorDailyMessages.id }).from(lumeFloorDailyMessages).where(and(
            eq(lumeFloorDailyMessages.scope, c.scope),
            eq(lumeFloorDailyMessages.participantId, participantId),
            eq(lumeFloorDailyMessages.usesCommitment, true),
            gte(lumeFloorDailyMessages.messageDate, weekStartInSaoPaulo(today)),
            lte(lumeFloorDailyMessages.messageDate, today),
          ));
          const current = await tx.select().from(lumeFloorDailyMessages).where(and(
            eq(lumeFloorDailyMessages.scope, c.scope), eq(lumeFloorDailyMessages.id, reserved!.id),
          )).limit(1);
          if (!current[0] || current[0].source === "ai") return;
          allowed = weekMentionRows.length - (current[0].usesCommitment ? 1 : 0) < 2;
          const accepted = candidate.usesCommitment && !allowed
            ? fixedFriendMessage({ ...input, commitmentAllowed: false })
            : candidate;
          await tx.update(lumeFloorDailyMessages).set({
            message: renderFriendMessage(accepted.message, input.firstName),
            source: accepted === candidate ? "ai" : "fixed",
            usesCommitment: accepted.usesCommitment,
            updatedAt: new Date(),
          }).where(and(eq(lumeFloorDailyMessages.scope, c.scope), eq(lumeFloorDailyMessages.id, reserved!.id)));
        });
      }
    } catch {
      // Keep the already-persisted fixed message; never expose provider payloads or user text in logs.
    }
  }
  res.json(V.PrepareParticipantFloorDailyMessageResponse.parse(await dailyMessageDto(c, participantId, today)));
});

router.post("/participants/:id/floor/daily-message/:messageId/response", async (req, res): Promise<void> => {
  const c = context(res);
  const { id: participantId, messageId } = V.RespondToParticipantFloorDailyMessageParams.parse(req.params);
  const data = V.RespondToParticipantFloorDailyMessageBody.parse(req.body);
  await requireSelfJourney(c, participantId);
  const today = businessDate();
  const now = new Date();
  let savedMessage: typeof lumeFloorDailyMessages.$inferSelect | undefined;
  await db.transaction(async (tx) => {
    await tx.execute(sql`select id from lume_participants where id=${participantId} and scope=${c.scope} for update`);
    const [current] = await tx.select().from(lumeFloorDailyMessages).where(and(
      eq(lumeFloorDailyMessages.scope, c.scope), eq(lumeFloorDailyMessages.participantId, participantId),
      eq(lumeFloorDailyMessages.messageDate, today), eq(lumeFloorDailyMessages.id, messageId),
    )).limit(1);
    if (!current) throw new HttpError(404, "Mensagem não encontrada.");
    if (current.response && current.response !== data.response) throw new HttpError(409, "Esta resposta já foi registrada.");
    if (current.response) {
      savedMessage = current;
      return;
    }
    if (data.response === "want_to_talk") {
      const [existing] = await tx.select().from(lumeFloorCheckins).where(and(
        eq(lumeFloorCheckins.scope, c.scope), eq(lumeFloorCheckins.participantId, participantId),
        eq(lumeFloorCheckins.checkinDate, today),
      )).limit(1);
      const checkin = existing
        ? (await tx.update(lumeFloorCheckins).set({
            state: "want_to_talk", version: sql`${lumeFloorCheckins.version} + 1`, updatedAt: now,
          }).where(and(eq(lumeFloorCheckins.scope, c.scope), eq(lumeFloorCheckins.id, existing.id))).returning())[0]
        : (await tx.insert(lumeFloorCheckins).values({
            id: id(), scope: c.scope, participantId, checkinDate: today, state: "want_to_talk",
            completedItems: [], completed: false, version: 1,
          }).returning())[0];
      if (!checkin) throw new HttpError(409, "Não foi possível salvar o check-in.");

      const [oldAlert] = await tx.select().from(lumeFloorCheckinAlerts).where(and(
        eq(lumeFloorCheckinAlerts.scope, c.scope), eq(lumeFloorCheckinAlerts.participantId, participantId),
        eq(lumeFloorCheckinAlerts.checkinDate, today),
      )).limit(1);
      const [alert] = oldAlert
        ? await tx.update(lumeFloorCheckinAlerts).set({ state: "want_to_talk" }).where(and(
            eq(lumeFloorCheckinAlerts.scope, c.scope), eq(lumeFloorCheckinAlerts.id, oldAlert.id),
          )).returning()
        : await tx.insert(lumeFloorCheckinAlerts).values({
            id: id(), scope: c.scope, participantId, checkinId: checkin.id, checkinDate: today, state: "want_to_talk",
          }).onConflictDoNothing().returning();
      if (alert) {
        const assignedMentors = await tx.select({ userId: lumeAssignments.userId }).from(lumeAssignments).where(and(
          eq(lumeAssignments.scope, c.scope), eq(lumeAssignments.participantId, participantId),
          eq(lumeAssignments.kind, "mentor"), isNull(lumeAssignments.revokedAt),
        ));
        if (assignedMentors.length) {
          await tx.insert(lumeNotifications).values(assignedMentors.map(({ userId }) => ({
            id: id(), scope: c.scope, participantId, recipientId: userId, kind: "floor_checkin",
            floorAlertId: alert.id, careIncidentId: null, eventId: null,
            whatsappStatus: c.demo ? "disabled_demo" : "configuration_pending",
          }))).onConflictDoNothing();
        }
      }
    }
    [savedMessage] = await tx.update(lumeFloorDailyMessages).set({
      response: data.response, respondedAt: now, updatedAt: now,
    }).where(and(eq(lumeFloorDailyMessages.scope, c.scope), eq(lumeFloorDailyMessages.id, current.id))).returning();
  });
  if (!savedMessage?.respondedAt) throw new HttpError(409, "Não foi possível registrar sua resposta.");
  const replyText = data.response === "want_to_talk" ? wantToTalkReply
    : data.response === "not_yet" ? notYetReply : doneReply;
  res.json(V.RespondToParticipantFloorDailyMessageResponse.parse({
    message: await dailyMessageDto(c, participantId, today),
    replyText,
    response: data.response,
    responseAt: savedMessage.respondedAt.toISOString(),
  }));
});

router.get("/participants/:id/floor/message-preference", async (req, res): Promise<void> => {
  const c = context(res);
  const { id: participantId } = V.GetParticipantFloorMessagePreferenceParams.parse(req.params);
  await requireSelfJourney(c, participantId);
  const today = businessDate();
  const preference = await preferenceFor(c, participantId, today);
  res.json(V.GetParticipantFloorMessagePreferenceResponse.parse({
    participantId, mode: preference.mode, pausedUntil: preference.pausedUntil,
  }));
});

router.put("/participants/:id/floor/message-preference", async (req, res): Promise<void> => {
  const c = context(res);
  const { id: participantId } = V.UpdateParticipantFloorMessagePreferenceParams.parse(req.params);
  const body = V.UpdateParticipantFloorMessagePreferenceBody.parse(req.body);
  await requireSelfJourney(c, participantId);
  res.json(V.UpdateParticipantFloorMessagePreferenceResponse.parse(await saveMessagePreference(c, participantId, body.mode)));
});

export default router;
