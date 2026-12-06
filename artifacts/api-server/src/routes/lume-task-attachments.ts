import { randomUUID } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { Router } from "express";
import { and, count, eq, isNull } from "drizzle-orm";
import { db, lumeTaskAttachments as attachments } from "@workspace/db";
import * as V from "@workspace/api-zod";
import { context, HttpError } from "../lib/lume-context";
import { mustTask, id } from "../lib/lume-data";
import { canManageRoom } from "../lib/lume-board-access";
import { ObjectStorageService } from "../lib/objectStorage";
import { matchesFileSignature } from "../lib/file-signature";
import { lumeBoardRooms, lumeBoards } from "@workspace/db";

const router = Router();
const storage = new ObjectStorageService();
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_ATTACHMENTS_PER_TASK = 25;
const ALLOWED_TYPES = new Set([
  "image/png", "image/jpeg", "image/webp", "application/pdf", "text/plain", "text/csv",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
]);

function attachmentDto(row: typeof attachments.$inferSelect, canDelete: boolean) {
  return {
    id: row.id,
    taskId: row.taskId,
    name: row.name,
    size: row.size,
    contentType: row.contentType,
    createdAt: row.createdAt.toISOString(),
    downloadUrl: `/api/lume/tasks/${encodeURIComponent(row.taskId)}/attachments/${encodeURIComponent(row.id)}`,
    canDelete,
  };
}

async function accessibleAttachment(c: ReturnType<typeof context>, attachmentId: string) {
  const [row] = await db.select().from(attachments).where(and(eq(attachments.scope, c.scope), eq(attachments.id, attachmentId)));
  if (!row || !row.ready) throw new HttpError(404, "Anexo não encontrado.");
  await mustTask(c, row.taskId);
  return row;
}

router.get("/tasks/:id/attachments", async (req, res) => {
  const c = context(res);
  const { id: taskId } = V.ListTaskAttachmentsParams.parse(req.params);
  const task = await mustTask(c, taskId);
  const rows = await db.select().from(attachments).where(and(
    eq(attachments.scope, c.scope),
    eq(attachments.taskId, taskId),
    eq(attachments.ready, true),
    isNull(attachments.commentId),
  ));
  let boardManager = false;
  if (task.boardId) {
    const [found] = await db.select({ room: lumeBoardRooms }).from(lumeBoards)
      .innerJoin(lumeBoardRooms, and(eq(lumeBoardRooms.scope, c.scope), eq(lumeBoardRooms.id, lumeBoards.roomId)))
      .where(and(eq(lumeBoards.scope, c.scope), eq(lumeBoards.id, task.boardId)));
    boardManager = Boolean(found && canManageRoom(c, found.room));
  }
  res.json(V.ListTaskAttachmentsResponse.parse(rows.map((row) => attachmentDto(row, row.ownerId === c.userId || boardManager))));
});

router.post("/tasks/:id/attachments", async (req, res) => {
  const c = context(res);
  const { id: taskId } = V.RequestTaskAttachmentParams.parse(req.params);
  await mustTask(c, taskId);
  const data = V.RequestTaskAttachmentBody.parse(req.body);
  if (!ALLOWED_TYPES.has(data.contentType)) throw new HttpError(400, "O formato deste arquivo não é aceito.");
  if (data.size < 1 || data.size > MAX_FILE_BYTES) throw new HttpError(400, "O anexo deve ter até 20 MB.");
  const [{ total }] = await db.select({ total: count() }).from(attachments)
    .where(and(eq(attachments.scope, c.scope), eq(attachments.taskId, taskId)));
  if (total >= MAX_ATTACHMENTS_PER_TASK) throw new HttpError(409, "Cada tarefa pode ter até 25 anexos.");
  const uploadUrl = await storage.getObjectEntityUploadURL();
  const attachmentId = randomUUID();
  await db.insert(attachments).values({
    id: attachmentId,
    scope: c.scope,
    taskId,
    ownerId: c.userId,
    name: data.name.replace(/[\r\n\0/\\]/g, "_").trim().slice(0, 240) || "arquivo",
    size: data.size,
    contentType: data.contentType,
    objectPath: storage.normalizeObjectEntityPath(uploadUrl),
  });
  res.status(201).json(V.RequestTaskAttachmentResponse.parse({ id: attachmentId, uploadUrl }));
});

router.post("/tasks/:taskId/attachments/:attachmentId/complete", async (req, res) => {
  const c = context(res);
  const { taskId, attachmentId } = V.CompleteTaskAttachmentParams.parse(req.params);
  const row = await db.transaction(async (tx) => {
    await mustTask(c, taskId, tx);
    const [file] = await tx.select().from(attachments)
      .where(and(eq(attachments.scope, c.scope), eq(attachments.id, attachmentId), eq(attachments.taskId, taskId))).for("update");
    if (!file || file.ownerId !== c.userId) throw new HttpError(404, "Upload não encontrado.");
    if (file.ready) return file;
    const source = await storage.getObjectEntityFile(file.objectPath);
    const [metadata] = await source.getMetadata();
    if (Number(metadata.size) !== file.size || metadata.contentType !== file.contentType) throw new HttpError(400, "Tamanho ou tipo do arquivo não corresponde ao informado.");
    const pinned = source.bucket.file(source.name, { generation: metadata.generation });
    const [head] = await pinned.download({ start: 0, end: Math.min(file.size - 1, 511) });
    if (!matchesFileSignature(file.contentType, head)) throw new HttpError(400, "O conteúdo não corresponde ao tipo de arquivo informado.");
    const sealedName = `${source.name.slice(0, source.name.lastIndexOf("/"))}/sealed-${randomUUID()}`;
    const [sealed] = await pinned.copy(source.bucket.file(sealedName));
    await sealed.setMetadata({ cacheControl: "private, no-store", contentType: file.contentType });
    const objectPath = storage.normalizeObjectEntityPath(`https://storage.googleapis.com/${source.bucket.name}/${sealedName}`);
    const [saved] = await tx.update(attachments).set({ ready: true, objectPath })
      .where(and(eq(attachments.scope, c.scope), eq(attachments.id, file.id))).returning();
    await source.delete({ ignoreNotFound: true }).catch(() => undefined);
    return saved!;
  });
  res.json(V.CompleteTaskAttachmentResponse.parse(attachmentDto(row, row.ownerId === c.userId)));
});

router.get("/tasks/:taskId/attachments/:attachmentId", async (req, res) => {
  const c = context(res);
  const { taskId, attachmentId } = V.DownloadTaskAttachmentParams.parse(req.params);
  const row = await accessibleAttachment(c, attachmentId);
  if (row.taskId !== taskId) throw new HttpError(404, "Anexo não encontrado.");
  const object = await storage.getObjectEntityFile(row.objectPath);
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
  res.setHeader("Content-Type", row.contentType);
  res.setHeader("Content-Length", row.size);
  res.setHeader("Content-Disposition", `${row.contentType.startsWith("image/") ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(row.name).replace(/'/g, "%27")}`);
  await pipeline(object.createReadStream(), res);
});

router.delete("/tasks/:taskId/attachments/:attachmentId", async (req, res) => {
  const c = context(res);
  const { taskId, attachmentId } = V.DeleteTaskAttachmentParams.parse(req.params);
  const [row] = await db.select().from(attachments)
    .where(and(eq(attachments.scope, c.scope), eq(attachments.id, attachmentId), eq(attachments.taskId, taskId)));
  if (!row) throw new HttpError(404, "Anexo não encontrado.");
  if (row.commentId) throw new HttpError(409, "Esta imagem faz parte de um comentário e não pode ser removida separadamente.");
  const task = await mustTask(c, taskId);
  let mayDelete = row.ownerId === c.userId;
  if (!mayDelete && task.boardId) {
    const [found] = await db.select({ room: lumeBoardRooms }).from(lumeBoards)
      .innerJoin(lumeBoardRooms, and(eq(lumeBoardRooms.scope, c.scope), eq(lumeBoardRooms.id, lumeBoards.roomId)))
      .where(and(eq(lumeBoards.scope, c.scope), eq(lumeBoards.id, task.boardId)));
    mayDelete = Boolean(found && canManageRoom(c, found.room));
  }
  if (!mayDelete) throw new HttpError(403, "Só quem enviou o anexo ou quem gerencia o quadro pode removê-lo.");
  if (row.ready) await (await storage.getObjectEntityFile(row.objectPath)).delete({ ignoreNotFound: true });
  await db.delete(attachments).where(and(eq(attachments.scope, c.scope), eq(attachments.id, attachmentId)));
  res.sendStatus(204);
});

export default router;
