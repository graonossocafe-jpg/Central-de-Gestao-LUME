import { Router } from "express";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { db, lumeTasks as tasks, lumeTaskOccurrences as taskOccurrences, lumeTaskDeliveries as taskDeliveries, lumeMeetings as meetings, lumeEnrollments as enrollments, lumeParticipants as people, lumeTaskAssignees as taskAssignees, lumeTaskLabels as taskLabels, lumeBoardLabels as boardLabels, lumeBoards as boards, lumeBoardSections as sections, lumeUsers as users, lumeGoogleCalendarEvents as googleEvents } from "@workspace/db";
import * as V from "@workspace/api-zod";
import { context, HttpError, requireRole } from "../lib/lume-context";
import { invalidateLuaTodayContext } from "../lib/lume-lua-context-cache";
import { id, audit, mustPerson, mustTask, listTasksFor, listMeetingsFor, meetingRowDto, lockTaskSections, taskOrderRowsForSection, type Tx } from "../lib/lume-data";
import { resolveTaskPlacement } from "./lume-boards";
import { canManageRoom } from "../lib/lume-board-access";
import { writeMentorComment } from "../lib/lume-followup";
import { requireIndividualCredit } from "../lib/lume-mentoring";
import { businessDate } from "../lib/lume-catalog";
import { nextAgendaOccurrence, type AgendaFrequency, type AgendaUnit } from "../lib/lume-task-recurrence";
import { syncCircleSessionSchedulingTasks, syncCircleSessionSchedulingTasksFromTaskList } from "../lib/lume-scheduling-tasks";
import { syncMeetingToGoogle } from "../lib/lume-google-calendar-sync";
import { getBoardCollaboration, validateBoardPeople } from "../lib/lume-collaboration-access";
import { syncEpisodesWithTask } from "../lib/ascension/episodes";
const router = Router();
export { router as lumeWorkRouter };

function validateCustomFieldValues(
  fields: Array<{ id: string; type: string }>,
  values: Record<string, string | number | boolean | null>,
) {
  const definitions = new Map(fields.map((field) => [field.id, field.type]));
  const entries = Object.entries(values);
  if (entries.length > 30) throw new HttpError(400, "Use até 30 campos personalizados por tarefa.");
  for (const [id, value] of entries) {
    const type = definitions.get(id);
    if (!type) throw new HttpError(400, "Este campo personalizado não pertence ao quadro da tarefa.");
    if (value === null) continue;
    const valid = type === "text" ? typeof value === "string"
      : type === "number" ? typeof value === "number" && Number.isFinite(value)
        : type === "date" ? typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
          : type === "checkbox" ? typeof value === "boolean"
            : false;
    if (!valid) throw new HttpError(400, "Confira o tipo do valor do campo personalizado.");
  }
  return values;
}

async function assertNoOtherWelcomeMeeting(tx: Tx, scope: string, participantId: string, excludeMeetingId?: string) {
  const history = await tx.select().from(meetings).where(and(
    eq(meetings.scope, scope),
    eq(meetings.participantId, participantId),
    eq(meetings.type, "welcome_individual"),
  ));
  const others = history.filter((meeting) => meeting.id !== excludeMeetingId);
  if (others.some((meeting) => meeting.status === "completed")) {
    throw new HttpError(409, "O encontro de boas-vindas já foi realizado.");
  }
  if (others.some((meeting) => meeting.status === "scheduled" || meeting.status === "rescheduled")) {
    throw new HttpError(409, "Já existe um encontro de boas-vindas agendado.");
  }
}

async function requireWelcomeMeetingAvailability(tx: Tx, scope: string, participantId: string, enrollmentId: string | null, excludeMeetingId?: string) {
  if (!enrollmentId) throw new HttpError(400, "Selecione a matrícula confirmada da Jornada.");
  const [person] = await tx.select({ membershipTenure: people.membershipTenure }).from(people)
    .where(and(eq(people.scope, scope), eq(people.id, participantId)));
  if (person?.membershipTenure !== "new") throw new HttpError(403, "Este benefício é destinado a quem informou que entrou agora na LUME.");
  const [enrollment] = await tx.select().from(enrollments).where(and(
    eq(enrollments.scope, scope),
    eq(enrollments.id, enrollmentId),
    eq(enrollments.participantId, participantId),
  ));
  if (!enrollment || enrollment.productId !== "jornada" || enrollment.ecosystemEnd < businessDate()) {
    throw new HttpError(400, "O encontro de boas-vindas exige uma matrícula vigente ou futura na Jornada.");
  }
  await assertNoOtherWelcomeMeeting(tx, scope, participantId, excludeMeetingId);
  return enrollment;
}

function dateOnly(value: Date | string | null | undefined) {
  if (value == null) return null;
  const date = value instanceof Date ? value.toISOString().slice(0, 10) : value;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(400, "Informe uma data válida para a Agenda.");
  const parsed = new Date(`${date}T00:00:00.000Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) throw new HttpError(400, "Informe uma data válida para a Agenda.");
  return date;
}

function validateAgenda(
  agenda: { date: string | null; time: string | null; frequency: AgendaFrequency; interval: number; unit: AgendaUnit; weekdays: number[] },
) {
  if (agenda.time && !agenda.date) throw new HttpError(400, "Defina a data da Agenda antes do horário.");
  if (agenda.frequency !== "none" && !agenda.date) throw new HttpError(400, "Escolha a data inicial da Agenda para ativar a frequência.");
  if (!Number.isInteger(agenda.interval) || agenda.interval < 1 || agenda.interval > 999) throw new HttpError(400, "O intervalo deve ser um número positivo de até 999.");
  if (agenda.weekdays.some((day) => !Number.isInteger(day) || day < 0 || day > 6) || new Set(agenda.weekdays).size !== agenda.weekdays.length) {
    throw new HttpError(400, "Confira os dias da semana selecionados.");
  }
  if (agenda.frequency === "custom" && agenda.unit === "weeks" && agenda.weekdays.length === 0) {
    throw new HttpError(400, "Escolha pelo menos um dia da semana.");
  }
}

async function replaceTaskRelations(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  c: ReturnType<typeof context>,
  taskId: string,
  boardId: string,
  assigneeIds?: string[],
  labelIds?: string[],
) {
  if (assigneeIds !== undefined) {
    const validIds = await validateBoardPeople(c, boardId, assigneeIds, tx);
    await tx.delete(taskAssignees).where(and(eq(taskAssignees.scope, c.scope), eq(taskAssignees.taskId, taskId)));
    if (validIds.length) await tx.insert(taskAssignees).values(validIds.map((userId) => ({
      id: id(), scope: c.scope, taskId, userId, assignedBy: c.userId,
    })));
  }
  if (labelIds !== undefined) {
    const uniqueIds = [...new Set(labelIds)];
    if (uniqueIds.length > 20 || uniqueIds.length !== labelIds.length) throw new HttpError(400, "Escolha até 20 etiquetas, sem repetir.");
    const validLabels = uniqueIds.length ? await tx.select({ id: boardLabels.id }).from(boardLabels).where(and(
      eq(boardLabels.scope, c.scope), eq(boardLabels.boardId, boardId), inArray(boardLabels.id, uniqueIds),
    )) : [];
    if (validLabels.length !== uniqueIds.length) throw new HttpError(400, "Use somente etiquetas deste quadro.");
    await tx.delete(taskLabels).where(and(eq(taskLabels.scope, c.scope), eq(taskLabels.taskId, taskId)));
    if (uniqueIds.length) await tx.insert(taskLabels).values(uniqueIds.map((labelId) => ({
      id: id(), scope: c.scope, taskId, labelId,
    })));
  }
}

async function releaseDueAgendaOccurrences(c: ReturnType<typeof context>, visibleTasks: Awaited<ReturnType<typeof listTasksFor>>) {
  const today = businessDate();
  const candidates = visibleTasks.filter((task) =>
    task.agendaConfigured && task.agendaFrequency !== "none" && task.completed && task.agendaDate && task.agendaDate <= today,
  );
  if (!candidates.length) return false;
  const previousById = new Map(candidates.map((task) => [task.id, task]));
  const released = await db.transaction(async (tx) => {
    const changed = await tx.update(tasks).set({
        completed: false,
        version: sql`${tasks.version} + 1`,
      }).where(and(
        eq(tasks.scope, c.scope),
        eq(tasks.archived, false),
        eq(tasks.completed, true),
        eq(tasks.agendaConfigured, true),
        sql`${tasks.agendaFrequency} <> 'none'`,
        sql`${tasks.agendaDate} <= ${today}`,
        or(...candidates.map((task) => and(eq(tasks.id, task.id), eq(tasks.version, task.version)))),
      )).returning();
    for (const row of changed) {
      const previous = previousById.get(row.id);
      await audit(tx, c, {
        title: "Nova ocorrência da Agenda disponível",
        kind: "task",
        description: row.title,
        participantId: row.participantId,
        visibility: row.visibility,
        previous,
      });
    }
    return changed;
    });
  return released.length > 0;
}

router.get("/tasks", async (req, res) => {
  const c = context(res); const query = V.ListTasksQueryParams.parse(req.query);
  await syncCircleSessionSchedulingTasksFromTaskList(c, query.participantId);
  const filters = {
    participantId: query.participantId,
    boardId: query.boardId,
    taskId: query.taskId,
  };
  let rows = await listTasksFor(c, filters);
  if (await releaseDueAgendaOccurrences(c, rows)) rows = await listTasksFor(c, filters);
  if (query.search) rows = rows.filter((r) => `${r.title} ${r.description}`.toLocaleLowerCase("pt-BR").includes(query.search!.toLocaleLowerCase("pt-BR")));
  res.json(V.ListTasksResponse.parse(rows));
});
router.post("/tasks", async (req, res) => {
  const c = context(res); requireRole(c, "admin", "mentor", "professional", "operational", "participant");
  const agendaWasProvided = ["agendaDate", "agendaTime", "agendaFrequency", "agendaInterval", "agendaUnit", "agendaWeekdays"]
    .some((key) => Object.prototype.hasOwnProperty.call(req.body ?? {}, key));
  const parsed = V.CreateTaskBody.parse(req.body);
  const { assigneeIds, labelIds, customFieldValues, sendToInbox, deliveryRequestId, idempotencyKey, agendaDate, agendaTime, agendaFrequency, agendaInterval, agendaUnit, agendaWeekdays, initialSectionName: rawInitialSectionName, ...input } = parsed;
  const initialSectionName = rawInitialSectionName?.trim();
  if (rawInitialSectionName !== undefined && !initialSectionName) {
    throw new HttpError(400, "Dê um nome para a primeira sessão do quadro.");
  }
  const agenda = {
    date: dateOnly(agendaDate),
    time: agendaTime ?? null,
    frequency: agendaFrequency ?? "none" as AgendaFrequency,
    interval: agendaInterval ?? 1,
    unit: agendaUnit ?? "days" as AgendaUnit,
    weekdays: agendaWeekdays ?? [],
  };
  validateAgenda(agenda);
  const data = {
    ...input,
    visibility: sendToInbox ? "shared" as const : input.visibility,
    agendaConfigured: agendaWasProvided,
    agendaDate: agendaWasProvided ? agenda.date : null,
    agendaTime: agendaWasProvided ? agenda.time : null,
    agendaFrequency: agendaWasProvided ? agenda.frequency : "none" as const,
    agendaInterval: agendaWasProvided ? agenda.interval : 1,
    agendaUnit: agendaWasProvided ? agenda.unit : "days" as const,
    agendaWeekdays: agendaWasProvided ? agenda.weekdays : [],
    agendaStartDate: agendaWasProvided && agenda.frequency !== "none" ? agenda.date : null,
    dueDate: input.dueDate?.toISOString().slice(0, 10) ?? null,
    dueTime: input.dueTime ?? null,
    plannedDate: input.plannedDate?.toISOString().slice(0, 10) ?? null,
    plannedTime: input.plannedTime ?? null,
  };
  if (!data.title.trim()) throw new HttpError(400, "Informe um título para a tarefa.");
  if (data.dueTime && !data.dueDate) throw new HttpError(400, "Defina uma data para o horário do prazo.");
  if (data.plannedTime && !data.plannedDate) throw new HttpError(400, "Defina uma data para o horário planejado.");
  if (sendToInbox) {
    requireRole(c, "admin", "mentor");
    if (initialSectionName) throw new HttpError(400, "A primeira sessão só pode ser criada em um quadro.");
    if (idempotencyKey) throw new HttpError(400, "Use o identificador de entrega para tarefas enviadas à Entrada.");
    if (!deliveryRequestId) throw new HttpError(400, "Reenvie a tarefa para concluir a entrega.");
    if (!data.participantId) throw new HttpError(400, "Escolha o Iluminado que receberá a tarefa.");
    if (assigneeIds?.length || labelIds?.length || Object.keys(customFieldValues ?? {}).length) {
      throw new HttpError(400, "Uma tarefa enviada à Entrada não pode levar responsáveis, etiquetas ou campos de quadro.");
    }
  }
  if (data.participantId) await mustPerson(c, data.participantId);
  if (!sendToInbox && assigneeIds?.some((userId) => userId !== c.userId) && data.visibility !== "team") {
    throw new HttpError(400, "Uma tarefa delegada a outra pessoa precisa estar visível à equipe do quadro.");
  }
  if (data.visibility === "shared" && !data.participantId) throw new HttpError(400, "Uma tarefa compartilhada precisa de participante.");
  if (c.role === "participant" && data.participantId && data.participantId !== c.participantId) throw new HttpError(403, "Não é possível vincular outra pessoa.");
  if (initialSectionName && (!data.boardId || data.sectionId != null)) {
    throw new HttpError(400, "Escolha um quadro vazio para criar a primeira sessão.");
  }
  let placement = sendToInbox ? null : initialSectionName
    ? { boardId: data.boardId!, sectionId: null, status: data.status ?? "week" }
    : await resolveTaskPlacement(
      c, data.boardId, data.sectionId, data.sectionId ? (data.status ?? null) : (data.status ?? "later"),
    );
  if (initialSectionName && data.boardId) {
    const initialBoard = await getBoardCollaboration(c, data.boardId);
    if (!canManageRoom(c, initialBoard.room)) {
      throw new HttpError(403, "Você não pode criar a primeira sessão deste quadro.");
    }
  }
  const [targetBoard] = placement
    ? await db.select({ customFields: boards.customFields }).from(boards).where(and(eq(boards.scope, c.scope), eq(boards.id, placement.boardId)))
    : [];
  const safeCustomFieldValues = validateCustomFieldValues(targetBoard?.customFields ?? [], customFieldValues ?? {});
  const collaboration = placement ? await getBoardCollaboration(c, placement.boardId) : null;
  if (!sendToInbox && data.visibility === "team" && !collaboration?.canContribute) {
    throw new HttpError(403, "Só membros do quadro podem criar tarefas compartilhadas com a equipe.");
  }
  const recipientId = data.participantId ?? (c.role === "participant" ? c.participantId : null);
  const triggerKey = sendToInbox
    ? `delivery:${deliveryRequestId}`
    : idempotencyKey ? `lua:${c.userId}:${idempotencyKey}` : null;
  const rowId = await db.transaction(async (tx) => {
    if (triggerKey) {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${c.scope}:${triggerKey}`}))`);
      const [existing] = await tx.select().from(tasks).where(and(
        eq(tasks.scope, c.scope),
        eq(tasks.triggerKey, triggerKey),
      ));
      if (existing) {
        if (existing.archived) throw new HttpError(409, "Esta proposta já foi aplicada e a tarefa foi arquivada.");
        if (sendToInbox) {
          const [delivery] = await tx.select().from(taskDeliveries).where(and(
            eq(taskDeliveries.scope, c.scope),
            eq(taskDeliveries.taskId, existing.id),
          ));
          const sameRequest = existing.ownerId === c.userId &&
            delivery?.senderId === c.userId &&
            delivery.recipientId === recipientId &&
            existing.title === data.title.trim() &&
            existing.description === (data.description ?? "") &&
            existing.dueDate === data.dueDate &&
            existing.dueTime === data.dueTime &&
            existing.plannedDate === data.plannedDate &&
            existing.plannedTime === data.plannedTime &&
            existing.agendaDate === data.agendaDate &&
            existing.agendaTime === data.agendaTime &&
            existing.agendaFrequency === data.agendaFrequency &&
            existing.agendaInterval === data.agendaInterval &&
            existing.agendaUnit === data.agendaUnit &&
            JSON.stringify(existing.agendaWeekdays) === JSON.stringify(data.agendaWeekdays);
          if (!sameRequest) {
            throw new HttpError(409, "Esta entrega já foi usada para outra tarefa. Reabra a ficha e inicie um novo envio.");
          }
        } else if (existing.ownerId !== c.userId) {
          throw new HttpError(409, "Esta proposta já foi usada em outra tarefa.");
        }
        return existing.id;
      }
    }
    let taskPlacement = placement;
    if (initialSectionName && data.boardId) {
      await tx.execute(sql`select id from lume_boards where scope=${c.scope} and id=${data.boardId} for update`);
      const initialBoard = await getBoardCollaboration(c, data.boardId, tx);
      if (!canManageRoom(c, initialBoard.room)) {
        throw new HttpError(403, "Você não pode criar a primeira sessão deste quadro.");
      }
      const [{ total }] = await tx.select({ total: sql<number>`count(*)::int` }).from(sections)
        .where(and(eq(sections.scope, c.scope), eq(sections.boardId, data.boardId)));
      if (total > 0) throw new HttpError(409, "Este quadro já tem uma sessão. Reabra a tarefa e escolha uma existente.");
      const [createdSection] = await tx.insert(sections).values({
        id: id(),
        scope: c.scope,
        boardId: data.boardId,
        name: initialSectionName,
        color: "#E8641E",
        status: data.status ?? "week",
        position: 0,
      }).returning();
      if (!createdSection) throw new HttpError(500, "Não foi possível criar a primeira sessão.");
      taskPlacement = { boardId: data.boardId, sectionId: createdSection.id, status: createdSection.status };
    }
    const taskId = id();
    if (taskPlacement?.sectionId) await lockTaskSections(tx, c.scope, [taskPlacement.sectionId]);
    const [lastTask] = taskPlacement?.sectionId
      ? await tx.select({ position: sql<number>`coalesce(max(${tasks.position}), -1)::int` }).from(tasks)
        .where(and(eq(tasks.scope, c.scope), eq(tasks.sectionId, taskPlacement.sectionId), eq(tasks.archived, false)))
      : [{ position: -1 }];
    await tx.insert(tasks).values({
      ...data,
      title: data.title.trim(),
      position: taskPlacement ? lastTask.position + 1 : 0,
      id: taskId,
      scope: c.scope,
      ownerId: c.userId,
      boardId: taskPlacement?.boardId ?? null,
      sectionId: taskPlacement?.sectionId ?? null,
      status: taskPlacement?.status ?? data.status ?? "week",
      completed: false,
      triggerKey,
      customFieldValues: safeCustomFieldValues,
      assignee: assigneeIds !== undefined ? "" : data.assignee ?? c.name,
      participantId: recipientId,
    });
    if (taskPlacement) await replaceTaskRelations(tx, c, taskId, taskPlacement.boardId, assigneeIds, labelIds);
    if (sendToInbox && recipientId) {
      await tx.insert(taskDeliveries).values({
        taskId,
        scope: c.scope,
        recipientId,
        senderId: c.userId,
        senderName: c.name,
        state: "inbox",
      });
    }
    await audit(tx, c, {
      title: sendToInbox ? "Tarefa enviada à Entrada" : "Tarefa criada",
      kind: "task",
      description: data.title,
      participantId: recipientId,
      visibility: data.visibility,
    });
    return taskId;
  });
  invalidateLuaTodayContext(c.scope, c.userId);
  res.status(201).json(V.CreateTaskResponse.parse((await listTasksFor(c, { taskId: rowId })).find((t) => t.id === rowId)));
});
router.get("/tasks/:id/occurrences", async (req, res): Promise<void> => {
  const c = context(res);
  const { id: taskId } = V.ListTaskOccurrencesParams.parse(req.params);
  await mustTask(c, taskId);
  const rows = await db.select().from(taskOccurrences)
    .where(and(eq(taskOccurrences.scope, c.scope), eq(taskOccurrences.taskId, taskId)))
    .orderBy(sql`${taskOccurrences.occurrenceDate} desc`);
  res.json(V.ListTaskOccurrencesResponse.parse(rows.map((row) => ({
    id: row.id,
    occurrenceDate: row.occurrenceDate,
    occurrenceTime: row.occurrenceTime,
    completedAt: row.completedAt.toISOString(),
    reopenedAt: row.reopenedAt?.toISOString() ?? null,
  }))));
});
router.patch("/tasks/:id", async (req, res) => {
  const c = context(res); requireRole(c, "admin", "mentor", "professional", "operational", "participant");
  const { id: key } = V.UpdateTaskParams.parse(req.params);
  const before = await mustTask(c, key);
  const {
    version, dueDate, dueTime, plannedDate, plannedTime, agendaDate, agendaTime,
    agendaFrequency, agendaInterval, agendaUnit, agendaWeekdays,
    assigneeIds, labelIds, customFieldValues, ...parsed
  } = V.UpdateTaskBody.parse(req.body);
  const agendaTouched = agendaDate !== undefined || agendaTime !== undefined || agendaFrequency !== undefined ||
    agendaInterval !== undefined || agendaUnit !== undefined || agendaWeekdays !== undefined;
  const previousAgendaDate = before.agendaConfigured ? before.agendaDate : before.plannedDate ?? before.dueDate;
  const previousAgendaTime = before.agendaConfigured ? before.agendaTime : before.plannedDate ? before.plannedTime : before.dueTime;
  const nextAgenda = agendaTouched ? {
    date: agendaDate !== undefined ? dateOnly(agendaDate) : previousAgendaDate,
    time: agendaTime !== undefined ? agendaTime : previousAgendaTime,
    frequency: (agendaFrequency ?? before.agendaFrequency ?? "none") as AgendaFrequency,
    interval: agendaInterval ?? before.agendaInterval ?? 1,
    unit: (agendaUnit ?? before.agendaUnit ?? "days") as AgendaUnit,
    weekdays: agendaWeekdays ?? before.agendaWeekdays ?? [],
  } : null;
  if (nextAgenda) validateAgenda(nextAgenda);
  const [delivery] = await db.select().from(taskDeliveries).where(and(
    eq(taskDeliveries.scope, c.scope),
    eq(taskDeliveries.taskId, key),
  ));
  const isInboxDelivery = delivery?.state === "inbox";
  const requestedPlacementChange =
    (parsed.boardId !== undefined && parsed.boardId !== before.boardId) ||
    (parsed.sectionId !== undefined && parsed.sectionId !== before.sectionId) ||
    (parsed.status !== undefined && parsed.status !== before.status);
  if (isInboxDelivery && requestedPlacementChange) {
    throw new HttpError(400, "Use “Mover para…” para escolher o quadro e a coluna desta tarefa.");
  }
  if (delivery && parsed.visibility !== undefined && parsed.visibility !== "shared") {
    throw new HttpError(400, "A tarefa enviada deve continuar visível na ficha e na Entrada autorizada.");
  }
  const sectionWasMoved = parsed.sectionId !== undefined && parsed.sectionId !== before.sectionId;
  const statusWasChanged = parsed.status !== undefined && parsed.status !== before.status;
  const boardWasChanged = parsed.boardId !== undefined && parsed.boardId !== before.boardId;
  const shouldChooseByStatus = statusWasChanged || boardWasChanged;
  const hasPlacementChange = sectionWasMoved || statusWasChanged || boardWasChanged;
  const requestedSectionId = sectionWasMoved ? parsed.sectionId : shouldChooseByStatus ? null : (parsed.sectionId ?? before.sectionId);
  const statusHint = sectionWasMoved ? null : (parsed.status ?? before.status);
  const placement = hasPlacementChange
    ? await resolveTaskPlacement(
      c,
      parsed.boardId ?? before.boardId,
      requestedSectionId,
      statusHint,
      undefined,
      Boolean(before.boardId && !parsed.boardId && parsed.sectionId === undefined),
    )
    : { boardId: before.boardId, sectionId: before.sectionId, status: before.status as "later" | "week" | "progress" | "done" | "not_done" };
  const [targetBoard] = placement.boardId
    ? await db.select({ customFields: boards.customFields }).from(boards).where(and(eq(boards.scope, c.scope), eq(boards.id, placement.boardId)))
    : [];
  if (placement.boardId !== before.boardId && Object.keys(before.customFieldValues ?? {}).length && customFieldValues === undefined) {
    throw new HttpError(400, "Revise os campos personalizados antes de mover esta tarefa para outro quadro.");
  }
  const safeCustomFieldValues = customFieldValues === undefined
    ? undefined
    : validateCustomFieldValues(targetBoard?.customFields ?? [], customFieldValues);
  if (!placement.boardId && (assigneeIds?.length || labelIds?.length || Object.keys(customFieldValues ?? {}).length)) {
    throw new HttpError(400, "Uma tarefa na Entrada não pode levar responsáveis, etiquetas ou campos de quadro.");
  }
  const data: typeof parsed & Record<string, unknown> = {
    ...parsed,
    ...(assigneeIds !== undefined ? { assignee: "" } : {}),
    ...(placement.boardId && placement.sectionId ? { boardId: placement.boardId, sectionId: placement.sectionId } : {}),
    status: placement.status as "later" | "week" | "progress" | "done" | "not_done",
    ...(dueDate !== undefined ? { dueDate: dueDate?.toISOString().slice(0, 10) ?? null } : {}),
    ...(dueTime !== undefined ? { dueTime } : {}),
    ...(plannedDate !== undefined ? { plannedDate: plannedDate?.toISOString().slice(0, 10) ?? null } : {}),
    ...(plannedTime !== undefined ? { plannedTime } : {}),
    ...(nextAgenda ? {
      agendaConfigured: true,
      agendaDate: nextAgenda.date,
      agendaTime: nextAgenda.time,
      agendaFrequency: nextAgenda.frequency,
      agendaInterval: nextAgenda.interval,
      agendaUnit: nextAgenda.unit,
      agendaWeekdays: nextAgenda.weekdays,
      agendaStartDate: nextAgenda.frequency === "none" ? null
        : ((agendaDate !== undefined && nextAgenda.date !== before.agendaDate) || agendaFrequency !== undefined || agendaInterval !== undefined || agendaUnit !== undefined ||
          agendaWeekdays !== undefined || !before.agendaStartDate ? nextAgenda.date : before.agendaStartDate),
    } : {}),
    ...(safeCustomFieldValues !== undefined ? { customFieldValues: safeCustomFieldValues } : {}),
  };
  if (data.title !== undefined && !data.title.trim()) throw new HttpError(400, "Informe um título.");
  const nextDueDate = dueDate !== undefined ? dueDate : before.dueDate;
  const nextDueTime = dueTime !== undefined ? dueTime : before.dueTime;
  const nextPlannedDate = plannedDate !== undefined ? plannedDate : before.plannedDate;
  const nextPlannedTime = plannedTime !== undefined ? plannedTime : before.plannedTime;
  if (nextDueTime && !nextDueDate) throw new HttpError(400, "Defina uma data para o horário do prazo.");
  if (nextPlannedTime && !nextPlannedDate) throw new HttpError(400, "Defina uma data para o horário planejado.");
  const effectiveFrequency = (data.agendaFrequency ?? before.agendaFrequency ?? "none") as AgendaFrequency;
  const effectiveAgendaDate = (data.agendaDate ?? before.agendaDate) as string | null;
  const effectiveAgendaStart = (data.agendaStartDate ?? before.agendaStartDate) as string | null;
  const wasCompleted = before.completed ?? before.status === "done";
  let occurrenceToComplete: {
    date: string;
    time: string | null;
    snapshot: { frequency: AgendaFrequency; interval: number; unit: AgendaUnit; weekdays: number[]; startDate: string };
  } | null = null;
  let occurrenceToReopenId: string | null = null;
  if (parsed.completed === true && !wasCompleted && effectiveFrequency !== "none") {
    if (!effectiveAgendaDate || !effectiveAgendaStart) throw new HttpError(400, "Uma tarefa recorrente precisa de data inicial.");
    const recurrence = {
      frequency: effectiveFrequency,
      interval: Number(data.agendaInterval ?? before.agendaInterval ?? 1),
      unit: (data.agendaUnit ?? before.agendaUnit ?? "days") as AgendaUnit,
      weekdays: (data.agendaWeekdays ?? before.agendaWeekdays ?? []) as number[],
    };
    const nextDate = nextAgendaOccurrence(effectiveAgendaDate, effectiveAgendaStart, recurrence);
    if (!nextDate) throw new HttpError(400, "Não foi possível calcular a próxima ocorrência.");
    occurrenceToComplete = {
      date: effectiveAgendaDate,
      time: (data.agendaTime ?? before.agendaTime) as string | null,
      snapshot: { ...recurrence, startDate: effectiveAgendaStart },
    };
    data.agendaConfigured = true;
    data.agendaDate = nextDate;
    data.agendaStartDate = effectiveAgendaStart;
  } else if (parsed.completed === false && wasCompleted && effectiveFrequency !== "none" && effectiveAgendaDate && effectiveAgendaDate > businessDate()) {
    const [lastOccurrence] = await db.select().from(taskOccurrences).where(and(
      eq(taskOccurrences.scope, c.scope), eq(taskOccurrences.taskId, key),
    )).orderBy(sql`${taskOccurrences.occurrenceDate} desc`).limit(1);
    if (lastOccurrence) {
      data.agendaDate = lastOccurrence.occurrenceDate;
      data.agendaConfigured = true;
      occurrenceToReopenId = lastOccurrence.id;
    }
  }
  if (nextAgenda && nextAgenda.frequency !== "none" && nextAgenda.date && nextAgenda.date <= businessDate() && wasCompleted) {
    data.completed = false;
  }
  const targetVisibility = data.visibility ?? before.visibility;
  if (assigneeIds?.some((userId) => userId !== c.userId) && targetVisibility !== "team") {
    throw new HttpError(400, "Uma tarefa delegada a outra pessoa precisa estar visível à equipe do quadro.");
  }
  const collaboration = placement.boardId ? await getBoardCollaboration(c, placement.boardId) : null;
  if (placement.boardId !== before.boardId && !collaboration?.canContribute) {
    throw new HttpError(403, "Você precisa ter permissão para colaborar no quadro antes de mover esta tarefa.");
  }
  if (targetVisibility === "team" && (parsed.visibility !== undefined || placement.boardId !== before.boardId) && !collaboration?.canContribute) {
    throw new HttpError(403, "Só membros do quadro podem compartilhar tarefas com a equipe.");
  }
  if (targetVisibility === "shared" && !before.participantId) throw new HttpError(400, "Uma tarefa compartilhada precisa estar vinculada a um participante.");
  const row = await db.transaction(async (tx) => {
    const taskListMembershipChanged =
      placement.sectionId !== before.sectionId ||
      (data.archived !== undefined && data.archived !== before.archived) ||
      targetVisibility !== before.visibility;
    if (taskListMembershipChanged) {
      await lockTaskSections(tx, c.scope, [before.sectionId, placement.sectionId]);
    }
    if (placement.boardId && placement.boardId !== before.boardId && (assigneeIds === undefined || labelIds === undefined)) {
      const [currentAssignees] = await tx.select({ total: sql<number>`count(*)::int` }).from(taskAssignees)
        .where(and(eq(taskAssignees.scope, c.scope), eq(taskAssignees.taskId, key)));
      const [currentLabels] = await tx.select({ total: sql<number>`count(*)::int` }).from(taskLabels)
        .where(and(eq(taskLabels.scope, c.scope), eq(taskLabels.taskId, key)));
      if ((currentAssignees?.total ?? 0) > 0 && assigneeIds === undefined) throw new HttpError(400, "Revise os responsáveis antes de mover esta tarefa para outro quadro.");
      if ((currentLabels?.total ?? 0) > 0 && labelIds === undefined) throw new HttpError(400, "Revise as etiquetas antes de mover esta tarefa para outro quadro.");
    }
    if (occurrenceToComplete) {
      await tx.insert(taskOccurrences).values({
        id: id(),
        scope: c.scope,
        taskId: key,
        occurrenceDate: occurrenceToComplete.date,
        occurrenceTime: occurrenceToComplete.time,
        completedBy: c.userId,
        recurrenceSnapshot: occurrenceToComplete.snapshot,
      }).onConflictDoUpdate({
        target: [taskOccurrences.scope, taskOccurrences.taskId, taskOccurrences.occurrenceDate],
        set: {
          occurrenceTime: occurrenceToComplete.time,
          completedAt: new Date(),
          completedBy: c.userId,
          reopenedAt: null,
          recurrenceSnapshot: occurrenceToComplete.snapshot,
        },
      });
    }
    if (occurrenceToReopenId) {
      await tx.update(taskOccurrences).set({ reopenedAt: new Date() }).where(and(
        eq(taskOccurrences.scope, c.scope),
        eq(taskOccurrences.taskId, key),
        eq(taskOccurrences.id, occurrenceToReopenId),
        sql`${taskOccurrences.reopenedAt} is null`,
      ));
    }
    let position = before.position;
    if (placement.sectionId !== before.sectionId && placement.sectionId) {
      const [lastTask] = await tx.select({ position: sql<number>`coalesce(max(${tasks.position}), -1)::int` }).from(tasks)
        .where(and(eq(tasks.scope, c.scope), eq(tasks.sectionId, placement.sectionId), eq(tasks.archived, false)));
      position = lastTask.position + 1;
    }
    const [r] = await tx.update(tasks).set({ ...data, position, version: sql`${tasks.version} + 1` }).where(and(eq(tasks.scope, c.scope), eq(tasks.id, key), eq(tasks.version, version))).returning();
    if (!r) throw new HttpError(409, "Esta tarefa mudou. Recarregue antes de salvar.");
    if (placement.boardId) await replaceTaskRelations(tx, c, key, placement.boardId, assigneeIds, labelIds);
    await audit(tx, c, {
      title: data.archived ? "Tarefa arquivada" : parsed.completed === true ? "Tarefa concluída" : parsed.completed === false ? "Tarefa reaberta" : "Tarefa atualizada",
      kind: "task", description: r.title, participantId: r.participantId, visibility: r.visibility, previous: before,
    });
    return r;
  });
  let updated = (await listTasksFor(c, { taskId: row.id })).find((task) => task.id === row.id);
  if (!updated) {
    if (!row.archived) throw new HttpError(404, "Tarefa não encontrada ou sem acesso.");
    const assignmentRows = await db.select().from(taskAssignees).where(and(eq(taskAssignees.scope, c.scope), eq(taskAssignees.taskId, row.id)));
    const assignedUsers = assignmentRows.length ? await db.select().from(users).where(inArray(users.id, assignmentRows.map((item) => item.userId))) : [];
    const labelRows = await db.select({ id: boardLabels.id, name: boardLabels.name, color: boardLabels.color })
      .from(taskLabels).innerJoin(boardLabels, and(eq(boardLabels.scope, c.scope), eq(boardLabels.id, taskLabels.labelId)))
      .where(and(eq(taskLabels.scope, c.scope), eq(taskLabels.taskId, row.id)));
    const participantName = row.participantId ? (await mustPerson(c, row.participantId)).name : null;
    const [delivery] = await db.select().from(taskDeliveries).where(and(
      eq(taskDeliveries.scope, c.scope), eq(taskDeliveries.taskId, row.id),
    ));
    const { scope: _scope, ownerId: _ownerId, archived: _archived, triggerKey: _triggerKey, ...dto } = row;
    updated = {
      ...dto,
      completed: row.completed ?? row.status === "done",
      deliveryState: delivery?.state ?? null,
      sentByName: delivery?.senderName ?? null,
      participantName,
      assigneeIds: assignmentRows.map((item) => item.userId),
      assignees: assignmentRows.flatMap((item) => {
        const user = assignedUsers.find((candidate) => candidate.id === item.userId);
        return user ? [{ id: user.id, name: user.name, nickname: user.nickname?.trim() || null }] : [];
      }),
      labels: labelRows,
      createdAt: row.createdAt.toISOString(),
    };
  }
  invalidateLuaTodayContext(c.scope, c.userId);
  if (updated.completed || updated.status === "done") await syncEpisodesWithTask(c, row.id);
  res.json(V.UpdateTaskResponse.parse(updated));
});
router.patch("/board-sections/:id/tasks/order", async (req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, "admin", "mentor", "professional", "operational", "participant");
  const { id: sectionId } = V.ReorderBoardSectionTasksParams.parse(req.params);
  const { taskIds } = V.ReorderBoardSectionTasksBody.parse(req.body);
  const [section] = await db.select().from(sections).where(and(eq(sections.scope, c.scope), eq(sections.id, sectionId)));
  if (!section) throw new HttpError(404, "Sessão não encontrada ou sem acesso.");
  const collaboration = await getBoardCollaboration(c, section.boardId);
  if (!collaboration.canContribute) throw new HttpError(403, "Você não tem permissão para reorganizar os cartões desta sessão.");
  await db.transaction(async (tx) => {
    await lockTaskSections(tx, c.scope, [sectionId]);
    const [currentSection] = await tx.select({ boardId: sections.boardId }).from(sections)
      .where(and(eq(sections.scope, c.scope), eq(sections.id, sectionId)));
    if (!currentSection) throw new HttpError(404, "Sessão não encontrada ou sem acesso.");
    const { allRows, visibleRows: visibleTasks } = await taskOrderRowsForSection(c, currentSection.boardId, sectionId, tx);
    const currentIds = new Set(visibleTasks.map((task) => task.id));
    if (taskIds.length !== currentIds.size || taskIds.some((taskId) => !currentIds.has(taskId))) {
      throw new HttpError(409, "Os cartões desta sessão mudaram. Atualize o quadro antes de reorganizar.");
    }
    const visibleById = new Map(visibleTasks.map((task) => [task.id, task]));
    const visiblePositions = new Set(visibleTasks.map((task) => task.position));
    const reservedPositions = new Set(allRows.filter((task) => !currentIds.has(task.id)).map((task) => task.position));
    let nextFreePosition = Math.max(-1, ...allRows.map((task) => task.position)) + 1;
    const availablePositions = [...visiblePositions].filter((position) => !reservedPositions.has(position)).sort((a, b) => a - b);
    const availablePositionSet = new Set(availablePositions);
    while (availablePositions.length < taskIds.length) {
      while (reservedPositions.has(nextFreePosition) || availablePositionSet.has(nextFreePosition)) nextFreePosition++;
      availablePositions.push(nextFreePosition++);
      availablePositionSet.add(availablePositions.at(-1)!);
    }
    for (const [index, taskId] of taskIds.entries()) {
      const current = visibleById.get(taskId);
      if (!current || current.sectionId !== sectionId) {
        throw new HttpError(409, "Atualize o quadro antes de reorganizar os cartões.");
      }
      const position = availablePositions[index]!;
      if (current.position === position) continue;
      const [updated] = await tx.update(tasks).set({
        position,
        version: sql`${tasks.version} + 1`,
      }).where(and(
        eq(tasks.scope, c.scope),
        eq(tasks.id, taskId),
        eq(tasks.sectionId, sectionId),
        eq(tasks.version, current.version),
        eq(tasks.archived, false),
      )).returning({ id: tasks.id });
      if (!updated) throw new HttpError(409, "Um cartão mudou durante a reorganização. Atualize o quadro e tente novamente.");
    }
  });
  res.json(V.ReorderBoardSectionTasksResponse.parse({ sectionId, taskIds }));
});
router.get("/meetings", async (_req, res) => {
  res.json(V.ListMeetingsResponse.parse(await listMeetingsFor(context(res))));
});
router.post("/meetings", async (req, res) => {
  const c = context(res); requireRole(c, "admin", "mentor", "operational");
  const data = V.CreateMeetingBody.parse(req.body);
  await mustPerson(c, data.participantId);
  const rowId = await db.transaction(async (tx) => {
    await tx.execute(sql`select id from lume_participants where id=${data.participantId} and scope=${c.scope} for update`);
    const [existing] = await tx.select().from(meetings).where(and(eq(meetings.scope, c.scope), eq(meetings.requestId, data.requestId)));
    if (existing) {
      if (existing.participantId !== data.participantId || existing.type !== data.type
        || (data.type === "welcome_individual" && existing.enrollmentId !== data.enrollmentId)) throw new HttpError(409, "Identificador já utilizado.");
      await syncCircleSessionSchedulingTasks(tx, c, data.participantId);
      return existing.id;
    }
    if (data.type === "individual" || data.type === "onboarding" || data.type === "black_group" || data.type === "welcome_individual") {
      if (!data.enrollmentId) throw new HttpError(400, "Selecione a contratação deste encontro.");
      const [e] = await tx.select().from(enrollments).where(and(eq(enrollments.scope, c.scope), eq(enrollments.id, data.enrollmentId), eq(enrollments.participantId, data.participantId)));
      if (!e) throw new HttpError(400, "Contratação não encontrada para esta pessoa.");
      if (data.type === "individual" && e.sessionsTotal === 0) throw new HttpError(400, "A Jornada não inclui encontros individuais.");
      if (data.type === "onboarding") {
        if (!e.extraOnboarding) throw new HttpError(400, "A Jornada não possui onboarding individual obrigatório.");
        const prior = await tx.select().from(meetings).where(and(eq(meetings.scope, c.scope), eq(meetings.enrollmentId, e.id), eq(meetings.type, "onboarding")));
        if (prior.some((m) => m.status !== "cancelled")) throw new HttpError(409, "Já existe onboarding para esta contratação. Remarque o encontro existente.");
      }
      if (data.type === "black_group" && e.productId !== "black") throw new HttpError(400, "Grupo específico para a LUME Black.");
      if (data.type === "welcome_individual") {
        await requireWelcomeMeetingAvailability(tx, c.scope, data.participantId, data.enrollmentId);
      }
    } else if (data.enrollmentId) {
      const [e] = await tx.select().from(enrollments).where(and(eq(enrollments.scope, c.scope), eq(enrollments.id, data.enrollmentId), eq(enrollments.participantId, data.participantId)));
      if (!e) throw new HttpError(400, "Contratação inválida.");
    }
    const meetingId = id();
    await tx.insert(meetings).values({ ...data, id: meetingId, scope: c.scope, calendarOwnerId: c.userId, startsAt: new Date(data.startsAt), mentor: data.mentor ?? c.name });
    await audit(tx, c, { title: "Encontro agendado na central", kind: "meeting", participantId: data.participantId, visibility: "shared", description: data.title });
    await syncCircleSessionSchedulingTasks(tx, c, data.participantId);
    return meetingId;
  });
  const [createdMeeting] = await db.select({ calendarOwnerId: meetings.calendarOwnerId }).from(meetings)
    .where(and(eq(meetings.scope, c.scope), eq(meetings.id, rowId)));
  if (createdMeeting?.calendarOwnerId === c.userId) await syncMeetingToGoogle(c.scope, rowId, c.userId);
  res.status(201).json(V.CreateMeetingResponse.parse(await meetingRowDto(c, rowId)));
});
router.patch("/meetings/:id", async (req, res) => {
  const c = context(res); requireRole(c, "admin", "mentor", "operational");
  const { id: key } = V.UpdateMeetingParams.parse(req.params);
  const before = await meetingRowDto(c, key);
  const { version, comment, commentChannel, ...data } = V.UpdateMeetingBody.parse(req.body);
  if (data.title !== undefined && !data.title.trim()) throw new HttpError(400, "Informe o título do encontro.");
  await db.transaction(async (tx) => {
    // Serialize credit changes and scheduling updates for the same participant.
    await tx.execute(sql`select id from lume_participants where id=${before.participantId} and scope=${c.scope} for update`);
    const [current] = await tx.select().from(meetings).where(and(eq(meetings.scope, c.scope), eq(meetings.id, key)));
    if (!current || current.version !== version) throw new HttpError(409, "Este encontro mudou. Recarregue antes de salvar.");
    if ((current.type === "individual" || current.type === "welcome_individual") && current.status === "completed" && data.status && data.status !== "completed") {
      throw new HttpError(409, "Um encontro realizado preserva seu histórico. Você pode editar nome, horário e duração.");
    }
    if (data.status === "completed" && current.type === "individual" && current.status !== "completed") {
      if (new Date(data.startsAt ?? current.startsAt).getTime() > Date.now() + 300000) throw new HttpError(400, "O encontro ainda está no futuro. Confira a data antes de concluir.");
      await requireIndividualCredit(tx, c.scope, current.participantId, current.enrollmentId);
      await writeMentorComment(tx, c, current.participantId, key, comment, commentChannel);
    }
    if (data.status === "completed" && current.type === "welcome_individual" && current.status !== "completed") {
      if (new Date(data.startsAt ?? current.startsAt).getTime() > Date.now() + 300000) throw new HttpError(400, "O encontro ainda está no futuro. Confira a data antes de concluir.");
      await assertNoOtherWelcomeMeeting(tx, c.scope, current.participantId, key);
      await writeMentorComment(tx, c, current.participantId, key, comment, commentChannel);
    }
    if (current.type === "welcome_individual"
      && (current.status === "cancelled" || current.status === "absent")
      && (data.status === "scheduled" || data.status === "rescheduled")) {
      await requireWelcomeMeetingAvailability(tx, c.scope, current.participantId, current.enrollmentId, key);
    }
    await tx.update(meetings).set({ ...data,
      ...(data.status === "completed" && (current.type === "individual" || current.type === "welcome_individual") && current.status !== "completed" ? { mentor: c.name } : {}),
      ...(data.startsAt ? { startsAt: new Date(data.startsAt) } : {}), version: sql`${meetings.version} + 1` }).where(and(eq(meetings.scope, c.scope), eq(meetings.id, key), eq(meetings.version, version)));
    await syncCircleSessionSchedulingTasks(tx, c, current.participantId);
    await audit(tx, c, { title: data.status === "completed" ? "Encontro realizado" : "Encontro atualizado", kind: "meeting", participantId: current.participantId, visibility: "shared", description: current.type === "onboarding" ? "Onboarding extra; nenhum crédito dos 12 individuais consumido." : current.type === "welcome_individual" ? "Benefício pontual de boas-vindas; não consome créditos regulares." : current.title, previous: current });
  });
  const [currentCalendarOwner] = await db.select({ ownerId: meetings.calendarOwnerId }).from(meetings)
    .where(and(eq(meetings.scope, c.scope), eq(meetings.id, key)));
  const [calendarLink] = await db.select({ id: googleEvents.id }).from(googleEvents)
    .where(and(eq(googleEvents.scope, c.scope), eq(googleEvents.meetingId, key)));
  if (currentCalendarOwner?.ownerId || calendarLink) await syncMeetingToGoogle(c.scope, key, c.userId);
  res.json(V.UpdateMeetingResponse.parse(await meetingRowDto(c, key)));
});
export default router;
