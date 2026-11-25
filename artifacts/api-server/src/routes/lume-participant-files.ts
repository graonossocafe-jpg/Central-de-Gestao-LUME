import { Router } from "express";
import { randomUUID } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { and, eq, gte } from "drizzle-orm";
import { db, lumeParticipantFiles as files } from "@workspace/db";
import * as V from "@workspace/api-zod";
import { context, HttpError } from "../lib/lume-context";
import { requireConversation, fileDto } from "../lib/lume-followup";
import { ObjectStorageService } from "../lib/objectStorage";

const router = Router();
const storage = new ObjectStorageService();
async function accessibleFile(c: ReturnType<typeof context>, key: string) {
  const [file] = await db.select().from(files).where(and(eq(files.scope, c.scope), eq(files.id, key)));
  if (!file) throw new HttpError(404, "Arquivo não encontrado.");
  await requireConversation(c, file.participantId, file.channel);
  if (!file.ready || (!file.messageId && file.channel !== "mindset" && file.ownerId !== c.userId)) throw new HttpError(404, "Arquivo ainda não publicado nesta conversa.");
  return file;
}

export function matchesFileSignature(type: string, head: Buffer) {
  if (type === "image/png") return head.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (type === "image/jpeg") return head[0] === 255 && head[1] === 216 && head[2] === 255;
  if (type === "image/webp") return head.subarray(0, 4).toString() === "RIFF" && head.subarray(8, 12).toString() === "WEBP";
  if (type === "application/pdf") return head.subarray(0, 5).toString() === "%PDF-";
  if (type === "text/plain") return !head.includes(0);
  return false;
}
router.post("/participants/:id/uploads", async (req, res): Promise<void> => {
  const c = context(res);
  const { id: participantId } = V.RequestParticipantUploadParams.parse(req.params);
  const data = V.RequestParticipantUploadBody.parse(req.body);
  await requireConversation(c, participantId, data.channel);
  if (data.channel === "mindset" && (!data.contentType.startsWith("image/") || !data.testName?.trim())) throw new HttpError(400, "Envie uma imagem real e informe o nome do teste.");
  const recent = await db.select({ id: files.id }).from(files).where(and(eq(files.scope, c.scope), eq(files.ownerId, c.userId), gte(files.createdAt, new Date(Date.now() - 86400000)))).limit(100);
  if (recent.length >= 100) throw new HttpError(429, "Limite de 100 arquivos por dia atingido.");
  const uploadUrl = await storage.getObjectEntityUploadURL();
  const key = randomUUID();
  await db.insert(files).values({ ...data, id: key, scope: c.scope, participantId, ownerId: c.userId, author: c.name,
    name: data.name.replace(/[\r\n\0/\\]/g, "_").trim() || "arquivo", testName: data.channel === "mindset" ? data.testName!.trim() : null,
    objectPath: storage.normalizeObjectEntityPath(uploadUrl) });
  res.status(201).json(V.RequestParticipantUploadResponse.parse({ id: key, uploadUrl }));
});
router.post("/uploads/:id/complete", async (req, res): Promise<void> => {
  const c = context(res);
  const { id: key } = V.CompleteParticipantUploadParams.parse(req.params);
  const row = await db.transaction(async tx => {
    const [file] = await tx.select().from(files).where(and(eq(files.scope, c.scope), eq(files.id, key))).for("update");
    if (!file || file.ownerId !== c.userId) throw new HttpError(404, "Upload não encontrado.");
    await requireConversation(c, file.participantId, file.channel, tx);
    if (file.ready) return file;
    const source = await storage.getObjectEntityFile(file.objectPath);
    const [metadata] = await source.getMetadata();
    if (Number(metadata.size) !== file.size || metadata.contentType !== file.contentType) throw new HttpError(400, "Tamanho ou tipo do arquivo não corresponde ao informado.");
    // Pin the validated generation. A still-valid PUT URL must not replace a published attachment.
    const pinned = source.bucket.file(source.name, { generation: metadata.generation });
    const [head] = await pinned.download({ start: 0, end: Math.min(file.size - 1, 511) });
    if (!matchesFileSignature(file.contentType, head)) throw new HttpError(400, "O conteúdo não corresponde a um tipo de arquivo permitido.");
    const frozenName = `${source.name.slice(0, source.name.lastIndexOf("/"))}/sealed-${randomUUID()}`;
    const [frozen] = await pinned.copy(source.bucket.file(frozenName));
    await frozen.setMetadata({ cacheControl: "private, no-store", contentType: file.contentType });
    const normalized = storage.normalizeObjectEntityPath(`https://storage.googleapis.com/${source.bucket.name}/${frozenName}`);
    const [saved] = await tx.update(files).set({ ready: true, objectPath: normalized }).where(eq(files.id, file.id)).returning();
    // The signed upload URL addresses only the untrusted staging object.
    await source.delete({ ignoreNotFound: true }).catch(() => undefined);
    return saved!;
  });
  res.json(V.CompleteParticipantUploadResponse.parse(fileDto(row)));
});
router.get("/files/:id", async (req, res): Promise<void> => {
  const c = context(res);
  const { id: key } = V.DownloadParticipantFileParams.parse(req.params);
  const row = await accessibleFile(c, key);
  const object = await storage.getObjectEntityFile(row.objectPath);
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
  res.setHeader("Content-Type", row.contentType);
  res.setHeader("Content-Length", row.size);
  res.setHeader("Content-Disposition", `${row.contentType.startsWith("image/") ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(row.name).replace(/'/g, "%27")}`);
  await pipeline(object.createReadStream(), res);
});
router.get("/participants/:id/mindset", async (req, res): Promise<void> => {
  const c = context(res);
  const { id: participantId } = V.ListMindsetResultsParams.parse(req.params);
  await requireConversation(c, participantId, "mindset");
  const results = await db.select().from(files).where(and(eq(files.scope, c.scope), eq(files.participantId, participantId), eq(files.channel, "mindset"), eq(files.ready, true)));
  res.json(V.ListMindsetResultsResponse.parse(results.map(fileDto)));
});
export default router;
