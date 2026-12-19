import { date, index, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

export type LumeBetaUsageKind = "conversation_started" | "task_proposal";
export type LumeBetaProposalKind = "create" | "update" | "move" | "archive" | "organize_day";
export type LumeBetaProposalOutcome = "started" | "pending" | "confirmed" | "cancelled";

/**
 * Privacy-minimal Lua telemetry for the beta dashboard. It intentionally stores
 * no participant ID, name, message, task text, image, or conversation content.
 */
export const lumeBetaLuaUsage = pgTable("lume_beta_lua_usage", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  eventDate: date("event_date", { mode: "string" }).notNull(),
  kind: text("kind").$type<LumeBetaUsageKind>().notNull(),
  referenceId: text("reference_id").notNull(),
  actorHash: text("actor_hash").notNull(),
  participantHash: text("participant_hash"),
  proposalKind: text("proposal_kind").$type<LumeBetaProposalKind>(),
  outcome: text("outcome").$type<LumeBetaProposalOutcome>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("lume_beta_lua_usage_event_unique").on(table.scope, table.kind, table.referenceId),
  index("lume_beta_lua_usage_period_idx").on(table.scope, table.eventDate, table.kind, table.outcome),
]);
