import { boolean, index, integer, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { lumeMeetings } from "./lume-work";

export const lumeGoogleCalendarConnections = pgTable("lume_google_calendar_connections", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  userId: text("user_id").notNull(),
  googleSubject: text("google_subject").notNull(),
  email: text("email").notNull(),
  refreshTokenCiphertext: text("refresh_token_ciphertext").notNull(),
  calendarId: text("calendar_id").notNull().default("primary"),
  /** Scopes Google granted, space-separated. Tells whether Meet transcripts may be read. */
  grantedScopes: text("granted_scopes").notNull().default(""),
  connectedAt: timestamp("connected_at", { withTimezone: true }).notNull().defaultNow(),
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("lume_google_calendar_connection_user_unique").on(t.scope, t.userId),
  index("lume_google_calendar_connection_email_idx").on(t.scope, t.email),
]);

export const lumeGoogleCalendarOAuthStates = pgTable("lume_google_calendar_oauth_states", {
  stateHash: text("state_hash").primaryKey(),
  scope: text("scope").notNull(),
  userId: text("user_id").notNull(),
  redirectUri: text("redirect_uri").notNull(),
  /** The mentor asked to also read Meet transcripts. */
  includeMeet: boolean("include_meet").notNull().default(false),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("lume_google_calendar_oauth_state_expiry_idx").on(t.expiresAt)]);

export const lumeGoogleCalendarEvents = pgTable("lume_google_calendar_events", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  meetingId: text("meeting_id").notNull().references(() => lumeMeetings.id),
  ownerUserId: text("owner_user_id").notNull(),
  calendarId: text("calendar_id").notNull().default("primary"),
  eventId: text("event_id"),
  syncStatus: text("sync_status").notNull().default("pending"),
  syncError: text("sync_error").notNull().default(""),
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
  lastGoogleUpdatedAt: timestamp("last_google_updated_at", { withTimezone: true }),
  lastCentralVersion: integer("last_central_version"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("lume_google_calendar_event_meeting_unique").on(t.scope, t.meetingId),
  uniqueIndex("lume_google_calendar_event_remote_unique").on(t.scope, t.calendarId, t.eventId),
  index("lume_google_calendar_event_owner_idx").on(t.scope, t.ownerUserId, t.syncStatus),
]);
