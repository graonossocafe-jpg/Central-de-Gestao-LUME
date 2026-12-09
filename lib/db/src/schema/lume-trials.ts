import { pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { lumeUsers } from "./lume-identity";

export const lumeTrialAccounts = pgTable("lume_trial_accounts", {
  userId: text("user_id").primaryKey().references(() => lumeUsers.id, { onDelete: "cascade" }),
  scope: text("scope").notNull(),
  email: text("email").notNull(),
  whatsapp: text("whatsapp").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("lume_trial_email_unique").on(table.scope, table.email),
]);
