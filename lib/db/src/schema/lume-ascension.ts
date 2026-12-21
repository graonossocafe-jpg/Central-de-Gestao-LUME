import { boolean, index, integer, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

export type LumeStrategyStatus = "proposta" | "em_revisao" | "aprovada" | "aposentada";

/**
 * The LUME strategy catalog (Motor de Ascensão). Seeded from the catalog reviewed by Vitor
 * (artifacts/api-server/src/lib/ascension/catalog.ts). Only "aprovada" strategies are offered by the Lua.
 * This is methodology, not personal data: nothing here identifies an Iluminado.
 */
export const lumeAscensionStrategies = pgTable("lume_ascension_strategies", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  number: integer("number").notNull(),
  name: text("name").notNull(),
  barrier: text("barrier").notNull(),
  expected: text("expected").notNull(),
  criterion: text("criterion").notNull(),
  comeBack: text("come_back").notNull(),
  /** Experimental parameter: minutes until the Lua checks back, when the strategy has a typical one. */
  comeBackMinutes: integer("come_back_minutes"),
  whenToChange: text("when_to_change").notNull(),
  source: text("source").notNull(),
  obstacles: text("obstacles").array().notNull().default([]),
  status: text("status").$type<LumeStrategyStatus>().notNull(),
  version: integer("version").notNull().default(1),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("lume_ascension_strategies_number").on(t.scope, t.number),
]);

export type LumeEpisodeState =
  | "planejada" | "iniciada" | "realizada" | "parcial" | "nao_realizada" | "pausada" | "sem_informacao";
export type LumeEpisodeConfirmation = "pessoa" | "central";
export type LumeEpisodeDecision = "repetir" | "adaptar" | "outra" | "pedir_ajuda";

/**
 * One execution episode: an intention the person turned into a concrete next step, the strategy tried,
 * and what happened. Personal by default: only the owner reads, corrects or erases it. Never holds health
 * data, crises, medication, contacts or the person's name.
 */
export const lumeLuaEpisodes = pgTable("lume_lua_episodes", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  ownerId: text("owner_id").notNull(),
  /** The intention in the person's own words. */
  intention: text("intention").notNull(),
  taskId: text("task_id"),
  /** Likely obstacle (a hypothesis, never a diagnosis), from the catalog's obstacle list. */
  obstacle: text("obstacle"),
  /** What the person said is in the way, in her words; kept apart from the Lua's hypothesis. */
  reportedBarrier: text("reported_barrier"),
  strategyNumber: integer("strategy_number"),
  strategyVersion: integer("strategy_version"),
  nextStep: text("next_step").notNull(),
  checkinAt: timestamp("checkin_at", { withTimezone: true }),
  state: text("state").$type<LumeEpisodeState>().notNull().default("planejada"),
  /** How the person felt it went, in her words. */
  outcome: text("outcome"),
  confirmedBy: text("confirmed_by").$type<LumeEpisodeConfirmation>(),
  nextDecision: text("next_decision").$type<LumeEpisodeDecision>(),
  /** "chat" or "voz". */
  source: text("source").notNull(),
  /** True once a conquista was written to the notebook from this episode, so it is written once. */
  achievementSaved: boolean("achievement_saved").notNull().default(false),
  startedAt: timestamp("started_at", { withTimezone: true }),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("lume_lua_episodes_owner_recent").on(t.scope, t.ownerId, t.createdAt),
  index("lume_lua_episodes_task").on(t.scope, t.taskId),
]);

/**
 * Per-account switches for what the Lua records automatically (the first consent layer).
 * No row = defaults (episodes on, as accepted in the beta term). Turning off stops new records at once.
 */
export const lumeLuaSettings = pgTable("lume_lua_settings", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  userId: text("user_id").notNull(),
  episodesEnabled: boolean("episodes_enabled").notNull().default(true),
  // Proactive approaches by type (decision 2b): agreed check-ins, meetings coming up, coming back without guilt.
  checkinEnabled: boolean("checkin_enabled").notNull().default(true),
  agendaEnabled: boolean("agenda_enabled").notNull().default(true),
  retomadaEnabled: boolean("retomada_enabled").notNull().default(true),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("lume_lua_settings_user").on(t.scope, t.userId),
]);
