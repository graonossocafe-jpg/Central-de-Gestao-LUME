import { and, eq, sql } from "drizzle-orm";
import { db, lumeEnrollments } from "@workspace/db";
import { businessDate } from "./lume-catalog";
import { HttpError, type Context } from "./lume-context";

export const canManageFloor = (c: Context, participantId: string) =>
  c.role === "admin" || c.role === "operational" || (c.role === "mentor" && c.assignedIds.includes(participantId));

export async function requireCurrentJourney(c: Context, participantId: string) {
  const day = businessDate();
  const [enrollment] = await db.select({ id: lumeEnrollments.id }).from(lumeEnrollments).where(and(
    eq(lumeEnrollments.scope, c.scope),
    eq(lumeEnrollments.participantId, participantId),
    eq(lumeEnrollments.productId, "jornada"),
    sql`${lumeEnrollments.ecosystemStart} <= ${day}`,
    sql`${lumeEnrollments.ecosystemEnd} >= ${day}`,
  )).limit(1);
  if (!enrollment) throw new HttpError(403, "Este ciclo está disponível para participantes com matrícula vigente na Jornada de Ascensão.");
}
