import { boolean, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

export const lumeUsers = pgTable("lume_users", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  nickname: text("nickname"),
  email: text("email"),
  welcomeEligible: boolean("welcome_eligible").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const lumeAssignments = pgTable("lume_assignments", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  userId: text("user_id").notNull().references(() => lumeUsers.id),
  participantId: text("participant_id").notNull(),
  kind: text("kind").notNull().default("mentor"),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
}, (t) => [uniqueIndex("lume_assignment_unique").on(t.scope, t.userId, t.participantId, t.kind)]);
