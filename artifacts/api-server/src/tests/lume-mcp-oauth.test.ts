import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { AddressInfo } from "node:net";
import express from "express";
import { and, eq } from "drizzle-orm";
import {
  db,
  lumeMcpOauthClients,
  lumeMcpOauthGrants,
  lumeUsers,
  lumeWorkspaceAuthorities,
} from "@workspace/db";
import type { Context } from "../lib/lume-context";
import { authenticateMcpOAuthAccessToken } from "../lib/lume-mcp-oauth-auth";
import { CHATGPT_MCP_REDIRECT_URI, getMcpOrigin, type McpAdminSession } from "../lib/lume-mcp-oauth";
import { createMcpOAuthProtocolRouter, mcpOauthDiscoveryRouter } from "../routes/lume-mcp-oauth-protocol";
import mcpOAuthManagementRouter from "../routes/lume-mcp-oauth-management";
import { createMcpRouter } from "../routes/lume-mcp";
import { HttpError } from "../lib/lume-context";

const userA = `fixture-mcp-oauth-admin:${randomUUID()}`;
const userB = `fixture-mcp-oauth-admin-other:${randomUUID()}`;
const contextA: Context = {
  scope: "live", userId: userA, name: "Admin fictício OAuth", email: `fixture-${randomUUID()}@example.invalid`,
  role: "admin", demo: false, participantId: null, assignedIds: [], boardRoomIds: [], boardIds: [],
  workspaceRole: "owner",
};
const contextB: Context = {
  ...contextA, userId: userB, name: "Outro admin fictício", email: `fixture-${randomUUID()}@example.invalid`,
  workspaceRole: "admin",
};
const adminSession: McpAdminSession = {
  userId: userA,
  name: contextA.name,
  email: contextA.email!,
  workspaceRole: "owner",
  context: contextA,
};
const fakeIdentity = async (id: string) => ({
  role: id === userA ? "admin" as const : "participant" as const,
  name: id === userA ? contextA.name : contextB.name,
  email: id === userA ? contextA.email! : contextB.email!,
  initialAdminGranted: false,
  publicTrialSignup: false,
});

const sha256 = (value: string) => createHash("sha256").update(value, "ascii").digest("base64url");
const json = (value: unknown) => JSON.stringify(value);
let server: ReturnType<ReturnType<typeof express>["listen"]> | undefined;
let clientId = "";

test("MCP accepts both public addresses of the Central and refuses lookalikes", () => {
  const origin = (host: string) => getMcpOrigin({ headers: { host } } as unknown as express.Request);
  assert.equal(origin("lume-lua.com"), "https://lume-lua.com");
  assert.equal(origin("central-de-gestao-lume.replit.app"), "https://central-de-gestao-lume.replit.app");
  for (const host of ["lume-lua.com.exemplo.com", "falso-lume-lua.com", "lua-lume.com", "outro.replit.app"]) {
    assert.throws(() => origin(host), /não está autorizado/, host);
  }
  const previousNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
    assert.equal(origin("lume-lua.com"), "https://lume-lua.com");
    assert.equal(origin("falso-lume-lua.com"), "https://central-de-gestao-lume.replit.app");
  } finally {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
  }
});

test("Replit production routes both OAuth discovery prefixes to the JSON API", () => {
  const config = readFileSync(new URL("../../.replit-artifact/artifact.toml", import.meta.url), "utf8");
  const paths = config.match(/paths\s*=\s*\[([^\]]+)\]/)?.[1] ?? "";
  assert.match(paths, /"\/\.well-known\/oauth-authorization-server"/);
  assert.match(paths, /"\/\.well-known\/oauth-protected-resource"/);
});

test("OAuth discovery uses the canonical production origin for internal healthcheck hosts", () => {
  const previousNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
    const origin = getMcpOrigin({ headers: { host: "api-internal:8080" } } as import("express").Request);
    assert.equal(origin, "https://central-de-gestao-lume.replit.app");
  } finally {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
  }
});

test("OAuth MCP descobre, registra ChatGPT, exige consentimento e aplica escopos/rotação/revogação", async (t) => {
  t.after(async () => {
    if (server) await new Promise<void>((resolve, reject) => server!.close((error) => error ? reject(error) : resolve()));
    if (clientId) await db.delete(lumeMcpOauthClients).where(and(eq(lumeMcpOauthClients.scope, "live"), eq(lumeMcpOauthClients.id, clientId)));
    await db.delete(lumeUsers).where(eq(lumeUsers.id, userA));
    await db.delete(lumeUsers).where(eq(lumeUsers.id, userB));
  });
  await db.insert(lumeUsers).values([
    { id: userA, name: contextA.name, email: contextA.email! },
    { id: userB, name: contextB.name, email: contextB.email! },
  ]);
  await db.insert(lumeWorkspaceAuthorities).values([
    { id: randomUUID(), scope: "live", userId: userA, role: "admin", grantedBy: userA },
    { id: randomUUID(), scope: "live", userId: userB, role: "admin", grantedBy: userA },
  ]);

  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use(mcpOauthDiscoveryRouter);
  app.use("/api/mcp/oauth", createMcpOAuthProtocolRouter({ resolveAdmin: async () => adminSession }));
  app.use("/api/lume", (req, res, next) => {
    res.locals.lume = req.get("x-fixture-admin") === "other" ? contextB : contextA;
    next();
  });
  app.use("/api/lume", mcpOAuthManagementRouter);
  app.use("/api/mcp", createMcpRouter({
    authenticate: (token, resource) => resource
      ? authenticateMcpOAuthAccessToken(token, resource, fakeIdentity)
      : Promise.resolve(null),
  }));
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(error instanceof HttpError ? error.status : 500).json({ error: error instanceof Error ? error.message : "Erro" });
  });

  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server!.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const resourceMetadata = await fetch(`${base}/.well-known/oauth-protected-resource/api/mcp`);
  assert.equal(resourceMetadata.status, 200);
  assert.match(resourceMetadata.headers.get("content-type") ?? "", /application\/json/);
  const resourceDoc = await resourceMetadata.json() as { resource: string; authorization_servers: string[]; scopes_supported: string[] };
  assert.equal(resourceDoc.resource, `${base}/api/mcp`);
  assert.deepEqual(resourceDoc.authorization_servers, [base]);
  assert.deepEqual(resourceDoc.scopes_supported, ["mcp:read", "mcp:tasks:write"]);

  const authorizationMetadata = await fetch(`${base}/.well-known/oauth-authorization-server`);
  assert.equal(authorizationMetadata.status, 200);
  const authDoc = await authorizationMetadata.json() as {
    issuer: string; authorization_endpoint: string; token_endpoint: string; registration_endpoint: string;
    code_challenge_methods_supported: string[]; authorization_response_iss_parameter_supported: boolean;
  };
  assert.equal(authDoc.issuer, base);
  assert.equal(authDoc.authorization_endpoint, `${base}/api/mcp/oauth/authorize`);
  assert.equal(authDoc.token_endpoint, `${base}/api/mcp/oauth/token`);
  assert.equal(authDoc.registration_endpoint, `${base}/api/mcp/oauth/register`);
  assert.deepEqual(authDoc.code_challenge_methods_supported, ["S256"]);
  assert.equal(authDoc.authorization_response_iss_parameter_supported, true);

  const registration = await fetch(`${base}/api/mcp/oauth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: json({
      client_name: "ChatGPT fictício",
      redirect_uris: [CHATGPT_MCP_REDIRECT_URI],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      scope: "mcp:read mcp:tasks:write",
    }),
  });
  assert.equal(registration.status, 201);
  const client = await registration.json() as { client_id: string; token_endpoint_auth_method: string; redirect_uris: string[] };
  clientId = client.client_id;
  assert.equal(client.token_endpoint_auth_method, "none");
  assert.deepEqual(client.redirect_uris, [CHATGPT_MCP_REDIRECT_URI]);
  assert.equal("client_secret" in client, false);

  const badRegistration = await fetch(`${base}/api/mcp/oauth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: json({ redirect_uris: ["https://attacker.example/callback"] }),
  });
  assert.equal(badRegistration.status, 400);

  async function authorizeAndExchange(allowTaskWrites: boolean) {
    const verifier = randomUUID().replaceAll("-", "").padEnd(43, "a").slice(0, 43);
    const challenge = sha256(verifier);
    const state = `state-${randomUUID()}`;
    const resource = `${base}/api/mcp`;
    const url = new URL(`${base}/api/mcp/oauth/authorize`);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", clientId);
    url.searchParams.set("redirect_uri", CHATGPT_MCP_REDIRECT_URI);
    url.searchParams.set("state", state);
    url.searchParams.set("code_challenge", challenge);
    url.searchParams.set("code_challenge_method", "S256");
    url.searchParams.set("resource", resource);
    url.searchParams.set("scope", "mcp:read mcp:tasks:write");
    const authorizeResponse = await fetch(url, { redirect: "manual" });
    assert.equal(authorizeResponse.status, 302);
    const consentLocation = new URL(authorizeResponse.headers.get("location")!, base);
    assert.equal(consentLocation.pathname, "/mcp/consent");
    const requestId = consentLocation.searchParams.get("request")!;

    const crossAccount = await fetch(`${base}/api/lume/mcp-oauth-consent/claim`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base, "x-fixture-admin": "other" },
      body: json({ requestId }),
    });
    assert.equal(crossAccount.status, 403);

    const claim = await fetch(`${base}/api/lume/mcp-oauth-consent/claim`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base },
      body: json({ requestId }),
    });
    assert.equal(claim.status, 200);
    const details = await claim.json() as { accountName: string; requestedScopes: string[] };
    assert.equal(details.accountName, contextA.name);
    assert.deepEqual(details.requestedScopes, ["mcp:read", "mcp:tasks:write"]);

    const decision = await fetch(`${base}/api/lume/mcp-oauth-consent`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base },
      body: json({ requestId, decision: "approve", allowTaskWrites }),
    });
    assert.equal(decision.status, 200);
    const { redirectUrl } = await decision.json() as { redirectUrl: string };
    const callback = new URL(redirectUrl);
    assert.equal(callback.origin, "https://chatgpt.com");
    assert.equal(callback.pathname, "/connector_platform_oauth_redirect");
    assert.equal(callback.searchParams.get("state"), state);
    assert.equal(callback.searchParams.get("iss"), base);
    const code = callback.searchParams.get("code")!;

    const invalidPkce = await fetch(`${base}/api/mcp/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: clientId,
        code,
        redirect_uri: CHATGPT_MCP_REDIRECT_URI,
        code_verifier: `${verifier.slice(0, -1)}b`,
        resource,
      }),
    });
    assert.equal(invalidPkce.status, 400);

    const tokenResponse = await fetch(`${base}/api/mcp/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: clientId,
        code,
        redirect_uri: CHATGPT_MCP_REDIRECT_URI,
        code_verifier: verifier,
        resource,
      }),
    });
    assert.equal(tokenResponse.status, 200);
    return {
      state,
      requestId,
      token: await tokenResponse.json() as { access_token: string; refresh_token: string; scope: string },
    };
  }

  {
    const verifier = randomUUID().replaceAll("-", "").padEnd(43, "a").slice(0, 43);
    const state = `denied-${randomUUID()}`;
    const authorizeUrl = new URL(`${base}/api/mcp/oauth/authorize`);
    authorizeUrl.searchParams.set("response_type", "code");
    authorizeUrl.searchParams.set("client_id", clientId);
    authorizeUrl.searchParams.set("redirect_uri", CHATGPT_MCP_REDIRECT_URI);
    authorizeUrl.searchParams.set("state", state);
    authorizeUrl.searchParams.set("code_challenge", sha256(verifier));
    authorizeUrl.searchParams.set("code_challenge_method", "S256");
    authorizeUrl.searchParams.set("resource", `${base}/api/mcp`);
    authorizeUrl.searchParams.set("scope", "mcp:read mcp:tasks:write");
    const authorization = await fetch(authorizeUrl, { redirect: "manual" });
    const requestId = new URL(authorization.headers.get("location")!, base).searchParams.get("request")!;
    const claim = await fetch(`${base}/api/lume/mcp-oauth-consent/claim`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base },
      body: json({ requestId }),
    });
    assert.equal(claim.status, 200);
    const decline = await fetch(`${base}/api/lume/mcp-oauth-consent`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base },
      body: json({ requestId, decision: "deny", allowTaskWrites: false }),
    });
    assert.equal(decline.status, 200);
    const deniedCallback = new URL(((await decline.json()) as { redirectUrl: string }).redirectUrl);
    assert.equal(deniedCallback.searchParams.get("error"), "access_denied");
    assert.equal(deniedCallback.searchParams.get("state"), state);
    assert.equal(deniedCallback.searchParams.get("iss"), base);
    assert.equal(deniedCallback.searchParams.has("code"), false);
  }

  const readOnly = await authorizeAndExchange(false);
  assert.equal(readOnly.token.scope, "mcp:read");
  const readTools = await fetch(`${base}/api/mcp`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${readOnly.token.access_token}`,
      "content-type": "application/json",
      accept: "application/json",
    },
    body: json({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  });
  assert.equal(readTools.status, 200);
  const readToolNames = ((await readTools.json()) as { result: { tools: Array<{ name: string }> } }).result.tools.map((tool) => tool.name);
  assert.equal(readToolNames.length, 5);
  assert.ok(!readToolNames.includes("criar_tarefa"));

  const writeAllowed = await authorizeAndExchange(true);
  assert.equal(writeAllowed.token.scope, "mcp:read mcp:tasks:write");
  const writeTools = await fetch(`${base}/api/mcp`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${writeAllowed.token.access_token}`,
      "content-type": "application/json",
      accept: "application/json",
    },
    body: json({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
  });
  assert.equal(writeTools.status, 200);
  const writeToolNames = ((await writeTools.json()) as { result: { tools: Array<{ name: string }> } }).result.tools.map((tool) => tool.name);
  assert.equal(writeToolNames.length, 9);
  assert.ok(writeToolNames.includes("mover_tarefa"));

  const grants = await db.select().from(lumeMcpOauthGrants).where(and(
    eq(lumeMcpOauthGrants.scope, "live"),
    eq(lumeMcpOauthGrants.userId, userA),
    eq(lumeMcpOauthGrants.clientId, clientId),
  ));
  assert.equal(grants.length, 2);
  const readGrant = grants.find((grant) => !grant.grantedScopes.includes("mcp:tasks:write"))!;
  assert.ok(readGrant);
  await db.update(lumeMcpOauthGrants).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(lumeMcpOauthGrants.id, readGrant.id));
  const expiredAccess = await fetch(`${base}/api/mcp`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${readOnly.token.access_token}`,
      "content-type": "application/json",
      accept: "application/json",
    },
    body: json({ jsonrpc: "2.0", id: 6, method: "tools/list", params: {} }),
  });
  assert.equal(expiredAccess.status, 401);
  const revoke = await fetch(`${base}/api/lume/mcp-oauth-connections/${readGrant.id}`, {
    method: "DELETE",
    headers: { origin: base },
  });
  assert.equal(revoke.status, 204);
  const revokedAccess = await fetch(`${base}/api/mcp`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${readOnly.token.access_token}`,
      "content-type": "application/json",
      accept: "application/json",
    },
    body: json({ jsonrpc: "2.0", id: 3, method: "tools/list", params: {} }),
  });
  assert.equal(revokedAccess.status, 401);

  const rotated = await fetch(`${base}/api/mcp/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: clientId,
      refresh_token: writeAllowed.token.refresh_token,
      resource: `${base}/api/mcp`,
    }),
  });
  assert.equal(rotated.status, 200);
  const newTokens = await rotated.json() as { access_token: string; refresh_token: string };
  const reused = await fetch(`${base}/api/mcp/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: clientId,
      refresh_token: writeAllowed.token.refresh_token,
      resource: `${base}/api/mcp`,
    }),
  });
  assert.equal(reused.status, 400);
  const rotatedGrant = grants.find((grant) => grant.grantedScopes.includes("mcp:tasks:write"))!;
  const [afterReuse] = await db.select().from(lumeMcpOauthGrants).where(eq(lumeMcpOauthGrants.id, rotatedGrant.id)).limit(1);
  assert.ok(afterReuse?.revokedAt);
  const replayAccess = await fetch(`${base}/api/mcp`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${newTokens.access_token}`,
      "content-type": "application/json",
      accept: "application/json",
    },
    body: json({ jsonrpc: "2.0", id: 4, method: "tools/list", params: {} }),
  });
  assert.equal(replayAccess.status, 401);

  const missingAuth = await fetch(`${base}/api/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: json({ jsonrpc: "2.0", id: 5, method: "initialize", params: { protocolVersion: "2025-11-25" } }),
  });
  assert.equal(missingAuth.status, 401);
  assert.match(missingAuth.headers.get("www-authenticate") ?? "", /resource_metadata=/);
});
