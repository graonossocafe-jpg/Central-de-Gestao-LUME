import { Router } from "express";
import { and, eq, desc, inArray, sql } from "drizzle-orm";
import { clerkClient } from "@clerk/express";
import { db, lumeParticipantAttention as attention, lumeAttentionEvents as events, lumeFloorCheckinAlerts as floorAlerts, lumeNotifications as notifications } from "@workspace/db";
import * as V from "@workspace/api-zod";
import { context, requireRole, canSeePerson, HttpError, type Context } from "../lib/lume-context";
import { id, mustPerson } from "../lib/lume-data";
import { canMentor } from "../lib/lume-followup";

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
router.get("/notifications", async (_req, res): Promise<void> => {
  const c = context(res); requireRole(c, "admin", "mentor");
  const rows = await db.select().from(notifications).where(and(eq(notifications.scope, c.scope), eq(notifications.recipientId, c.userId))).orderBy(desc(notifications.createdAt)).limit(100);
  const floorAlertIds = rows.flatMap((row) => row.floorAlertId ? [row.floorAlertId] : []);
  const alerts = floorAlertIds.length ? await db.select().from(floorAlerts).where(and(
    eq(floorAlerts.scope, c.scope), inArray(floorAlerts.id, floorAlertIds),
  )) : [];
  const visible = rows.filter((row) => row.kind !== "floor_checkin" || canSeePerson(c, row.participantId));
  res.json(V.ListLumeNotificationsResponse.parse(visible.map(row => {
    const alert = alerts.find((item) => item.id === row.floorAlertId);
    const title = row.kind === "floor_checkin"
      ? alert?.state === "want_to_talk" ? "Uma pessoa quer conversar" : "Uma pessoa está passando por um dia difícil"
      : "Um iluminado precisa de atenção";
    return {
      id: row.id, title, kind: row.kind, createdAt: row.createdAt.toISOString(), readAt: row.readAt?.toISOString() ?? null,
      // No names, private notes, test results or links for people outside current access.
      participantId: canSeePerson(c, row.participantId) ? row.participantId : null, whatsappStatus: row.whatsappStatus,
    };
  })));
});
router.post("/notifications/:id/read", async (req, res): Promise<void> => {
  const c = context(res); requireRole(c, "admin", "mentor");
  const { id: key } = V.ReadLumeNotificationParams.parse(req.params);
  const [row] = await db.update(notifications).set({ readAt: sql`coalesce(${notifications.readAt}, now())` })
    .where(and(eq(notifications.scope, c.scope), eq(notifications.recipientId, c.userId), eq(notifications.id, key))).returning();
  if (!row) throw new HttpError(404, "Notificação não encontrada.");
  res.json(V.ReadLumeNotificationResponse.parse({ ok: true }));
});
export default router;
