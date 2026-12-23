import { date, index, integer, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

export type LumeBetaUsageKind = "conversation_started" | "task_proposal" | "latency";
export type LumeBetaProposalKind = "create" | "update" | "move" | "archive" | "organize_day";
export type LumeBetaProposalOutcome = "started" | "pending" | "confirmed" | "cancelled";
export type LumeBetaLatencyMetric =
  | "chat_first_text"
  | "voice_first_speech"
  | "action_completed"
  | "text_context_total"
  | "text_context_tasks"
  | "text_context_board"
  | "text_context_selected_task"
  | "text_context_images"
  | "text_context_person"
  | "text_context_memories"
  | "text_context_method"
  | "text_context_checklist"
  | "text_context_today"
  | "text_context_episodes"
  | "text_care_classifier"
  | "text_care_write_wait"
  | "text_first_delta"
  | "text_total_response"
  | `text_tool_${string}_round_${number}`
  | "voice_transcription"
  | "voice_first_audio"
  | "voice_turn_total"
  | "voice_care_write_wait"
  | `voice_tool_${string}`
  | "dictation_transcription";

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
  metricName: text("metric_name").$type<LumeBetaLatencyMetric>(),
  durationMs: integer("duration_ms"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("lume_beta_lua_usage_event_unique").on(table.scope, table.kind, table.referenceId),
  index("lume_beta_lua_usage_period_idx").on(table.scope, table.eventDate, table.kind, table.outcome),
]);
