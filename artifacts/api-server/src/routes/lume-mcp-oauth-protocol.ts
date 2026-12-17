import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { getAuth } from "@clerk/express";
import { Router, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { z } from "zod/v4";
import {
  db,
  lumeMcpOauthClients,
  lumeMcpOauthCodes,
  lumeMcpOauthGrants,
  lumeMcpOauthRequests,
  lumeMcpOauthTokens,
} from "@workspace/db";
import {
  CHATGPT_MCP_REDIRECT_URI,
  buildMcpAuthorizationResponseUrl,
  createOAuthId,
  createOAuthOpaqueValue,
  getMcpIssuer,
  getMcpOrigin,
  getMcpResource,
  hashOAuthValue,
  MCP_OAUTH_ISSUER_PATH,
  MCP_OAUTH_READ_SCOPE,
  MCP_OAUTH_SCOPES,
  MCP_RESOURCE_PATH,
  resolveMcpAdminSession,
} from "../lib/lume-mcp-oauth";

const INVALID_WINDOW = { error: "invalid_request", error_description: "A solicitação OAuth não é válida." };
const OAUTH_RESOURCE_METADATA_PATH = "/.well-known/oauth-protected-resource";
const OAUTH_AUTHORIZATION_METADATA_PATH = "/.well-known/oauth-authorization-server";
const AUTHORIZATION_CODE_TTL_MS = 2 * 60 * 1000;
const REQUEST_TTL_MS = 10 * 60 * 1000;
const ACCESS_TOKEN_TTL_MS = 10 * 60 * 1000;
const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const GRANT_TTL_MS = 180 * 24 * 60 * 60 * 1000;
const WriteGrantTypes = ["authorization_code", "refresh_token"] as const;

const ClientRegistration = z.object({
  redirect_uris: z.array(z.string().url()).length(1),
  client_name: z.string().trim().min(1).max(120).optional(),
  client_uri: z.string().url().optional(),
  logo_uri: z.string().url().optional(),
  grant_types: z.array(z.enum(WriteGrantTypes)).optional(),
  response_types: z.array(z.literal("code")).optional(),
  token_endpoint_auth_method: z.enum(["none"]).optional(),
  scope: z.string().max(200).optional(),
}).passthrough();

const TokenBody = z.object({
  grant_type: z.enum(["authorization_code", "refresh_token"]),
  client_id: z.string().min(10).max(160),
  resource: z.string().url(),
  code: z.string().min(20).max(300).optional(),
  redirect_uri: z.string().url().optional(),
  code_verifier: z.string().min(43).max(128).optional(),
  refresh_token: z.string().min(20).max(300).optional(),
  scope: z.string().max(200).optional(),
}).passthrough();

function nowDate() {
  return new Date();
}

function addMs(date: Date, milliseconds: number) {
  return new Date(date.getTime() + milliseconds);
}

function asString(value: unknown) {
  return typeof value === "string" ? value : "";
}

function splitScopes(value: string | undefined) {
  if (!value) return [MCP_OAUTH_READ_SCOPE];
  const requested = [...new Set(value.split(/\s+/).filter(Boolean))];
  if (!requested.length || requested.some((scope) => !MCP_OAUTH_SCOPES.includes(scope as typeof MCP_OAUTH_SCOPES[number]))) {
    return null;
  }
  if (!requested.includes(MCP_OAUTH_READ_SCOPE)) return null;
  return requested;
}

function oauthError(res: Response, status: number, error: string, description?: string) {
  res.status(status).json({
    error,
    ...(description ? { error_description: description } : {}),
  });
}

function codeVerifierMatches(verifier: string, challenge: string) {
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return false;
  const actual = createHash("sha256").update(verifier, "ascii").digest("base64url");
  const actualBuffer = Buffer.from(actual);
  const expectedBuffer = Buffer.from(challenge);
  return actualBuffer.length === expectedBuffer.length && timingSafeEqual(actualBuffer, expectedBuffer);
}

function parseJsonOrFormBody(req: Request) {
  return req.body && typeof req.body === "object" ? req.body as Record<string, unknown> : {};
}

export const mcpOauthDiscoveryRouter = Router();

function protectedResourceMetadata(req: Request) {
  const origin = getMcpOrigin(req);
  return {
    resource: `${origin}${MCP_RESOURCE_PATH}`,
    authorization_servers: [getMcpIssuer(req)],
    scopes_supported: [...MCP_OAUTH_SCOPES],
    bearer_methods_supported: ["header"],
  };
}

mcpOauthDiscoveryRouter.get(OAUTH_RESOURCE_METADATA_PATH, (req, res): void => {
  res.setHeader("Cache-Control", "public, max-age=300");
  res.json(protectedResourceMetadata(req));
});
mcpOauthDiscoveryRouter.get(`${OAUTH_RESOURCE_METADATA_PATH}/api/mcp`, (req, res): void => {
  res.setHeader("Cache-Control", "public, max-age=300");
  res.json(protectedResourceMetadata(req));
});
mcpOauthDiscoveryRouter.get(OAUTH_AUTHORIZATION_METADATA_PATH, (req, res): void => {
  const origin = getMcpOrigin(req);
  const issuer = getMcpIssuer(req);
  const endpointBase = `${origin}${MCP_OAUTH_ISSUER_PATH}`;
  res.setHeader("Cache-Control", "public, max-age=300");
  res.json({
    issuer,
    authorization_endpoint: `${endpointBase}/authorize`,
    token_endpoint: `${endpointBase}/token`,
    registration_endpoint: `${endpointBase}/register`,
    revocation_endpoint: `${endpointBase}/revoke`,
    response_types_supported: ["code"],
    grant_types_supported: [...WriteGrantTypes],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    scopes_supported: [...MCP_OAUTH_SCOPES],
    authorization_response_iss_parameter_supported: true,
    client_id_metadata_document_supported: false,
    service_documentation: `${origin}/mcp/consent`,
  });
});

export function createMcpOAuthProtocolRouter(options: {
  resolveAdmin?: typeof resolveMcpAdminSession;
} = {}) {
  const router = Router();
  const limited = rateLimit({
    windowMs: 60_000,
    limit: 40,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "slow_down", error_description: "Aguarde antes de tentar novamente." },
  });
  router.use(limited);

  router.post("/register", async (req, res): Promise<void> => {
    const parsed = ClientRegistration.safeParse(parseJsonOrFormBody(req));
    if (!parsed.success) {
      oauthError(res, 400, "invalid_client_metadata", "Os dados do cliente MCP não são válidos.");
      return;
    }
    const data = parsed.data;
    if (data.redirect_uris[0] !== CHATGPT_MCP_REDIRECT_URI) {
      oauthError(res, 400, "invalid_redirect_uri", "Somente o retorno oficial do ChatGPT é permitido.");
      return;
    }
    if (data.response_types && (data.response_types.length !== 1 || data.response_types[0] !== "code")) {
      oauthError(res, 400, "invalid_client_metadata", "Somente o fluxo authorization_code é permitido.");
      return;
    }
    if (data.grant_types?.some((grant) => !WriteGrantTypes.includes(grant))) {
      oauthError(res, 400, "invalid_client_metadata", "O tipo de concessão solicitado não é aceito.");
      return;
    }
    const requestedScopes = data.scope ? splitScopes(data.scope) : [MCP_OAUTH_READ_SCOPE];
    if (!requestedScopes) {
      oauthError(res, 400, "invalid_client_metadata", "O cliente pediu escopos não suportados.");
      return;
    }
    const now = nowDate();
    const clientId = `lume_chatgpt_${randomBytes(24).toString("base64url")}`;
    const grantTypes = data.grant_types?.length ? data.grant_types : [...WriteGrantTypes];
    const [client] = await db.insert(lumeMcpOauthClients).values({
      id: clientId,
      scope: "live",
      name: data.client_name?.trim() || "ChatGPT",
      redirectUri: CHATGPT_MCP_REDIRECT_URI,
      grantTypes: [...grantTypes],
      createdAt: now,
    }).returning();
    if (!client) {
      oauthError(res, 500, "server_error", "Não foi possível registrar este cliente.");
      return;
    }
    res.status(201).json({
      client_id: client.id,
      client_id_issued_at: Math.floor(now.getTime() / 1000),
      client_name: client.name,
      redirect_uris: [client.redirectUri],
      grant_types: client.grantTypes,
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      scope: requestedScopes.join(" "),
    });
  });

  router.get("/authorize", async (req, res): Promise<void> => {
    const clientId = asString(req.query.client_id);
    const redirectUri = asString(req.query.redirect_uri);
    const responseType = asString(req.query.response_type);
    const state = asString(req.query.state);
    const challenge = asString(req.query.code_challenge);
    const method = asString(req.query.code_challenge_method);
    const resource = asString(req.query.resource);
    const scopes = splitScopes(asString(req.query.scope) || undefined);

    if (responseType !== "code" || !state || state.length > 512 || /[\u0000-\u001f]/.test(state)
      || method !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(challenge) || !scopes) {
      oauthError(res, 400, "invalid_request", INVALID_WINDOW.error_description);
      return;
    }

    const [client] = await db.select().from(lumeMcpOauthClients).where(and(
      eq(lumeMcpOauthClients.scope, "live"),
      eq(lumeMcpOauthClients.id, clientId),
    )).limit(1);
    if (!client || client.redirectUri !== redirectUri || !client.grantTypes.includes("authorization_code")) {
      oauthError(res, 400, "invalid_client", INVALID_WINDOW.error_description);
      return;
    }

    const issuer = getMcpIssuer(req);
    if (resource !== getMcpResource(req)) {
      res.redirect(302, buildMcpAuthorizationResponseUrl(redirectUri, { state, issuer, error: "invalid_target" }));
      return;
    }

    const admin = await (options.resolveAdmin ?? resolveMcpAdminSession)(req);
    if (getAuthSafely(req) && !admin) {
      res.status(403).send("Esta conexão requer uma sessão administrativa autorizada.");
      return;
    }

    const requestHandle = createOAuthOpaqueValue("mcp_req_");
    const now = nowDate();
    await db.insert(lumeMcpOauthRequests).values({
      id: createOAuthId(),
      scope: "live",
      requestHash: requestHandle.hash,
      clientId: client.id,
      redirectUri: client.redirectUri,
      resource,
      issuer,
      state,
      codeChallenge: challenge,
      requestedScopes: scopes,
      boundUserId: admin?.userId ?? null,
      createdAt: now,
      expiresAt: addMs(now, REQUEST_TTL_MS),
    });

    const origin = getMcpOrigin(req);
    const consent = new URL("/mcp/consent", origin);
    consent.searchParams.set("request", requestHandle.value);
    if (admin) {
      res.redirect(302, consent.toString());
      return;
    }
    const login = new URL("/sign-in", origin);
    login.searchParams.set("redirect_url", `${consent.pathname}${consent.search}`);
    res.redirect(302, login.toString());
  });

  router.post("/token", async (req, res): Promise<void> => {
    const parsed = TokenBody.safeParse(parseJsonOrFormBody(req));
    if (!parsed.success) {
      oauthError(res, 400, "invalid_request", "Os campos da solicitação de token não são válidos.");
      return;
    }
    const data = parsed.data;
    const [client] = await db.select().from(lumeMcpOauthClients).where(and(
      eq(lumeMcpOauthClients.scope, "live"),
      eq(lumeMcpOauthClients.id, data.client_id),
    )).limit(1);
    if (!client) {
      oauthError(res, 400, "invalid_client", "O cliente OAuth não está registrado.");
      return;
    }
    const expectedResource = getMcpResource(req);
    if (data.resource !== expectedResource) {
      oauthError(res, 400, "invalid_target", "O token precisa ser destinado a este servidor MCP.");
      return;
    }
    if (!client.grantTypes.includes(data.grant_type)) {
      oauthError(res, 400, "unauthorized_client", "Este cliente não permite esse fluxo.");
      return;
    }

    if (data.grant_type === "authorization_code") {
      if (!data.code || !data.redirect_uri || !data.code_verifier || data.redirect_uri !== client.redirectUri) {
        oauthError(res, 400, "invalid_grant", "O código de autorização não é válido.");
        return;
      }
      const now = nowDate();
      const result = await db.transaction(async (tx) => {
        const [code] = await tx.select().from(lumeMcpOauthCodes).where(and(
          eq(lumeMcpOauthCodes.scope, "live"),
          eq(lumeMcpOauthCodes.codeHash, hashOAuthValue(data.code!)),
        )).for("update").limit(1);
        if (!code || code.clientId !== client.id || code.redirectUri !== data.redirect_uri
          || code.resource !== data.resource || code.consumedAt || code.expiresAt <= now
          || !codeVerifierMatches(data.code_verifier!, code.codeChallenge)) return null;

        const [consumed] = await tx.update(lumeMcpOauthCodes).set({ consumedAt: now }).where(and(
          eq(lumeMcpOauthCodes.id, code.id),
          isNull(lumeMcpOauthCodes.consumedAt),
          gt(lumeMcpOauthCodes.expiresAt, now),
        )).returning({ id: lumeMcpOauthCodes.id });
        if (!consumed) return null;

        const grantId = createOAuthId();
        const expiresAt = addMs(now, GRANT_TTL_MS);
        await tx.insert(lumeMcpOauthGrants).values({
          id: grantId,
          scope: "live",
          userId: code.userId,
          clientId: code.clientId,
          clientName: client.name,
          resource: code.resource,
          grantedScopes: code.grantedScopes,
          createdAt: now,
          expiresAt,
        });
        const tokens = createTokenPair();
        await tx.insert(lumeMcpOauthTokens).values({
          id: createOAuthId(),
          scope: "live",
          grantId,
          accessTokenHash: hashOAuthValue(tokens.accessToken),
          refreshTokenHash: hashOAuthValue(tokens.refreshToken),
          accessExpiresAt: addMs(now, ACCESS_TOKEN_TTL_MS),
          refreshExpiresAt: addMs(now, REFRESH_TOKEN_TTL_MS),
          createdAt: now,
        });
        return { tokens, scopes: code.grantedScopes };
      });
      if (!result) {
        oauthError(res, 400, "invalid_grant", "O código expirou, já foi usado ou não corresponde ao cliente.");
        return;
      }
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Pragma", "no-cache");
      res.json(tokenResponse(result.tokens, result.scopes, ACCESS_TOKEN_TTL_MS));
      return;
    }

    if (!data.refresh_token) {
      oauthError(res, 400, "invalid_grant", "O token de renovação não é válido.");
      return;
    }
    const refreshHash = hashOAuthValue(data.refresh_token);
    const now = nowDate();
    const result = await db.transaction(async (tx) => {
      const [stored] = await tx.select().from(lumeMcpOauthTokens).where(and(
        eq(lumeMcpOauthTokens.scope, "live"),
        eq(lumeMcpOauthTokens.refreshTokenHash, refreshHash),
      )).for("update").limit(1);
      if (!stored) return null;
      const [grant] = await tx.select().from(lumeMcpOauthGrants).where(and(
        eq(lumeMcpOauthGrants.scope, "live"),
        eq(lumeMcpOauthGrants.id, stored.grantId),
      )).for("update").limit(1);
      if (!grant || grant.clientId !== client.id || grant.resource !== data.resource) return null;
      if (stored.refreshConsumedAt) {
        await tx.update(lumeMcpOauthGrants).set({ revokedAt: now }).where(and(
          eq(lumeMcpOauthGrants.id, grant.id),
          isNull(lumeMcpOauthGrants.revokedAt),
        ));
        await tx.update(lumeMcpOauthTokens).set({ revokedAt: now }).where(and(
          eq(lumeMcpOauthTokens.grantId, grant.id),
          isNull(lumeMcpOauthTokens.revokedAt),
        ));
        return null;
      }
      if (stored.revokedAt || grant.revokedAt || grant.expiresAt <= now || stored.refreshExpiresAt <= now) return null;
      const requested = data.scope ? splitScopes(data.scope) : grant.grantedScopes;
      if (!requested || requested.some((scope) => !grant.grantedScopes.includes(scope))) return null;

      const [used] = await tx.update(lumeMcpOauthTokens).set({ refreshConsumedAt: now }).where(and(
        eq(lumeMcpOauthTokens.id, stored.id),
        isNull(lumeMcpOauthTokens.refreshConsumedAt),
        isNull(lumeMcpOauthTokens.revokedAt),
        gt(lumeMcpOauthTokens.refreshExpiresAt, now),
      )).returning({ id: lumeMcpOauthTokens.id });
      if (!used) return null;
      const tokens = createTokenPair();
      await tx.insert(lumeMcpOauthTokens).values({
        id: createOAuthId(),
        scope: "live",
        grantId: grant.id,
        accessTokenHash: hashOAuthValue(tokens.accessToken),
        refreshTokenHash: hashOAuthValue(tokens.refreshToken),
        accessExpiresAt: addMs(now, ACCESS_TOKEN_TTL_MS),
        refreshExpiresAt: addMs(now, REFRESH_TOKEN_TTL_MS),
        createdAt: now,
      });
      await tx.update(lumeMcpOauthGrants).set({ lastUsedAt: now }).where(eq(lumeMcpOauthGrants.id, grant.id));
      return { tokens, scopes: requested };
    });
    if (!result) {
      oauthError(res, 400, "invalid_grant", "O token de renovação expirou, foi reutilizado ou revogado.");
      return;
    }
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Pragma", "no-cache");
    res.json(tokenResponse(result.tokens, result.scopes, ACCESS_TOKEN_TTL_MS));
  });

  router.post("/revoke", async (req, res): Promise<void> => {
    const body = parseJsonOrFormBody(req);
    const token = asString(body.token);
    const clientId = asString(body.client_id);
    if (!token || !clientId) {
      oauthError(res, 400, "invalid_request", "Informe o token e o cliente.");
      return;
    }
    const [client] = await db.select({ id: lumeMcpOauthClients.id }).from(lumeMcpOauthClients).where(and(
      eq(lumeMcpOauthClients.scope, "live"),
      eq(lumeMcpOauthClients.id, clientId),
    )).limit(1);
    if (!client) {
      res.sendStatus(200);
      return;
    }
    const hash = hashOAuthValue(token);
    const [stored] = await db.select().from(lumeMcpOauthTokens).where(and(
      eq(lumeMcpOauthTokens.scope, "live"),
      sql`(${lumeMcpOauthTokens.accessTokenHash} = ${hash} or ${lumeMcpOauthTokens.refreshTokenHash} = ${hash})`,
    )).limit(1);
    if (stored) {
      const [grant] = await db.select({ id: lumeMcpOauthGrants.id, clientId: lumeMcpOauthGrants.clientId }).from(lumeMcpOauthGrants).where(and(
        eq(lumeMcpOauthGrants.id, stored.grantId),
        eq(lumeMcpOauthGrants.scope, "live"),
      )).limit(1);
      if (grant?.clientId === clientId) {
        const now = nowDate();
        await db.update(lumeMcpOauthGrants).set({ revokedAt: now }).where(and(
          eq(lumeMcpOauthGrants.id, grant.id),
          isNull(lumeMcpOauthGrants.revokedAt),
        ));
      }
    }
    res.sendStatus(200);
  });

  return router;
}

function createTokenPair() {
  return {
    accessToken: createOAuthOpaqueValue("mcp_oauth_access_").value,
    refreshToken: createOAuthOpaqueValue("mcp_oauth_refresh_").value,
  };
}

function tokenResponse(tokens: { accessToken: string; refreshToken: string }, scopes: string[], expiresInMs: number) {
  return {
    access_token: tokens.accessToken,
    token_type: "Bearer",
    expires_in: Math.floor(expiresInMs / 1000),
    refresh_token: tokens.refreshToken,
    scope: scopes.join(" "),
  };
}

function getAuthSafely(req: Request) {
  try {
    return Boolean(getAuth(req).userId);
  } catch {
    return false;
  }
}

export default createMcpOAuthProtocolRouter();
