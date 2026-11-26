import { check, index, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { lumeUsers } from "./lume-identity";

export const lumeWorkspaceAuthorities = pgTable("lume_workspace_authorities", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  userId: text("user_id").notNull().references(() => lumeUsers.id, { onDelete: "cascade" }),
  role: text("role").notNull(),
  grantedBy: text("granted_by").notNull(),
  grantedAt: timestamp("granted_at", { withTimezone: true }).notNull().defaultNow(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
}, (t) => [
  check("lume_workspace_authority_role_check", sql`${t.role} in ('owner', 'admin')`),
  uniqueIndex("lume_workspace_authority_active_user_unique").on(t.scope, t.userId).where(sql`${t.revokedAt} is null`),
  uniqueIndex("lume_workspace_authority_single_owner_unique").on(t.scope).where(sql`${t.role} = 'owner' and ${t.revokedAt} is null`),
  index("lume_workspace_authority_active_role_idx").on(t.scope, t.role, t.revokedAt),
]);
