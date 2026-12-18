import { pgTable, text, integer, timestamp, uniqueIndex, index, boolean } from "drizzle-orm/pg-core";
import { lumeParticipants } from "./lume-people";
import { lumeMeetings } from "./lume-work";
import { lumeFloorCheckinAlerts } from "./lume-floor";
import { lumeCareIncidents } from "./lume-floor-messages";

export const lumeParticipantMessages = pgTable("lume_participant_messages", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  participantId: text("participant_id").notNull().references(() => lumeParticipants.id),
  channel: text("channel").notNull(),
  body: text("body").notNull(),
  authorId: text("author_id").notNull(),
  author: text("author").notNull(),
  authorRole: text("author_role").notNull(),
  quotedId: text("quoted_id"),
  requestId: text("request_id").notNull(),
  meetingId: text("meeting_id").references(() => lumeMeetings.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("lume_participant_message_request").on(t.scope, t.authorId, t.requestId),
  uniqueIndex("lume_participant_message_meeting").on(t.scope, t.meetingId),
  index("lume_participant_message_page").on(t.scope, t.participantId, t.channel, t.createdAt, t.id),
]);

export const lumeParticipantFiles = pgTable("lume_participant_files", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  participantId: text("participant_id").notNull().references(() => lumeParticipants.id),
  channel: text("channel").notNull(),
  ownerId: text("owner_id").notNull(),
  author: text("author").notNull(),
  name: text("name").notNull(),
  size: integer("size").notNull(),
  contentType: text("content_type").notNull(),
  objectPath: text("object_path").notNull(),
  ready: boolean("ready").notNull().default(false),
  messageId: text("message_id").references(() => lumeParticipantMessages.id),
  testName: text("test_name"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("lume_participant_files_channel").on(t.scope, t.participantId, t.channel)]);

export const lumeParticipantAttention = pgTable("lume_participant_attention", {
  participantId: text("participant_id").primaryKey().references(() => lumeParticipants.id),
  scope: text("scope").notNull(),
  needsAttention: boolean("needs_attention").notNull().default(false),
  version: integer("version").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const lumeAttentionEvents = pgTable("lume_attention_events", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  participantId: text("participant_id").notNull().references(() => lumeParticipants.id),
  authorId: text("author_id").notNull(),
  requestId: text("request_id").notNull(),
  needsAttention: boolean("needs_attention").notNull(),
  changed: boolean("changed").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("lume_attention_event_request").on(t.scope, t.authorId, t.requestId)]);

export const lumeNotifications = pgTable("lume_notifications", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  eventId: text("event_id").references(() => lumeAttentionEvents.id),
  floorAlertId: text("floor_alert_id").references(() => lumeFloorCheckinAlerts.id),
  careIncidentId: text("care_incident_id").references(() => lumeCareIncidents.id),
  kind: text("kind").notNull().default("attention"),
  recipientId: text("recipient_id").notNull(),
  participantId: text("participant_id").notNull().references(() => lumeParticipants.id),
  whatsappStatus: text("whatsapp_status").notNull().default("configuration_pending"),
  readAt: timestamp("read_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("lume_notifications_recipient_event").on(t.scope, t.recipientId, t.eventId),
  uniqueIndex("lume_notifications_recipient_floor_alert").on(t.scope, t.recipientId, t.floorAlertId),
  uniqueIndex("lume_notifications_recipient_care_incident").on(t.scope, t.recipientId, t.careIncidentId),
  index("lume_notifications_inbox").on(t.scope, t.recipientId, t.createdAt),
]);
