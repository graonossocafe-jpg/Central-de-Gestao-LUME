import type {
  LumeEpisodeConfirmation, LumeEpisodeState, LumeProactiveAnswer, LumeProactiveKind,
} from "@workspace/db";
import { ASCENSION_CATALOG } from "./ascension/catalog";
import { betaDateRanges, LUME_BETA_START_DATE, type BetaDateRange, type BetaPeriodFilter } from "./lume-beta-metrics";

/**
 * From intention to action (decision 009): of what people said they would do, how much started and how
 * much got finished. Counts only. The rows that reach this file carry no intention, step or outcome text.
 */

/** Below this many different people, group numbers could point at someone, so they are not shown. */
export const EXECUTION_MIN_PEOPLE = 3;
/** The day the Lua began recording intentions; the reference for the "só eu" view, which works before the beta. */
export const EXECUTION_RECORDS_START = "2026-12-21";

export type ExecutionWho = "grupo" | "eu";
export type ExecutionEpisode = {
  ownerId: string;
  state: LumeEpisodeState;
  confirmedBy: LumeEpisodeConfirmation | null;
  strategyNumber: number | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  createdAt: Date;
};
export type ExecutionApproach = {
  userId: string;
  kind: LumeProactiveKind;
  answer: LumeProactiveAnswer | null;
  deliveredAt: Date;
};

const dayFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
});
const within = (at: Date, range: BetaDateRange) => {
  const day = dayFormat.format(at);
  return range.days > 0 && day >= range.startDate && day <= range.endDate;
};
const percent = (part: number, whole: number) => whole > 0 ? Math.round((part / whole) * 1000) / 10 : null;

export function executionRanges(period: BetaPeriodFilter, who: ExecutionWho, today: string) {
  return betaDateRanges(period, today, who === "eu" ? EXECUTION_RECORDS_START : LUME_BETA_START_DATE);
}

function started(row: ExecutionEpisode) {
  return row.startedAt !== null || ["iniciada", "realizada", "parcial"].includes(row.state);
}

function median(values: number[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

function totals(rows: ExecutionEpisode[]) {
  const count = (...states: LumeEpisodeState[]) => rows.filter((row) => states.includes(row.state)).length;
  const startedCount = rows.filter(started).length;
  const finished = count("realizada");
  // "Fiz" in one tap records start and finish together, which says nothing about how long starting took.
  const minutesToStart = rows
    .filter((row) => row.startedAt && row.startedAt.getTime() !== row.finishedAt?.getTime())
    .map((row) => Math.max(0, (row.startedAt!.getTime() - row.createdAt.getTime()) / 60_000));
  const middle = median(minutesToStart);
  return {
    intentions: rows.length,
    started: startedCount,
    finished,
    startedPercent: percent(startedCount, rows.length),
    finishedPercent: percent(finished, rows.length),
    partial: count("parcial"),
    inProgress: count("iniciada", "pausada"),
    notDone: count("nao_realizada"),
    noNews: count("planejada", "sem_informacao"),
    confirmedByCentral: rows.filter((row) => row.state === "realizada" && row.confirmedBy === "central").length,
    medianMinutesToStart: middle === null ? null : Math.round(middle),
  };
}

const people = (rows: Array<{ ownerId: string }>) => new Set(rows.map((row) => row.ownerId)).size;

export function aggregateExecution(
  input: { episodes: ExecutionEpisode[]; approaches: ExecutionApproach[] },
  period: BetaPeriodFilter,
  who: ExecutionWho,
  today: string,
) {
  const { current, previous } = executionRanges(period, who, today);
  const minPeople = who === "eu" ? 1 : EXECUTION_MIN_PEOPLE;
  const now = input.episodes.filter((row) => within(row.createdAt, current));
  const before = previous ? input.episodes.filter((row) => within(row.createdAt, previous)) : [];
  const count = people(now);
  const hidden = count < minPeople;

  const byStrategy = new Map<number | null, ExecutionEpisode[]>();
  for (const row of hidden ? [] : now) {
    byStrategy.set(row.strategyNumber, [...(byStrategy.get(row.strategyNumber) ?? []), row]);
  }
  const strategies = [...byStrategy].filter(([, rows]) => people(rows) >= minPeople).map(([number, rows]) => ({
    number,
    name: number === null
      ? "Sem estratégia do catálogo"
      : ASCENSION_CATALOG.find((item) => item.numero === number)?.nome ?? `Estratégia ${number}`,
    intentions: rows.length,
    started: rows.filter(started).length,
    finished: rows.filter((row) => row.state === "realizada").length,
  })).sort((a, b) => b.intentions - a.intentions || a.name.localeCompare(b.name));

  const approaches = (["checkin", "agenda", "retomada"] as const).flatMap((kind) => {
    const rows = input.approaches.filter((row) => row.kind === kind && within(row.deliveredAt, current));
    if (!rows.length || new Set(rows.map((row) => row.userId)).size < minPeople) return [];
    const answered = (...answers: LumeProactiveAnswer[]) => rows.filter((row) => row.answer && answers.includes(row.answer)).length;
    return [{
      kind,
      delivered: rows.length,
      accepted: answered("aceita", "feito"),
      postponed: answered("adiada"),
      dismissed: answered("dispensada"),
      turnedOff: answered("desligada"),
      unanswered: rows.filter((row) => row.answer === null).length,
    }];
  });

  return {
    period,
    who,
    startDate: current.startDate,
    endDate: current.endDate,
    days: current.days,
    groupStartDate: LUME_BETA_START_DATE,
    minPeople,
    people: count,
    hidden,
    current: hidden ? null : totals(now),
    previous: before.length && people(before) >= minPeople ? totals(before) : null,
    strategies,
    strategiesHidden: byStrategy.size - strategies.length,
    approaches,
  };
}
