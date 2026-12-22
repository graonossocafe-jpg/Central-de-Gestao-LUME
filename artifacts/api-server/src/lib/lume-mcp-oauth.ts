import { createHash, randomBytes, randomUUID } from "node:crypto";
import { getAuth } from "@clerk/express";
import { and, eq, isNull } from "drizzle-orm";
import type { Request } from "express";
import { db, lumeUsers, lumeWorkspaceAuthorities } from "@workspace/db";
import { resolveLumeIdentity, type Context } from "./lume-context";
import { getClerkProxyHost } from "../middlewares/clerkProxyMiddleware";

export const CHATGPT_MCP_REDIRECT_URI = "https://chatgpt.com/connector_platform_oauth_redirect";
export const MCP_OAUTH_READ_SCOPE = "mcp:read";
export const MCP_OAUTH_WRITE_SCOPE = "mcp:tasks:write";
export const MCP_OAUTH_SCOPES = [MCP_OAUTH_READ_SCOPE, MCP_OAUTH_WRITE_SCOPE] as const;
export const MCP_OAUTH_ISSUER_PATH = "/api/mcp/oauth";
export const MCP_RESOURCE_PATH = "/api/mcp";

export function hashOAuthValue(value: string) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}
export function createOAuthOpaqueValue(prefix: string) {
  const value = `${prefix}${randomBytes(32).toString("base64url")}`;
  return { value, hash: hashOAuthValue(value) };
}

export function createOAuthId() {
  return randomUUID();
}

/** Public addresses of the Central. The old one stays valid so existing connections keep working. */
const MCP_PUBLIC_HOSTS = new Set(["lume-lua.com", "central-de-gestao-lume.replit.app"]);

export function getMcpOrigin(req: Request) {
  const host = getClerkProxyHost(req)?.split(",")[0]?.trim().toLowerCase();
  if (!host) throw new Error("Não foi possível identificar o domínio público do MCP.");
  const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
  const permitted = MCP_PUBLIC_HOSTS.has(host) || host.endsWith(".replit.dev") || local;
  if (!permitted) throw new Error("Este domínio não está autorizado para a conexão MCP.");
  return `${local ? "http" : "https"}://${host}`;
}

export function getMcpResource(req: Request) {
  return `${getMcpOrigin(req)}${MCP_RESOURCE_PATH}`;
}

export function getMcpIssuer(req: Request) {
  // The issuer is the public origin so clients discover the standard
  // /.well-known/oauth-authorization-server document at the Replit root.
  return getMcpOrigin(req);
}

export function buildMcpAuthorizationResponseUrl(
  redirectUri: string,
  values: { state: string; issuer: string; code?: string; error?: string },
) {
  if (redirectUri !== CHATGPT_MCP_REDIRECT_URI) throw new Error("OAuth redirect URI não autorizado.");
  const callback = new URL(redirectUri);
  callback.searchParams.set("state", values.state);
  callback.searchParams.set("iss", values.issuer);
  if (values.code) callback.searchParams.set("code", values.code);
  if (values.error) callback.searchParams.set("error", values.error);
  return callback.toString();
}

export type McpAdminSession = {
  userId: string;
  name: string;
  email: string;
  workspaceRole: "owner" | "admin";
  context: Context;
};

export async function resolveMcpAdminSession(req: Request): Promise<McpAdminSession | null> {
  const { userId } = getAuth(req);
  if (!userId) return null;
  const identity = await resolveLumeIdentity(userId);
  if (identity.role !== "admin") return null;

  const [authority] = await db.select().from(lumeWorkspaceAuthorities).where(and(
    eq(lumeWorkspaceAuthorities.scope, "live"),
    eq(lumeWorkspaceAuthorities.userId, userId),
    isNull(lumeWorkspaceAuthorities.revokedAt),
  )).limit(1);
  if (!authority || (authority.role !== "owner" && authority.role !== "admin")) return null;

  await db.insert(lumeUsers).values({ id: userId, name: identity.name, email: identity.email })
    .onConflictDoUpdate({ target: lumeUsers.id, set: { name: identity.name, email: identity.email } });

  return {
    userId,
    name: identity.name,
    email: identity.email,
    workspaceRole: authority.role,
    context: {
      scope: "live",
      userId,
      name: identity.name,
      email: identity.email,
      role: "admin",
      demo: false,
      participantId: null,
      assignedIds: [],
      boardRoomIds: [],
      boardIds: [],
      boardGuest: false,
      workspaceRole: authority.role,
    },
  };
}
