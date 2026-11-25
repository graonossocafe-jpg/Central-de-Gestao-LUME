import { boolean, date, index, integer, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { lumeTasks } from "./lume-work";

export const lumeTaskComments = pgTable("lume_task_comments", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  taskId: text("task_id").notNull().references(() => lumeTasks.id, { onDelete: "cascade" }),
  authorId: text("author_id").notNull(),
  authorName: text("author_name").notNull(),
  body: text("body").notNull(),
  requestId: text("request_id").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("lume_task_comments_scope_task_idx").on(t.scope, t.taskId, t.createdAt),
  uniqueIndex("lume_task_comments_request_unique").on(t.scope, t.taskId, t.authorId, t.requestId),
]);

export const lumeTaskChecklistItems = pgTable("lume_task_checklist_items", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  taskId: text("task_id").notNull().references(() => lumeTasks.id, { onDelete: "cascade" }),
  // Parents are validated within the same task under its row lock.
  parentId: text("parent_id"),
  kind: text("kind").notNull(),
  title: text("title").notNull(),
  completed: boolean("completed").notNull().default(false),
  durationMinutes: integer("duration_minutes"),
  scheduledDate: date("scheduled_date", { mode: "string" }),
  // Local wall-clock time accompanying the calendar date, never converted to UTC.
  scheduledTime: text("scheduled_time"),
  position: integer("position").notNull().default(0),
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("lume_task_checklist_scope_task_idx").on(t.scope, t.taskId, t.position)]);

export const insertTaskCommentSchema = createInsertSchema(lumeTaskComments);
export const insertTaskChecklistItemSchema = createInsertSchema(lumeTaskChecklistItems);
export type TaskCommentRow = typeof lumeTaskComments.$inferSelect;
export type TaskChecklistItemRow = typeof lumeTaskChecklistItems.$inferSelect;
