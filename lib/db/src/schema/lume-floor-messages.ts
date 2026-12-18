import { boolean, date, index, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { lumeParticipants } from "./lume-people";

export const lumeFloorMessagePreferences = pgTable("lume_floor_message_preferences", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  participantId: text("participant_id").notNull().references(() => lumeParticipants.id),
  mode: text("mode").notNull().default("daily"),
  pausedUntil: date("paused_until", { mode: "string" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("lume_floor_message_preference_person").on(t.scope, t.participantId),
]);

export const lumeFloorDailyMessages = pgTable("lume_floor_daily_messages", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  participantId: text("participant_id").notNull().references(() => lumeParticipants.id),
  messageDate: date("message_date", { mode: "string" }).notNull(),
  message: text("message").notNull(),
  source: text("source").notNull().default("fixed"),
  usesCommitment: boolean("uses_commitment").notNull().default(false),
  providerAttemptedAt: timestamp("provider_attempted_at", { withTimezone: true }),
  response: text("response"),
  respondedAt: timestamp("responded_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("lume_floor_daily_message_person_day").on(t.scope, t.participantId, t.messageDate),
  index("lume_floor_daily_message_weekly").on(t.scope, t.participantId, t.messageDate, t.usesCommitment),
]);

export const lumeCareIncidents = pgTable("lume_care_incidents", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  participantId: text("participant_id").notNull().references(() => lumeParticipants.id),
  incidentDate: date("incident_date", { mode: "string" }).notNull(),
  kind: text("kind").notNull().default("care_urgent"),
  claimedBy: text("claimed_by"),
  claimedByName: text("claimed_by_name"),
  claimedAt: timestamp("claimed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("lume_care_incident_person_day").on(t.scope, t.participantId, t.incidentDate),
  index("lume_care_incident_inbox").on(t.scope, t.createdAt),
]);
