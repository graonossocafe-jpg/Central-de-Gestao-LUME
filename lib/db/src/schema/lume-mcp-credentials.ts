import { index, pgTable, text, timestamp, uniqueIndex, boolean } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { lumeUsers } from "./lume-identity";

export const lumeMcpCredentials = pgTable("lume_mcp_credentials", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  userId: text("user_id").notNull().references(() => lumeUsers.id, { onDelete: "cascade" }),
  label: text("label").notNull().default("ChatGPT"),
  secretHash: text("secret_hash").notNull(),
  allowTaskWrites: boolean("allow_task_writes").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
}, (t) => [
  uniqueIndex("lume_mcp_credentials_secret_hash_unique").on(t.secretHash),
  index("lume_mcp_credentials_user_idx").on(t.scope, t.userId, t.createdAt),
  index("lume_mcp_credentials_active_idx").on(t.scope, t.userId, t.revokedAt, t.expiresAt),
]);

export const insertLumeMcpCredentialSchema = createInsertSchema(lumeMcpCredentials).omit({
  id: true,
  createdAt: true,
});

export type InsertLumeMcpCredential = typeof lumeMcpCredentials.$inferInsert;
export type LumeMcpCredential = typeof lumeMcpCredentials.$inferSelect;
