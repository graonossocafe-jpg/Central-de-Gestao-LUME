import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db, lumeEnrollments as enrollments, lumeMeetings as meetings, lumeParticipants as people, lumeTasks as tasks } from "@workspace/db";
import type { Context } from "./lume-context";
import { audit, id, type Tx } from "./lume-data";
import { businessDate } from "./lume-catalog";
import { resolveTaskPlacement } from "../routes/lume-boards";

const triggerPrefix = (participantId: string) => `circle-session:${participantId}:`;
const triggerFor = (participantId: string, enrollmentId: string, sessionNumber: number) =>
  `${triggerPrefix(participantId)}${enrollmentId}:${sessionNumber}`;

/** Keeps one owned, team-visible scheduling reminder at a time per eligible
 * Círculo participant. It lives in the default board's "later"/"Depois" lane.
 * Booking closes it; cancellation reopens the same reminder; completing a
 * session creates the next cycle only while contracted credits remain.
 *
 * Call inside the same transaction as enrollment/meeting changes, or during
 * the admin/mentor task-list read as a safe, duplicate-resistant backfill.
 */
export async function syncCircleSessionSchedulingTasks(tx: Tx, c: Context, participantId?: string): Promise<void> {
  if (c.demo || !["admin", "mentor"].includes(c.role)) return;
  if (participantId && c.role === "mentor" && !c.assignedIds.includes(participantId)) return;
  const eligiblePeople = participantId
    ? await tx.select({ id: people.id, name: people.name }).from(people)
      .where(and(eq(people.scope, c.scope), eq(people.id, participantId)))
    : c.role === "mentor"
      ? c.assignedIds.length
        ? await tx.select({ id: people.id, name: people.name }).from(people)
          .where(and(eq(people.scope, c.scope), inArray(people.id, c.assignedIds)))
        : []
      : await tx.select({ id: people.id, name: people.name }).from(people).where(eq(people.scope, c.scope)).orderBy(asc(people.name));

  const today = businessDate();
  for (const person of eligiblePeople) {
    // Serialize a backfill GET against enrollment and appointment writers.
    await tx.execute(sql`select id from lume_participants where id=${person.id} and scope=${c.scope} for update`);
    const personEnrollments = await tx.select().from(enrollments)
      .where(and(eq(enrollments.scope, c.scope), eq(enrollments.participantId, person.id)))
      .orderBy(asc(enrollments.ecosystemStart), asc(enrollments.createdAt));
    const active = personEnrollments.filter(e =>
      e.productId === "circulo" && e.sessionsTotal > 0 &&
      e.ecosystemStart <= today && e.ecosystemEnd >= today &&
      Boolean(e.programStart && e.programEnd && e.programStart <= today && e.programEnd >= today),
    ).at(-1);
    const prefix = triggerPrefix(person.id);
    const generated = await tx.select().from(tasks)
      .where(and(eq(tasks.scope, c.scope), eq(tasks.participantId, person.id), eq(tasks.origin, "enrollment"), sql`${tasks.triggerKey} like ${`${prefix}%`}`));

    if (!active) {
      for (const task of generated.filter(task => !task.archived && task.status !== "done")) {
        await tx.update(tasks).set({ archived: true, version: sql`${tasks.version} + 1` })
          .where(and(eq(tasks.scope, c.scope), eq(tasks.id, task.id), eq(tasks.version, task.version)));
      }
      continue;
    }

    const enrollmentMeetings = await tx.select().from(meetings)
      .where(and(eq(meetings.scope, c.scope), eq(meetings.participantId, person.id), eq(meetings.enrollmentId, active.id)));
    const completed = enrollmentMeetings.filter(m => m.type === "individual" && m.status === "completed").length;
    const hasFutureIndividualAppointment = await tx.select({ id: meetings.id }).from(meetings)
      .where(and(eq(meetings.scope, c.scope), eq(meetings.participantId, person.id), eq(meetings.type, "individual"),
        inArray(meetings.status, ["scheduled", "rescheduled"]), sql`${meetings.startsAt} >= now()`))
      .limit(1);
    const key = triggerFor(person.id, active.id, completed + 1);
    const current = generated.find(task => task.triggerKey === key);

    if (hasFutureIndividualAppointment.length) {
      for (const task of generated.filter(task => !task.archived && task.status !== "done")) {
        const placement = await resolveTaskPlacement(c, task.boardId, null, "done", tx);
        await tx.update(tasks).set({ status: placement.status, sectionId: placement.sectionId, version: sql`${tasks.version} + 1` })
          .where(and(eq(tasks.scope, c.scope), eq(tasks.id, task.id), eq(tasks.version, task.version)));
        await audit(tx, c, { title: "Agendamento feito", kind: "task", description: task.title, participantId: person.id, visibility: task.visibility });
      }
      continue;
    }

    // Keep only one active reminder per person. Older credit-cycle reminders
    // are closed once the next cycle is the one that needs scheduling.
    for (const task of generated.filter(task => task.id !== current?.id && !task.archived && task.status !== "done")) {
      await tx.update(tasks).set({ archived: true, version: sql`${tasks.version} + 1` })
        .where(and(eq(tasks.scope, c.scope), eq(tasks.id, task.id), eq(tasks.version, task.version)));
    }
    if (completed >= active.sessionsTotal) {
      if (current && !current.archived && current.status !== "done") {
        const placement = await resolveTaskPlacement(c, current.boardId, null, "done", tx);
        const [lastTask] = placement.sectionId && placement.sectionId !== current.sectionId
          ? await tx.select({ position: sql<number>`coalesce(max(${tasks.position}), -1)::int` }).from(tasks)
            .where(and(eq(tasks.scope, c.scope), eq(tasks.sectionId, placement.sectionId), eq(tasks.archived, false)))
          : [{ position: current.position }];
        await tx.update(tasks).set({ status: placement.status, sectionId: placement.sectionId, position: lastTask.position + (placement.sectionId === current.sectionId ? 0 : 1), version: sql`${tasks.version} + 1` })
          .where(and(eq(tasks.scope, c.scope), eq(tasks.id, current.id), eq(tasks.version, current.version)));
      }
      continue;
    }

    if (current) {
      if (current.status !== "later" || current.archived) {
        const placement = await resolveTaskPlacement(c, current.boardId, null, "later", tx);
        const [lastTask] = placement.sectionId && placement.sectionId !== current.sectionId
          ? await tx.select({ position: sql<number>`coalesce(max(${tasks.position}), -1)::int` }).from(tasks)
            .where(and(eq(tasks.scope, c.scope), eq(tasks.sectionId, placement.sectionId), eq(tasks.archived, false)))
          : [{ position: current.position }];
        await tx.update(tasks).set({ status: placement.status, sectionId: placement.sectionId, position: lastTask.position + (placement.sectionId === current.sectionId ? 0 : 1), archived: false, version: sql`${tasks.version} + 1` })
          .where(and(eq(tasks.scope, c.scope), eq(tasks.id, current.id), eq(tasks.version, current.version)));
      }
      continue;
    }

    const placement = await resolveTaskPlacement(c, null, null, "later", tx);
    const [lastTask] = await tx.select({ position: sql<number>`coalesce(max(${tasks.position}), -1)::int` }).from(tasks)
      .where(and(eq(tasks.scope, c.scope), eq(tasks.sectionId, placement.sectionId), eq(tasks.archived, false)));
    const [created] = await tx.insert(tasks).values({
      id: id(), scope: c.scope, ownerId: c.userId, participantId: person.id,
      boardId: placement.boardId, sectionId: placement.sectionId, status: placement.status,
      position: lastTask.position + 1,
      title: `Agendar próximo encontro individual · ${person.name}`,
      description: `Agende a sessão ${completed + 1} de ${active.sessionsTotal} do Círculo dos Iluminados.`,
      priority: "medium", assignee: c.name, area: "Operação das mentorias", visibility: "team",
      origin: "enrollment", triggerKey: key,
    }).onConflictDoNothing().returning({ id: tasks.id });
    if (created) {
      await audit(tx, c, { title: "Agendamento individual pendente", kind: "task", description: `Sessão ${completed + 1} de ${active.sessionsTotal} · Círculo dos Iluminados`, participantId: person.id, visibility: "team" });
    }
  }
}
