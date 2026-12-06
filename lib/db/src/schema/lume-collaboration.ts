import { boolean, check, index, integer, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { lumeBoardRooms, lumeBoards, lumeTasks } from "./lume-work";
import { lumeUsers } from "./lume-identity";
import { lumeTaskComments } from "./lume-task-details";

export const lumeBoardMemberships = pgTable("lume_board_memberships", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  userId: text("user_id").notNull().references(() => lumeUsers.id, { onDelete: "cascade" }),
  roomId: text("room_id").references(() => lumeBoardRooms.id, { onDelete: "cascade" }),
  boardId: text("board_id").references(() => lumeBoards.id, { onDelete: "cascade" }),
  memberType: text("member_type").notNull().default("member"),
  addedBy: text("added_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  check("lume_board_membership_resource_check", sql`(${t.roomId} is null) <> (${t.boardId} is null)`),
  check("lume_board_membership_type_check", sql`${t.memberType} in ('member', 'guest')`),
  uniqueIndex("lume_board_room_member_unique").on(t.scope, t.roomId, t.userId).where(sql`${t.roomId} is not null`),
  uniqueIndex("lume_board_board_member_unique").on(t.scope, t.boardId, t.userId).where(sql`${t.boardId} is not null`),
  index("lume_board_members_user_idx").on(t.scope, t.userId),
]);

export const lumeBoardGuestUsers = pgTable("lume_board_guest_users", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  userId: text("user_id").notNull().references(() => lumeUsers.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("lume_board_guest_user_unique").on(t.scope, t.userId)]);

export const lumeBoardInvitations = pgTable("lume_board_invitations", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  email: text("email").notNull(),
  roomId: text("room_id").references(() => lumeBoardRooms.id, { onDelete: "cascade" }),
  boardId: text("board_id").references(() => lumeBoards.id, { onDelete: "cascade" }),
  invitedBy: text("invited_by").notNull(),
  clerkInvitationId: text("clerk_invitation_id"),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }),
  acceptedBy: text("accepted_by").references(() => lumeUsers.id, { onDelete: "set null" }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  check("lume_board_invitation_resource_check", sql`(${t.roomId} is null) <> (${t.boardId} is null)`),
  index("lume_board_invitation_email_idx").on(t.scope, t.email, t.expiresAt),
  index("lume_board_invitation_resource_idx").on(t.scope, t.roomId, t.boardId, t.createdAt),
]);

export const lumeTaskAssignees = pgTable("lume_task_assignees", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  taskId: text("task_id").notNull().references(() => lumeTasks.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => lumeUsers.id, { onDelete: "cascade" }),
  assignedBy: text("assigned_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("lume_task_assignee_unique").on(t.scope, t.taskId, t.userId),
  index("lume_task_assignee_user_idx").on(t.scope, t.userId),
]);

export const lumeBoardLabels = pgTable("lume_board_labels", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  boardId: text("board_id").notNull().references(() => lumeBoards.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  color: text("color").notNull(),
  createdBy: text("created_by").notNull(),
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("lume_board_label_name_unique").on(t.scope, t.boardId, t.name),
  index("lume_board_labels_scope_board_idx").on(t.scope, t.boardId),
]);

export const lumeTaskLabels = pgTable("lume_task_labels", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  taskId: text("task_id").notNull().references(() => lumeTasks.id, { onDelete: "cascade" }),
  labelId: text("label_id").notNull().references(() => lumeBoardLabels.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("lume_task_label_unique").on(t.scope, t.taskId, t.labelId),
  index("lume_task_labels_label_idx").on(t.scope, t.labelId),
]);

export const lumeTaskAttachments = pgTable("lume_task_attachments", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  taskId: text("task_id").notNull().references(() => lumeTasks.id, { onDelete: "cascade" }),
  commentId: text("comment_id").references(() => lumeTaskComments.id, { onDelete: "cascade" }),
  ownerId: text("owner_id").notNull(),
  name: text("name").notNull(),
  size: integer("size").notNull(),
  contentType: text("content_type").notNull(),
  objectPath: text("object_path").notNull(),
  ready: boolean("ready").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("lume_task_attachments_scope_task_idx").on(t.scope, t.taskId, t.createdAt),
  index("lume_task_attachments_scope_comment_idx").on(t.scope, t.commentId),
]);
