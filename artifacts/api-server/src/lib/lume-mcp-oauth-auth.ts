import { createHash } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { db, lumeMcpOauthGrants, lumeMcpOauthTokens, lumeWorkspaceAuthorities } from "@workspace/db";
import { resolveLumeIdentity, type Context } from "./lume-context";

const ACCESS_TOKEN_PATTERN = /^mcp_oauth_access_[A-Za-z0-9_-]{43}$/;

export function hashMcpOAuthToken(token: string) {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export async function authenticateMcpOAuthAccessToken(
  token: string,
  expectedResource: string,
  resolveIdentity: typeof resolveLumeIdentity = resolveLumeIdentity,
) {
  if (!ACCESS_TOKEN_PATTERN.test(token)) return null;
  const now = new Date();
  const accessTokenHash = hashMcpOAuthToken(token);
  const [storedToken] = await db.select().from(lumeMcpOauthTokens).where(and(
    eq(lumeMcpOauthTokens.scope, "live"),
    eq(lumeMcpOauthTokens.accessTokenHash, accessTokenHash),
    isNull(lumeMcpOauthTokens.revokedAt),
    gt(lumeMcpOauthTokens.accessExpiresAt, now),
  )).limit(1);
  if (!storedToken) return null;

  const [grant] = await db.select().from(lumeMcpOauthGrants).where(and(
    eq(lumeMcpOauthGrants.id, storedToken.grantId),
    eq(lumeMcpOauthGrants.scope, "live"),
    eq(lumeMcpOauthGrants.resource, expectedResource),
    isNull(lumeMcpOauthGrants.revokedAt),
    gt(lumeMcpOauthGrants.expiresAt, now),
  )).limit(1);
  if (!grant || !grant.grantedScopes.includes("mcp:read")) return null;

  const [authority] = await db.select().from(lumeWorkspaceAuthorities).where(and(
    eq(lumeWorkspaceAuthorities.scope, "live"),
    eq(lumeWorkspaceAuthorities.userId, grant.userId),
    isNull(lumeWorkspaceAuthorities.revokedAt),
  )).limit(1);
  if (!authority || (authority.role !== "owner" && authority.role !== "admin")) return null;

  try {
    const identity = await resolveIdentity(grant.userId);
    if (identity.role !== "admin") return null;
    const [activeGrant] = await db.update(lumeMcpOauthGrants).set({ lastUsedAt: now }).where(and(
      eq(lumeMcpOauthGrants.id, grant.id),
      eq(lumeMcpOauthGrants.scope, "live"),
      eq(lumeMcpOauthGrants.resource, expectedResource),
      isNull(lumeMcpOauthGrants.revokedAt),
      gt(lumeMcpOauthGrants.expiresAt, now),
    )).returning({ id: lumeMcpOauthGrants.id });
    if (!activeGrant) return null;

    return {
      credentialId: grant.id,
      allowTaskWrites: grant.grantedScopes.includes("mcp:tasks:write"),
      context: {
        scope: "live",
        userId: grant.userId,
        name: identity.name,
        role: "admin",
        demo: false,
        participantId: null,
        assignedIds: [],
        boardRoomIds: [],
        boardIds: [],
        boardGuest: false,
        workspaceRole: authority.role as Context["workspaceRole"],
      } satisfies Context,
    };
  } catch {
    return null;
  }
}
