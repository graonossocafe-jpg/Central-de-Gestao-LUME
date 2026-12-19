import { pgTable, text, integer, timestamp, date, boolean, jsonb, uniqueIndex, index, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { lumeParticipants, lumeEnrollments } from "./lume-people";

export type LumeBoardCustomField = { id: string; name: string; type: "text" | "number" | "date" | "checkbox" };
export type LumeBoardSymbol = "flame" | "sparkles" | "star" | "zap" | "heart" | "target" | "leaf" | "sun";
export type LumeTaskCustomFieldValues = Record<string, string | number | boolean | null>;

export const lumeBoardRooms = pgTable("lume_board_rooms", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  ownerId: text("owner_id").notNull(),
  name: text("name").notNull(),
  visibility: text("visibility").notNull().default("private"),
  position: integer("position").notNull().default(0),
  isDefault: boolean("is_default").notNull().default(false),
  isPersonal: boolean("is_personal").notNull().default(false),
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("lume_board_room_default_unique").on(t.scope).where(sql`${t.isDefault} = true`),
  uniqueIndex("lume_board_room_personal_unique").on(t.scope, t.ownerId).where(sql`${t.isPersonal} = true`),
  index("lume_board_rooms_scope_position_idx").on(t.scope, t.position),
]);

export const lumeBoards = pgTable("lume_boards", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  roomId: text("room_id").notNull().references(() => lumeBoardRooms.id),
  name: text("name").notNull(),
  fireColor: text("fire_color").notNull().default("#E8641E"),
  iconKey: text("icon_key").$type<LumeBoardSymbol>().notNull().default("flame"),
  customFields: jsonb("custom_fields").$type<LumeBoardCustomField[]>().notNull().default([]),
  position: integer("position").notNull().default(0),
  isDefault: boolean("is_default").notNull().default(false),
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  check("lume_board_icon_key_check", sql`${t.iconKey} in ('flame', 'sparkles', 'star', 'zap', 'heart', 'target', 'leaf', 'sun')`),
  uniqueIndex("lume_board_default_unique").on(t.roomId).where(sql`${t.isDefault} = true`),
  index("lume_boards_scope_room_position_idx").on(t.scope, t.roomId, t.position),
]);

export const lumeBoardSections = pgTable("lume_board_sections", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  boardId: text("board_id").notNull().references(() => lumeBoards.id),
  name: text("name").notNull(),
  color: text("color").notNull().default("#E8641E"),
  status: text("status").notNull(),
  position: integer("position").notNull().default(0),
  isDefault: boolean("is_default").notNull().default(false),
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("lume_board_section_default_unique").on(t.boardId, t.status).where(sql`${t.isDefault} = true`),
  index("lume_board_sections_scope_board_position_idx").on(t.scope, t.boardId, t.position),
]);

export const lumeTasks = pgTable("lume_tasks", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  ownerId: text("owner_id").notNull(),
  boardId: text("board_id").references(() => lumeBoards.id),
  sectionId: text("section_id").references(() => lumeBoardSections.id),
  participantId: text("participant_id").references(() => lumeParticipants.id),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  position: integer("position").notNull().default(0),
  status: text("status").notNull().default("week"),
  completed: boolean("completed"),
  priority: text("priority").notNull().default("medium"),
  isDeterminant: boolean("is_determinant").notNull().default(false),
  agendaConfigured: boolean("agenda_configured").notNull().default(false),
  agendaDate: date("agenda_date", { mode: "string" }),
  agendaTime: text("agenda_time"),
  agendaFrequency: text("agenda_frequency").notNull().default("none"),
  agendaInterval: integer("agenda_interval").notNull().default(1),
  agendaUnit: text("agenda_unit").notNull().default("days"),
  agendaWeekdays: jsonb("agenda_weekdays").$type<number[]>().notNull().default([]),
  agendaStartDate: date("agenda_start_date", { mode: "string" }),
  dueDate: date("due_date", { mode: "string" }),
  dueTime: text("due_time"),
  plannedDate: date("planned_date", { mode: "string" }),
  plannedTime: text("planned_time"),
  customFieldValues: jsonb("custom_field_values").$type<LumeTaskCustomFieldValues>().notNull().default({}),
  assignee: text("assignee").notNull().default(""),
  area: text("area").notNull().default("Operação"),
  visibility: text("visibility").notNull().default("team"),
  origin: text("origin").notNull().default("manual"),
  triggerKey: text("trigger_key"),
  archived: boolean("archived").notNull().default(false),
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("lume_task_trigger_unique").on(t.scope, t.triggerKey),
  index("lume_tasks_scope_board_section_idx").on(t.scope, t.boardId, t.sectionId),
  check("lume_tasks_agenda_frequency_check", sql`${t.agendaFrequency} in ('none', 'daily', 'weekly', 'fortnightly', 'monthly', 'custom')`),
  check("lume_tasks_agenda_interval_check", sql`${t.agendaInterval} > 0`),
  check("lume_tasks_agenda_unit_check", sql`${t.agendaUnit} in ('days', 'weeks', 'months')`),
]);

export const lumeTaskOccurrences = pgTable("lume_task_occurrences", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  taskId: text("task_id").notNull().references(() => lumeTasks.id, { onDelete: "cascade" }),
  occurrenceDate: date("occurrence_date", { mode: "string" }).notNull(),
  occurrenceTime: text("occurrence_time"),
  completedAt: timestamp("completed_at", { withTimezone: true }).notNull().defaultNow(),
  completedBy: text("completed_by").notNull(),
  reopenedAt: timestamp("reopened_at", { withTimezone: true }),
  recurrenceSnapshot: jsonb("recurrence_snapshot").$type<{
    frequency: string;
    interval: number;
    unit: string;
    weekdays: number[];
    startDate: string | null;
  }>().notNull(),
}, (t) => [
  uniqueIndex("lume_task_occurrences_unique").on(t.scope, t.taskId, t.occurrenceDate),
  index("lume_task_occurrences_task_date_idx").on(t.scope, t.taskId, t.occurrenceDate),
]);

export const lumeMeetings = pgTable("lume_meetings", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  participantId: text("participant_id").notNull().references(() => lumeParticipants.id),
  enrollmentId: text("enrollment_id").references(() => lumeEnrollments.id),
  calendarOwnerId: text("calendar_owner_id"),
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
  boardSchemaVersion: integer("board_schema_version").notNull().default(0),
  bigFiveUrl: text("big_five_url").notNull().default(""),
  predominanceUrl: text("predominance_url").notNull().default(""),
  bigFiveInstructions: text("big_five_instructions").notNull().default(""),
  predominanceInstructions: text("predominance_instructions").notNull().default(""),
  bigFiveExampleImageUrl: text("big_five_example_image_url").notNull().default(""),
  predominanceExampleImageUrl: text("predominance_example_image_url").notNull().default(""),
  communityUrl: text("community_url").notNull().default(""),
  hotmartVideoUrl: text("hotmart_video_url").notNull().default(""),
  externalTestInstructions: text("external_test_instructions").notNull().default(""),
  kitDescription: text("kit_description").notNull().default("Café de 250 gramas — referência da Jornada. Composição dos demais produtos a confirmar."),
  operationName: text("operation_name").notNull().default("Gean"),
  betaContactEmail: text("beta_contact_email").notNull().default(""),
  betaDataController: text("beta_data_controller").notNull().default(""),
  betaEndDate: text("beta_end_date").notNull().default("31/01/2027"),
});

export const lumeGameEntries = pgTable("lume_game_entries", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  participantId: text("participant_id").references(() => lumeParticipants.id),
  leaderboardName: text("leaderboard_name"),
  action: text("action").notNull(),
  ruleVersion: integer("rule_version").notNull(),
  points: integer("points").notNull(),
  effectiveDate: date("effective_date", { mode: "string" }),
  openingYear: integer("opening_year"),
  status: text("status").notNull(),
  origin: text("origin").notNull(),
  sourceKey: text("source_key").notNull(),
  entryType: text("entry_type").$type<"activity" | "official_aggregate" | "opening_balance" | "adjustment">().notNull().default("activity"),
  eventKey: text("event_key"),
  roundKey: text("round_key"),
  createdBy: text("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("lume_game_source_unique").on(t.scope, t.sourceKey),
  uniqueIndex("lume_game_event_unique").on(t.scope, t.eventKey).where(sql`${t.eventKey} is not null`),
  index("lume_game_scope_participant_date_idx").on(t.scope, t.participantId, t.effectiveDate),
  check("lume_game_entry_identity_check", sql`${t.participantId} is not null or ${t.leaderboardName} is not null`),
]);
