import { boolean, date, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

/**
 * Combinados da mentoria (decisão 008). Guarda só o mínimo: qual transcrição do Meet já foi
 * processada e para qual Iluminado. O texto da transcrição nunca é gravado.
 */
export const lumeMentoriaTranscripts = pgTable("lume_mentoria_transcripts", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  /** The mentor whose Google account holds the meeting. */
  mentorUserId: text("mentor_user_id").notNull(),
  /** Meet resource name, e.g. conferenceRecords/abc/transcripts/xyz. One row per transcript, ever. */
  transcriptName: text("transcript_name").notNull(),
  meetingStartedAt: timestamp("meeting_started_at", { withTimezone: true }).notNull(),
  /** The calendar event's title (80 characters at most), so the mentor recognises the meeting. */
  meetingTitle: text("meeting_title").notNull().default(""),
  participantId: text("participant_id"),
  /** Possible Iluminados when the invitation did not point to exactly one. Ids only. */
  candidateIds: jsonb("candidate_ids").$type<string[]>().notNull().default([]),
  /** awaiting_participant | ready | no_items | approved | dismissed | expired | error */
  status: text("status").notNull(),
  errorKind: text("error_kind"),
  itemCount: integer("item_count").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("lume_mentoria_transcript_unique").on(t.scope, t.transcriptName),
  index("lume_mentoria_transcript_mentor_idx").on(t.scope, t.mentorUserId, t.status),
]);

/** Agreements waiting for the mentor's decision. Deleted when decided; pending ones expire. */
export const lumeMentoriaProposals = pgTable("lume_mentoria_proposals", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  transcriptId: text("transcript_id").notNull().references(() => lumeMentoriaTranscripts.id, { onDelete: "cascade" }),
  participantId: text("participant_id").notNull(),
  /** iluminado | mentor */
  owner: text("owner").notNull(),
  title: text("title").notNull(),
  dueDate: date("due_date", { mode: "string" }),
  note: text("note").notNull().default(""),
  likelyDuplicate: boolean("likely_duplicate").notNull().default(false),
  position: integer("position").notNull().default(0),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("lume_mentoria_proposal_transcript_idx").on(t.scope, t.transcriptId),
  index("lume_mentoria_proposal_expiry_idx").on(t.expiresAt),
]);
