import type { lumeGameEntries } from "@workspace/db";

type GameEntry = typeof lumeGameEntries.$inferSelect;

export type GameRoundStatus = "verified" | "partial" | "in_progress";
export type GameRound = {
  key: string;
  startDate: string;
  endDate: string;
  label: string;
  status: GameRoundStatus;
  points: number;
  participants: number;
};

export const GAME_ROUND_STATUS: Record<string, GameRoundStatus> = {
  "2026-10-04__2026-11-04": "verified",
  "2026-11-04__2026-12-04": "partial",
};

function monthAnchor(year: number, monthIndex: number) {
  const date = new Date(Date.UTC(year, monthIndex, 4));
  return date.toISOString().slice(0, 10);
}

export function gameRoundKeyForDate(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) return null;

  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const start = date.getUTCDate() > 4
    ? monthAnchor(year, month)
    : monthAnchor(year, month - 1);
  const end = date.getUTCDate() > 4
    ? monthAnchor(year, month + 1)
    : monthAnchor(year, month);
  return `${start}__${end}`;
}

export function parseGameRoundKey(key: string): { key: string; startDate: string; endDate: string } | null {
  const match = key.match(/^(\d{4}-\d{2}-04)__(\d{4}-\d{2}-04)$/);
  if (!match) return null;
  const startDate = match[1]!;
  const endDate = match[2]!;
  const start = new Date(`${startDate}T00:00:00.000Z`);
  const end = new Date(`${endDate}T00:00:00.000Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start >= end) return null;
  const expectedNext = monthAnchor(start.getUTCFullYear(), start.getUTCMonth() + 1);
  if (expectedNext !== endDate) return null;
  return { key, startDate, endDate };
}

export function formatGameRoundDate(value: string) {
  const [year, month, day] = value.split("-");
  return `${day}/${month}/${year}`;
}

export function gameRoundLabel(startDate: string, endDate: string) {
  return `${formatGameRoundDate(startDate)} a ${formatGameRoundDate(endDate)}`;
}

export function buildGameRounds(entries: GameEntry[]): GameRound[] {
  const totals = new Map<string, { points: number; participants: Set<string> }>();
  for (const entry of entries) {
    if (entry.status !== "validated" || !entry.roundKey) continue;
    const parsed = parseGameRoundKey(entry.roundKey);
    if (!parsed) continue;
    const identity = entry.participantId
      ? `person:${entry.participantId}`
      : entry.leaderboardName?.trim()
        ? `legacy:${entry.leaderboardName.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR").trim().replace(/\s+/g, " ")}`
        : null;
    if (!identity) continue;
    const aggregate = totals.get(entry.roundKey) ?? { points: 0, participants: new Set<string>() };
    aggregate.points += entry.points;
    if (entry.points > 0) aggregate.participants.add(identity);
    totals.set(entry.roundKey, aggregate);
  }

  return [...totals.entries()]
    .flatMap(([key, aggregate]) => {
      const parsed = parseGameRoundKey(key);
      if (!parsed) return [];
      return [{
        ...parsed,
        label: gameRoundLabel(parsed.startDate, parsed.endDate),
        status: GAME_ROUND_STATUS[key] ?? "in_progress",
        points: aggregate.points,
        participants: aggregate.participants.size,
      }];
    })
    .sort((a, b) => b.endDate.localeCompare(a.endDate));
}
