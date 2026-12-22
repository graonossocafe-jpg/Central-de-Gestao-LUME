import { createHash } from "node:crypto";
import { and, asc, desc, eq, gt, gte, inArray, lt, lte, ne, sql } from "drizzle-orm";
import {
  db,
  lumeBoardRooms,
  lumeBoards,
  lumeBoardSections,
  lumeEnrollments,
  lumeFloorCheckins,
  lumeFloorItems,
  lumeFloorWeeklyCommitments,
  lumeLuaActions,
  lumeMeetings,
  lumeParticipants,
  lumePersonalCalendarEvents,
  lumePersonalReminders,
  lumeTaskDeliveries,
  lumeTaskOccurrences,
  lumeTasks,
} from "@workspace/db";
import { audit, id, listMeetingsFor, listTasksFor } from "./lume-data";
import { businessDate } from "./lume-catalog";
import { type Context, HttpError, requireRole } from "./lume-context";
import { canViewBoard } from "./lume-board-access";
import { requireBetaConsent } from "./lume-consent";
import { nextAgendaOccurrence } from "./lume-task-recurrence";
import {
  cancelGoogleCalendarBlockForUser,
  createGoogleCalendarBlockForUser,
  listGoogleCalendarEventsForUser,
  moveGoogleCalendarBlockForUser,
} from "./lume-google-calendar-sync";
import type { LuaToolName } from "./lume-lua-tools";
import { mondayOf, shiftDate as plusDays } from "./lua-when";
import { syncEpisodesWithTask } from "./ascension/episodes";

const roles = ["admin", "mentor", "participant"] as const;
const dayMs = 24 * 60 * 60 * 1000;

function firstName(value: string) {
  return value.trim().split(/\s+/)[0] || "você";
}

const RESCHEDULE_VERB = String.raw`(?:mud[ae]r?|alter[ae]r?|troca|trocar|troque|adi[ae]r?|remarca|remarcar|remarque|reagend[ae]r?|antecip[ae]r?|atrasa|atrasar|atrase|ajusta|ajustar|corrige|corrigir|corrija|empurra|empurrar|empurre|passa|passar|joga|jogar|jogue|move|mover|mova|manda|mandar|leva|levar|deixa|deixe|deixar|coloca|colocar|coloque|bota|botar|p[õo]e|ponha|p[ôo]r|(?:mud|alter|troc|adi|remarc|reagend|antecip|pass|jog)[áa]-l[ao]s?)`;
const HAS_RESCHEDULE_VERB = new RegExp(String.raw`(?<![\p{L}])${RESCHEDULE_VERB}(?![\p{L}])`, "u");
const NOT_RESCHEDULE = new RegExp(String.raw`(?<![\p{L}])n[ãa]o\s+(?!esque[cç]|deix\S*\s+de\s)(?:[^\s,.;:!?]+\s+){0,3}?${RESCHEDULE_VERB}(?![\p{L}])`, "u");
const UNDECIDED = /\b(talvez|devo|devesse|deveria|acho\s+que|quem\s+sabe|ser[áa]\s+que|vale\s+a\s+pena|compensa|e\s+se|se\s+eu|se\s+a\s+gente|poderia\s+ser)(?![\p{L}])/u;
const GIVES_UP = /(?<![\p{L}])(?:deixa\s+(?:pra|para)\s+l[áa]|melhor\s+n[ãa]o|(?<!n[ãa]o\s)esquece|cancela)(?![\p{L}])/u;

/** "Muda a academia para as 8": an order in one part of the message counts even when another part is only a comment. */
function rescheduleRequested(message: string) {
  const text = message.toLocaleLowerCase("pt-BR");
  if (NOT_RESCHEDULE.test(text) || GIVES_UP.test(text)) return false;
  return text.split(/[.;,!?\n]+/).some((part) => HAS_RESCHEDULE_VERB.test(part) && !UNDECIDED.test(part));
}

export function luaActionExplicitlyRequested(message: string, action: "create" | "complete" | "reminder" | "commitment" | "move" | "reschedule") {
  if (action === "reschedule") return rescheduleRequested(message);
  const text = message.toLocaleLowerCase("pt-BR");
  if (/\b(talvez|devesse|deveria|acho\s+que|quem\s+sabe)\b/.test(text)) return false;
  // A negated request ("não coloca isso na agenda") is never an explicit order; it falls back to a proposal.
  // "Não esquece de…" / "não deixa de…" still ask for the action; only words in the same clause count.
  const negatedOrder = /\bn[ãa]o\s+(?![^\s,.;:!?]*esque[cç]|deix\S*\s+de\b)(?:[^\s,.;:!?]+\s+){0,2}?(?:cria|adiciona|coloca|anota|inclui|registra|p[õo]e|ponha|conclui|finaliza|termina|marca|lembra|avisa|notifica|agenda|move|manda|passa|leva|joga|transfere)/;
  if (negatedOrder.test(text)) return false;
  const expressions = {
    create: /\b(cria(?:r)?|crie|adiciona(?:r)?|adicione|coloca(?:r)?|coloque|anota(?:r)?|anote|inclui(?:r)?|inclua|registra(?:r)?|registre|põe|ponha)\b/,
    complete: /\b(conclui(?:r)?|finaliza(?:r)?|termin(?:ei|ar)|marca(?:r)?\s+(?:como\s+)?(?:feito|conclu[ií]do))\b/,
    reminder: /\b(lembra(?:r)?|lembre|avisa(?:r)?|avise|notifica(?:r)?|notifique|me\s+lembra)\b/,
    commitment: /\b(agenda(?:r)?|marca(?:r)?|coloca(?:r)?\s+(?:na|em)\s+(?:minha\s+)?agenda|compromisso)\b/,
    move: /\b(move(?:r)?|mova|manda(?:r)?|passa(?:r)?|leva(?:r)?|joga(?:r)?|transfere|transferir|tira(?:r)?|(?:coloca(?:r)?|p[õo]e|ponha|bota(?:r)?)\b[^.;!?\n]{0,80}?\b(?:em|no|na|nos|nas|pro|pra|para)\b)/,
  };
  return expressions[action].test(text);
}

export function saoPauloInstant(date: string, time: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) throw new HttpError(400, "Confira a data do compromisso.");
  const desired = `${match[1]}-${match[2]}-${match[3]}T${time}:00`;
  let candidate = Date.parse(`${desired}Z`);
  for (let attempt = 0; attempt < 3; attempt++) {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Sao_Paulo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(candidate)).map(({ type, value }) => [type, value]));
    const observed = Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}Z`);
    const target = Date.parse(`${desired}Z`);
    candidate += target - observed;
  }
  return new Date(candidate);
}

function saoPauloDate(value: Date) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(value).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function saoPauloDateTimeLabel(value: Date) {
  const date = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    dateStyle: "full",
  }).format(value);
  const time = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(value);
  return `${date} às ${time}`;
}

function actionHash(args: unknown) {
  return createHash("sha256").update(JSON.stringify(args)).digest("hex");
}

function actionExpiry() {
  return new Date(Date.now() + dayMs);
}

function auditText(c: Context, description: string) {
  return `Feito pela Lua a pedido de ${firstName(c.name)}: ${description}`;
}

async function requireOwnTask(c: Context, taskId: string, tx: typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0] = db) {
  const [task] = await tx.select().from(lumeTasks).where(and(
    eq(lumeTasks.scope, c.scope),
    eq(lumeTasks.id, taskId),
    eq(lumeTasks.ownerId, c.userId),
    eq(lumeTasks.archived, false),
  )).limit(1);
  if (!task) throw new HttpError(404, "Não encontrei essa tarefa no seu espaço.");
  return task;
}

export type LuaDestination = { boardId: string; boardName: string; sectionId: string; sectionName: string; status: string };

/** Boards and columns in rooms the person owns: the only places the Lua may put or move tasks. */
export async function ownLuaDestinations(c: Context): Promise<LuaDestination[]> {
  const rows = await db.select({
    room: lumeBoardRooms,
    boardId: lumeBoards.id,
    boardName: lumeBoards.name,
    sectionId: lumeBoardSections.id,
    sectionName: lumeBoardSections.name,
    status: lumeBoardSections.status,
  }).from(lumeBoards)
    .innerJoin(lumeBoardRooms, and(eq(lumeBoardRooms.scope, c.scope), eq(lumeBoardRooms.id, lumeBoards.roomId)))
    .innerJoin(lumeBoardSections, and(eq(lumeBoardSections.scope, c.scope), eq(lumeBoardSections.boardId, lumeBoards.id)))
    .where(eq(lumeBoards.scope, c.scope))
    .orderBy(asc(lumeBoardRooms.position), asc(lumeBoards.position), asc(lumeBoardSections.position));
  return rows.filter((row) => row.room.ownerId === c.userId && canViewBoard(c, row.room, row.boardId))
    .map(({ boardId, boardName, sectionId, sectionName, status }) => ({ boardId, boardName, sectionId, sectionName, status }));
}

/** Picks a column the person owns; with no column, the board's first one. Null board means the caixa de entrada. */
export async function resolveLuaDestination(c: Context, boardId: string | null, sectionId: string | null) {
  if (!boardId && !sectionId) return null;
  const destinations = await ownLuaDestinations(c);
  const target = sectionId
    ? destinations.find((entry) => entry.sectionId === sectionId && (!boardId || entry.boardId === boardId))
    : destinations.find((entry) => entry.boardId === boardId);
  if (!target) throw new HttpError(404, "Esse quadro ou coluna não está entre os seus quadros.");
  return target;
}

async function existingCall(c: Context, toolCallId: string, args: unknown) {
  const [row] = await db.select().from(lumeLuaActions).where(and(
    eq(lumeLuaActions.scope, c.scope),
    eq(lumeLuaActions.userId, c.userId),
    eq(lumeLuaActions.toolCallId, toolCallId),
  )).limit(1);
  if (!row) return null;
  if (row.argumentsHash !== actionHash(args)) throw new HttpError(409, "Esta chamada já foi usada para outra ação.");
  return row;
}

async function createOwnTask(
  c: Context,
  args: { titulo: string; descricao: string; data: string | null; horario: string | null },
  toolCallId: string,
  reminder: boolean,
  destination: LuaDestination | null = null,
) {
  if (!toolCallId || toolCallId.length > 200) throw new HttpError(400, "Não consegui identificar esta ação com segurança.");
  const replay = await existingCall(c, toolCallId, { ...args, reminder });
  if (replay) {
    const [task] = await db.select().from(lumeTasks).where(and(
      eq(lumeTasks.scope, c.scope), eq(lumeTasks.id, replay.resourceId), eq(lumeTasks.ownerId, c.userId),
    )).limit(1);
    if (!task) throw new HttpError(409, "A tarefa desta ação já não está disponível.");
    return { actionId: replay.id, taskId: task.id, title: task.title, replayed: true };
  }

  const digest = actionHash({ ...args, reminder });
  const now = new Date();
  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${c.scope}:${c.userId}:${toolCallId}`}))`);
    const [previous] = await tx.select().from(lumeLuaActions).where(and(
      eq(lumeLuaActions.scope, c.scope), eq(lumeLuaActions.userId, c.userId), eq(lumeLuaActions.toolCallId, toolCallId),
    )).limit(1);
    if (previous) {
      if (previous.argumentsHash !== digest) throw new HttpError(409, "Esta chamada já foi usada para outra ação.");
      return { action: previous, task: await requireOwnTask(c, previous.resourceId, tx) };
    }
    const taskId = id();
    const position = destination ? await nextPosition(tx, c, destination.boardId, destination.sectionId) : 0;
    const [task] = await tx.insert(lumeTasks).values({
      id: taskId,
      scope: c.scope,
      ownerId: c.userId,
      boardId: destination?.boardId ?? null,
      sectionId: destination?.sectionId ?? null,
      participantId: null,
      title: args.titulo.trim(),
      description: args.descricao,
      position,
      status: (destination?.status === "done" ? "week" : destination?.status ?? "week") as "later" | "week" | "progress" | "done" | "not_done",
      completed: false,
      priority: "medium",
      isDeterminant: false,
      agendaConfigured: false,
      agendaDate: null,
      agendaTime: null,
      agendaFrequency: "none",
      agendaInterval: 1,
      agendaUnit: "days",
      agendaWeekdays: [],
      agendaStartDate: null,
      dueDate: args.data,
      dueTime: args.horario,
      plannedDate: null,
      plannedTime: null,
      customFieldValues: {},
      assignee: c.name,
      area: "Pessoal",
      visibility: "private",
      origin: "lua",
      triggerKey: null,
      archived: false,
      version: 1,
      createdAt: now,
    }).returning();
    if (!task) throw new HttpError(500, "Não consegui criar a tarefa.");
    const actionId = id();
    await tx.insert(lumeLuaActions).values({
      id: actionId,
      scope: c.scope,
      userId: c.userId,
      toolCallId,
      argumentsHash: digest,
      actionName: reminder ? "criar_lembrete" : "criar_tarefa",
      resourceType: "task",
      resourceId: taskId,
      summary: reminder ? `Lembrete: ${task.title}` : destination ? `Tarefa criada em ${destination.boardName}: ${task.title}` : `Tarefa criada na caixa de entrada: ${task.title}`,
      previousState: null,
      resultVersion: task.version,
      createdAt: now,
      undoExpiresAt: actionExpiry(),
    });
    if (reminder && args.data && args.horario) {
      await tx.insert(lumePersonalReminders).values({
        id: id(),
        scope: c.scope,
        userId: c.userId,
        taskId,
        actionId,
        title: task.title,
        remindAt: saoPauloInstant(args.data, args.horario),
      });
    }
    await audit(tx, c, {
      title: reminder ? "Lua criou lembrete" : "Lua criou tarefa",
      kind: "lua_action",
      visibility: "private",
      description: auditText(c, task.title),
    });
    return { action: { id: actionId }, task };
  });
  return { actionId: result.action.id, taskId: result.task.id, title: result.task.title, replayed: false };
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function nextPosition(tx: Tx, c: Context, boardId: string | null, sectionId: string | null) {
  const [last] = await tx.select({ position: sql<number>`coalesce(max(${lumeTasks.position}), -1)::int` }).from(lumeTasks).where(and(
    eq(lumeTasks.scope, c.scope),
    boardId ? eq(lumeTasks.boardId, boardId) : sql`${lumeTasks.boardId} is null`,
    sectionId ? eq(lumeTasks.sectionId, sectionId) : sql`${lumeTasks.sectionId} is null`,
    eq(lumeTasks.archived, false),
  ));
  return (last?.position ?? -1) + 1;
}

/** Moves one of the person's own tasks to a column they own, or back to the caixa de entrada. */
async function moveOwnTask(c: Context, taskId: string, destination: LuaDestination | null, toolCallId: string) {
  if (!toolCallId || toolCallId.length > 200) throw new HttpError(400, "Não consegui identificar esta ação com segurança.");
  const args = { tarefaId: taskId, colunaId: destination?.sectionId ?? null };
  const replay = await existingCall(c, toolCallId, args);
  if (replay) return { actionId: replay.id, taskId: replay.resourceId, title: replay.summary, noChange: false };
  const digest = actionHash(args);
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${c.scope}:${c.userId}:${toolCallId}`}))`);
    const [previousAction] = await tx.select().from(lumeLuaActions).where(and(
      eq(lumeLuaActions.scope, c.scope), eq(lumeLuaActions.userId, c.userId), eq(lumeLuaActions.toolCallId, toolCallId),
    )).limit(1);
    if (previousAction) {
      if (previousAction.argumentsHash !== digest) throw new HttpError(409, "Esta chamada já foi usada para outra ação.");
      return { actionId: previousAction.id, taskId: previousAction.resourceId, title: previousAction.summary, noChange: false };
    }
    await tx.execute(sql`select id from lume_tasks where scope=${c.scope} and id=${taskId} for update`);
    const task = await requireOwnTask(c, taskId, tx);
    const [delivery] = await tx.select({ state: lumeTaskDeliveries.state }).from(lumeTaskDeliveries).where(and(
      eq(lumeTaskDeliveries.scope, c.scope), eq(lumeTaskDeliveries.taskId, taskId),
    )).limit(1);
    if (delivery) throw new HttpError(400, "Esta tarefa foi enviada pela equipe. Mova pela tela, em “Mover para…”.");
    const toDone = destination?.status === "done";
    const recurring = task.agendaConfigured && task.agendaFrequency !== "none";
    if (toDone && recurring) throw new HttpError(409, "Esta tarefa se repete. Para concluir, use concluir_tarefa.");
    const sameColumn = (destination?.sectionId ?? null) === task.sectionId && (destination?.boardId ?? null) === task.boardId;
    if (sameColumn) return { actionId: "", taskId, title: task.title, noChange: true };
    const status = (destination ? destination.status : task.status === "done" ? "week" : task.status) as typeof task.status;
    const position = await nextPosition(tx, c, destination?.boardId ?? null, destination?.sectionId ?? null);
    const [updated] = await tx.update(lumeTasks).set({
      boardId: destination?.boardId ?? null,
      sectionId: destination?.sectionId ?? null,
      status,
      completed: destination ? toDone : false,
      position,
      version: sql`${lumeTasks.version} + 1`,
    }).where(and(
      eq(lumeTasks.scope, c.scope),
      eq(lumeTasks.id, taskId),
      eq(lumeTasks.ownerId, c.userId),
      eq(lumeTasks.version, task.version),
      eq(lumeTasks.archived, false),
    )).returning();
    if (!updated) throw new HttpError(409, "A tarefa mudou em outra janela. Confira o estado atual.");
    const where = destination ? `${destination.boardName} · ${destination.sectionName}` : "caixa de entrada";
    const actionId = id();
    await tx.insert(lumeLuaActions).values({
      id: actionId,
      scope: c.scope,
      userId: c.userId,
      toolCallId,
      argumentsHash: digest,
      actionName: "mover_tarefa",
      resourceType: "task",
      resourceId: taskId,
      summary: `${task.title} → ${where}`,
      previousState: { move: { boardId: task.boardId, sectionId: task.sectionId, status: task.status, completed: task.completed, position: task.position } },
      resultVersion: updated.version,
      createdAt: new Date(),
      undoExpiresAt: actionExpiry(),
    });
    await audit(tx, c, {
      title: "Lua moveu tarefa",
      kind: "lua_action",
      visibility: "private",
      description: auditText(c, `${task.title} → ${where}`),
    });
    return { actionId, taskId, title: task.title, noChange: false, where };
  });
}

type TaskDates = {
  agendaConfigured?: boolean | null; agendaDate?: string | Date | null; agendaTime?: string | null;
  plannedDate?: string | Date | null; plannedTime?: string | null; dueDate?: string | Date | null; dueTime?: string | null;
};

/** The day and time a task shows on screen, and which pair of fields holds them (same order as lume-web/task-agenda.ts). */
export function taskWhen(task: TaskDates): { field: "agenda" | "planned" | "due"; date: string | null; time: string | null } {
  const day = (value: string | Date | null | undefined) => value == null ? null
    : value instanceof Date ? value.toISOString().slice(0, 10) : value.slice(0, 10);
  if (task.agendaConfigured) return { field: "agenda", date: day(task.agendaDate), time: task.agendaTime ?? null };
  if (task.plannedDate) return { field: "planned", date: day(task.plannedDate), time: task.plannedTime ?? null };
  return { field: "due", date: day(task.dueDate), time: task.dueTime ?? null };
}

function whenFields(field: "agenda" | "planned" | "due", date: string | null, time: string | null) {
  if (field === "agenda") return { agendaDate: date, agendaTime: time };
  return field === "planned" ? { plannedDate: date, plannedTime: time } : { dueDate: date, dueTime: time };
}

type PreviousWhen = {
  quando?: { field: "agenda" | "planned" | "due"; date: string | null; time: string | null };
  lembretes?: Array<{ id: string; remindAt: string; readAt: string | null }>;
};

/**
 * Changes only the day and/or time of one of the person's own tasks, and its reminder along with it. What was not
 * said stays as it was. A task that repeats, or that the team sent, still waits for the person's tap.
 */
async function rescheduleOwnTask(c: Context, taskId: string, change: { data: string | null; horario: string | null }, toolCallId: string) {
  if (!toolCallId || toolCallId.length > 200) throw new HttpError(400, "Não consegui identificar esta ação com segurança.");
  const args = { tarefaId: taskId, ...change };
  const digest = actionHash(args);
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${c.scope}:${c.userId}:${toolCallId}`}))`);
    const [previousAction] = await tx.select().from(lumeLuaActions).where(and(
      eq(lumeLuaActions.scope, c.scope), eq(lumeLuaActions.userId, c.userId), eq(lumeLuaActions.toolCallId, toolCallId),
    )).limit(1);
    if (previousAction && previousAction.argumentsHash !== digest) throw new HttpError(409, "Esta chamada já foi usada para outra ação.");
    await tx.execute(sql`select id from lume_tasks where scope=${c.scope} and id=${taskId} for update`);
    const task = await requireOwnTask(c, taskId, tx);
    const current = taskWhen(task);
    if (previousAction) return { kind: "done" as const, actionId: previousAction.id, title: task.title, date: current.date, time: current.time };
    const [delivery] = await tx.select({ state: lumeTaskDeliveries.state }).from(lumeTaskDeliveries).where(and(
      eq(lumeTaskDeliveries.scope, c.scope), eq(lumeTaskDeliveries.taskId, taskId),
    )).limit(1);
    if (delivery || (task.agendaConfigured && task.agendaFrequency !== "none")) return { kind: "tap" as const };
    const date = change.data ?? current.date;
    const time = change.horario ?? current.time;
    if (!date) return { kind: "ask" as const, title: task.title };
    if (date === current.date && time === current.time) return { kind: "done" as const, actionId: "", title: task.title, date, time };
    const [updated] = await tx.update(lumeTasks).set({
      ...whenFields(current.field, date, time),
      version: sql`${lumeTasks.version} + 1`,
    }).where(and(
      eq(lumeTasks.scope, c.scope), eq(lumeTasks.id, taskId), eq(lumeTasks.ownerId, c.userId),
      eq(lumeTasks.version, task.version), eq(lumeTasks.archived, false),
    )).returning();
    if (!updated) throw new HttpError(409, "A tarefa mudou em outra janela. Confira o estado atual.");
    const ownReminders = and(
      eq(lumePersonalReminders.scope, c.scope), eq(lumePersonalReminders.userId, c.userId), eq(lumePersonalReminders.taskId, taskId),
    );
    const reminders = time ? await tx.select().from(lumePersonalReminders).where(ownReminders) : [];
    if (time && reminders.length) await tx.update(lumePersonalReminders).set({ remindAt: saoPauloInstant(date, time), readAt: null }).where(ownReminders);
    const actionId = id();
    const summary = `${task.title} → ${actionDateLabel(date)}${time ? ` às ${time}` : ""}`;
    await tx.insert(lumeLuaActions).values({
      id: actionId,
      scope: c.scope,
      userId: c.userId,
      toolCallId,
      argumentsHash: digest,
      actionName: "atualizar_tarefa",
      resourceType: "task",
      resourceId: taskId,
      summary,
      previousState: {
        quando: current,
        lembretes: reminders.map((item) => ({ id: item.id, remindAt: item.remindAt.toISOString(), readAt: item.readAt?.toISOString() ?? null })),
      } satisfies PreviousWhen,
      resultVersion: updated.version,
      createdAt: new Date(),
      undoExpiresAt: actionExpiry(),
    });
    await audit(tx, c, { title: "Lua mudou a data de uma tarefa", kind: "lua_action", visibility: "private", description: auditText(c, summary) });
    return { kind: "done" as const, actionId, title: task.title, date, time };
  });
}

/** Whether an edit only touches day and time: the Lua often repeats the fields that stay the same. */
async function onlyReschedules(c: Context, args: Record<string, unknown>) {
  if (!args.data && !args.horario) return false;
  if (!args.titulo && !args.descricao && !args.prioridade) return true;
  const task = await requireOwnTask(c, String(args.tarefaId));
  return (!args.titulo || String(args.titulo).trim() === task.title.trim()) &&
    (!args.descricao || args.descricao === task.description) &&
    (!args.prioridade || args.prioridade === task.priority);
}

async function completeOwnTask(c: Context, taskId: string, toolCallId: string) {
  if (!toolCallId || toolCallId.length > 200) throw new HttpError(400, "Não consegui identificar esta ação com segurança.");
  const args = { tarefaId: taskId };
  const replay = await existingCall(c, toolCallId, args);
  if (replay) return { actionId: replay.id, taskId: replay.resourceId, title: replay.summary, replayed: true };
  const digest = actionHash(args);
  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${c.scope}:${c.userId}:${toolCallId}`}))`);
    const [previousAction] = await tx.select().from(lumeLuaActions).where(and(
      eq(lumeLuaActions.scope, c.scope), eq(lumeLuaActions.userId, c.userId), eq(lumeLuaActions.toolCallId, toolCallId),
    )).limit(1);
    if (previousAction) {
      if (previousAction.argumentsHash !== digest) throw new HttpError(409, "Esta chamada já foi usada para outra ação.");
      return { action: previousAction, taskId: previousAction.resourceId, summary: previousAction.summary, noChange: false };
    }
    await tx.execute(sql`select id from lume_tasks where scope=${c.scope} and id=${taskId} for update`);
    const task = await requireOwnTask(c, taskId, tx);
    const similar = await tx.select({ id: lumeTasks.id }).from(lumeTasks).where(and(
      eq(lumeTasks.scope, c.scope),
      eq(lumeTasks.ownerId, c.userId),
      eq(lumeTasks.archived, false),
      sql`lower(trim(${lumeTasks.title})) = ${task.title.trim().toLocaleLowerCase("pt-BR")}`,
    ));
    if (similar.length > 1) throw new HttpError(409, "Encontrei tarefas com o mesmo título. Qual delas você quer concluir?");
    if (task.completed ?? task.status === "done") {
      return { action: { id: "" }, taskId, summary: task.title, noChange: true };
    }
    const now = new Date();
    const taskPrevious = { ...task };
    let occurrenceId: string | null = null;
    let nextAgendaDate: string | null = null;
    if (task.agendaConfigured && task.agendaFrequency !== "none") {
      if (!task.agendaDate || !task.agendaStartDate) throw new HttpError(409, "Esta tarefa recorrente precisa ser revisada antes de concluí-la.");
      nextAgendaDate = nextAgendaOccurrence(task.agendaDate, task.agendaStartDate, {
        frequency: task.agendaFrequency as "none" | "daily" | "weekly" | "fortnightly" | "monthly" | "custom",
        interval: task.agendaInterval,
        unit: task.agendaUnit as "days" | "weeks" | "months",
        weekdays: task.agendaWeekdays,
      });
      if (!nextAgendaDate) throw new HttpError(409, "Não consegui calcular a próxima ocorrência desta tarefa.");
      occurrenceId = id();
      await tx.insert(lumeTaskOccurrences).values({
        id: occurrenceId,
        scope: c.scope,
        taskId,
        occurrenceDate: task.agendaDate,
        occurrenceTime: task.agendaTime,
        completedAt: now,
        completedBy: c.userId,
        recurrenceSnapshot: {
          frequency: task.agendaFrequency,
          interval: task.agendaInterval,
          unit: task.agendaUnit,
          weekdays: task.agendaWeekdays,
          startDate: task.agendaStartDate,
        },
      });
    }
    const [updated] = await tx.update(lumeTasks).set({
      completed: true,
      status: "done",
      ...(nextAgendaDate ? { agendaDate: nextAgendaDate } : {}),
      version: sql`${lumeTasks.version} + 1`,
    }).where(and(
      eq(lumeTasks.scope, c.scope),
      eq(lumeTasks.id, taskId),
      eq(lumeTasks.ownerId, c.userId),
      eq(lumeTasks.version, task.version),
      eq(lumeTasks.archived, false),
    )).returning();
    if (!updated) throw new HttpError(409, "A tarefa mudou em outra janela. Confira o estado atual.");
    const actionId = id();
    await tx.insert(lumeLuaActions).values({
      id: actionId,
      scope: c.scope,
      userId: c.userId,
      toolCallId,
      argumentsHash: digest,
      actionName: "concluir_tarefa",
      resourceType: "task",
      resourceId: taskId,
      summary: task.title,
      previousState: { task: taskPrevious, occurrenceId },
      resultVersion: updated.version,
      createdAt: now,
      undoExpiresAt: actionExpiry(),
    });
    await audit(tx, c, {
      title: "Lua concluiu tarefa",
      kind: "lua_action",
      visibility: "private",
      description: auditText(c, task.title),
      previous: { status: task.status, completed: task.completed },
    });
    return { action: { id: actionId }, taskId, summary: task.title, noChange: false };
  });
  return { actionId: result.action.id, taskId: result.taskId, title: result.summary, replayed: false, noChange: result.noChange };
}

/** Two commitments that only touch (one ends at 15h, the other starts at 15h) do not conflict. */
async function refuseCommitmentConflict(
  c: Context, day: string, startsAt: Date, endsAt: Date, moving?: { id: string; googleEventId: string | null },
) {
  const tasks = await listTasksFor(c, { ownerOnly: true });
  const taskConflict = tasks.find((task) => {
    const { date, time: start } = taskWhen(task);
    if (!date || !start || date !== day || task.completed) return false;
    const existingStart = saoPauloInstant(date, start);
    const existingEnd = task.dueTime && task.dueDate === date
      ? saoPauloInstant(date, task.dueTime)
      : new Date(existingStart.getTime() + 30 * 60_000);
    return startsAt < existingEnd && endsAt > existingStart;
  });
  const calendarConflicts = await db.select().from(lumePersonalCalendarEvents).where(and(
    eq(lumePersonalCalendarEvents.scope, c.scope),
    eq(lumePersonalCalendarEvents.userId, c.userId),
    eq(lumePersonalCalendarEvents.status, "scheduled"),
    lt(lumePersonalCalendarEvents.startsAt, endsAt),
    gt(lumePersonalCalendarEvents.endsAt, startsAt),
    moving ? ne(lumePersonalCalendarEvents.id, moving.id) : undefined,
  ));
  let googleConflict: string | null = null;
  for (const event of await listGoogleCalendarEventsForUser(c, startsAt, endsAt)) {
    if (moving?.googleEventId && event.id === moving.googleEventId) continue;
    const start = event.start?.dateTime ? new Date(event.start.dateTime) : null;
    const end = event.end?.dateTime ? new Date(event.end.dateTime) : null;
    if (start && end && startsAt < end && endsAt > start) {
      googleConflict = event.summary?.trim() || "outro evento da sua Agenda Google";
      break;
    }
  }
  if (taskConflict || calendarConflicts.length || googleConflict) {
    const conflictTitle = taskConflict?.title ?? calendarConflicts[0]?.title ?? googleConflict ?? "outro compromisso";
    throw new HttpError(409, `Há conflito com “${conflictTitle}”. Pergunte à pessoa qual horário prefere antes de ${moving ? "mudar" : "criar"}.`);
  }
}

function saoPauloTime(value: Date) {
  return new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(value);
}

/** Moves a commitment created in the Central; without a new end, it keeps the same length. */
async function rescheduleCommitment(
  c: Context, eventId: string, change: { data: string | null; inicio: string | null; fim: string | null }, toolCallId: string,
) {
  if (!toolCallId || toolCallId.length > 200) throw new HttpError(400, "Não consegui identificar esta ação com segurança.");
  const args = { compromissoId: eventId, ...change };
  const mine = and(
    eq(lumePersonalCalendarEvents.scope, c.scope), eq(lumePersonalCalendarEvents.userId, c.userId),
    eq(lumePersonalCalendarEvents.id, eventId), eq(lumePersonalCalendarEvents.status, "scheduled"),
  );
  const [event] = await db.select().from(lumePersonalCalendarEvents).where(mine).limit(1);
  if (!event) throw new HttpError(404, "Só consigo remarcar compromissos criados aqui na Central. Os do Google e as sessões mudam na própria agenda.");
  const replay = await existingCall(c, toolCallId, args);
  if (replay) return { actionId: replay.id, title: event.title, startsAt: event.startsAt, endsAt: event.endsAt, googleUpdated: true };
  const day = change.data ?? saoPauloDate(event.startsAt);
  const startsAt = saoPauloInstant(day, change.inicio ?? saoPauloTime(event.startsAt));
  const endsAt = change.fim ? saoPauloInstant(day, change.fim)
    : new Date(startsAt.getTime() + event.endsAt.getTime() - event.startsAt.getTime());
  if (endsAt <= startsAt) throw new HttpError(400, "O horário final precisa ser depois do horário inicial.");
  if (endsAt.getTime() - startsAt.getTime() > 12 * 60 * 60 * 1000) throw new HttpError(400, "O compromisso não pode durar mais de 12 horas.");
  if (startsAt.getTime() === event.startsAt.getTime() && endsAt.getTime() === event.endsAt.getTime()) {
    return { actionId: "", title: event.title, startsAt, endsAt, googleUpdated: true };
  }
  await refuseCommitmentConflict(c, day, startsAt, endsAt, event);
  const actionId = await db.transaction(async (tx) => {
    const [updated] = await tx.update(lumePersonalCalendarEvents).set({
      startsAt, endsAt, version: sql`${lumePersonalCalendarEvents.version} + 1`, updatedAt: new Date(),
    }).where(and(mine, eq(lumePersonalCalendarEvents.version, event.version))).returning();
    if (!updated) throw new HttpError(409, "O compromisso mudou em outra janela. Confira a agenda.");
    const newId = id();
    const summary = `${event.title} → ${saoPauloDateTimeLabel(startsAt)}`;
    await tx.insert(lumeLuaActions).values({
      id: newId, scope: c.scope, userId: c.userId, toolCallId, argumentsHash: actionHash(args),
      actionName: "remarcar_compromisso", resourceType: "calendar_event", resourceId: eventId, summary,
      previousState: { inicio: event.startsAt.toISOString(), fim: event.endsAt.toISOString() },
      resultVersion: updated.version, createdAt: new Date(), undoExpiresAt: actionExpiry(),
    });
    await audit(tx, c, { title: "Lua remarcou compromisso", kind: "lua_action", visibility: "private", description: auditText(c, summary) });
    return newId;
  });
  // The Central already moved it; if Google is out, the Lua says so instead of losing the change.
  const googleUpdated = await moveGoogleCalendarBlockForUser(c, event.googleEventId, startsAt, endsAt).then(() => true, () => false);
  return { actionId, title: event.title, startsAt, endsAt, googleUpdated };
}

async function createCommitment(
  c: Context,
  args: { titulo: string; descricao: string; data: string; inicio: string; fim: string },
  toolCallId: string,
) {
  if (!toolCallId || toolCallId.length > 200) throw new HttpError(400, "Não consegui identificar esta ação com segurança.");
  const digest = actionHash(args);
  const replay = await existingCall(c, toolCallId, args);
  if (replay) {
    const [event] = await db.select().from(lumePersonalCalendarEvents).where(and(
      eq(lumePersonalCalendarEvents.scope, c.scope),
      eq(lumePersonalCalendarEvents.id, replay.resourceId),
      eq(lumePersonalCalendarEvents.userId, c.userId),
    )).limit(1);
    if (!event) throw new HttpError(409, "Este compromisso já não está disponível.");
    let googleLinked = Boolean(event.googleEventId);
    if (!event.googleEventId && event.status === "scheduled") {
      const synced = await createGoogleCalendarBlockForUser(c, event.id, event);
      googleLinked = synced.connected;
      if (synced.eventId) {
        await db.update(lumePersonalCalendarEvents).set({ googleEventId: synced.eventId, updatedAt: new Date() })
          .where(and(eq(lumePersonalCalendarEvents.scope, c.scope), eq(lumePersonalCalendarEvents.id, event.id)));
      }
    }
    return { actionId: replay.id, eventId: event.id, title: event.title, startsAt: event.startsAt.toISOString(), endsAt: event.endsAt.toISOString(), googleLinked, replayed: true };
  }

  const startsAt = saoPauloInstant(args.data, args.inicio);
  let endsAt = saoPauloInstant(args.data, args.fim);
  if (endsAt <= startsAt) throw new HttpError(400, "O horário final precisa ser depois do horário inicial.");
  if (endsAt.getTime() - startsAt.getTime() > 12 * 60 * 60 * 1000) throw new HttpError(400, "O compromisso não pode durar mais de 12 horas.");

  await refuseCommitmentConflict(c, args.data, startsAt, endsAt);

  const result = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${c.scope}:${c.userId}:${toolCallId}`}))`);
    const [existing] = await tx.select().from(lumeLuaActions).where(and(
      eq(lumeLuaActions.scope, c.scope), eq(lumeLuaActions.userId, c.userId), eq(lumeLuaActions.toolCallId, toolCallId),
    )).limit(1);
    if (existing) {
      if (existing.argumentsHash !== digest) throw new HttpError(409, "Esta chamada já foi usada para outra ação.");
      const [event] = await tx.select().from(lumePersonalCalendarEvents).where(and(
        eq(lumePersonalCalendarEvents.scope, c.scope), eq(lumePersonalCalendarEvents.id, existing.resourceId),
      )).limit(1);
      if (!event) throw new HttpError(409, "Este compromisso já não está disponível.");
      return { action: existing, event };
    }
    const eventId = id();
    const now = new Date();
    const [event] = await tx.insert(lumePersonalCalendarEvents).values({
      id: eventId,
      scope: c.scope,
      userId: c.userId,
      title: args.titulo.trim(),
      description: args.descricao,
      startsAt,
      endsAt,
      status: "scheduled",
      version: 1,
      googleEventId: null,
      createdAt: now,
      updatedAt: now,
    }).returning();
    if (!event) throw new HttpError(500, "Não consegui criar o compromisso.");
    const actionId = id();
    await tx.insert(lumeLuaActions).values({
      id: actionId,
      scope: c.scope,
      userId: c.userId,
      toolCallId,
      argumentsHash: digest,
      actionName: "criar_compromisso",
      resourceType: "calendar_event",
      resourceId: eventId,
      summary: event.title,
      previousState: null,
      resultVersion: event.version,
      createdAt: now,
      undoExpiresAt: actionExpiry(),
    });
    await audit(tx, c, {
      title: "Lua criou compromisso",
      kind: "lua_action",
      visibility: "private",
      description: auditText(c, event.title),
    });
    return { action: { id: actionId }, event };
  });
  const synced = await createGoogleCalendarBlockForUser(c, result.event.id, result.event);
  if (synced.eventId) {
    await db.update(lumePersonalCalendarEvents).set({ googleEventId: synced.eventId, updatedAt: new Date() })
      .where(and(
        eq(lumePersonalCalendarEvents.scope, c.scope),
        eq(lumePersonalCalendarEvents.id, result.event.id),
        eq(lumePersonalCalendarEvents.userId, c.userId),
      ));
  }
  return {
    actionId: result.action.id,
    eventId: result.event.id,
    title: result.event.title,
    startsAt: result.event.startsAt.toISOString(),
    endsAt: result.event.endsAt.toISOString(),
    googleLinked: synced.connected,
    replayed: false,
  };
}

export async function executeLuaReadTool(c: Context, name: LuaToolName, args: Record<string, unknown>) {
  requireRole(c, ...roles);
  await requireBetaConsent(c);
  const today = businessDate();

  if (name === "buscar_tarefas") {
    const tasks = await listTasksFor(c, { ownerOnly: true });
    const query = String(args.texto ?? "").trim().toLocaleLowerCase("pt-BR");
    const weekStart = mondayOf(today);
    const weekEnd = plusDays(weekStart, 6);
    const columnBySection = new Map<string, string>();
    const sections = await db.select({ id: lumeBoardSections.id, name: lumeBoardSections.name })
      .from(lumeBoardSections).where(eq(lumeBoardSections.scope, c.scope));
    for (const section of sections) columnBySection.set(section.id, section.name);
    const filtered = tasks.filter((task) => {
      if (query && !`${task.title} ${task.description}`.toLocaleLowerCase("pt-BR").includes(query)) return false;
      if (args.status && task.status !== args.status) return false;
      if (args.coluna && columnBySection.get(task.sectionId ?? "")?.toLocaleLowerCase("pt-BR") !== String(args.coluna).toLocaleLowerCase("pt-BR")) return false;
      const { date } = taskWhen(task);
      const overdue = Boolean(date && date < today && !task.completed);
      if ((args.atrasadas || args.periodo === "atrasadas") && !overdue) return false;
      if ((args.hoje || args.periodo === "hoje") && date !== today) return false;
      if ((args.semana || args.periodo === "semana") && (!date || date < weekStart || date > weekEnd)) return false;
      return true;
    }).slice(0, 30);
    return { tarefas: filtered.map(({ id, title, description, status, completed, priority, boardId, sectionId, ...dates }) => ({
      id, titulo: title, descricao: description.slice(0, 500), status, concluida: completed, prioridade: priority,
      data: taskWhen(dates).date, horario: taskWhen(dates).time, quadroId: boardId, colunaId: sectionId,
      coluna: columnBySection.get(sectionId ?? "") ?? null,
    })) };
  }

  if (name === "ver_quadro") {
    const tasks = await listTasksFor(c, { ownerOnly: true });
    const boardRows = await db.select({
      board: lumeBoards,
      room: lumeBoardRooms,
      section: lumeBoardSections,
    }).from(lumeBoards)
      .innerJoin(lumeBoardRooms, and(eq(lumeBoardRooms.scope, c.scope), eq(lumeBoardRooms.id, lumeBoards.roomId)))
      .leftJoin(lumeBoardSections, and(eq(lumeBoardSections.scope, c.scope), eq(lumeBoardSections.boardId, lumeBoards.id)))
      .where(and(eq(lumeBoards.scope, c.scope), args.boardId ? eq(lumeBoards.id, String(args.boardId)) : undefined))
      .orderBy(asc(lumeBoards.position), asc(lumeBoardSections.position));
    const visible = boardRows.filter((row) => canViewBoard(c, row.room, row.board.id));
    const byBoard = new Map<string, {
      id: string; nome: string; colunas: Array<{ id: string; nome: string; status: string; tarefas: unknown[] }>;
    }>();
    for (const row of visible) {
      let board = byBoard.get(row.board.id);
      if (!board) {
        board = { id: row.board.id, nome: row.board.name, colunas: [] };
        byBoard.set(row.board.id, board);
      }
      if (row.section && !board.colunas.some((section) => section.id === row.section!.id)) {
        board.colunas.push({
          id: row.section.id,
          nome: row.section.name,
          status: row.section.status,
          tarefas: tasks.filter((task) => task.boardId === row.board.id && task.sectionId === row.section!.id)
            .map((task) => ({ id: task.id, titulo: task.title, status: task.status, concluida: task.completed, prazo: taskWhen(task).date })),
        });
      }
    }
    if (args.boardId && !byBoard.size) throw new HttpError(404, "Esse quadro não está disponível no seu espaço.");
    return { quadros: [...byBoard.values()] };
  }

  if (name === "ver_agenda") {
    const tasks = await listTasksFor(c, { ownerOnly: true });
    const start = typeof args.dataInicial === "string" ? args.dataInicial : today;
    const end = typeof args.dataFinal === "string" ? args.dataFinal : plusDays(start, 7);
    if (end < start || end > plusDays(start, 62)) throw new HttpError(400, "Escolha um período de até 62 dias.");
    const [events, meetings] = await Promise.all([
      db.select().from(lumePersonalCalendarEvents).where(and(
        eq(lumePersonalCalendarEvents.scope, c.scope),
        eq(lumePersonalCalendarEvents.userId, c.userId),
        eq(lumePersonalCalendarEvents.status, "scheduled"),
        lte(lumePersonalCalendarEvents.startsAt, saoPauloInstant(end, "23:59")),
        gte(lumePersonalCalendarEvents.endsAt, saoPauloInstant(start, "00:00")),
      )).orderBy(asc(lumePersonalCalendarEvents.startsAt)),
      c.role === "participant" ? listMeetingsFor(c) : Promise.resolve([]),
    ]);
    const ownTasks = tasks.filter((task) => {
      const { date, time } = taskWhen(task);
      return !task.completed && Boolean(date && time && date >= start && date <= end);
    }).map((task) => ({
      tipo: "tarefa", id: task.id, titulo: task.title, data: taskWhen(task).date,
      horario: taskWhen(task).time, status: task.status,
    }));
    const ownMeetings = meetings.filter((meeting) => {
      const date = saoPauloDate(new Date(meeting.startsAt));
      return meeting.status !== "cancelled" && date >= start && date <= end;
    }).map((meeting) => ({
      tipo: "sessao", id: meeting.id, titulo: meeting.title, dataHora: meeting.startsAt, mentor: meeting.mentor,
    }));
    const blocks = events.map((event) => ({
      tipo: "compromisso", id: event.id, titulo: event.title, inicio: event.startsAt.toISOString(), fim: event.endsAt.toISOString(),
      googleCalendar: Boolean(event.googleEventId),
    }));
    const google: Array<{ tipo: string; titulo: string; inicio: string; fim: string }> = [];
    if (c.role === "participant" || c.role === "mentor" || c.role === "admin") {
      const remote = await listGoogleCalendarEventsForUser(c, saoPauloInstant(start, "00:00"), saoPauloInstant(end, "23:59"));
      google.push(...remote.filter((event) => event.start?.dateTime && event.end?.dateTime).map((event) => ({
        tipo: "google_calendar",
        titulo: event.summary ?? "Compromisso",
        inicio: event.start!.dateTime!,
        fim: event.end!.dateTime!,
      })));
    }
    return { dataInicial: start, dataFinal: end, compromissos: [...blocks, ...ownTasks, ...ownMeetings, ...google] };
  }

  if (name === "ver_sessoes") {
    if (c.role !== "participant" || !c.participantId) {
      return { sessoes: [], observacao: "A Lua não consulta sessões de participantes para contas de equipe." };
    }
    const start = typeof args.dataInicial === "string" ? args.dataInicial : today;
    const end = typeof args.dataFinal === "string" ? args.dataFinal : plusDays(start, 365);
    if (end < start || end > plusDays(start, 730)) throw new HttpError(400, "Escolha um período de até dois anos.");
    const rows = await listMeetingsFor(c);
    return { sessoes: rows.filter((meeting) => {
      const date = saoPauloDate(new Date(meeting.startsAt));
      return date >= start && date <= end;
    }).map((meeting) => ({
      titulo: meeting.title,
      dataHora: meeting.startsAt,
      mentor: meeting.mentor,
      status: meeting.status,
      comentarioVisivel: meeting.summary || null,
    })) };
  }

  if (name === "ver_piso_e_semana") {
    if (c.role !== "participant" || !c.participantId) {
      return { piso: [], checkin: null, compromissoDaSemana: null };
    }
    const [journey] = await db.select({ id: lumeEnrollments.id }).from(lumeEnrollments).where(and(
      eq(lumeEnrollments.scope, c.scope),
      eq(lumeEnrollments.participantId, c.participantId),
      eq(lumeEnrollments.productId, "jornada"),
      lte(lumeEnrollments.ecosystemStart, today),
      gte(lumeEnrollments.ecosystemEnd, today),
    )).limit(1);
    if (!journey) return { piso: [], checkin: null, compromissoDaSemana: null };
    const weekStart = mondayOf(today);
    const [floor, [checkin], [commitment], [person]] = await Promise.all([
      db.select({ behavior: lumeFloorItems.behavior, pillar: lumeFloorItems.pillar, position: lumeFloorItems.position })
        .from(lumeFloorItems).where(and(
          eq(lumeFloorItems.scope, c.scope),
          eq(lumeFloorItems.participantId, c.participantId),
          eq(lumeFloorItems.active, true),
        )).orderBy(asc(lumeFloorItems.position)),
      db.select().from(lumeFloorCheckins).where(and(
        eq(lumeFloorCheckins.scope, c.scope),
        eq(lumeFloorCheckins.participantId, c.participantId),
        eq(lumeFloorCheckins.checkinDate, today),
      )).limit(1),
      db.select().from(lumeFloorWeeklyCommitments).where(and(
        eq(lumeFloorWeeklyCommitments.scope, c.scope),
        eq(lumeFloorWeeklyCommitments.participantId, c.participantId),
        eq(lumeFloorWeeklyCommitments.weekStart, weekStart),
      )).orderBy(desc(lumeFloorWeeklyCommitments.version)).limit(1),
      db.select({ pointB: lumeParticipants.pointB }).from(lumeParticipants).where(and(
        eq(lumeParticipants.scope, c.scope),
        eq(lumeParticipants.id, c.participantId),
      )).limit(1),
    ]);
    return {
      piso: floor.map(({ behavior, pillar }) => ({ comportamento: behavior, pilar: pillar })),
      checkin: checkin ? { data: checkin.checkinDate, feito: checkin.completed, estado: checkin.state } : null,
      compromissoDaSemana: commitment?.text ?? null,
      pontoB: person?.pointB?.slice(0, 500) ?? null,
    };
  }
  throw new HttpError(400, "Esta ferramenta não é de leitura.");
}

export async function executeLuaImmediateTool(
  c: Context,
  name: LuaToolName,
  args: Record<string, unknown>,
  input: { toolCallId: string; message: string; contextBoardId?: string | null; explicitCreate?: boolean },
) {
  requireRole(c, ...roles);
  await requireBetaConsent(c);
  if (name === "criar_tarefa") {
    if (!input.explicitCreate && !luaActionExplicitlyRequested(input.message, "create")) return { confirmationRequired: true, message: "A pessoa ainda não pediu explicitamente para criar essa tarefa. Pergunte antes de gravar." };
    const requestedBoard = typeof args.quadroId === "string" && args.quadroId ? args.quadroId : null;
    const requestedSection = typeof args.colunaId === "string" && args.colunaId ? args.colunaId : null;
    const destination = await resolveLuaDestination(
      c,
      requestedBoard ?? (requestedSection ? null : input.contextBoardId ?? null),
      requestedSection,
    );
    const result = await createOwnTask(c, {
      titulo: String(args.titulo),
      descricao: String(args.descricao ?? ""),
      data: typeof args.data === "string" ? args.data : null,
      horario: typeof args.horario === "string" ? args.horario : null,
    }, input.toolCallId, false, destination);
    return {
      done: true,
      actionId: result.actionId,
      undoExpiresInHours: 24,
      taskId: result.taskId,
      titulo: result.title,
      onde: destination ? `${destination.boardName} · ${destination.sectionName}` : "caixa de entrada",
      ...(args.data ? { dataPorExtenso: actionDateLabel(String(args.data)) } : {}),
      ...(args.horario ? { horario: args.horario } : {}),
    };
  }
  if (name === "criar_lembrete") {
    if (!luaActionExplicitlyRequested(input.message, "reminder")) return { confirmationRequired: true, message: "A pessoa ainda não pediu explicitamente para criar esse lembrete. Pergunte antes de gravar." };
    const result = await createOwnTask(c, {
      titulo: String(args.titulo),
      descricao: String(args.descricao ?? ""),
      data: String(args.data),
      horario: String(args.horario),
    }, input.toolCallId, true);
    return {
      done: true,
      actionId: result.actionId,
      undoExpiresInHours: 24,
      taskId: result.taskId,
      titulo: result.title,
      quando: saoPauloDateTimeLabel(saoPauloInstant(String(args.data), String(args.horario))),
    };
  }
  if (name === "criar_compromisso") {
    if (!luaActionExplicitlyRequested(input.message, "commitment")) return { confirmationRequired: true, message: "A pessoa ainda não pediu explicitamente para criar esse compromisso. Pergunte antes de gravar." };
    const result = await createCommitment(c, {
      titulo: String(args.titulo),
      descricao: String(args.descricao ?? ""),
      data: String(args.data),
      inicio: String(args.inicio),
      fim: String(args.fim),
    }, input.toolCallId);
    return {
      ...result,
      quando: `${saoPauloDateTimeLabel(new Date(result.startsAt))} até ${saoPauloDateTimeLabel(new Date(result.endsAt))}`,
    };
  }
  if (name === "concluir_tarefa") {
    if (!luaActionExplicitlyRequested(input.message, "complete")) return { confirmationRequired: true, message: "A pessoa ainda não pediu explicitamente para concluir essa tarefa. Pergunte antes de alterar." };
    const taskId = String(args.tarefaId);
    const result = await completeOwnTask(c, taskId, input.toolCallId);
    await syncEpisodesWithTask(c, taskId);
    return { done: true, actionId: result.actionId || null, undoExpiresInHours: result.actionId ? 24 : 0, taskId, titulo: result.title, alreadyCompleted: Boolean(result.noChange) };
  }
  if (name === "atualizar_tarefa") {
    // Day and time change at once on a clear order; anything else in the card still waits for a tap.
    if (!luaActionExplicitlyRequested(input.message, "reschedule") || !await onlyReschedules(c, args)) return { confirmationRequired: true };
    const result = await rescheduleOwnTask(c, String(args.tarefaId), {
      data: typeof args.data === "string" ? args.data : null,
      horario: typeof args.horario === "string" ? args.horario : null,
    }, input.toolCallId);
    if (result.kind === "tap") return { confirmationRequired: true };
    if (result.kind === "ask") return { needsClarification: true, question: `“${result.title}” ainda não tem dia. Pergunte para que dia é esse horário.` };
    return {
      done: true,
      actionId: result.actionId || null,
      undoExpiresInHours: result.actionId ? 24 : 0,
      taskId: String(args.tarefaId),
      titulo: result.title,
      ...(result.date ? { dataPorExtenso: actionDateLabel(result.date) } : {}),
      horario: result.time,
      jaEstavaAssim: !result.actionId,
    };
  }
  if (name === "remarcar_compromisso") {
    if (!args.data && !args.inicio && !args.fim) return { needsClarification: true, question: "Pergunte para que dia ou horário a pessoa quer mudar." };
    if (!luaActionExplicitlyRequested(input.message, "reschedule")) return { needsClarification: true, question: "A pessoa ainda não pediu claramente para mudar. Pergunte em uma frase se pode mudar, dizendo o novo dia e horário." };
    const result = await rescheduleCommitment(c, String(args.compromissoId), {
      data: typeof args.data === "string" ? args.data : null,
      inicio: typeof args.inicio === "string" ? args.inicio : null,
      fim: typeof args.fim === "string" ? args.fim : null,
    }, input.toolCallId);
    return {
      done: true,
      actionId: result.actionId || null,
      undoExpiresInHours: result.actionId ? 24 : 0,
      titulo: result.title,
      quando: `${saoPauloDateTimeLabel(result.startsAt)} até ${saoPauloTime(result.endsAt)}`,
      jaEstavaAssim: !result.actionId,
      ...(result.googleUpdated ? {} : { aviso: "Mudou na Central, mas não consegui atualizar o Google Agenda. Diga isso à pessoa." }),
    };
  }
  if (name === "mover_tarefa") {
    if (!luaActionExplicitlyRequested(input.message, "move")) return { confirmationRequired: true, message: "A pessoa ainda não pediu claramente para mover essa tarefa. Pergunte antes de alterar." };
    const taskId = String(args.tarefaId);
    const boardId = typeof args.quadroId === "string" && args.quadroId ? args.quadroId : null;
    const sectionId = typeof args.colunaId === "string" && args.colunaId ? args.colunaId : null;
    const destination = await resolveLuaDestination(c, boardId, sectionId);
    const result = await moveOwnTask(c, taskId, destination, input.toolCallId);
    if (destination?.status === "done") await syncEpisodesWithTask(c, taskId);
    return {
      done: true,
      actionId: result.actionId || null,
      undoExpiresInHours: result.actionId ? 24 : 0,
      taskId,
      titulo: result.title,
      onde: destination ? `${destination.boardName} · ${destination.sectionName}` : "caixa de entrada",
      jaEstavaAli: Boolean(result.noChange),
    };
  }
  return null;
}

export async function listLuaUndoActions(c: Context) {
  requireRole(c, ...roles);
  await requireBetaConsent(c);
  const rows = await db.select().from(lumeLuaActions).where(and(
    eq(lumeLuaActions.scope, c.scope),
    eq(lumeLuaActions.userId, c.userId),
    gte(lumeLuaActions.undoExpiresAt, new Date()),
  )).orderBy(desc(lumeLuaActions.createdAt)).limit(20);
  return rows.map((row) => ({
    id: row.id,
    action: row.actionName,
    title: row.summary,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.undoExpiresAt.toISOString(),
    undone: Boolean(row.undoneAt),
  }));
}

export async function undoLuaAction(c: Context, actionId: string) {
  requireRole(c, ...roles);
  await requireBetaConsent(c);
  const [candidate] = await db.select().from(lumeLuaActions).where(and(
    eq(lumeLuaActions.scope, c.scope),
    eq(lumeLuaActions.userId, c.userId),
    eq(lumeLuaActions.id, actionId),
  )).limit(1);
  if (!candidate) throw new HttpError(404, "Essa ação não está disponível.");
  if (candidate.undoneAt) return { undone: true };
  if (candidate.undoExpiresAt.getTime() < Date.now()) throw new HttpError(409, "O prazo para desfazer esta ação terminou.");

  if (candidate.resourceType === "calendar_event") {
    const [event] = await db.select().from(lumePersonalCalendarEvents).where(and(
      eq(lumePersonalCalendarEvents.scope, c.scope),
      eq(lumePersonalCalendarEvents.userId, c.userId),
      eq(lumePersonalCalendarEvents.id, candidate.resourceId),
    )).limit(1);
    if (!event) throw new HttpError(404, "O compromisso não está mais disponível.");
    if (event.version !== candidate.resultVersion || event.status !== "scheduled") {
      throw new HttpError(409, "O compromisso mudou desde então. Confira a agenda antes de desfazer.");
    }
    const before = candidate.actionName === "remarcar_compromisso" ? candidate.previousState as { inicio: string; fim: string } | null : null;
    if (before) await moveGoogleCalendarBlockForUser(c, event.googleEventId, new Date(before.inicio), new Date(before.fim));
    else await cancelGoogleCalendarBlockForUser(c, event.googleEventId);
  }

  await db.transaction(async (tx) => {
    await tx.execute(sql`select id from lume_lua_actions where scope=${c.scope} and id=${actionId} for update`);
    const [current] = await tx.select().from(lumeLuaActions).where(and(
      eq(lumeLuaActions.scope, c.scope),
      eq(lumeLuaActions.userId, c.userId),
      eq(lumeLuaActions.id, actionId),
    )).limit(1);
    if (!current) throw new HttpError(404, "Essa ação não está disponível.");
    if (current.undoneAt) return;
    if (current.undoExpiresAt.getTime() < Date.now()) throw new HttpError(409, "O prazo para desfazer esta ação terminou.");
    if (current.resourceType === "task" && current.actionName === "concluir_tarefa") {
      const [task] = await tx.select().from(lumeTasks).where(and(
        eq(lumeTasks.scope, c.scope),
        eq(lumeTasks.id, current.resourceId),
        eq(lumeTasks.ownerId, c.userId),
      )).for("update").limit(1);
      const previous = current.previousState as { task?: typeof task; occurrenceId?: string | null } | null;
      if (!task || !previous?.task || task.version !== current.resultVersion) {
        throw new HttpError(409, "A tarefa mudou desde então. Confira o estado atual antes de desfazer.");
      }
      const original = previous.task;
      await tx.update(lumeTasks).set({
        status: original.status,
        completed: original.completed,
        agendaDate: original.agendaDate,
        agendaConfigured: original.agendaConfigured,
        version: sql`${lumeTasks.version} + 1`,
      }).where(and(
        eq(lumeTasks.scope, c.scope),
        eq(lumeTasks.id, task.id),
        eq(lumeTasks.version, task.version),
      ));
      if (previous.occurrenceId) {
        await tx.update(lumeTaskOccurrences).set({ reopenedAt: new Date() }).where(and(
          eq(lumeTaskOccurrences.scope, c.scope),
          eq(lumeTaskOccurrences.id, previous.occurrenceId),
          eq(lumeTaskOccurrences.taskId, task.id),
        ));
      }
      await audit(tx, c, {
        title: "Lua desfez conclusão de tarefa",
        kind: "lua_action",
        visibility: "private",
        description: auditText(c, task.title),
      });
    } else if (current.resourceType === "task" && current.actionName === "mover_tarefa") {
      const [task] = await tx.select().from(lumeTasks).where(and(
        eq(lumeTasks.scope, c.scope),
        eq(lumeTasks.id, current.resourceId),
        eq(lumeTasks.ownerId, c.userId),
      )).for("update").limit(1);
      const previous = (current.previousState as { move?: { boardId: string | null; sectionId: string | null; status: string; completed: boolean | null; position: number } } | null)?.move;
      if (!task || !previous || task.version !== current.resultVersion || task.archived) {
        throw new HttpError(409, "A tarefa mudou desde então. Confira o estado atual antes de desfazer.");
      }
      await tx.update(lumeTasks).set({
        boardId: previous.boardId,
        sectionId: previous.sectionId,
        status: previous.status as typeof task.status,
        completed: previous.completed,
        position: previous.position,
        version: sql`${lumeTasks.version} + 1`,
      }).where(and(eq(lumeTasks.scope, c.scope), eq(lumeTasks.id, task.id), eq(lumeTasks.version, task.version)));
      await audit(tx, c, {
        title: "Lua desfez movimentação de tarefa",
        kind: "lua_action",
        visibility: "private",
        description: auditText(c, task.title),
      });
    } else if (current.resourceType === "task" && current.actionName === "atualizar_tarefa") {
      const [task] = await tx.select().from(lumeTasks).where(and(
        eq(lumeTasks.scope, c.scope), eq(lumeTasks.id, current.resourceId), eq(lumeTasks.ownerId, c.userId),
      )).for("update").limit(1);
      const previous = current.previousState as PreviousWhen | null;
      if (!task || !previous?.quando || task.version !== current.resultVersion || task.archived) {
        throw new HttpError(409, "A tarefa mudou desde então. Confira o estado atual antes de desfazer.");
      }
      await tx.update(lumeTasks).set({
        ...whenFields(previous.quando.field, previous.quando.date, previous.quando.time),
        version: sql`${lumeTasks.version} + 1`,
      }).where(and(eq(lumeTasks.scope, c.scope), eq(lumeTasks.id, task.id), eq(lumeTasks.version, task.version)));
      for (const reminder of previous.lembretes ?? []) {
        await tx.update(lumePersonalReminders).set({
          remindAt: new Date(reminder.remindAt), readAt: reminder.readAt ? new Date(reminder.readAt) : null,
        }).where(and(
          eq(lumePersonalReminders.scope, c.scope), eq(lumePersonalReminders.userId, c.userId), eq(lumePersonalReminders.id, reminder.id),
        ));
      }
      await audit(tx, c, {
        title: "Lua desfez mudança de data", kind: "lua_action", visibility: "private", description: auditText(c, task.title),
      });
    } else if (current.resourceType === "task") {
      const [task] = await tx.select().from(lumeTasks).where(and(
        eq(lumeTasks.scope, c.scope),
        eq(lumeTasks.id, current.resourceId),
        eq(lumeTasks.ownerId, c.userId),
      )).for("update").limit(1);
      if (!task || task.version !== current.resultVersion || task.archived) {
        throw new HttpError(409, "A tarefa mudou desde então. Confira o estado atual antes de desfazer.");
      }
      await tx.update(lumeTasks).set({ archived: true, version: sql`${lumeTasks.version} + 1` })
        .where(and(eq(lumeTasks.scope, c.scope), eq(lumeTasks.id, task.id), eq(lumeTasks.version, task.version)));
      await tx.delete(lumePersonalReminders).where(and(
        eq(lumePersonalReminders.scope, c.scope),
        eq(lumePersonalReminders.actionId, current.id),
      ));
      await audit(tx, c, {
        title: "Lua desfez criação de tarefa",
        kind: "lua_action",
        visibility: "private",
        description: auditText(c, task.title),
      });
    } else {
      const before = current.actionName === "remarcar_compromisso" ? current.previousState as { inicio: string; fim: string } | null : null;
      const [event] = await tx.update(lumePersonalCalendarEvents).set({
        ...(before ? { startsAt: new Date(before.inicio), endsAt: new Date(before.fim) } : { status: "cancelled" }),
        version: sql`${lumePersonalCalendarEvents.version} + 1`,
        updatedAt: new Date(),
      }).where(and(
        eq(lumePersonalCalendarEvents.scope, c.scope),
        eq(lumePersonalCalendarEvents.id, current.resourceId),
        eq(lumePersonalCalendarEvents.userId, c.userId),
        eq(lumePersonalCalendarEvents.version, current.resultVersion ?? 0),
        eq(lumePersonalCalendarEvents.status, "scheduled"),
      )).returning();
      if (!event) throw new HttpError(409, "O compromisso mudou desde então. Confira a agenda antes de desfazer.");
      await audit(tx, c, {
        title: before ? "Lua desfez mudança de compromisso" : "Lua desfez compromisso",
        kind: "lua_action",
        visibility: "private",
        description: auditText(c, event.title),
      });
    }
    await tx.update(lumeLuaActions).set({ undoneAt: new Date(), previousState: null }).where(and(
      eq(lumeLuaActions.scope, c.scope),
      eq(lumeLuaActions.id, current.id),
      sql`${lumeLuaActions.undoneAt} is null`,
    ));
  });
  return { undone: true };
}

export function actionDateLabel(value: string) {
  const date = new Date(`${value}T12:00:00-03:00`);
  return new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "full" }).format(date);
}
