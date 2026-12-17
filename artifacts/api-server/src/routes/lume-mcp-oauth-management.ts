import { randomUUID } from "node:crypto";
import { Router, type Request } from "express";
import { and, desc, eq, gt, isNull } from "drizzle-orm";
import { db, lumeMcpOauthClients, lumeMcpOauthCodes, lumeMcpOauthGrants, lumeMcpOauthRequests } from "@workspace/db";
import * as V from "@workspace/api-zod";
import { context, HttpError, requireRole } from "../lib/lume-context";
import {
  buildMcpAuthorizationResponseUrl,
  createOAuthOpaqueValue,
  hashOAuthValue,
  getMcpOrigin,
  MCP_OAUTH_READ_SCOPE,
  MCP_OAUTH_WRITE_SCOPE,
} from "../lib/lume-mcp-oauth";

const router = Router();

function requireSameOrigin(req: Request) {
  const origin = req.get("origin");
  if (!origin) throw new HttpError(403, "A confirmação exige uma solicitação do mesmo domínio.");
  let parsed: URL;
  try { parsed = new URL(origin); }
  catch { throw new HttpError(403, "A origem da solicitação não é válida."); }
  const expected = new URL(getMcpOrigin(req));
  const fetchSite = req.get("sec-fetch-site");
  if (parsed.origin !== expected.origin || (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none")) {
    throw new HttpError(403, "A origem da solicitação não é autorizada.");
  }
}

function requireLiveAdmin(res: Parameters<typeof context>[0]) {
  const c = context(res);
  requireRole(c, "admin");
  if (c.demo || c.scope !== "live" || (c.workspaceRole !== "owner" && c.workspaceRole !== "admin")) {
    throw new HttpError(403, "A conexão OAuth MCP exige uma conta administradora autorizada.");
  }
  return c;
}

function connectionDto(row: typeof lumeMcpOauthGrants.$inferSelect) {
  return {
    id: row.id,
    clientName: row.clientName,
    scopes: row.grantedScopes,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    revokedAt: row.revokedAt?.toISOString() ?? null,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
  };
}

router.get("/mcp-oauth-connections", async (_req, res): Promise<void> => {
  const c = requireLiveAdmin(res);
  const rows = await db.select().from(lumeMcpOauthGrants).where(and(
    eq(lumeMcpOauthGrants.scope, c.scope),
    eq(lumeMcpOauthGrants.userId, c.userId),
  )).orderBy(desc(lumeMcpOauthGrants.createdAt));
  res.json(V.ListMcpOAuthConnectionsResponse.parse(rows.map(connectionDto)));
});

router.delete("/mcp-oauth-connections/:id", async (req, res): Promise<void> => {
  requireSameOrigin(req);
  const c = requireLiveAdmin(res);
  const { id } = V.RevokeMcpOAuthConnectionParams.parse(req.params);
  const [owned] = await db.select({ id: lumeMcpOauthGrants.id, revokedAt: lumeMcpOauthGrants.revokedAt }).from(lumeMcpOauthGrants).where(and(
    eq(lumeMcpOauthGrants.id, id),
    eq(lumeMcpOauthGrants.scope, c.scope),
    eq(lumeMcpOauthGrants.userId, c.userId),
  )).limit(1);
  if (!owned) throw new HttpError(404, "Conexão não encontrada.");
  if (!owned.revokedAt) {
    await db.update(lumeMcpOauthGrants).set({ revokedAt: new Date() }).where(and(
      eq(lumeMcpOauthGrants.id, id),
      eq(lumeMcpOauthGrants.scope, c.scope),
      eq(lumeMcpOauthGrants.userId, c.userId),
      isNull(lumeMcpOauthGrants.revokedAt),
    ));
  }
  res.sendStatus(204);
});

router.post("/mcp-oauth-consent/claim", async (req, res): Promise<void> => {
  requireSameOrigin(req);
  const c = requireLiveAdmin(res);
  const { requestId } = V.ClaimMcpOAuthConsentBody.parse(req.body);
  const requestHash = hashOAuthValue(requestId);
  const now = new Date();
  const details = await db.transaction(async (tx) => {
    const [request] = await tx.select().from(lumeMcpOauthRequests).where(and(
      eq(lumeMcpOauthRequests.scope, "live"),
      eq(lumeMcpOauthRequests.requestHash, requestHash),
    )).for("update").limit(1);
    if (!request || request.decidedAt || request.expiresAt <= now) {
      throw new HttpError(410, "Esta solicitação de conexão expirou ou já foi usada.");
    }
    if (request.boundUserId && request.boundUserId !== c.userId) {
      throw new HttpError(403, "Entre com a mesma conta administradora que iniciou a conexão.");
    }
    if (!request.boundUserId) {
      const [claimed] = await tx.update(lumeMcpOauthRequests).set({ boundUserId: c.userId }).where(and(
        eq(lumeMcpOauthRequests.id, request.id),
        isNull(lumeMcpOauthRequests.boundUserId),
        isNull(lumeMcpOauthRequests.decidedAt),
        gt(lumeMcpOauthRequests.expiresAt, now),
      )).returning({ id: lumeMcpOauthRequests.id });
      if (!claimed) throw new HttpError(409, "A solicitação já foi aberta em outra sessão. Reinicie a conexão.");
    }
    const [client] = await tx.select({ name: lumeMcpOauthClients.name }).from(lumeMcpOauthClients).where(and(
      eq(lumeMcpOauthClients.scope, "live"),
      eq(lumeMcpOauthClients.id, request.clientId),
    )).limit(1);
    if (!client) throw new HttpError(410, "O cliente da conexão não está mais disponível.");
    return {
      requestId,
      clientName: client.name,
      redirectUri: request.redirectUri,
      accountName: c.name,
      accountEmail: c.email ?? "",
      requestedScopes: request.requestedScopes,
      expiresAt: request.expiresAt.toISOString(),
    };
  });
  res.setHeader("Cache-Control", "no-store");
  res.json(V.ClaimMcpOAuthConsentResponse.parse(details));
});

router.post("/mcp-oauth-consent", async (req, res): Promise<void> => {
  requireSameOrigin(req);
  const c = requireLiveAdmin(res);
  const input = V.SubmitMcpOAuthConsentBody.parse(req.body);
  const requestHash = hashOAuthValue(input.requestId);
  const now = new Date();

  const response = await db.transaction(async (tx) => {
    const [request] = await tx.select().from(lumeMcpOauthRequests).where(and(
      eq(lumeMcpOauthRequests.scope, "live"),
      eq(lumeMcpOauthRequests.requestHash, requestHash),
    )).for("update").limit(1);
    if (!request || request.expiresAt <= now || request.decidedAt) {
      throw new HttpError(410, "Esta solicitação de conexão expirou ou já foi usada.");
    }
    if (request.boundUserId !== c.userId) {
      throw new HttpError(403, "A solicitação pertence a outra sessão administrativa.");
    }
    const [client] = await tx.select().from(lumeMcpOauthClients).where(and(
      eq(lumeMcpOauthClients.scope, "live"),
      eq(lumeMcpOauthClients.id, request.clientId),
    )).limit(1);
    if (!client) throw new HttpError(410, "O cliente da conexão não está mais disponível.");

    if (input.decision === "deny") {
      const [decided] = await tx.update(lumeMcpOauthRequests).set({ decidedAt: now }).where(and(
        eq(lumeMcpOauthRequests.id, request.id),
        isNull(lumeMcpOauthRequests.decidedAt),
        gt(lumeMcpOauthRequests.expiresAt, now),
      )).returning({ id: lumeMcpOauthRequests.id });
      if (!decided) throw new HttpError(409, "A solicitação já foi concluída.");
      return buildMcpAuthorizationResponseUrl(request.redirectUri, {
        state: request.state,
        issuer: request.issuer,
        error: "access_denied",
      });
    }

    const grantedScopes = [MCP_OAUTH_READ_SCOPE];
    if (input.allowTaskWrites) {
      if (!request.requestedScopes.includes(MCP_OAUTH_WRITE_SCOPE)) {
        throw new HttpError(400, "O cliente não solicitou permissão para editar tarefas.");
      }
      grantedScopes.push(MCP_OAUTH_WRITE_SCOPE);
    }
    if (!request.requestedScopes.includes(MCP_OAUTH_READ_SCOPE)) {
      throw new HttpError(400, "A permissão de leitura não foi solicitada.");
    }

    const code = createOAuthOpaqueValue("mcp_code_");
    await tx.insert(lumeMcpOauthCodes).values({
      id: randomUUID(),
      scope: "live",
      codeHash: code.hash,
      requestHash,
      clientId: request.clientId,
      userId: c.userId,
      redirectUri: request.redirectUri,
      resource: request.resource,
      issuer: request.issuer,
      state: request.state,
      codeChallenge: request.codeChallenge,
      grantedScopes,
      createdAt: now,
      expiresAt: new Date(now.getTime() + 2 * 60 * 1000),
    });
    const [decided] = await tx.update(lumeMcpOauthRequests).set({ decidedAt: now }).where(and(
      eq(lumeMcpOauthRequests.id, request.id),
      isNull(lumeMcpOauthRequests.decidedAt),
      gt(lumeMcpOauthRequests.expiresAt, now),
    )).returning({ id: lumeMcpOauthRequests.id });
    if (!decided) throw new HttpError(409, "A solicitação já foi concluída.");
    return buildMcpAuthorizationResponseUrl(request.redirectUri, {
      state: request.state,
      issuer: request.issuer,
      code: code.value,
    });
  });

  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Pragma", "no-cache");
  res.json(V.SubmitMcpOAuthConsentResponse.parse({ redirectUrl: response }));
});

export default router;
