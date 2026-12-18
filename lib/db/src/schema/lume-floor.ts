import { boolean, date, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { lumeParticipants } from "./lume-people";

export const lumeFloorProfiles = pgTable("lume_floor_profiles", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  participantId: text("participant_id").notNull().references(() => lumeParticipants.id),
  startedOn: date("started_on", { mode: "string" }).notNull(),
  version: integer("version").notNull().default(1),
  changedBy: text("changed_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("lume_floor_profile_participant").on(t.scope, t.participantId),
]);

export const lumeFloorItems = pgTable("lume_floor_items", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  participantId: text("participant_id").notNull().references(() => lumeParticipants.id),
  behavior: text("behavior").notNull(),
  pillar: text("pillar").notNull(),
  active: boolean("active").notNull().default(true),
  position: integer("position").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("lume_floor_items_active").on(t.scope, t.participantId, t.active, t.position),
]);

export const lumeFloorHistory = pgTable("lume_floor_history", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  participantId: text("participant_id").notNull().references(() => lumeParticipants.id),
  actorId: text("actor_id").notNull(),
  actorName: text("actor_name").notNull().default("Conta autorizada"),
  beforeItems: jsonb("before_items").notNull(),
  afterItems: jsonb("after_items").notNull(),
  source: text("source").notNull().default("manual"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("lume_floor_history_participant").on(t.scope, t.participantId, t.createdAt),
]);

export const lumeFloorWeeklyCommitments = pgTable("lume_floor_weekly_commitments", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  participantId: text("participant_id").notNull().references(() => lumeParticipants.id),
  weekStart: date("week_start", { mode: "string" }).notNull(),
  text: text("text").notNull(),
  version: integer("version").notNull().default(1),
  authorId: text("author_id").notNull(),
  authorName: text("author_name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("lume_floor_weekly_commitment_participant").on(t.scope, t.participantId, t.weekStart),
]);

export const lumeFloorSuggestions = pgTable("lume_floor_suggestions", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  participantId: text("participant_id").notNull().references(() => lumeParticipants.id),
  evaluatedOn: date("evaluated_on", { mode: "string" }).notNull(),
  profileVersion: integer("profile_version").notNull(),
  action: text("action").notNull().default("nenhuma"),
  message: text("message").notNull().default(""),
  proposedItems: jsonb("proposed_items").notNull().default([]),
  status: text("status").notNull().default("evaluating"),
  response: text("response"),
  answeredBy: text("answered_by"),
  answeredByName: text("answered_by_name"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  answeredAt: timestamp("answered_at", { withTimezone: true }),
}, (t) => [
  uniqueIndex("lume_floor_suggestion_daily").on(t.scope, t.participantId, t.evaluatedOn),
  index("lume_floor_suggestions_latest").on(t.scope, t.participantId, t.createdAt),
]);

export const lumeFloorCheckins = pgTable("lume_floor_checkins", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  participantId: text("participant_id").notNull().references(() => lumeParticipants.id),
  checkinDate: date("checkin_date", { mode: "string" }).notNull(),
  state: text("state"),
  completedItems: jsonb("completed_items").notNull().default([]),
  completed: boolean("completed").notNull().default(false),
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("lume_floor_checkin_day").on(t.scope, t.participantId, t.checkinDate),
]);

export const lumeFloorReturns = pgTable("lume_floor_returns", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  participantId: text("participant_id").notNull().references(() => lumeParticipants.id),
  checkinId: text("checkin_id").notNull().references(() => lumeFloorCheckins.id),
  previousCompletedDate: date("previous_completed_date", { mode: "string" }),
  daysAway: integer("days_away").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("lume_floor_return_checkin").on(t.scope, t.checkinId),
]);

export const lumeFloorCheckinAlerts = pgTable("lume_floor_checkin_alerts", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  participantId: text("participant_id").notNull().references(() => lumeParticipants.id),
  checkinId: text("checkin_id").notNull().references(() => lumeFloorCheckins.id),
  checkinDate: date("checkin_date", { mode: "string" }).notNull(),
  state: text("state").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("lume_floor_alert_day").on(t.scope, t.participantId, t.checkinDate),
]);
