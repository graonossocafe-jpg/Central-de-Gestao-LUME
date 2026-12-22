import { boolean, date, index, integer, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { lumeParticipants } from "./lume-people";

export const lumeVoiceEligibility = pgTable("lume_voice_eligibility", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  participantId: text("participant_id").notNull().references(() => lumeParticipants.id),
  eligible: boolean("eligible").notNull().default(false),
  consentedAt: timestamp("consented_at", { withTimezone: true }),
  /** Extra minutes the team released for one day only; on any other day they count as zero. */
  extraDate: date("extra_date", { mode: "string" }),
  extraMinutes: integer("extra_minutes").notNull().default(0),
  updatedBy: text("updated_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("lume_voice_eligibility_participant").on(t.scope, t.participantId),
  index("lume_voice_eligibility_scope_enabled").on(t.scope, t.eligible),
]);

/**
 * This row exists only while a voice call is active. It contains no transcript
 * or audio; the call identifier is removed when the call is finalized.
 */
export const lumeVoiceActiveCalls = pgTable("lume_voice_active_calls", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  participantHash: text("participant_hash").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  alertTriggered: boolean("alert_triggered").notNull().default(false),
}, (t) => [
  uniqueIndex("lume_voice_active_participant").on(t.scope, t.participantHash),
  index("lume_voice_active_expiry").on(t.scope, t.expiresAt),
]);

/**
 * Completed call telemetry is pseudonymous and intentionally excludes all
 * transcript, audio, task, contact, and account-name fields.
 */
export const lumeVoiceCallMetrics = pgTable("lume_voice_call_metrics", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  participantHash: text("participant_hash").notNull(),
  callDate: date("call_date", { mode: "string" }).notNull(),
  durationSeconds: integer("duration_seconds").notNull(),
  alertTriggered: boolean("alert_triggered").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("lume_voice_call_metrics_scope_date").on(t.scope, t.callDate),
  index("lume_voice_call_metrics_participant_day").on(t.scope, t.participantHash, t.callDate),
]);
