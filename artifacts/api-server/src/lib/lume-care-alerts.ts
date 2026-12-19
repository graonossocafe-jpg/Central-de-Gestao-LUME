import { clerkClient } from "@clerk/express";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db, lumeAssignments, lumeCareIncidents, lumeNotifications } from "@workspace/db";
import type { Context } from "./lume-context";
import { id } from "./lume-data";

async function activeCareOperations(c: Context): Promise<string[]> {
  if (c.demo) return [c.userId];
  const ids: string[] = [];
  let offset = 0;
  for (;;) {
    const page = await clerkClient.users.getUserList({ limit: 100, offset });
    ids.push(...page.data.filter((user) =>
      (user.publicMetadata.role === "admin" || user.publicMetadata.role === "operational") &&
      !user.banned && !user.locked
    ).map((user) => user.id));
    offset += page.data.length;
    if (!page.data.length || offset >= page.totalCount) break;
  }
  return [...new Set(ids)];
}

export function uniqueCareRecipients(...groups: readonly (readonly string[])[]): string[] {
  return [...new Set(groups.flat())];
}

export async function createCareUrgentIncident(c: Context, participantId: string, incidentDate: string) {
  let careOperations: string[] = [];
  try {
    careOperations = await activeCareOperations(c);
  } catch {
    // The assigned mentor list is still notified if the identity provider is temporarily unavailable.
  }

  return db.transaction(async (tx) => {
    await tx.execute(sql`select id from lume_participants where id=${participantId} and scope=${c.scope} for update`);
    const assigned = await tx.select({ userId: lumeAssignments.userId }).from(lumeAssignments).where(and(
      eq(lumeAssignments.scope, c.scope),
      eq(lumeAssignments.participantId, participantId),
      eq(lumeAssignments.kind, "mentor"),
      isNull(lumeAssignments.revokedAt),
    ));
    const [created] = await tx.insert(lumeCareIncidents).values({
      id: id(), scope: c.scope, participantId, incidentDate, kind: "care_urgent",
    }).onConflictDoNothing().returning();
    const incident = created ?? (await tx.select().from(lumeCareIncidents).where(and(
      eq(lumeCareIncidents.scope, c.scope),
      eq(lumeCareIncidents.participantId, participantId),
      eq(lumeCareIncidents.incidentDate, incidentDate),
    )).limit(1))[0];
    if (!incident) return null;

    const recipients = uniqueCareRecipients(careOperations, assigned.map(({ userId }) => userId));
    if (recipients.length) {
      await tx.insert(lumeNotifications).values(recipients.map((recipientId) => ({
        id: id(),
        scope: c.scope,
        participantId,
        recipientId,
        kind: "care_urgent",
        careIncidentId: incident.id,
        eventId: null,
        floorAlertId: null,
        whatsappStatus: c.demo ? "disabled_demo" : "configuration_pending",
      }))).onConflictDoNothing();
    }
    return { incident, recipientCount: recipients.length };
  });
}
