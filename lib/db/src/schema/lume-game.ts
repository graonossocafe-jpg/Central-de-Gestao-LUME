import { index, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { lumeParticipants } from "./lume-people";
import { lumeGameEntries } from "./lume-work";

export type LumeGameImportSource = "official" | "whatsapp";
export type LumeGameStagedRow = {
  key: string;
  source: LumeGameImportSource;
  sourceFile: string;
  rowNumber: number;
  date: string | null;
  openingYear: number | null;
  participantName: string;
  activity: string;
  points: number | null;
  reference: string | null;
  mention: string | null;
  roundKey: string | null;
  entryType: "activity" | "official_aggregate" | "opening_balance";
};
export type LumeGameImportMapping = { rowKey: string; participantId: string };
export type LumeGameImportDecision = {
  rowKey: string;
  action: "pending" | "accept_new" | "accept_legacy" | "ignore_duplicate" | "correct_existing";
  leaderboardName?: string | null;
  existingEntryId?: string | null;
  acceptedPoints?: number | null;
  acceptedDate?: string | null;
  reason?: string | null;
};

export const lumeGameImportBatches = pgTable("lume_game_import_batches", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  status: text("status").$type<"preview" | "confirmed">().notNull().default("preview"),
  createdBy: text("created_by").notNull(),
  createdByName: text("created_by_name").notNull(),
  sourceFiles: jsonb("source_files").$type<Array<{ source: LumeGameImportSource; fileName: string; rowCount: number }>>().notNull().default([]),
  stagedRows: jsonb("staged_rows").$type<LumeGameStagedRow[]>().notNull().default([]),
  participantMappings: jsonb("participant_mappings").$type<LumeGameImportMapping[]>().notNull().default([]),
  rowDecisions: jsonb("row_decisions").$type<LumeGameImportDecision[]>().notNull().default([]),
  oncePerRoundActivities: jsonb("once_per_round_activities").$type<string[]>().notNull().default([]),
  summary: jsonb("summary").$type<Record<string, unknown>>().notNull().default({}),
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
}, (t) => [
  index("lume_game_import_scope_created_idx").on(t.scope, t.createdAt),
]);

export const lumeGameImportRows = pgTable("lume_game_import_rows", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  batchId: text("batch_id").notNull().references(() => lumeGameImportBatches.id),
  rowKey: text("row_key").notNull(),
  source: text("source").$type<LumeGameImportSource>().notNull(),
  sourceFile: text("source_file").notNull(),
  rowNumber: integer("row_number").notNull(),
  rawDate: text("raw_date"),
  participantName: text("participant_name").notNull(),
  participantId: text("participant_id").references(() => lumeParticipants.id),
  activity: text("activity").notNull(),
  points: integer("points"),
  acceptedDate: text("accepted_date"),
  acceptedPoints: integer("accepted_points"),
  reference: text("reference"),
  mention: text("mention"),
  roundKey: text("round_key"),
  entryType: text("entry_type").notNull().default("activity"),
  outcome: text("outcome").notNull(),
  note: text("note").notNull().default(""),
  relatedEntryId: text("related_entry_id").references(() => lumeGameEntries.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("lume_game_import_row_unique").on(t.scope, t.batchId, t.source, t.rowKey),
  index("lume_game_import_row_batch_idx").on(t.scope, t.batchId),
]);

export const lumeGameAdjustments = pgTable("lume_game_adjustments", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  batchId: text("batch_id").notNull().references(() => lumeGameImportBatches.id),
  originalEntryId: text("original_entry_id").notNull().references(() => lumeGameEntries.id),
  reversalEntryId: text("reversal_entry_id").notNull().references(() => lumeGameEntries.id),
  replacementEntryId: text("replacement_entry_id").notNull().references(() => lumeGameEntries.id),
  previousDate: text("previous_date"),
  previousPoints: integer("previous_points").notNull(),
  newDate: text("new_date"),
  newPoints: integer("new_points").notNull(),
  reason: text("reason").notNull(),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("lume_game_adjustment_scope_batch_idx").on(t.scope, t.batchId),
]);
