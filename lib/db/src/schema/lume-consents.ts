import { index, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { lumeParticipants } from "./lume-people";

export const lumeConsents = pgTable("lume_consents", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  userId: text("user_id").notNull(),
  participantId: text("participant_id").references(() => lumeParticipants.id),
  termVersion: text("term_version").notNull(),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }).notNull().defaultNow(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
}, (t) => [
  index("lume_consents_scope_user_version_idx").on(t.scope, t.userId, t.termVersion),
  index("lume_consents_scope_participant_version_idx").on(t.scope, t.participantId, t.termVersion),
]);
