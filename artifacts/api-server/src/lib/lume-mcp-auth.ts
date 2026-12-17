import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { db, lumeMcpCredentials, lumeWorkspaceAuthorities } from "@workspace/db";
import { resolveLumeIdentity, type Context } from "./lume-context";

const TOKEN_PREFIX = "lume_mcp_";
const TOKEN_PATTERN = /^lume_mcp_[A-Za-z0-9_-]{43}$/;

export type McpCredentialContext = {
  context: Context;
  credentialId: string;
  allowTaskWrites: boolean;
};

export function createMcpToken() {
  const token = `${TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
  return { token, hash: hashMcpToken(token) };
}

export function hashMcpToken(token: string) {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export async function authenticateMcpToken(
  token: string,
  resolveIdentity: typeof resolveLumeIdentity = resolveLumeIdentity,
): Promise<McpCredentialContext | null> {
  if (!TOKEN_PATTERN.test(token)) return null;

  const now = new Date();
  const secretHash = hashMcpToken(token);
  const [credential] = await db.select().from(lumeMcpCredentials).where(and(
    eq(lumeMcpCredentials.scope, "live"),
    eq(lumeMcpCredentials.secretHash, secretHash),
    isNull(lumeMcpCredentials.revokedAt),
    gt(lumeMcpCredentials.expiresAt, now),
  )).limit(1);
  if (!credential) return null;

  const [authority] = await db.select().from(lumeWorkspaceAuthorities).where(and(
    eq(lumeWorkspaceAuthorities.scope, "live"),
    eq(lumeWorkspaceAuthorities.userId, credential.userId),
    isNull(lumeWorkspaceAuthorities.revokedAt),
  )).limit(1);
  if (!authority || (authority.role !== "owner" && authority.role !== "admin")) return null;

  try {
    // Revalidate the linked Clerk identity on every request; authority is read
    // independently from the database so a stale provider role cannot restore access.
    const identity = await resolveIdentity(credential.userId);
    const [stillActive] = await db.update(lumeMcpCredentials).set({ lastUsedAt: now }).where(and(
      eq(lumeMcpCredentials.id, credential.id),
      eq(lumeMcpCredentials.scope, "live"),
      isNull(lumeMcpCredentials.revokedAt),
      gt(lumeMcpCredentials.expiresAt, now),
    )).returning({ id: lumeMcpCredentials.id });
    if (!stillActive) return null;

    return {
      credentialId: credential.id,
      allowTaskWrites: credential.allowTaskWrites,
      context: {
        scope: "live",
        userId: credential.userId,
        name: identity.name,
        role: "admin",
        demo: false,
        participantId: null,
        assignedIds: [],
        boardRoomIds: [],
        boardIds: [],
        boardGuest: false,
        workspaceRole: authority.role as "owner" | "admin",
      },
    };
  } catch {
    return null;
  }
}
