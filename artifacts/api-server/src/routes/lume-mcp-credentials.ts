import { randomUUID } from "node:crypto";
import { Router } from "express";
import { and, eq, gt, isNull } from "drizzle-orm";
import { db, lumeMcpCredentials } from "@workspace/db";
import * as V from "@workspace/api-zod";
import { context, HttpError, requireRole } from "../lib/lume-context";
import { createMcpToken } from "../lib/lume-mcp-auth";

const router = Router();
const ALLOWED_VALIDITIES = new Set([30, 90, 180]);

function requireLiveAdmin(res: Parameters<typeof context>[0]) {
  const c = context(res);
  requireRole(c, "admin");
  if (c.demo || c.scope !== "live") throw new HttpError(403, "As chaves MCP só podem ser gerenciadas na conta real de administração.");
  return c;
}

function credentialDto(row: typeof lumeMcpCredentials.$inferSelect) {
  return {
    id: row.id,
    label: row.label,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    revokedAt: row.revokedAt?.toISOString() ?? null,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    allowTaskWrites: row.allowTaskWrites,
  };
}

router.get("/mcp-credentials", async (_req, res): Promise<void> => {
  const c = requireLiveAdmin(res);
  const rows = await db.select().from(lumeMcpCredentials).where(and(
    eq(lumeMcpCredentials.scope, c.scope),
    eq(lumeMcpCredentials.userId, c.userId),
  )).orderBy(lumeMcpCredentials.createdAt);
  res.json(V.ListMcpCredentialsResponse.parse(rows.map(credentialDto)));
});

router.post("/mcp-credentials", async (req, res): Promise<void> => {
  const c = requireLiveAdmin(res);
  const data = V.CreateMcpCredentialBody.parse(req.body);
  if (!ALLOWED_VALIDITIES.has(data.expiresInDays)) throw new HttpError(400, "Escolha uma validade permitida para a chave.");
  const now = new Date();
  const active = await db.select({ id: lumeMcpCredentials.id }).from(lumeMcpCredentials).where(and(
    eq(lumeMcpCredentials.scope, c.scope),
    eq(lumeMcpCredentials.userId, c.userId),
    isNull(lumeMcpCredentials.revokedAt),
    gt(lumeMcpCredentials.expiresAt, now),
  ));
  if (active.length >= 5) throw new HttpError(409, "Revogue uma chave ativa antes de criar outra.");

  const { token, hash } = createMcpToken();
  const expiresAt = new Date(now.getTime() + data.expiresInDays * 24 * 60 * 60 * 1000);
  const [row] = await db.insert(lumeMcpCredentials).values({
    id: randomUUID(),
    scope: c.scope,
    userId: c.userId,
    label: data.label.trim(),
    secretHash: hash,
    allowTaskWrites: data.allowTaskWrites,
    createdAt: now,
    expiresAt,
  }).returning();
  if (!row) throw new HttpError(500, "Não foi possível criar a chave MCP.");
  res.status(201).json(V.CreateMcpCredentialResponse.parse({ ...credentialDto(row), token }));
});

router.delete("/mcp-credentials/:id", async (req, res): Promise<void> => {
  const c = requireLiveAdmin(res);
  const { id } = V.RevokeMcpCredentialParams.parse(req.params);
  const [owned] = await db.select({ id: lumeMcpCredentials.id, revokedAt: lumeMcpCredentials.revokedAt }).from(lumeMcpCredentials).where(and(
    eq(lumeMcpCredentials.id, id),
    eq(lumeMcpCredentials.scope, c.scope),
    eq(lumeMcpCredentials.userId, c.userId),
  )).limit(1);
  if (!owned) throw new HttpError(404, "Chave não encontrada.");
  if (!owned.revokedAt) {
    await db.update(lumeMcpCredentials).set({ revokedAt: new Date() }).where(and(
      eq(lumeMcpCredentials.id, id),
      eq(lumeMcpCredentials.scope, c.scope),
      eq(lumeMcpCredentials.userId, c.userId),
      isNull(lumeMcpCredentials.revokedAt),
    ));
  }
  res.sendStatus(204);
});

export default router;
