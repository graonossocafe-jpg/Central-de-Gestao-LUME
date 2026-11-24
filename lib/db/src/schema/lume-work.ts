import { pgTable, text, integer, timestamp, date, boolean, jsonb, uniqueIndex } from "drizzle-orm/pg-core";
import { lumeParticipants, lumeEnrollments } from "./lume-people";

export const lumeTasks = pgTable("lume_tasks", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  ownerId: text("owner_id").notNull(),
  participantId: text("participant_id").references(() => lumeParticipants.id),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  status: text("status").notNull().default("week"),
  priority: text("priority").notNull().default("medium"),
  dueDate: date("due_date", { mode: "string" }),
  plannedDate: date("planned_date", { mode: "string" }),
  assignee: text("assignee").notNull().default(""),
  area: text("area").notNull().default("Operação"),
  visibility: text("visibility").notNull().default("team"),
  origin: text("origin").notNull().default("manual"),
  triggerKey: text("trigger_key"),
  archived: boolean("archived").notNull().default(false),
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("lume_task_trigger_unique").on(t.scope, t.triggerKey)]);

export const lumeMeetings = pgTable("lume_meetings", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  participantId: text("participant_id").notNull().references(() => lumeParticipants.id),
  enrollmentId: text("enrollment_id").references(() => lumeEnrollments.id),
  title: text("title").notNull(),
  type: text("type").notNull(),
  startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
  duration: integer("duration").notNull().default(60),
  mentor: text("mentor").notNull(),
  status: text("status").notNull().default("scheduled"),
  summary: text("summary").notNull().default(""),
  requestId: text("request_id").notNull(),
  version: integer("version").notNull().default(1),
}, (t) => [uniqueIndex("lume_meeting_request_unique").on(t.scope, t.requestId)]);

export const lumeContacts = pgTable("lume_contacts", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  participantId: text("participant_id").notNull().references(() => lumeParticipants.id),
  type: text("type").notNull(),
  summary: text("summary").notNull(),
  author: text("author").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const lumeActivity = pgTable("lume_activity", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  participantId: text("participant_id").references(() => lumeParticipants.id),
  ownerId: text("owner_id").notNull(),
  visibility: text("visibility").notNull().default("team"),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  kind: text("kind").notNull(),
  author: text("author").notNull(),
  previous: jsonb("previous"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const lumeSettings = pgTable("lume_settings", {
  scope: text("scope").primaryKey(),
  version: integer("version").notNull().default(1),
  bigFiveUrl: text("big_five_url").notNull().default(""),
  predominanceUrl: text("predominance_url").notNull().default(""),
  communityUrl: text("community_url").notNull().default(""),
  hotmartVideoUrl: text("hotmart_video_url").notNull().default(""),
  externalTestInstructions: text("external_test_instructions").notNull().default(""),
  kitDescription: text("kit_description").notNull().default("Café de 250 gramas — referência da Jornada. Composição dos demais produtos a confirmar."),
  operationName: text("operation_name").notNull().default("Gean"),
});

export const lumeGameEntries = pgTable("lume_game_entries", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  participantId: text("participant_id").notNull().references(() => lumeParticipants.id),
  action: text("action").notNull(),
  ruleVersion: integer("rule_version").notNull(),
  points: integer("points").notNull(),
  effectiveDate: date("effective_date", { mode: "string" }),
  status: text("status").notNull(),
  origin: text("origin").notNull(),
  sourceKey: text("source_key").notNull(),
}, (t) => [uniqueIndex("lume_game_source_unique").on(t.scope, t.sourceKey)]);
