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
  /** Random id shared by every call made to answer one chat message; null outside the chat. */
  messageId: text("message_id"),
  /** One-way hash of the chat session, to count conversations. */
  conversationHash: text("conversation_hash"),
  /** Size in characters of each part the model read ({ instrucoes: 9000, ... }). Never the text. */
  promptParts: jsonb("prompt_parts").$type<Record<string, number>>(),
  /** True when the manual was sent as a stored prefix (decision 011); null = the usual way. */
  economy: boolean("economy"),
  latencyMs: integer("latency_ms"),
  ok: boolean("ok").notNull(),
  errorKind: text("error_kind"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("lume_ai_usage_period_idx").on(t.scope, t.eventDate),
  index("lume_ai_usage_actor_idx").on(t.scope, t.actorHash, t.eventDate),
]);

/**
 * Which model answers each use of the Lua, chosen on screen by the Central's owner (decision 010).
 * Append-only: the newest row of a (purpose, applies_to) pair is the one in force and the rest is history.
 */
export const lumeAiModelChanges = pgTable("lume_ai_model_changes", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  purpose: text("purpose").notNull(),
  /** "" = everyone; otherwise the one account that is testing. */
  appliesTo: text("applies_to").notNull().default(""),
  /** Null = back to the default. */
  model: text("model"),
  changedBy: text("changed_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("lume_ai_model_changes_current").on(t.scope, t.purpose, t.appliesTo, t.createdAt),
]);

/**
 * The savings switch of the Lua's chat (decision 011). Append-only: the newest row is in force. No row = automatic.
 * In automatic mode the Central itself writes a row with `pausedReason` when the numbers go wrong.
 */
export const lumeAiEconomyChanges = pgTable("lume_ai_economy_changes", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  /** "automatico", "ligado" or "desligado". */
  mode: text("mode").notNull(),
  /** Why the Central turned it off by itself; null when a person chose. */
  pausedReason: text("paused_reason"),
  /** The account that chose, or "central". */
  changedBy: text("changed_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("lume_ai_economy_changes_current").on(t.scope, t.createdAt),
]);
