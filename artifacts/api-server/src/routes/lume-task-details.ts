import { Router } from "express";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db, lumeTaskComments as comments, lumeTaskChecklistItems as items, lumeBoards as boards, lumeBoardRooms as rooms, type TaskChecklistItemRow, type TaskCommentRow } from "@workspace/db";
import * as V from "@workspace/api-zod";
import { context, HttpError, requireRole, type Context } from "../lib/lume-context";
import { id, mustTask, type Tx } from "../lib/lume-data";
import { canViewBoard } from "../lib/lume-board-access";

const router = Router();
const editable = (c: Context) => requireRole(c, "admin", "mentor", "professional", "operational", "participant");
const commentDto = ({ id, taskId, authorName, body, createdAt }: TaskCommentRow) => ({ id, taskId, authorName, body, createdAt: createdAt.toISOString() });
const itemDto = ({ scope: _scope, createdAt: _createdAt, ...item }: TaskChecklistItemRow) => item;
const taskFilter = (scope: string, taskId: string) => and(eq(items.scope, scope), eq(items.taskId, taskId));

function calendarDate(value?: string | null) {
  if (value == null) return value;
  const date = new Date(`${value}T12:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new HttpError(400, "Informe uma data válida.");
  }
  return value;
}

async function lockTask(tx: Tx, c: Context, taskId: string) {
  await tx.execute(sql`select id from lume_tasks where scope=${c.scope} and id=${taskId} for update`);
  // Check permission again after acquiring the lock, including concurrent archiving.
  await accessibleTask(c, taskId, tx);
}

async function accessibleTask(c: Context, taskId: string, query: typeof db | Tx = db) {
  const task = await mustTask(c, taskId, query);
  if (task.boardId) {
    const [found] = await query.select({ room: rooms, boardId: boards.id }).from(boards)
      .innerJoin(rooms, and(eq(rooms.id, boards.roomId), eq(rooms.scope, c.scope)))
      .where(and(eq(boards.id, task.boardId), eq(boards.scope, c.scope)));
    if (!found || !canViewBoard(c, found.room, found.boardId)) throw new HttpError(404, "Tarefa não encontrada ou sem acesso.");
  }
}

// A parent's version also guards its whole branch against deleting unseen edits.
async function bumpAncestors(tx: Tx, scope: string, taskId: string, parentId: string | null, rows: TaskChecklistItemRow[]) {
  const ancestors: string[] = [];
  let current = parentId;
  while (current && ancestors.length < 8 && !ancestors.includes(current)) {
    ancestors.push(current);
    current = rows.find((row) => row.id === current)?.parentId ?? null;
  }
  if (ancestors.length) await tx.update(items).set({ version: sql`${items.version} + 1` })
    .where(and(taskFilter(scope, taskId), inArray(items.id, ancestors)));
}

router.get("/tasks/:id/details", async (req, res): Promise<void> => {
  const c = context(res);
  const { id: taskId } = V.GetTaskDetailsParams.parse(req.params);
  await accessibleTask(c, taskId);
  const [commentRows, checklistItems] = await Promise.all([
    db.select().from(comments).where(and(eq(comments.scope, c.scope), eq(comments.taskId, taskId))).orderBy(asc(comments.createdAt), asc(comments.id)),
    db.select().from(items).where(taskFilter(c.scope, taskId)).orderBy(asc(items.position), asc(items.createdAt), asc(items.id)),
  ]);
  res.json(V.GetTaskDetailsResponse.parse({ comments: commentRows.map(commentDto), checklistItems: checklistItems.map(itemDto) }));
});

router.post("/tasks/:id/comments", async (req, res): Promise<void> => {
  const c = context(res); editable(c);
  const { id: taskId } = V.CreateTaskCommentParams.parse(req.params);
  const data = V.CreateTaskCommentBody.parse(req.body);
  const body = data.body.trim();
  if (!body) throw new HttpError(400, "Escreva um comentário antes de enviar.");
  const result = await db.transaction(async (tx) => {
    await lockTask(tx, c, taskId);
    const [existing] = await tx.select().from(comments).where(and(
      eq(comments.scope, c.scope), eq(comments.taskId, taskId),
      eq(comments.authorId, c.userId), eq(comments.requestId, data.requestId),
    ));
    if (existing) {
      if (existing.body !== body) throw new HttpError(409, "Este envio já foi utilizado para outro comentário.");
      return existing;
    }
    const [created] = await tx.insert(comments).values({ id: id(), scope: c.scope, taskId, authorId: c.userId, authorName: c.name, body, requestId: data.requestId }).returning();
    return created!;
  });
  res.status(201).json(V.CreateTaskCommentResponse.parse(commentDto(result)));
});

router.post("/tasks/:id/checklist-items", async (req, res): Promise<void> => {
  const c = context(res); editable(c);
  const { id: taskId } = V.CreateTaskChecklistItemParams.parse(req.params);
  const data = V.CreateTaskChecklistItemBody.parse(req.body);
  if (!data.title.trim()) throw new HttpError(400, "Dê um nome à etapa.");
  const scheduledDate = calendarDate(data.scheduledDate);
  if (data.scheduledTime && !scheduledDate) throw new HttpError(400, "Escolha uma data para informar o horário.");
  const created = await db.transaction(async (tx) => {
    await lockTask(tx, c, taskId);
    const rows = await tx.select().from(items).where(taskFilter(c.scope, taskId));
    if (rows.length >= 200) throw new HttpError(409, "Esta tarefa pode ter até 200 etapas e microtarefas.");
    let depth = 1;
    let parentId = data.parentId ?? null;
    if (!parentId && data.kind !== "checklist") throw new HttpError(400, "Crie um checklist para organizar as microtarefas.");
    const seen = new Set<string>();
    while (parentId) {
      const parent = rows.find((row) => row.id === parentId);
      if (!parent) throw new HttpError(400, "A etapa selecionada não pertence a esta tarefa.");
      if (seen.has(parent.id)) throw new HttpError(409, "A estrutura do checklist precisa ser revisada.");
      seen.add(parent.id);
      depth++;
      parentId = parent.parentId;
    }
    if (depth > 8) throw new HttpError(409, "Use até 8 níveis de etapas dentro do checklist.");
    await bumpAncestors(tx, c.scope, taskId, data.parentId ?? null, rows);
    const [row] = await tx.insert(items).values({
      id: id(), scope: c.scope, taskId, parentId: data.parentId ?? null,
      kind: data.kind, title: data.title.trim(), durationMinutes: data.durationMinutes ?? null,
      scheduledDate: scheduledDate ?? null, scheduledTime: data.scheduledTime ?? null,
      position: Math.max(-1, ...rows.map((item) => item.position)) + 1,
    }).returning();
    return row!;
  });
  res.status(201).json(V.CreateTaskChecklistItemResponse.parse(itemDto(created)));
});

router.patch("/tasks/:id/checklist-items/:itemId", async (req, res): Promise<void> => {
  const c = context(res); editable(c);
  const { id: taskId, itemId } = V.UpdateTaskChecklistItemParams.parse(req.params);
  const { version, ...data } = V.UpdateTaskChecklistItemBody.parse(req.body);
  if (!Object.keys(data).length) throw new HttpError(400, "Informe a alteração.");
  if (data.title !== undefined && !data.title.trim()) throw new HttpError(400, "Dê um nome à etapa.");
  const scheduledDate = calendarDate(data.scheduledDate);
  const updated = await db.transaction(async (tx) => {
    await lockTask(tx, c, taskId);
    const rows = await tx.select().from(items).where(taskFilter(c.scope, taskId));
    const before = rows.find((item) => item.id === itemId);
    if (!before) throw new HttpError(404, "Etapa não encontrada.");
    const nextDate = scheduledDate !== undefined ? scheduledDate : before.scheduledDate;
    if (data.scheduledTime && !nextDate) throw new HttpError(400, "Escolha uma data para informar o horário.");
    const nextTime = nextDate ? (data.scheduledTime !== undefined ? data.scheduledTime : before.scheduledTime) : null;
    const [row] = await tx.update(items).set({
      ...data, ...(data.title !== undefined ? { title: data.title.trim() } : {}),
      ...(scheduledDate !== undefined ? { scheduledDate } : {}),
      scheduledTime: nextTime,
      version: sql`${items.version} + 1`,
    }).where(and(taskFilter(c.scope, taskId), eq(items.id, itemId), eq(items.version, version))).returning();
    if (!row) throw new HttpError(409, "Esta etapa mudou. Recarregue antes de salvar.");
    await bumpAncestors(tx, c.scope, taskId, before.parentId, rows);
    return row;
  });
  res.json(V.UpdateTaskChecklistItemResponse.parse(itemDto(updated)));
});

router.delete("/tasks/:id/checklist-items/:itemId", async (req, res): Promise<void> => {
  const c = context(res); editable(c);
  const { id: taskId, itemId } = V.DeleteTaskChecklistItemParams.parse(req.params);
  const { version } = V.DeleteTaskChecklistItemBody.parse(req.body);
  await db.transaction(async (tx) => {
    await lockTask(tx, c, taskId);
    const rows = await tx.select().from(items).where(taskFilter(c.scope, taskId));
    const before = rows.find((item) => item.id === itemId);
    if (!before) throw new HttpError(404, "Etapa não encontrada.");
    if (before.version !== version) throw new HttpError(409, "Esta etapa mudou. Recarregue antes de remover.");
    const branch = new Set([itemId]);
    for (let pass = 0; pass < 8; pass++) for (const row of rows) if (row.parentId && branch.has(row.parentId)) branch.add(row.id);
    await bumpAncestors(tx, c.scope, taskId, before.parentId, rows);
    await tx.delete(items).where(and(taskFilter(c.scope, taskId), inArray(items.id, [...branch])));
  });
  res.sendStatus(204);
});

export default router;
