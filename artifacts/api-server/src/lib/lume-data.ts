import { randomUUID } from "node:crypto";
import { and, eq, inArray, isNull, or, desc, asc, sql, type SQL } from "drizzle-orm";
import {
  db,
  lumeBoardRooms as rooms,
  lumeBoards as boards,
  lumeParticipants as people,
  lumeEnrollments as enrollments,
  lumeTasks as tasks,
  lumeTaskDeliveries as taskDeliveries,
  lumeMeetings as meetings,
  lumeActivity as activity,
  lumeContacts as contacts,
  lumeProducts as products,
  lumeParticipantAttention as attention,
  lumeTaskAssignees as taskAssignees,
  lumeTaskLabels as taskLabels,
  lumeBoardLabels as boardLabels,
  lumeUsers as users,
  lumeGoogleCalendarEvents as googleEvents,
} from "@workspace/db";
import { type Context, HttpError } from "./lume-context";
import { catalog, businessDate } from "./lume-catalog";
import { canCollaborateOnBoard, canViewBoard } from "./lume-board-access";
import { eligibleJourneyEnrollment, welcomeMeetingStatus } from "./lume-welcome-benefit";

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type Person = typeof people.$inferSelect;
export type TaskRow = typeof tasks.$inferSelect;
export const id = () => randomUUID();
export const scoped = (c: Context, table: { scope: typeof people.scope }) => eq(table.scope, c.scope);
export async function lockTaskSections(tx: Tx, scope: string, sectionIds: Array<string | null | undefined>) {
  for (const sectionId of [...new Set(sectionIds.filter((value): value is string => Boolean(value)))].sort()) {
    await tx.execute(sql`select id from lume_board_sections where scope=${scope} and id=${sectionId} for update`);
  }
}
export function personFilter(c: Context): SQL {
  const base = eq(people.scope, c.scope);
  if (c.role === "admin" || c.role === "operational") return base;
  if (c.role === "participant") return and(base, c.participantId ? eq(people.id, c.participantId) : sql`false`)!;
  if (c.role === "mentor" && c.assignedIds.length) return and(base, inArray(people.id, c.assignedIds))!;
  return sql`false`;
}
export function visiblePersonIds(c: Context, query: typeof db | Tx = db): Promise<string[]> {
  return query.select({ id: people.id }).from(people).where(personFilter(c)).then((rows) => rows.map((r) => r.id));
}
function sharedFilter(c: Context, ids: string[], table: typeof tasks | typeof activity) {
  const own = eq(table.ownerId, c.userId);
  const shared = ids.length ? and(eq(table.visibility, "shared"), inArray(table.participantId, ids)) : sql`false`;
  const team = c.role === "admin" || c.role === "operational" ? eq(table.visibility, "team") : and(eq(table.visibility, "team"), own);
  if (c.role === "professional") return sql`false`;
  return and(eq(table.scope, c.scope), or(and(eq(table.visibility, "private"), own), shared, c.role !== "participant" ? team : sql`false`));
}
export async function mustPerson(c: Context, personId: string, tx: typeof db | Tx = db) {
  const [row] = await tx.select().from(people).where(and(personFilter(c), eq(people.id, personId)));
  if (!row) throw new HttpError(404, "Cadastro não encontrado ou sem acesso.");
  return row;
}
export async function catalogFor(c: Context) {
  const rows = await db.select().from(products).where(eq(products.scope, c.scope));
  return catalog.map((p) => {
    const record = rows.find((r) => r.productKey === p.id);
    return { ...p, description: record?.description ?? p.description, version: record?.version ?? 1 };
  });
}
export async function personDtos(c: Context, rows?: Person[]) {
  const selected = rows ?? await db.select().from(people).where(personFilter(c)).orderBy(asc(people.name));
  if (!selected.length) return [];
  const ids = selected.map((p) => p.id);
  const [es, ms, cs, candles] = await Promise.all([
    db.select().from(enrollments).where(and(eq(enrollments.scope, c.scope), inArray(enrollments.participantId, ids))).orderBy(desc(enrollments.createdAt)),
    db.select().from(meetings).where(and(eq(meetings.scope, c.scope), inArray(meetings.participantId, ids))),
    db.select().from(contacts).where(and(eq(contacts.scope, c.scope), inArray(contacts.participantId, ids))).orderBy(desc(contacts.createdAt)),
    db.select().from(attention).where(and(eq(attention.scope, c.scope), inArray(attention.participantId, ids))),
  ]);
  const day = businessDate();
  return selected.map((p) => {
    const e = es.find((e) => e.participantId === p.id && e.ecosystemStart <= day && e.ecosystemEnd >= day);
    const future = es.filter(e => e.participantId === p.id && e.ecosystemStart > day).sort((a, b) => a.ecosystemStart.localeCompare(b.ecosystemStart))[0];
    // Showing contracted credits is not the same as activating a future entitlement.
    const sessionEnrollment = e ?? future ?? es.find(e => e.participantId === p.id);
    const lastContact = cs.find((r) => r.participantId === p.id && (r.type === "completed_call" || r.type === "message"));
    const personEnrollments = es.filter((row) => row.participantId === p.id);
    const welcomeEnrollment = eligibleJourneyEnrollment(personEnrollments, day);
    const personMeetings = ms.filter((row) => row.participantId === p.id);
    const welcomeStatus = welcomeMeetingStatus(p.membershipTenure, welcomeEnrollment, personMeetings);
    const { scope, ownerId, membershipTenure, ...rest } = p;
    return {
      ...rest,
      // An operational collaborator doesn't automatically gain mentoring context.
      ...(c.role === "operational" ? { goal: "", pointA: "", pointB: "" } : {}),
      createdAt: p.createdAt.toISOString(),
      status: e ? "active" : future || p.status === "pending" ? "pending" : "ended",
      initials: p.name.trim().split(/\s+/).slice(0, 2).map((s) => s[0]).join("").toUpperCase(),
      confirmedProductId: e?.productId ?? null,
      ecosystemStart: e?.ecosystemStart ?? null, ecosystemEnd: e?.ecosystemEnd ?? null,
      sessionsTotal: sessionEnrollment?.sessionsTotal ?? 0,
      sessionsDone: sessionEnrollment ? personMeetings.filter((m) => m.enrollmentId === sessionEnrollment.id && m.type === "individual" && m.status === "completed").length : 0,
      sessionEnrollmentId: sessionEnrollment?.id ?? null,
      sessionEnrollmentProductId: sessionEnrollment?.productId ?? null,
      sessionEnrollmentStatus: e ? "current" : future ? "future" : sessionEnrollment ? "historical" : "none",
      membershipTenure: c.role === "participant" ? membershipTenure ?? null : null,
      welcomeMeetingStatus: welcomeStatus,
      welcomeMeetingEnrollmentId: welcomeEnrollment?.id ?? null,
      needsAttention: candles.find(a => a.participantId === p.id)?.needsAttention ?? false,
      lastContact: lastContact?.createdAt.toISOString() ?? null,
    };
  });
}
export async function enrollmentDtos(c: Context, participantId: string, tx: typeof db | Tx = db) {
  const rows = await tx.select().from(enrollments).where(and(eq(enrollments.scope, c.scope), eq(enrollments.participantId, participantId))).orderBy(desc(enrollments.createdAt));
  const ms = await tx.select().from(meetings).where(and(eq(meetings.scope, c.scope), eq(meetings.participantId, participantId)));
  return rows.map(({ scope, snapshot, reason, requestId, authorId, ...e }) => ({ ...e, createdAt: e.createdAt.toISOString(), sessionsDone: ms.filter((m) => m.enrollmentId === e.id && m.type === "individual" && m.status === "completed").length }));
}
export async function listTasksFor(
  c: Context,
  filters: { boardId?: string; taskId?: string; participantId?: string; ownerOnly?: boolean } = {},
  query: typeof db | Tx = db,
) {
  const ids = await visiblePersonIds(c, query);
  const boardAccess = await query.select({ id: boards.id, room: rooms }).from(boards)
    .innerJoin(rooms, and(eq(rooms.scope, c.scope), eq(rooms.id, boards.roomId)))
    .where(and(eq(boards.scope, c.scope), filters.boardId ? eq(boards.id, filters.boardId) : undefined));
  const accessibleBoardIds = boardAccess.filter(({ id: boardId, room }) => canViewBoard(c, room, boardId)).map(({ id }) => id);
  const collaborativeBoardIds = boardAccess.filter(({ id: boardId, room }) => canCollaborateOnBoard(c, room, boardId)).map(({ id }) => id);
  const selectedTaskFilter = and(
    eq(tasks.archived, false),
    "ownerOnly" in filters && filters.ownerOnly ? eq(tasks.ownerId, c.userId) : undefined,
    filters.boardId ? eq(tasks.boardId, filters.boardId) : undefined,
    filters.taskId ? eq(tasks.id, filters.taskId) : undefined,
    filters.participantId ? eq(tasks.participantId, filters.participantId) : undefined,
  );
  const [rows, collaborativeRows] = await Promise.all([
    query.select({ task: tasks, participantName: people.name }).from(tasks)
      .leftJoin(people, eq(tasks.participantId, people.id))
      .where(and(sharedFilter(c, ids, tasks), selectedTaskFilter)).orderBy(asc(tasks.position), asc(tasks.createdAt)),
    collaborativeBoardIds.length && !("ownerOnly" in filters && filters.ownerOnly) ? query.select({ task: tasks, participantName: people.name }).from(tasks)
      .leftJoin(people, eq(tasks.participantId, people.id))
      .where(and(
        eq(tasks.scope, c.scope),
        eq(tasks.archived, false),
        eq(tasks.visibility, "team"),
        inArray(tasks.boardId, collaborativeBoardIds),
        filters.taskId ? eq(tasks.id, filters.taskId) : undefined,
        filters.participantId ? eq(tasks.participantId, filters.participantId) : undefined,
      )) : Promise.resolve([]),
  ]);
  const uniqueRows = new Map([...rows, ...collaborativeRows].map((row) => [row.task.id, row]));
  const candidateTaskIds = [...uniqueRows.keys()];
  const deliveries = candidateTaskIds.length ? await query.select().from(taskDeliveries)
    .where(and(eq(taskDeliveries.scope, c.scope), inArray(taskDeliveries.taskId, candidateTaskIds))) : [];
  const deliveryByTask = new Map(deliveries.map((delivery) => [delivery.taskId, delivery]));
  const visibleRows = [...uniqueRows.values()].filter(({ task }) => {
    if (!task.boardId || accessibleBoardIds.includes(task.boardId)) return true;
    const delivery = deliveryByTask.get(task.id);
    return Boolean(delivery && ids.includes(delivery.recipientId));
  });
  const taskIds = visibleRows.map(({ task }) => task.id);
  const [assigned, labeled] = await Promise.all([
    taskIds.length ? query.select().from(taskAssignees)
      .where(and(eq(taskAssignees.scope, c.scope), inArray(taskAssignees.taskId, taskIds))) : Promise.resolve([]),
    taskIds.length ? query.select({
      taskId: taskLabels.taskId, id: boardLabels.id, name: boardLabels.name, color: boardLabels.color,
    }).from(taskLabels).innerJoin(boardLabels, and(eq(boardLabels.scope, c.scope), eq(boardLabels.id, taskLabels.labelId)))
      .where(and(eq(taskLabels.scope, c.scope), inArray(taskLabels.taskId, taskIds))) : Promise.resolve([]),
  ]);
  const assignedUserIds = [...new Set(assigned.map((row) => row.userId))];
  const assignedUsers = assignedUserIds.length ? await query.select().from(users).where(inArray(users.id, assignedUserIds)) : [];
  const assignedByTask = new Map<string, typeof assigned>();
  for (const row of assigned) {
    const current = assignedByTask.get(row.taskId) ?? [];
    current.push(row);
    assignedByTask.set(row.taskId, current);
  }
  const usersById = new Map(assignedUsers.map((user) => [user.id, user]));
  const labelsByTask = new Map<string, typeof labeled>();
  for (const label of labeled) {
    const current = labelsByTask.get(label.taskId) ?? [];
    current.push(label);
    labelsByTask.set(label.taskId, current);
  }
  return visibleRows.map(({ task: { scope, ownerId, archived, triggerKey, ...t }, participantName }) => {
    const taskAssignees = assignedByTask.get(t.id) ?? [];
    const delivery = deliveryByTask.get(t.id);
    return {
      ...t,
      completed: t.completed ?? t.status === "done",
      deliveryState: delivery?.state ?? null,
      sentByName: delivery?.senderName ?? null,
      participantName,
      assigneeIds: taskAssignees.map((row) => row.userId),
      assignees: taskAssignees.flatMap((row) => {
        const user = usersById.get(row.userId);
        return user ? [{ id: user.id, name: user.name, nickname: user.nickname?.trim() || null }] : [];
      }),
      labels: (labelsByTask.get(t.id) ?? []).map(({ id, name, color }) => ({ id, name, color })),
      createdAt: t.createdAt.toISOString(),
    };
  });
}
/**
 * Minimal rows needed by the section-order transaction. The caller must first
 * verify board contribution access; this avoids loading descriptions, labels,
 * assignees, and delivery metadata merely to validate an order.
 */
export async function taskOrderRowsForSection(
  c: Context,
  boardId: string,
  sectionId: string,
  query: typeof db | Tx = db,
) {
  const visibleParticipants = new Set(await visiblePersonIds(c, query));
  const allRows = await query.select({
    id: tasks.id,
    boardId: tasks.boardId,
    sectionId: tasks.sectionId,
    position: tasks.position,
    version: tasks.version,
    createdAt: tasks.createdAt,
    visibility: tasks.visibility,
    ownerId: tasks.ownerId,
    participantId: tasks.participantId,
  }).from(tasks).where(and(
    eq(tasks.scope, c.scope),
    eq(tasks.boardId, boardId),
    eq(tasks.sectionId, sectionId),
    eq(tasks.archived, false),
  ));
  const visibleRows = allRows.filter((task) =>
    (task.visibility === "private" && task.ownerId === c.userId) ||
    (task.visibility === "shared" && Boolean(task.participantId && visibleParticipants.has(task.participantId))) ||
    task.visibility === "team",
  );
  return { allRows, visibleRows };
}
export async function mustTask(c: Context, taskId: string, query: typeof db | Tx = db) {
  const ids = await visiblePersonIds(c, query);
  const boardAccess = await query.select({ id: boards.id, room: rooms }).from(boards)
    .innerJoin(rooms, and(eq(rooms.scope, c.scope), eq(rooms.id, boards.roomId)))
    .where(eq(boards.scope, c.scope));
  const accessibleBoardIds = boardAccess.filter(({ id: boardId, room }) => canViewBoard(c, room, boardId)).map(({ id }) => id);
  const collaborativeBoardIds = boardAccess.filter(({ id: boardId, room }) => canCollaborateOnBoard(c, room, boardId)).map(({ id }) => id);
  const [delivery] = ids.length ? await query.select().from(taskDeliveries).where(and(
    eq(taskDeliveries.scope, c.scope),
    eq(taskDeliveries.taskId, taskId),
    inArray(taskDeliveries.recipientId, ids),
  )) : [];
  const [row] = delivery
    ? await query.select().from(tasks).where(and(eq(tasks.scope, c.scope), eq(tasks.id, taskId), eq(tasks.archived, false)))
    : await query.select().from(tasks).where(and(
      eq(tasks.id, taskId), eq(tasks.archived, false),
      or(sharedFilter(c, ids, tasks), collaborativeBoardIds.length
        ? and(eq(tasks.visibility, "team"), inArray(tasks.boardId, collaborativeBoardIds))
        : sql`false`),
    ));
  if (!row) throw new HttpError(404, "Tarefa não encontrada ou sem acesso.");
  if (row.boardId && !accessibleBoardIds.includes(row.boardId) && !delivery) throw new HttpError(404, "Tarefa não encontrada ou sem acesso.");
  return row;
}
export async function listMeetingsFor(c: Context) {
  const rows = await db.select({ meeting: meetings, participantName: people.name }).from(meetings).innerJoin(people, eq(meetings.participantId, people.id))
    .where(and(eq(meetings.scope, c.scope), personFilter(c))).orderBy(asc(meetings.startsAt));
  const meetingIds = rows.map(({ meeting }) => meeting.id);
  const links = meetingIds.length ? await db.select({
    meetingId: googleEvents.meetingId,
    syncStatus: googleEvents.syncStatus,
    syncError: googleEvents.syncError,
  }).from(googleEvents).where(and(eq(googleEvents.scope, c.scope), inArray(googleEvents.meetingId, meetingIds))) : [];
  return rows.map(({ meeting: { scope, requestId, calendarOwnerId: _calendarOwnerId, ...m }, participantName }) => {
    const link = links.find((item) => item.meetingId === m.id);
    return {
      ...m,
      participantName,
      startsAt: m.startsAt.toISOString(),
      googleCalendarStatus: link?.syncStatus ?? "not_linked",
      googleCalendarError: link?.syncError ?? "",
    };
  });
}
export async function listActivityFor(c: Context, participantId?: string) {
  const ids = await visiblePersonIds(c);
  const rows = await db.select().from(activity).where(and(sharedFilter(c, ids, activity), participantId ? eq(activity.participantId, participantId) : undefined)).orderBy(desc(activity.createdAt)).limit(60);
  return rows.map(({ scope, ownerId, visibility, previous, ...a }) => ({ ...a, createdAt: a.createdAt.toISOString() }));
}
export async function audit(tx: typeof db | Tx, c: Context, data: { title: string; kind: string; description?: string; participantId?: string | null; visibility?: string; previous?: unknown }) {
  await tx.insert(activity).values({ id: id(), scope: c.scope, ownerId: c.userId, author: c.name, participantId: data.participantId ?? null, title: data.title, kind: data.kind, description: data.description ?? "", visibility: data.visibility ?? "team", previous: data.previous });
}
export async function meetingRowDto(c: Context, rowId: string) {
  const rows = await listMeetingsFor(c);
  const row = rows.find((r) => r.id === rowId);
  if (!row) throw new HttpError(404, "Encontro não encontrado ou sem acesso.");
  return row;
}
