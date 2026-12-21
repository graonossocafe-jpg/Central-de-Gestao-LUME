import { index, integer, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

export type LumeSchedulerRunKind = "batimento" | "entrega";
export type LumeSchedulerRunOutcome = "ok" | "erro" | "cancelado" | "ignorado";

/**
 * One row per scheduled moment (heartbeat slot or proactive delivery), used to
 * prove the scheduler: delay between planned and executed time, and how many
 * times the same key ran (more than one = a duplicate). Only ids and times.
 */
export const lumeSchedulerRuns = pgTable("lume_scheduler_runs", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  kind: text("kind").$type<LumeSchedulerRunKind>().notNull(),
  runKey: text("run_key").notNull(),
  scheduledFor: timestamp("scheduled_for", { withTimezone: true }).notNull(),
  firstExecutedAt: timestamp("first_executed_at", { withTimezone: true }).notNull(),
  lastExecutedAt: timestamp("last_executed_at", { withTimezone: true }).notNull(),
  executions: integer("executions").notNull().default(1),
  delayMs: integer("delay_ms").notNull(),
  attempt: integer("attempt").notNull().default(0),
  outcome: text("outcome").$type<LumeSchedulerRunOutcome>().notNull(),
  errorKind: text("error_kind"),
}, (t) => [
  uniqueIndex("lume_scheduler_runs_key").on(t.scope, t.runKey),
  index("lume_scheduler_runs_period").on(t.scope, t.kind, t.scheduledFor),
]);

export type LumeProactiveKind = "checkin" | "agenda" | "retomada" | "teste";
export type LumeProactiveStatus = "agendado" | "entregue" | "cancelado" | "ignorado";

/**
 * A proactive approach from the Lua. The unique dedupe key (type + target +
 * planned time) is the last guarantee that the same moment is never shown or
 * sent twice. No message text is stored here.
 */
export const lumeLuaProactiveDeliveries = pgTable("lume_lua_proactive_deliveries", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  dedupeKey: text("dedupe_key").notNull(),
  kind: text("kind").$type<LumeProactiveKind>().notNull(),
  userId: text("user_id").notNull(),
  targetId: text("target_id").notNull(),
  scheduledFor: timestamp("scheduled_for", { withTimezone: true }).notNull(),
  status: text("status").$type<LumeProactiveStatus>().notNull().default("agendado"),
  deliveredAt: timestamp("delivered_at", { withTimezone: true }),
  seenAt: timestamp("seen_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("lume_lua_proactive_deliveries_key").on(t.scope, t.dedupeKey),
  index("lume_lua_proactive_deliveries_user").on(t.scope, t.userId, t.status, t.scheduledFor),
  index("lume_lua_proactive_deliveries_target").on(t.scope, t.targetId, t.status),
]);
