import { randomUUID } from "node:crypto";
import { clerkClient } from "@clerk/express";
import { and, desc, eq, gte, ne, sql } from "drizzle-orm";
import { db, lumeAiEconomyChanges, lumeAiUsage, lumeBetaLuaUsage, lumeLuaEpisodes } from "@workspace/db";
import { logger } from "../logger";
import { avisar } from "../notify";
import { aiPriceFor, CACHE_WRITE_MULTIPLIER, estimateAiCostUsd } from "./pricing";

/**
 * The savings switch (decision 011). Automatic is the default: the numbers turn it off, only a person turns it
 * back on. Changes in how the Lua talks are never judged here: with ten people they are signals for the owner.
 */
export const ECONOMY_MODES = ["automatico", "ligado", "desligado"] as const;
export type EconomyMode = typeof ECONOMY_MODES[number];
export type EconomyPause = "recusas" | "falhas" | "lentidao" | "sem_desconto";
/** Refused by OpenAI while the usual way worked: the one failure that is certainly the economy's. */
export const ECONOMY_REFUSED = "economia_recusada";

type State = { mode: EconomyMode; pausedReason: EconomyPause | null; since: Date | null };
const CACHE_MS = 15_000;
const cache = new Map<string, { at: number; state: Promise<State> }>();

const toState = (row: typeof lumeAiEconomyChanges.$inferSelect | undefined): State => row
  ? { mode: row.mode as EconomyMode, pausedReason: row.pausedReason as EconomyPause | null, since: row.createdAt }
  : { mode: "automatico", pausedReason: null, since: null };
const isOn = (state: State) => state.mode === "ligado" || (state.mode === "automatico" && !state.pausedReason);

type Reader = Pick<typeof db, "select">;
const newest = async (reader: Reader, scope: string) => toState((await reader.select().from(lumeAiEconomyChanges)
  .where(eq(lumeAiEconomyChanges.scope, scope)).orderBy(desc(lumeAiEconomyChanges.createdAt)).limit(1))[0]);

/** Never throws: without a reading of the switch, the Lua answers the usual way. */
export async function economyOn(scope: string): Promise<boolean> {
  const known = cache.get(scope);
  if (known && Date.now() - known.at < CACHE_MS) return isOn(await known.state);
  const state = newest(db, scope).catch((): State => {
    logger.warn("The savings switch could not be read; answering the usual way");
    return { mode: "desligado", pausedReason: null, since: null };
  });
  if (cache.size > 200) cache.clear();
  cache.set(scope, { at: Date.now(), state });
  return isOn(await state);
}

export async function setEconomyMode(scope: string, userId: string, mode: EconomyMode) {
  await db.insert(lumeAiEconomyChanges).values({ id: randomUUID(), scope, mode, pausedReason: null, changedBy: userId });
  cache.delete(scope);
}

export type EconomyRow = {
  model: string; ok: boolean; errorKind: string | null; latencyMs: number | null; createdAt: Date;
  inputTokens: number; cachedInputTokens: number; cacheWrite30mTokens: number; cacheWrite12hTokens: number;
};
const REFUSALS = 5;
const FAILURE_WINDOW = 10;
const WINDOW = 20;

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/** What the stored manual saved on reading, against what the same reading costs at full price. */
function savedShare(rows: EconomyRow[]) {
  let saved = 0;
  let full = 0;
  for (const row of rows) {
    const { price } = aiPriceFor(row.model);
    full += row.inputTokens * price.input;
    saved += row.cachedInputTokens * (price.input - price.cachedInput)
      - row.cacheWrite30mTokens * price.input * (CACHE_WRITE_MULTIPLIER.ttl30m - 1)
      - row.cacheWrite12hTokens * price.input * (CACHE_WRITE_MULTIPLIER.ttl12h - 1);
  }
  return full > 0 ? saved / full : 0;
}

/**
 * `rows`: calls made with the economy since it was last turned on, newest first. `usualMs`: times of the usual way
 * by model. `otherFailuresSince`: how many other AI uses failed since a moment, which tells an OpenAI outage apart.
 */
export function economyPause(
  rows: EconomyRow[], usualMs: Map<string, number[]>, otherFailuresSince: (since: Date) => number,
): EconomyPause | null {
  if (rows.length >= REFUSALS && rows.slice(0, REFUSALS).every((row) => row.errorKind === ECONOMY_REFUSED)) return "recusas";
  const recent = rows.slice(0, FAILURE_WINDOW);
  const failed = recent.filter((row) => !row.ok);
  if (recent.length === FAILURE_WINDOW && failed.length * 2 >= FAILURE_WINDOW &&
      otherFailuresSince(recent.at(-1)!.createdAt) * 2 < failed.length) return "falhas";
  const answered = rows.filter((row) => row.ok).slice(0, WINDOW);
  if (answered.length < WINDOW) return null;
  if (savedShare(answered) < 0.1) return "sem_desconto";
  const model = answered[0]!.model;
  const usual = usualMs.get(model) ?? [];
  const now = answered.flatMap((row) => row.model === model && row.latencyMs != null ? [row.latencyMs] : []);
  if (usual.length >= WINDOW && now.length >= WINDOW / 2) {
    const [before, after] = [median(usual), median(now)];
    if (after > before * 1.5 && after - before > 2000) return "lentidao";
  }
  return null;
}

const daysAgo = (days: number, from = Date.now()) => new Date(from - days * 86_400_000);

async function pauseReason(scope: string, since: Date | null): Promise<EconomyPause | null> {
  const chat = and(eq(lumeAiUsage.scope, scope), eq(lumeAiUsage.purpose, "conversa"));
  // Twice the window: enough to find 20 answered calls among some refusals.
  const rows = await db.select().from(lumeAiUsage).where(and(
    chat, eq(lumeAiUsage.economy, true), gte(lumeAiUsage.createdAt, since ?? daysAgo(30)),
  )).orderBy(desc(lumeAiUsage.createdAt)).limit(WINDOW * 2);
  if (rows.length < REFUSALS) return null;
  const [usual, others] = await Promise.all([
    db.select({ model: lumeAiUsage.model, latencyMs: lumeAiUsage.latencyMs }).from(lumeAiUsage).where(and(
      chat, sql`${lumeAiUsage.economy} is not true`, eq(lumeAiUsage.ok, true), gte(lumeAiUsage.createdAt, daysAgo(28)),
    )).orderBy(desc(lumeAiUsage.createdAt)).limit(200),
    db.select({ createdAt: lumeAiUsage.createdAt }).from(lumeAiUsage).where(and(
      eq(lumeAiUsage.scope, scope), ne(lumeAiUsage.purpose, "conversa"), eq(lumeAiUsage.ok, false),
      gte(lumeAiUsage.createdAt, rows.at(-1)!.createdAt),
    )),
  ]);
  const usualMs = new Map<string, number[]>();
  for (const row of usual) if (row.latencyMs != null) usualMs.set(row.model, [...(usualMs.get(row.model) ?? []), row.latencyMs]);
  return economyPause(rows, usualMs, (from) => others.filter((row) => row.createdAt >= from).length);
}

/** Runs after each answer, never before it. Only automatic mode turns itself off. */
export async function reviewEconomy(scope: string): Promise<void> {
  if (scope.startsWith("demo:")) return;
  const state = await newest(db, scope);
  if (state.mode !== "automatico" || state.pausedReason) return;
  const reason = await pauseReason(scope, state.since);
  if (!reason) return;
  const paused = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`economia:${scope}`}))`);
    const current = await newest(tx, scope);
    // Two answers can arrive together, or the owner may have just changed it: one pause, one notice.
    if (current.mode !== "automatico" || current.pausedReason || current.since?.getTime() !== state.since?.getTime()) return false;
    await tx.insert(lumeAiEconomyChanges).values({ id: randomUUID(), scope, mode: "automatico", pausedReason: reason, changedBy: "central" });
    return true;
  });
  cache.delete(scope);
  if (!paused) return;
  logger.warn({ reason }, "The Lua savings turned itself off");
  const owner = await ownerId(scope).catch(() => null);
  if (owner) await avisar(scope, owner, {
    title: "Economia da Lua", body: "A Central desligou a economia da Lua. Ela segue respondendo normalmente. Abra para ver o motivo.",
    url: "/app/beta", tag: "economia", ttlSeconds: 12 * 3600,
  });
}

async function ownerId(scope: string): Promise<string | null> {
  const [chosen] = await db.select({ userId: lumeAiEconomyChanges.changedBy }).from(lumeAiEconomyChanges)
    .where(and(eq(lumeAiEconomyChanges.scope, scope), ne(lumeAiEconomyChanges.changedBy, "central")))
    .orderBy(desc(lumeAiEconomyChanges.createdAt)).limit(1);
  if (chosen) return chosen.userId;
  const email = process.env.LUME_INITIAL_ADMIN_EMAIL?.trim().toLowerCase();
  if (!email) return null;
  const { data } = await clerkClient.users.getUserList({ emailAddress: [email], limit: 2 });
  const found = data.filter((user) => user.primaryEmailAddress?.emailAddress.toLowerCase() === email);
  return found.length === 1 ? found[0]!.id : null;
}

/** For the bell: since when the economy is off by the Central's own decision. */
export async function economyPausedSince(scope: string): Promise<Date | null> {
  const state = await newest(db, scope);
  return state.mode === "automatico" && state.pausedReason ? state.since : null;
}

const MIN_SIGNAL = 10;
const percent = (part: number, whole: number) => whole ? Math.round((part / whole) * 100) : null;

export async function economySettings(scope: string, canChange: boolean) {
  cache.delete(scope);
  const [changes, rows, [first]] = await Promise.all([
    db.select().from(lumeAiEconomyChanges).where(eq(lumeAiEconomyChanges.scope, scope))
      .orderBy(desc(lumeAiEconomyChanges.createdAt)).limit(6),
    db.select().from(lumeAiUsage).where(and(
      eq(lumeAiUsage.scope, scope), eq(lumeAiUsage.purpose, "conversa"), gte(lumeAiUsage.createdAt, daysAgo(28)),
    )),
    db.select({ at: lumeAiUsage.createdAt }).from(lumeAiUsage)
      .where(and(eq(lumeAiUsage.scope, scope), eq(lumeAiUsage.economy, true))).orderBy(lumeAiUsage.createdAt).limit(1),
  ]);
  const state = toState(changes[0]);

  // Same model on both sides, or a model change would look like savings.
  const saving = rows.filter((row) => row.economy && row.ok);
  const model = saving.at(-1)?.model;
  const messages = new Map<string, { usd: number; economy: boolean }>();
  for (const row of rows) {
    if (!row.ok || !row.messageId || row.model !== model) continue;
    const message = messages.get(row.messageId) ?? { usd: 0, economy: false };
    messages.set(row.messageId, { usd: message.usd + estimateAiCostUsd(row.model, row), economy: message.economy || Boolean(row.economy) });
  }
  const average = (economy: boolean) => {
    const list = [...messages.values()].filter((message) => message.economy === economy);
    return { messages: list.length, usd: list.length ? list.reduce((sum, item) => sum + item.usd, 0) / list.length : null };
  };
  const sum = (key: "inputTokens" | "cachedInputTokens") => saving.reduce((total, row) => total + row[key], 0);

  return {
    canChange,
    mode: state.mode,
    active: isOn(state),
    pausedReason: state.pausedReason,
    changedAt: state.since?.toISOString() ?? null,
    discountedPercent: percent(sum("cachedInputTokens"), sum("inputTokens")),
    refused: rows.filter((row) => row.errorKind === ECONOMY_REFUSED).length,
    before: average(false),
    now: average(true),
    signals: first ? await toneSignals(scope, first.at) : [],
    changes: changes.map((row) => ({ mode: row.mode, pausedReason: row.pausedReason, changedAt: row.createdAt.toISOString() })),
  };
}

/** Did people answer the Lua differently? Shown to the owner, never used to turn anything off. */
async function toneSignals(scope: string, since: Date) {
  const from = daysAgo(28, since.getTime());
  const [proposals, episodes] = await Promise.all([
    db.select({ at: lumeBetaLuaUsage.createdAt, outcome: lumeBetaLuaUsage.outcome }).from(lumeBetaLuaUsage).where(and(
      eq(lumeBetaLuaUsage.scope, scope), eq(lumeBetaLuaUsage.kind, "task_proposal"), gte(lumeBetaLuaUsage.createdAt, from),
    )),
    db.select({ at: lumeLuaEpisodes.createdAt, outcome: lumeLuaEpisodes.state }).from(lumeLuaEpisodes).where(and(
      eq(lumeLuaEpisodes.scope, scope), gte(lumeLuaEpisodes.createdAt, from),
    )),
  ]);
  const signal = (key: "propostas" | "combinados", rows: Array<{ at: Date; outcome: string }>, good: string[], bad: string[]) => {
    const side = (after: boolean) => {
      const decided = rows.filter((row) => (row.at >= since) === after && [...good, ...bad].includes(row.outcome));
      return decided.length >= MIN_SIGNAL ? percent(decided.filter((row) => good.includes(row.outcome)).length, decided.length) : null;
    };
    return { key, beforePercent: side(false), nowPercent: side(true) };
  };
  return [
    signal("propostas", proposals, ["confirmed"], ["cancelled"]),
    signal("combinados", episodes, ["realizada", "parcial"], ["nao_realizada"]),
  ];
}
