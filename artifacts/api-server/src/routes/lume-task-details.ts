import { Router } from "express";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db, lumeTaskComments as comments, lumeTaskChecklistItems as items, lumeTaskAttachments as attachments, lumeBoards as boards, lumeBoardRooms as rooms, type TaskChecklistItemRow, type TaskCommentRow } from "@workspace/db";
import * as V from "@workspace/api-zod";
import { context, HttpError, requireRole, type Context } from "../lib/lume-context";
import { id, mustTask, type Tx } from "../lib/lume-data";
import { canViewBoard } from "../lib/lume-board-access";

const router = Router();
const editable = (c: Context) => requireRole(c, "admin", "mentor", "professional", "operational", "participant");
const commentImageTypes = new Set(["image/png", "image/jpeg", "image/webp"]);
const commentAttachmentDto = (row: typeof attachments.$inferSelect) => ({
  id: row.id,
  name: row.name,
  size: row.size,
  contentType: row.contentType,
  createdAt: row.createdAt.toISOString(),
  downloadUrl: `/api/lume/tasks/${encodeURIComponent(row.taskId)}/attachments/${encodeURIComponent(row.id)}`,
});
const commentDto = (row: TaskCommentRow, files: (typeof attachments.$inferSelect)[] = []) => ({
  id: row.id,
  taskId: row.taskId,
  authorName: row.authorName,
  body: row.body,
  createdAt: row.createdAt.toISOString(),
  attachments: files.map(commentAttachmentDto),
});
const itemDto = ({ scope: _scope, createdAt: _createdAt, ...item }: TaskChecklistItemRow) => item;
const taskFilter = (scope: string, taskId: string) => and(eq(items.scope, scope), eq(items.taskId, taskId));

async function commentsWithAttachments(query: typeof db | Tx, scope: string, taskId: string, rows: TaskCommentRow[]) {
  if (!rows.length) return [];
  const fileRows = await query.select().from(attachments).where(and(
    eq(attachments.scope, scope),
    eq(attachments.taskId, taskId),
    inArray(attachments.commentId, rows.map((row) => row.id)),
    eq(attachments.ready, true),
  )).orderBy(asc(attachments.createdAt), asc(attachments.id));
  const byComment = new Map<string, (typeof fileRows)>();
  for (const file of fileRows) {
    if (!file.commentId) continue;
    const list = byComment.get(file.commentId) ?? [];
    list.push(file);
    byComment.set(file.commentId, list);
  }
  return rows.map((row) => commentDto(row, byComment.get(row.id) ?? []));
}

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
  const commentDtos = await commentsWithAttachments(db, c.scope, taskId, commentRows);
  res.json(V.GetTaskDetailsResponse.parse({ comments: commentDtos, checklistItems: checklistItems.map(itemDto) }));
});

router.post("/tasks/:id/comments", async (req, res): Promise<void> => {
  const c = context(res); editable(c);
  const { id: taskId } = V.CreateTaskCommentParams.parse(req.params);
  const data = V.CreateTaskCommentBody.parse(req.body);
  const body = data.body.trim();
  const attachmentIds = data.attachmentIds ?? [];
  if (!body && !attachmentIds.length) throw new HttpError(400, "Escreva um comentário ou adicione uma imagem.");
  const result = await db.transaction(async (tx) => {
    await lockTask(tx, c, taskId);
    const [existing] = await tx.select().from(comments).where(and(
      eq(comments.scope, c.scope), eq(comments.taskId, taskId),
      eq(comments.authorId, c.userId), eq(comments.requestId, data.requestId),
    ));
    if (existing) {
      const linked = await tx.select({ id: attachments.id }).from(attachments).where(and(
        eq(attachments.scope, c.scope), eq(attachments.taskId, taskId), eq(attachments.commentId, existing.id),
      ));
      const previousIds = linked.map((row) => row.id).sort();
      if (existing.body !== body || previousIds.join(",") !== [...attachmentIds].sort().join(",")) {
        throw new HttpError(409, "Este envio já foi utilizado para outro comentário.");
      }
      return existing;
    }
    if (attachmentIds.length) {
      const files = await tx.select().from(attachments).where(and(
        eq(attachments.scope, c.scope),
        eq(attachments.taskId, taskId),
        inArray(attachments.id, attachmentIds),
      )).for("update");
      if (files.length !== attachmentIds.length) throw new HttpError(404, "Uma das imagens não está disponível nesta tarefa.");
      for (const file of files) {
        if (file.ownerId !== c.userId) throw new HttpError(404, "Uma das imagens não está disponível nesta tarefa.");
        if (!file.ready) throw new HttpError(409, "Aguarde o envio da imagem antes de comentar.");
        if (file.commentId) throw new HttpError(409, "Uma das imagens já foi usada em outro comentário.");
        if (!commentImageTypes.has(file.contentType)) throw new HttpError(400, "Comentários aceitam somente PNG, JPEG ou WebP.");
      }
    }
    const commentId = id();
    const [created] = await tx.insert(comments).values({ id: commentId, scope: c.scope, taskId, authorId: c.userId, authorName: c.name, body, requestId: data.requestId }).returning();
    if (attachmentIds.length) {
      await tx.update(attachments).set({ commentId })
        .where(and(eq(attachments.scope, c.scope), eq(attachments.taskId, taskId), inArray(attachments.id, attachmentIds)));
    }
    return created!;
  });
  const [dto] = await commentsWithAttachments(db, c.scope, taskId, [result]);
  res.status(201).json(V.CreateTaskCommentResponse.parse(dto));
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
