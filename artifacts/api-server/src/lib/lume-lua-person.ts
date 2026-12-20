import { and, asc, desc, eq, gte, lt, lte } from "drizzle-orm";
import {
  db,
  lumeEnrollments,
  lumeFloorCheckins,
  lumeFloorItems,
  lumeFloorReturns,
  lumeFloorWeeklyCommitments,
  lumeParticipants,
} from "@workspace/db";
import { businessDate } from "./lume-catalog";
import type { Context } from "./lume-context";
import { redactPrivateText } from "./lume-floor-messages";

function shiftDate(date: string, days: number) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function mondayOf(date: string) {
  const day = new Date(`${date}T12:00:00Z`);
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day.toISOString().slice(0, 10);
}

function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);
}

const TENURE: Record<string, string> = {
  new: "chegou agora",
  one_to_three_months: "de um a três meses",
  over_three_months: "mais de três meses",
};

export type LuaPersonContext = {
  produto: string | null;
  tempoNaLume: string | null;
  diasDesdeAEntrada: number | null;
  pontoA: string | null;
  pontoB: string | null;
  piso: Array<{ comportamento: string; pilar: string }>;
  pisoHoje: { checkinFeito: boolean; pisoCumprido: boolean; estado: string | null } | null;
  diasComPisoNosUltimos7: number;
  ultimoDiaComPisoAntesDeHoje: string | null;
  voltouHojeDepoisDeDias: number | null;
  compromissoDaSemana: string | null;
};

/**
 * What the Lua knows about the person she talks to: only the person's own records, never the name,
 * with names and contacts scrubbed from free text before anything reaches the AI.
 */
export async function loadLuaPersonContext(c: Context): Promise<{ about: LuaPersonContext; privateName: string } | null> {
  if (c.role !== "participant" || !c.participantId) return null;
  const participantId = c.participantId;
  const today = businessDate();
  const weekAgo = shiftDate(today, -6);
  const [[person], enrollments, floor, recentCheckins, [lastBefore], [commitment]] = await Promise.all([
    db.select({
      name: lumeParticipants.name,
      pointA: lumeParticipants.pointA,
      pointB: lumeParticipants.pointB,
      membershipTenure: lumeParticipants.membershipTenure,
    }).from(lumeParticipants).where(and(
      eq(lumeParticipants.scope, c.scope), eq(lumeParticipants.id, participantId),
    )).limit(1),
    db.select({
      productName: lumeEnrollments.productName,
      ecosystemStart: lumeEnrollments.ecosystemStart,
      ecosystemEnd: lumeEnrollments.ecosystemEnd,
    }).from(lumeEnrollments).where(and(
      eq(lumeEnrollments.scope, c.scope), eq(lumeEnrollments.participantId, participantId),
    )).orderBy(asc(lumeEnrollments.ecosystemStart)),
    db.select({ behavior: lumeFloorItems.behavior, pillar: lumeFloorItems.pillar }).from(lumeFloorItems).where(and(
      eq(lumeFloorItems.scope, c.scope), eq(lumeFloorItems.participantId, participantId), eq(lumeFloorItems.active, true),
    )).orderBy(asc(lumeFloorItems.position)).limit(8),
    db.select({
      id: lumeFloorCheckins.id,
      checkinDate: lumeFloorCheckins.checkinDate,
      completed: lumeFloorCheckins.completed,
      state: lumeFloorCheckins.state,
    }).from(lumeFloorCheckins).where(and(
      eq(lumeFloorCheckins.scope, c.scope), eq(lumeFloorCheckins.participantId, participantId),
      gte(lumeFloorCheckins.checkinDate, weekAgo), lte(lumeFloorCheckins.checkinDate, today),
    )),
    db.select({ checkinDate: lumeFloorCheckins.checkinDate }).from(lumeFloorCheckins).where(and(
      eq(lumeFloorCheckins.scope, c.scope), eq(lumeFloorCheckins.participantId, participantId),
      eq(lumeFloorCheckins.completed, true), lt(lumeFloorCheckins.checkinDate, today),
    )).orderBy(desc(lumeFloorCheckins.checkinDate)).limit(1),
    db.select({ text: lumeFloorWeeklyCommitments.text }).from(lumeFloorWeeklyCommitments).where(and(
      eq(lumeFloorWeeklyCommitments.scope, c.scope), eq(lumeFloorWeeklyCommitments.participantId, participantId),
      eq(lumeFloorWeeklyCommitments.weekStart, mondayOf(today)),
    )).orderBy(desc(lumeFloorWeeklyCommitments.version)).limit(1),
  ]);
  if (!person) return null;
  const clean = (value: string | null | undefined, max: number) => {
    const text = value?.trim();
    return text ? redactPrivateText(text, person.name).slice(0, max) : null;
  };
  const current = enrollments.find((row) => row.ecosystemStart <= today && row.ecosystemEnd >= today) ?? null;
  const firstStart = enrollments[0]?.ecosystemStart ?? null;
  const todayCheckin = recentCheckins.find((row) => row.checkinDate === today) ?? null;
  const [returned] = todayCheckin
    ? await db.select({ daysAway: lumeFloorReturns.daysAway }).from(lumeFloorReturns).where(and(
      eq(lumeFloorReturns.scope, c.scope), eq(lumeFloorReturns.checkinId, todayCheckin.id),
    )).limit(1)
    : [];
  const about: LuaPersonContext = {
    produto: current?.productName ?? null,
    tempoNaLume: person.membershipTenure ? TENURE[person.membershipTenure] ?? null : null,
    diasDesdeAEntrada: firstStart && firstStart <= today ? daysBetween(firstStart, today) : null,
    pontoA: clean(person.pointA, 500),
    pontoB: clean(person.pointB, 500),
    piso: floor.map(({ behavior, pillar }) => ({ comportamento: redactPrivateText(behavior, person.name).slice(0, 180), pilar: pillar })),
    pisoHoje: todayCheckin
      ? { checkinFeito: true, pisoCumprido: todayCheckin.completed, estado: todayCheckin.state }
      : null,
    diasComPisoNosUltimos7: recentCheckins.filter((row) => row.completed).length,
    ultimoDiaComPisoAntesDeHoje: lastBefore?.checkinDate ?? null,
    voltouHojeDepoisDeDias: returned?.daysAway ?? null,
    compromissoDaSemana: clean(commitment?.text, 300),
  };
  return { about, privateName: person.name };
}
