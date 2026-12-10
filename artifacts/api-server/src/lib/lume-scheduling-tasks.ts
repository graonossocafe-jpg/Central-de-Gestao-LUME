import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, lumeEnrollments as enrollments, lumeMeetings as meetings, lumeParticipants as people, lumeTasks as tasks } from "@workspace/db";
import type { Context } from "./lume-context";
import { audit, id, type Tx } from "./lume-data";
import { businessDate } from "./lume-catalog";
import { resolveTaskPlacement } from "../routes/lume-boards";

const triggerPrefix = (participantId: string) => `circle-session:${participantId}:`;
const triggerFor = (participantId: string, enrollmentId: string, sessionNumber: number) =>
  `${triggerPrefix(participantId)}${enrollmentId}:${sessionNumber}`;
const taskListBackfillTtlMs = 5 * 60_000;
const taskListBackfills = new Map<string, { completedAt: number; pending?: Promise<void> }>();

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
      for (const task of generated.filter(task => !task.archived && !(task.completed ?? task.status === "done"))) {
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
      for (const task of generated.filter(task => !task.archived && !(task.completed ?? task.status === "done"))) {
        await tx.update(tasks).set({ completed: true, version: sql`${tasks.version} + 1` })
          .where(and(eq(tasks.scope, c.scope), eq(tasks.id, task.id), eq(tasks.version, task.version)));
        await audit(tx, c, { title: "Agendamento feito", kind: "task", description: task.title, participantId: person.id, visibility: task.visibility });
      }
      continue;
    }

    // Close reminders for completed credits without moving their board column.
    // Keep only one active reminder per person; stale future-cycle cards archive.
    for (const task of generated.filter(task => task.id !== current?.id && !task.archived && !(task.completed ?? task.status === "done"))) {
      const taskCycle = Number(task.triggerKey?.split(":").at(-1));
      const creditWasCompleted = completed > 0 && Number.isFinite(taskCycle) && taskCycle > 0 && taskCycle <= completed;
      await tx.update(tasks).set(creditWasCompleted
        ? { completed: true, version: sql`${tasks.version} + 1` }
        : { archived: true, version: sql`${tasks.version} + 1` })
        .where(and(eq(tasks.scope, c.scope), eq(tasks.id, task.id), eq(tasks.version, task.version)));
    }
    if (completed >= active.sessionsTotal) {
      if (current && !current.archived && !(current.completed ?? current.status === "done")) {
        await tx.update(tasks).set({ completed: true, version: sql`${tasks.version} + 1` })
          .where(and(eq(tasks.scope, c.scope), eq(tasks.id, current.id), eq(tasks.version, current.version)));
      }
      continue;
    }

    if (current) {
      if ((current.completed ?? current.status === "done") || current.archived) {
        await tx.update(tasks).set({ completed: false, archived: false, version: sql`${tasks.version} + 1` })
          .where(and(eq(tasks.scope, c.scope), eq(tasks.id, current.id), eq(tasks.version, current.version)));
      }
      continue;
    }

    const placement = await resolveTaskPlacement(c, null, null, "later", tx);
    const [lastTask] = await tx.select({ position: sql<number>`coalesce(max(${tasks.position}), -1)::int` }).from(tasks)
      .where(and(
        eq(tasks.scope, c.scope),
        eq(tasks.boardId, placement.boardId),
        placement.sectionId ? eq(tasks.sectionId, placement.sectionId) : isNull(tasks.sectionId),
        eq(tasks.archived, false),
      ));
    const [created] = await tx.insert(tasks).values({
      id: id(), scope: c.scope, ownerId: c.userId, participantId: person.id,
      boardId: placement.boardId, sectionId: placement.sectionId, status: placement.status,
      position: lastTask.position + 1,
      title: `Agendar próximo encontro individual · ${person.name}`,
      description: `Agende a sessão ${completed + 1} de ${active.sessionsTotal} do Círculo dos Iluminados.`,
      priority: "medium", assignee: c.name, area: "Operação das mentorias", visibility: "team",
      origin: "enrollment", triggerKey: key, completed: false,
    }).onConflictDoNothing().returning({ id: tasks.id });
    if (created) {
      await audit(tx, c, { title: "Agendamento individual pendente", kind: "task", description: `Sessão ${completed + 1} de ${active.sessionsTotal} · Círculo dos Iluminados`, participantId: person.id, visibility: "team" });
    }
  }
}

/**
 * The task list is polled by clients. Keep the legacy safety backfill available,
 * but coalesce concurrent reads and avoid rerunning its participant-wide scan
 * on every poll. Enrollment and meeting mutations still call the synchronous
 * function directly, so their reminders remain current.
 */
export async function syncCircleSessionSchedulingTasksFromTaskList(c: Context, participantId?: string): Promise<void> {
  if (c.demo || !["admin", "mentor"].includes(c.role)) return;
  const key = `${c.scope}:${participantId ?? "*"}`;
  const now = Date.now();
  const current = taskListBackfills.get(key);
  if (current?.pending) return current.pending;
  if (current && now - current.completedAt < taskListBackfillTtlMs) return;

  const pending = db.transaction((tx) => syncCircleSessionSchedulingTasks(tx, c, participantId));
  taskListBackfills.set(key, { completedAt: current?.completedAt ?? 0, pending });
  try {
    await pending;
    taskListBackfills.set(key, { completedAt: Date.now() });
  } catch (error) {
    taskListBackfills.delete(key);
    throw error;
  } finally {
    if (taskListBackfills.size > 500) {
      const cutoff = Date.now() - taskListBackfillTtlMs * 2;
      for (const [entryKey, entry] of taskListBackfills) {
        if (!entry.pending && entry.completedAt < cutoff) taskListBackfills.delete(entryKey);
      }
      while (taskListBackfills.size > 500) {
        const oldest = [...taskListBackfills].find(([, entry]) => !entry.pending);
        if (!oldest) break;
        taskListBackfills.delete(oldest[0]);
      }
    }
  }
}
