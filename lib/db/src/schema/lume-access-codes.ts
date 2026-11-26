import { check, index, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { lumeUsers } from "./lume-identity";

export const lumeAccessCodes = pgTable("lume_access_codes", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  kind: text("kind").notNull(),
  codeHash: text("code_hash").notNull(),
  targetEmail: text("target_email"),
  createdBy: text("created_by").notNull().references(() => lumeUsers.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  redeemedAt: timestamp("redeemed_at", { withTimezone: true }),
  redeemedBy: text("redeemed_by").references(() => lumeUsers.id, { onDelete: "set null" }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  check("lume_access_code_kind_check", sql`${t.kind} in ('member', 'admin')`),
  check("lume_access_code_target_email_check", sql`(${t.kind} = 'member' and ${t.targetEmail} is null) or (${t.kind} = 'admin' and ${t.targetEmail} is not null)`),
  uniqueIndex("lume_access_code_hash_unique").on(t.codeHash),
  index("lume_access_codes_scope_created_idx").on(t.scope, t.createdAt),
]);
