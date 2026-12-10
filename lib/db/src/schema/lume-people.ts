import { pgTable, text, integer, timestamp, uniqueIndex, jsonb, date, boolean } from "drizzle-orm/pg-core";

export const lumeParticipants = pgTable("lume_participants", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  ownerId: text("owner_id"),
  name: text("name").notNull(),
  email: text("email").notNull(),
  productId: text("product_id").notNull().default("jornada"),
  membershipTenure: text("membership_tenure"),
  status: text("status").notNull().default("pending"),
  goal: text("goal").notNull().default(""),
  pointA: text("point_a").notNull().default(""),
  pointB: text("point_b").notNull().default(""),
  mentor: text("mentor").notNull().default(""),
  color: text("color").notNull().default("#CF8F62"),
  onboardingProgress: integer("onboarding_progress").notNull().default(0),
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("lume_participant_email_unique").on(t.scope, t.email),
  uniqueIndex("lume_participant_owner_unique").on(t.scope, t.ownerId),
]);

export const lumeProducts = pgTable("lume_products", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  productKey: text("product_key").notNull(),
  description: text("description").notNull(),
  version: integer("version").notNull().default(1),
}, (t) => [uniqueIndex("lume_product_scope_unique").on(t.scope, t.productKey)]);

export const lumeEnrollments = pgTable("lume_enrollments", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  participantId: text("participant_id").notNull().references(() => lumeParticipants.id),
  productId: text("product_id").notNull(),
  productName: text("product_name").notNull(),
  productVersion: integer("product_version").notNull(),
  snapshot: jsonb("snapshot").notNull(),
  mode: text("mode").notNull(),
  ecosystemStart: date("ecosystem_start", { mode: "string" }).notNull(),
  ecosystemEnd: date("ecosystem_end", { mode: "string" }).notNull(),
  programStart: date("program_start", { mode: "string" }),
  programEnd: date("program_end", { mode: "string" }),
  sessionsTotal: integer("sessions_total").notNull(),
  extraOnboarding: boolean("extra_onboarding").notNull(),
  contractReference: text("contract_reference").notNull(),
  reason: text("reason").notNull(),
  requestId: text("request_id").notNull(),
  authorId: text("author_id").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("lume_enrollment_request_unique").on(t.scope, t.requestId)]);
