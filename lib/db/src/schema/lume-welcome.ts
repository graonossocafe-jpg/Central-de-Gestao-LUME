import { boolean, index, integer, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { lumeParticipants } from "./lume-people";
import { lumeUsers } from "./lume-identity";

export const lumeWelcomeProfiles = pgTable("lume_welcome_profiles", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  userId: text("user_id").notNull().references(() => lumeUsers.id),
  participantId: text("participant_id").references(() => lumeParticipants.id),
  name: text("name").notNull().default(""),
  preferredName: text("preferred_name").notNull().default(""),
  age: integer("age"),
  profession: text("profession").notNull().default(""),
  identityField: text("identity_field"),
  phone: text("phone").notNull().default(""),
  reportedProductId: text("reported_product_id"),
  planUnsure: boolean("plan_unsure").notNull().default(false),
  reviewedProductId: text("reviewed_product_id"),
  planReviewedAt: timestamp("plan_reviewed_at", { withTimezone: true }),
  planReviewedBy: text("plan_reviewed_by"),
  invitedByType: text("invited_by_type"),
  invitedByMentorId: text("invited_by_mentor_id"),
  invitedByMentorName: text("invited_by_mentor_name"),
  source: text("source"),
  sourceDetails: text("source_details").notNull().default(""),
  referrerName: text("referrer_name").notNull().default(""),
  currentStep: integer("current_step").notNull().default(0),
  bigFiveCompletedAt: timestamp("big_five_completed_at", { withTimezone: true }),
  predominanceCompletedAt: timestamp("predominance_completed_at", { withTimezone: true }),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  linkedAt: timestamp("linked_at", { withTimezone: true }),
  linkedBy: text("linked_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("lume_welcome_profile_user_unique").on(t.scope, t.userId),
  index("lume_welcome_profile_pending_idx").on(t.scope, t.completedAt, t.linkedAt),
]);

export const lumeWelcomeMentors = pgTable("lume_welcome_mentors", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  name: text("name").notNull(),
  photoUrl: text("photo_url").notNull().default(""),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  updatedBy: text("updated_by").notNull(),
}, (t) => [
  uniqueIndex("lume_welcome_mentor_name_unique").on(t.scope, t.name),
  index("lume_welcome_mentor_active_idx").on(t.scope, t.active),
]);

export const lumeWelcomeTestResults = pgTable("lume_welcome_test_results", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  profileId: text("profile_id").notNull().references(() => lumeWelcomeProfiles.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => lumeUsers.id),
  testKey: text("test_key").notNull(),
  name: text("name").notNull().default(""),
  size: integer("size").notNull().default(0),
  contentType: text("content_type").notNull().default(""),
  objectPath: text("object_path"),
  ready: boolean("ready").notNull().default(false),
  uploadedAt: timestamp("uploaded_at", { withTimezone: true }),
  pendingName: text("pending_name"),
  pendingSize: integer("pending_size"),
  pendingContentType: text("pending_content_type"),
  pendingObjectPath: text("pending_object_path"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("lume_welcome_test_result_profile_key_unique").on(t.scope, t.profileId, t.testKey),
  index("lume_welcome_test_result_user_idx").on(t.scope, t.userId),
]);
