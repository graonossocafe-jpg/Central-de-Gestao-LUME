import { and, eq } from "drizzle-orm";
import { lumeEnrollments as enrollments, lumeMeetings as meetings } from "@workspace/db";
import { HttpError } from "./lume-context";
import type { Tx } from "./lume-data";

/** Caller holds participant row lock for both registration and completion paths. */
export async function requireIndividualCredit(tx: Tx, scope: string, participantId: string, enrollmentId: string | null) {
  if (!enrollmentId) throw new HttpError(400, "Selecione a matrícula da mentoria.");
  const [e] = await tx.select().from(enrollments).where(and(eq(enrollments.scope, scope), eq(enrollments.participantId, participantId), eq(enrollments.id, enrollmentId)));
  if (!e || e.sessionsTotal < 1) throw new HttpError(400, "Esta matrícula não inclui sessões individuais.");
  const completed = await tx.select({ id: meetings.id }).from(meetings).where(and(eq(meetings.scope, scope), eq(meetings.enrollmentId, e.id), eq(meetings.type, "individual"), eq(meetings.status, "completed")));
  if (completed.length >= e.sessionsTotal) throw new HttpError(409, "As sessões desta matrícula foram utilizadas. Nenhuma mentoria foi registrada.");
  return e;
}
