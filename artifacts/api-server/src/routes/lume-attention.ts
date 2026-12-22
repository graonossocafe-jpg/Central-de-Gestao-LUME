import { Router } from "express";
import { and, eq, desc, inArray, lte, sql } from "drizzle-orm";
import { clerkClient } from "@clerk/express";
import { db, lumeParticipantAttention as attention, lumeAttentionEvents as events, lumeFloorCheckinAlerts as floorAlerts, lumeCareIncidents as careIncidents, lumeNotifications as notifications, lumePersonalReminders } from "@workspace/db";
import * as V from "@workspace/api-zod";
import { context, requireRole, canSeePerson, HttpError, type Context } from "../lib/lume-context";
import { id, mustPerson } from "../lib/lume-data";
import { canMentor } from "../lib/lume-followup";
import { economyPausedSince } from "../lib/ai";
import { canChooseLuaVariant } from "../lib/lua-variants";
import { pendingMentoria } from "../lib/lume-mentoria";

const router = Router();
async function activeMentors(c: Context) {
  if (c.demo) return [c.userId]; // Sandbox never consults the real directory or sends externally.
  const ids: string[] = [];
  let offset = 0;
  for (;;) {
    const page = await clerkClient.users.getUserList({ limit: 100, offset });
    ids.push(...page.data.filter(u => u.publicMetadata.role === "mentor" && !u.banned && !u.locked).map(u => u.id));
    offset += page.data.length;
    if (!page.data.length || offset >= page.totalCount) break;
  }
  return [...new Set(ids)];
}
async function attentionDto(c: Context, participantId: string) {
  const [row] = await db.select().from(attention).where(and(eq(attention.scope, c.scope), eq(attention.participantId, participantId)));
  return { needsAttention: row?.needsAttention ?? false, version: row?.version ?? 0,
    canManage: canMentor(c), whatsappStatus: c.demo ? "disabled_demo" : "configuration_pending" };
}
router.get("/participants/:id/attention", async (req, res): Promise<void> => {
  const c = context(res); const { id: key } = V.GetParticipantAttentionParams.parse(req.params);
  await mustPerson(c, key);
  res.json(V.GetParticipantAttentionResponse.parse(await attentionDto(c, key)));
});
router.put("/participants/:id/attention", async (req, res): Promise<void> => {
  const c = context(res); requireRole(c, "admin", "mentor");
  const { id: key } = V.SetParticipantAttentionParams.parse(req.params);
  const data = V.SetParticipantAttentionBody.parse(req.body);
  await mustPerson(c, key);
  const recipients = data.needsAttention ? await activeMentors(c) : [];
  await db.transaction(async tx => {
    await tx.execute(sql`select id from lume_participants where id=${key} and scope=${c.scope} for update`);
    const [replay] = await tx.select().from(events).where(and(eq(events.scope, c.scope), eq(events.authorId, c.userId), eq(events.requestId, data.requestId)));
    if (replay) {
      if (replay.participantId !== key || replay.needsAttention !== data.needsAttention) throw new HttpError(409, "Identificador já utilizado em outra alteração.");
      return;
    }
    const [before] = await tx.select().from(attention).where(and(eq(attention.scope, c.scope), eq(attention.participantId, key)));
    const changed = (before?.needsAttention ?? false) !== data.needsAttention;
    // A same-state retry is harmless even if another window already made that transition.
    if (changed && (before?.version ?? 0) !== data.version) throw new HttpError(409, "A vela mudou em outra janela. Revise o estado atual.");
    const eventId = id();
    await tx.insert(events).values({ id: eventId, scope: c.scope, participantId: key, authorId: c.userId,
      requestId: data.requestId, needsAttention: data.needsAttention, changed });
    if (!changed) return;
    await tx.insert(attention).values({ participantId: key, scope: c.scope, needsAttention: data.needsAttention, version: 1 })
      .onConflictDoUpdate({ target: attention.participantId, set: { needsAttention: data.needsAttention, version: sql`${attention.version} + 1`, updatedAt: new Date() } });
    if (data.needsAttention && recipients.length) await tx.insert(notifications).values(recipients.map(recipientId => ({
      id: id(), scope: c.scope, eventId, participantId: key, recipientId,
      // Persistent pending records; user declined the official integration. Never claim delivery.
      whatsappStatus: c.demo ? "disabled_demo" : "configuration_pending",
    })));
  });
  res.json(V.SetParticipantAttentionResponse.parse(await attentionDto(c, key)));
});
const MENTORIA_NOTICE_ID = "mentoria-pendente";
const ECONOMY_NOTICE_ID = "economia-desligada";
router.get("/notifications", async (_req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, "admin", "mentor", "operational", "participant");
  const staff = c.role === "admin" || c.role === "mentor" || c.role === "operational";
  const rows = staff ? await db.select({ notification: notifications, incident: careIncidents })
    .from(notifications)
    .leftJoin(careIncidents, eq(notifications.careIncidentId, careIncidents.id))
    .where(and(eq(notifications.scope, c.scope), eq(notifications.recipientId, c.userId)))
    .orderBy(desc(sql`case when ${notifications.kind} = 'care_urgent' and ${careIncidents.claimedAt} is null then 1 else 0 end`), desc(notifications.createdAt))
    .limit(100) : [];
  const notificationsRows = rows.map(({ notification }) => notification);
  const floorAlertIds = notificationsRows.flatMap((row) => row.floorAlertId ? [row.floorAlertId] : []);
  const alerts = floorAlertIds.length ? await db.select().from(floorAlerts).where(and(
    eq(floorAlerts.scope, c.scope), inArray(floorAlerts.id, floorAlertIds),
  )) : [];
  const visibleRows = rows.filter(({ notification }) =>
    notification.kind === "attention" || canSeePerson(c, notification.participantId),
  );
  const output = visibleRows.map(({ notification: row, incident }) => {
    const canSee = canSeePerson(c, row.participantId);
    const alert = alerts.find((item) => item.id === row.floorAlertId);
    const title = row.kind === "floor_checkin"
      ? alert?.state === "want_to_talk" ? "Uma pessoa quer conversar" : "Uma pessoa está passando por um dia difícil"
      : row.kind === "care_urgent" ? "A equipe foi chamada para apoiar uma pessoa"
      : "Um iluminado precisa de atenção";
    return {
      id: row.id, title, kind: row.kind, createdAt: row.createdAt.toISOString(), readAt: row.readAt?.toISOString() ?? null,
      // No names, private notes, test results or links for people outside current access.
      participantId: canSee ? row.participantId : null, whatsappStatus: row.whatsappStatus,
      careStatus: row.kind === "care_urgent" && canSee ? incident?.claimedAt ? "claimed" : "open" : null,
      claimedByName: row.kind === "care_urgent" && canSee ? incident?.claimedByName ?? null : null,
      claimedAt: row.kind === "care_urgent" && canSee ? incident?.claimedAt?.toISOString() ?? null : null,
    };
  });
  const personalReminders = await db.select().from(lumePersonalReminders).where(and(
    eq(lumePersonalReminders.scope, c.scope),
    eq(lumePersonalReminders.userId, c.userId),
    lte(lumePersonalReminders.remindAt, new Date()),
  )).orderBy(desc(lumePersonalReminders.remindAt)).limit(30);
  output.push(...personalReminders.map((row) => ({
    id: `lua-reminder:${row.id}`,
    title: row.title,
    kind: "reminder" as const,
    createdAt: row.remindAt.toISOString(),
    readAt: row.readAt?.toISOString() ?? null,
    participantId: null,
    whatsappStatus: "configuration_pending" as const,
    careStatus: null,
    claimedByName: null,
    claimedAt: null,
  })));
  if ((c.role === "admin" || c.role === "mentor") && !c.demo) {
    // Computed from what is still waiting: it leaves the bell by itself when the mentor decides.
    const waiting = await pendingMentoria(c.scope, c.userId);
    if (waiting.since) output.unshift({
      id: MENTORIA_NOTICE_ID,
      title: waiting.ready || waiting.failed ? "Mentorias para revisar" : "Mentoria: falta dizer quem estava",
      kind: "mentoria" as const,
      createdAt: waiting.since.toISOString(),
      readAt: null,
      participantId: null,
      whatsappStatus: "configuration_pending" as const,
      careStatus: null,
      claimedByName: null,
      claimedAt: null,
    });
  }
  if (canChooseLuaVariant(c)) {
    // Leaves the bell by itself when the owner turns it back on, or off for good.
    const since = await economyPausedSince(c.scope).catch(() => null);
    if (since) output.unshift({
      id: ECONOMY_NOTICE_ID,
      title: "A economia da Lua foi desligada",
      kind: "economia" as const,
      createdAt: since.toISOString(),
      readAt: null,
      participantId: null,
      whatsappStatus: "configuration_pending" as const,
      careStatus: null,
      claimedByName: null,
      claimedAt: null,
    });
  }
  output.sort((a, b) => Number(b.kind === "care_urgent" && b.careStatus === "open") - Number(a.kind === "care_urgent" && a.careStatus === "open"));
  res.json(V.ListLumeNotificationsResponse.parse(output));
});
router.post("/notifications/:id/read", async (req, res): Promise<void> => {
  const c = context(res); requireRole(c, "admin", "mentor", "operational", "participant");
  const { id: key } = V.ReadLumeNotificationParams.parse(req.params);
  if (key === MENTORIA_NOTICE_ID || key === ECONOMY_NOTICE_ID) {
    res.json(V.ReadLumeNotificationResponse.parse({ ok: true }));
    return;
  }
  if (key.startsWith("lua-reminder:")) {
    const reminderId = key.slice("lua-reminder:".length);
    const [reminder] = await db.update(lumePersonalReminders).set({ readAt: sql`coalesce(${lumePersonalReminders.readAt}, now())` })
      .where(and(
        eq(lumePersonalReminders.scope, c.scope),
        eq(lumePersonalReminders.userId, c.userId),
        eq(lumePersonalReminders.id, reminderId),
      )).returning();
    if (!reminder) throw new HttpError(404, "Notificação não encontrada.");
    res.json(V.ReadLumeNotificationResponse.parse({ ok: true }));
    return;
  }
  const [row] = await db.update(notifications).set({ readAt: sql`coalesce(${notifications.readAt}, now())` })
    .where(and(eq(notifications.scope, c.scope), eq(notifications.recipientId, c.userId), eq(notifications.id, key))).returning();
  if (!row) throw new HttpError(404, "Notificação não encontrada.");
  res.json(V.ReadLumeNotificationResponse.parse({ ok: true }));
});

router.post("/notifications/:id/claim", async (req, res): Promise<void> => {
  const c = context(res); requireRole(c, "admin", "mentor", "operational");
  const { id: key } = V.ClaimLumeCareIncidentParams.parse(req.params);
  const [notification] = await db.select().from(notifications).where(and(
    eq(notifications.scope, c.scope), eq(notifications.recipientId, c.userId), eq(notifications.id, key),
    eq(notifications.kind, "care_urgent"),
  )).limit(1);
  if (!notification?.careIncidentId || !canSeePerson(c, notification.participantId)) {
    throw new HttpError(404, "Alerta urgente não encontrado ou sem acesso.");
  }
  let claimed: typeof careIncidents.$inferSelect | undefined;
  await db.transaction(async (tx) => {
    await tx.execute(sql`select id from lume_care_incidents where id=${notification.careIncidentId} and scope=${c.scope} for update`);
    const [current] = await tx.select().from(careIncidents).where(and(
      eq(careIncidents.scope, c.scope), eq(careIncidents.id, notification.careIncidentId!),
      eq(careIncidents.participantId, notification.participantId),
    )).limit(1);
    if (!current) throw new HttpError(404, "Alerta urgente não encontrado.");
    if (current.claimedBy && current.claimedBy !== c.userId) {
      throw new HttpError(409, "Outra pessoa da equipe já assumiu este alerta.");
    }
    if (!current.claimedBy) {
      [claimed] = await tx.update(careIncidents).set({
        claimedBy: c.userId, claimedByName: c.name, claimedAt: new Date(),
      }).where(and(eq(careIncidents.scope, c.scope), eq(careIncidents.id, current.id), sql`${careIncidents.claimedBy} is null`)).returning();
    } else claimed = current;
  });
  if (!claimed?.claimedAt || !claimed.claimedByName) throw new HttpError(409, "Não foi possível assumir este alerta.");
  res.json(V.ClaimLumeCareIncidentResponse.parse({
    ok: true, status: "claimed", claimedByName: claimed.claimedByName, claimedAt: claimed.claimedAt.toISOString(),
  }));
});
export default router;
