import { index, integer, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { lumeParticipants } from "./lume-people";

export const lumeFloorIncreaseIntents = pgTable("lume_floor_increase_intents", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  participantId: text("participant_id").notNull().references(() => lumeParticipants.id),
  userId: text("user_id").notNull(),
  profileVersion: integer("profile_version").notNull(),
  tokenHash: text("token_hash").notNull(),
  requestedAt: timestamp("requested_at", { withTimezone: true }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
}, (t) => [
  uniqueIndex("lume_floor_increase_intent_token_hash").on(t.tokenHash),
  index("lume_floor_increase_intent_actor").on(t.scope, t.participantId, t.userId, t.requestedAt),
]);
