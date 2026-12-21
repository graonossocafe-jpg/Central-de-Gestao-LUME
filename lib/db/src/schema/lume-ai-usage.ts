import { boolean, date, index, integer, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/**
 * One row per call to an AI provider (text, voice turn or dictation).
 * Only counters: never the message, transcript, audio, name or task text.
 * The person is a one-way hash; cost is computed on read from the current
 * price table (lib/ai/pricing.ts), so a corrected price fixes past estimates.
 */
export const lumeAiUsage = pgTable("lume_ai_usage", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  eventDate: date("event_date", { mode: "string" }).notNull(),
  purpose: text("purpose").notNull(),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  actorHash: text("actor_hash"),
  inputTokens: integer("input_tokens").notNull().default(0),
  cachedInputTokens: integer("cached_input_tokens").notNull().default(0),
  outputTokens: integer("output_tokens").notNull().default(0),
  audioInputTokens: integer("audio_input_tokens").notNull().default(0),
  audioOutputTokens: integer("audio_output_tokens").notNull().default(0),
  audioSeconds: integer("audio_seconds").notNull().default(0),
  /** Prompt-cache writes, billed above plain input. */
  cacheWrite30mTokens: integer("cache_write_30m_tokens").notNull().default(0),
  cacheWrite12hTokens: integer("cache_write_12h_tokens").notNull().default(0),
  /** Native tool calls inside the response, by tool: { "web_search": 2 }. Counters only. */
  toolCalls: jsonb("tool_calls").$type<Record<string, number>>(),
  latencyMs: integer("latency_ms"),
  ok: boolean("ok").notNull(),
  errorKind: text("error_kind"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("lume_ai_usage_period_idx").on(t.scope, t.eventDate),
  index("lume_ai_usage_actor_idx").on(t.scope, t.actorHash, t.eventDate),
]);
