import { sql } from "drizzle-orm";
import {
  check,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  integer,
} from "drizzle-orm/pg-core";

/**
 * Stores only structured Lua action metadata needed for idempotency and undo.
 * Conversation text and voice transcripts must never be stored here.
 */
export const lumeLuaActions = pgTable("lume_lua_actions", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  userId: text("user_id").notNull(),
  toolCallId: text("tool_call_id").notNull(),
  argumentsHash: text("arguments_hash").notNull(),
  actionName: text("action_name").notNull(),
  resourceType: text("resource_type").notNull(),
  resourceId: text("resource_id").notNull(),
  summary: text("summary").notNull(),
  previousState: jsonb("previous_state"),
  resultVersion: integer("result_version"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  undoExpiresAt: timestamp("undo_expires_at", { withTimezone: true }).notNull(),
  undoneAt: timestamp("undone_at", { withTimezone: true }),
}, (t) => [
  uniqueIndex("lume_lua_action_call_unique").on(t.scope, t.userId, t.toolCallId),
  index("lume_lua_action_recent_idx").on(t.scope, t.userId, t.createdAt),
  check("lume_lua_action_resource_type_check", sql`${t.resourceType} in ('task', 'calendar_event')`),
]);

export const lumePersonalCalendarEvents = pgTable("lume_personal_calendar_events", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  userId: text("user_id").notNull(),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
  endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
  status: text("status").notNull().default("scheduled"),
  version: integer("version").notNull().default(1),
  googleEventId: text("google_event_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("lume_personal_calendar_user_start_idx").on(t.scope, t.userId, t.startsAt),
  uniqueIndex("lume_personal_calendar_google_event_unique").on(t.scope, t.userId, t.googleEventId),
  check("lume_personal_calendar_event_status_check", sql`${t.status} in ('scheduled', 'cancelled')`),
  check("lume_personal_calendar_event_time_check", sql`${t.endsAt} > ${t.startsAt}`),
]);

export const lumePersonalReminders = pgTable("lume_personal_reminders", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  userId: text("user_id").notNull(),
  taskId: text("task_id").notNull(),
  actionId: text("action_id").notNull(),
  title: text("title").notNull(),
  remindAt: timestamp("remind_at", { withTimezone: true }).notNull(),
  readAt: timestamp("read_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("lume_personal_reminder_action_unique").on(t.scope, t.actionId),
  index("lume_personal_reminder_inbox_idx").on(t.scope, t.userId, t.remindAt, t.readAt),
]);
