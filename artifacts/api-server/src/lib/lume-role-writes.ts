import type { createClerkClient } from "@clerk/express";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";

type Clerk = ReturnType<typeof createClerkClient>;
export type RoleClient = { users: Pick<Clerk["users"], "getUser" | "getUserList" | "updateUserMetadata"> };
export type IdentityUser = Awaited<ReturnType<RoleClient["users"]["getUser"]>>;
export const INITIAL_ADMIN_MARKER = "lumeInitialAdminGranted";
export const LUME_ROLES = ["admin", "mentor", "professional", "operational", "participant"] as const;
export type LumeRole = typeof LUME_ROLES[number];

/** Cross-process, transaction-scoped lock. No tables, grants or app data written.
 * ALL application role writers must participate, not just the bootstrap.
 * Re-read conditional provider state inside the lock, never before it.
 */
export async function withLumeRoleWriteLock<T>(userId: string, action: () => Promise<T>): Promise<T> {
  if (!userId) throw new Error("An identity is required for role changes");
  return db.transaction(async tx => {
    await tx.execute(sql`set local lock_timeout = '10s'`);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`lume-role:${userId}`}, 0))`);
    return action();
  });
}

/** Trusted operator only; callers must authenticate/authorize the operator.
 * An explicit role decision consumes automatic bootstrap even if it runs first.
 * Send only changed keys: Clerk deep-merges unrelated metadata.
 */
export async function assignLumeRole(client: RoleClient, userId: string, role: LumeRole): Promise<IdentityUser> {
  if (!LUME_ROLES.includes(role)) throw new Error("Invalid application role");
  return withLumeRoleWriteLock(userId, () => client.users.updateUserMetadata(userId, {
    publicMetadata: { role },
    privateMetadata: { [INITIAL_ADMIN_MARKER]: true },
  }));
}
