import { randomUUID } from "node:crypto";
import { and, eq, gt, inArray, lt } from "drizzle-orm";
import { db, lumeLuaImages } from "@workspace/db";
import { HttpError, type Context } from "./lume-context";
import { ObjectStorageService } from "./objectStorage";
import { matchesFileSignature } from "./file-signature";
import { stripImageMetadata } from "./lume-image-metadata";

export const LUA_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
export const LUA_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const storage = new ObjectStorageService();

function safeName(name: string) {
  return name.replace(/[\r\n\0/\\]/g, "_").trim().slice(0, 180) || "imagem";
}

async function deleteObject(path: string) {
  await storage.getObjectEntityFile(path).then((file) => file.delete({ ignoreNotFound: true })).catch(() => undefined);
}

export async function cleanupExpiredLuaImages(scope: string) {
  const now = new Date();
  const expired = await db.select({ id: lumeLuaImages.id, objectPath: lumeLuaImages.objectPath })
    .from(lumeLuaImages).where(and(eq(lumeLuaImages.scope, scope), lt(lumeLuaImages.expiresAt, now)));
  await Promise.all(expired.map((row) => deleteObject(row.objectPath)));
  if (expired.length) {
    await db.delete(lumeLuaImages).where(and(
      eq(lumeLuaImages.scope, scope),
      inArray(lumeLuaImages.id, expired.map((row) => row.id)),
    ));
  }
}

export async function createLuaImageUpload(c: Context, input: { name: string; size: number; contentType: string }) {
  if (c.demo) throw new HttpError(403, "A demonstração não envia imagens.");
  if (!getLuaApiKey()) throw new HttpError(503, "A Lua ainda não foi ativada nesta Central.");
  if (!LUA_IMAGE_TYPES.has(input.contentType) || input.size < 1 || input.size > LUA_IMAGE_MAX_BYTES) {
    throw new HttpError(400, "Envie uma imagem JPEG, PNG ou WebP de até 10 MB.");
  }
  await cleanupExpiredLuaImages(c.scope);
  const existing = await db.select({ id: lumeLuaImages.id }).from(lumeLuaImages).where(and(
    eq(lumeLuaImages.scope, c.scope),
    eq(lumeLuaImages.ownerId, c.userId),
  ));
  if (existing.length >= 3) throw new HttpError(409, "Use até três imagens por mensagem.");

  const uploadUrl = await storage.getObjectEntityUploadURL();
  const objectPath = storage.normalizeObjectEntityPath(uploadUrl);
  const uploadId = randomUUID();
  await db.insert(lumeLuaImages).values({
    id: uploadId,
    scope: c.scope,
    ownerId: c.userId,
    name: safeName(input.name),
    size: input.size,
    contentType: input.contentType,
    objectPath,
    ready: false,
    expiresAt: new Date(Date.now() + 20 * 60 * 1000),
  });
  return { id: uploadId, uploadUrl };
}

export async function completeLuaImageUpload(c: Context, uploadId: string) {
  if (c.demo) throw new HttpError(403, "A demonstração não envia imagens.");
  const result = await db.transaction(async (tx) => {
    const [row] = await tx.select().from(lumeLuaImages).where(and(
      eq(lumeLuaImages.scope, c.scope),
      eq(lumeLuaImages.ownerId, c.userId),
      eq(lumeLuaImages.id, uploadId),
    )).for("update").limit(1);
    if (!row) throw new HttpError(404, "Imagem não encontrada.");
    if (row.expiresAt.getTime() <= Date.now()) throw new HttpError(410, "O envio expirou. Escolha a imagem novamente.");
    if (row.ready) return { id: row.id, name: row.name, size: row.size, contentType: row.contentType };

    const source = await storage.getObjectEntityFile(row.objectPath);
    const [metadata] = await source.getMetadata();
    if (Number(metadata.size) !== row.size || metadata.contentType !== row.contentType) {
      throw new HttpError(400, "O tamanho ou tipo da imagem não corresponde ao informado.");
    }
    const pinned = source.bucket.file(source.name, { generation: metadata.generation });
    const [original] = await pinned.download();
    if (original.length !== row.size || !matchesFileSignature(row.contentType, original.subarray(0, 512))) {
      throw new HttpError(400, "O conteúdo não corresponde a uma imagem JPEG, PNG ou WebP.");
    }
    let sanitized: Buffer;
    try {
      sanitized = stripImageMetadata(row.contentType, original);
    } catch {
      throw new HttpError(400, "A imagem está incompleta ou inválida.");
    }
    if (sanitized.length < 1 || sanitized.length > LUA_IMAGE_MAX_BYTES) {
      throw new HttpError(400, "A imagem não passou pela validação de tamanho.");
    }
    const sealedName = `${source.name.slice(0, source.name.lastIndexOf("/"))}/sealed-${randomUUID()}`;
    const sealed = source.bucket.file(sealedName);
    await sealed.save(sanitized, {
      resumable: false,
      metadata: { contentType: row.contentType, cacheControl: "private, no-store" },
    });
    const objectPath = storage.normalizeObjectEntityPath(`https://storage.googleapis.com/${source.bucket.name}/${sealedName}`);
    const [updated] = await tx.update(lumeLuaImages).set({
      objectPath,
      size: sanitized.length,
      ready: true,
      expiresAt: new Date(Date.now() + 20 * 60 * 1000),
    }).where(and(eq(lumeLuaImages.scope, c.scope), eq(lumeLuaImages.id, row.id))).returning();
    await source.delete({ ignoreNotFound: true }).catch(() => undefined);
    return { id: updated!.id, name: updated!.name, size: updated!.size, contentType: updated!.contentType };
  });
  return result;
}

export async function getLuaImageInputs(c: Context, imageIds: string[]) {
  if (!imageIds.length) return [];
  if (imageIds.length > 3 || new Set(imageIds).size !== imageIds.length) {
    throw new HttpError(400, "Use até três imagens diferentes por mensagem.");
  }
  const rows = await db.select().from(lumeLuaImages).where(and(
    eq(lumeLuaImages.scope, c.scope),
    eq(lumeLuaImages.ownerId, c.userId),
    eq(lumeLuaImages.ready, true),
    inArray(lumeLuaImages.id, imageIds),
    gt(lumeLuaImages.expiresAt, new Date()),
  ));
  if (rows.length !== imageIds.length) throw new HttpError(404, "Uma imagem expirou ou não pertence a esta conta.");
  const byId = new Map(rows.map((row) => [row.id, row]));
  const ordered = imageIds.map((imageId) => byId.get(imageId)!);
  return Promise.all(ordered.map(async (row) => {
    const file = await storage.getObjectEntityFile(row.objectPath);
    const [metadata] = await file.getMetadata();
    if (Number(metadata.size) !== row.size || metadata.contentType !== row.contentType) {
      throw new HttpError(404, "Imagem temporária não encontrada.");
    }
    const [bytes] = await file.download();
    if (bytes.length !== row.size || !matchesFileSignature(row.contentType, bytes.subarray(0, 512))) {
      throw new HttpError(400, "Uma imagem anexada não passou pela validação.");
    }
    return { id: row.id, contentType: row.contentType, dataUrl: `data:${row.contentType};base64,${bytes.toString("base64")}` };
  }));
}

export async function deleteLuaImageUploads(c: Context, imageIds: string[]) {
  if (!imageIds.length) return;
  const rows = await db.select({ id: lumeLuaImages.id, objectPath: lumeLuaImages.objectPath }).from(lumeLuaImages).where(and(
    eq(lumeLuaImages.scope, c.scope),
    eq(lumeLuaImages.ownerId, c.userId),
    inArray(lumeLuaImages.id, imageIds),
  ));
  await Promise.all(rows.map((row) => deleteObject(row.objectPath)));
  if (rows.length) {
    await db.delete(lumeLuaImages).where(and(
      eq(lumeLuaImages.scope, c.scope),
      eq(lumeLuaImages.ownerId, c.userId),
      inArray(lumeLuaImages.id, rows.map((row) => row.id)),
    ));
  }
}

function getLuaApiKey() {
  return process.env.LUME_AI_ENABLED === "true" ? process.env.LUME_OPENAI_API_KEY?.trim() || null : null;
}
