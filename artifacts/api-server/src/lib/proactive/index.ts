import { randomUUID } from "node:crypto";
import { and, desc, eq, gte, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import {
  db,
  lumeCareIncidents,
  lumeConsents,
  lumeFloorMessagePreferences,
  lumeGoogleCalendarConnections,
  lumeLuaEpisodes,
  lumeLuaProactiveDeliveries,
  lumeLuaSettings,
  lumeParticipants,
  lumeTasks,
  type LumeProactiveAnswer,
} from "@workspace/db";
import { HttpError, type Context } from "../lume-context";
import { currentBetaTermVersion } from "../lume-consent";
import { friendMessageAllowedToday } from "../lume-floor-messages";
import { getLuaApiKey } from "../lume-lua-provider";
import { listGoogleCalendarEventsForUser } from "../lume-google-calendar-sync";
import { logger } from "../logger";
import { agendar, schedulerConfigured } from "../scheduler";
import { runDelivery, type DeliveryRow } from "../scheduler/deliveries";
import { avisar, countSubscriptions, notifyConfig } from "../notify";
import { CHECKIN_STATES, updateEpisode } from "../ascension/episodes";
import { cancelPersonApproaches, scheduleCheckin } from "./schedule";
import {
  agendaNoticeTime,
  APPROACH_EXPIRES_HOURS,
  ceilToMinute,
  DAILY_LIMIT,
  isMeetingToPrepare,
  NOTICE_TEXT,
  PROACTIVE_KINDS,
  RETOMADA_AFTER_DAYS,
  RETOMADA_COOLDOWN_DAYS,
  RETOMADA_UNTIL_DAYS,
  saoPauloAt,
  saoPauloDay,
  saoPauloMinutes,
  SILENT_AFTER_CHECKIN_HOURS,
  SILENT_WITHOUT_CHECKIN_DAYS,
  withinProactiveHours,
  type ProactiveKind,
} from "./rules";

export * from "./rules";

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
/** Episodes that stopped without finishing: where a "retomada sem culpa" can help. */
const RETOMADA_STATES = ["nao_realizada", "pausada", "sem_informacao"] as const;

const isProactiveKind = (kind: string): kind is ProactiveKind => (PROACTIVE_KINDS as readonly string[]).includes(kind);

function normalized(value: string) {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("pt-BR").replace(/\s+/g, " ").trim();
}

/** A minimal identity for work done on a person's behalf in the background: only scope and user, no powers. */
function backgroundContext(scope: string, userId: string): Context {
  return { scope, userId, name: "", role: "participant", demo: false, participantId: null, assignedIds: [] };
}

// ---------------------------------------------------------------------------------------------
// Settings (decision 2b: each kind can be turned off, and turning off stops what was scheduled)
// ---------------------------------------------------------------------------------------------

export type ProactiveSettings = Record<ProactiveKind, boolean>;

export async function proactiveSettings(scope: string, userId: string): Promise<ProactiveSettings & { episodes: boolean }> {
  const [row] = await db.select().from(lumeLuaSettings)
    .where(and(eq(lumeLuaSettings.scope, scope), eq(lumeLuaSettings.userId, userId))).limit(1);
  return {
    episodes: row?.episodesEnabled ?? true,
    checkin: row?.checkinEnabled ?? true,
    agenda: row?.agendaEnabled ?? true,
    retomada: row?.retomadaEnabled ?? true,
  };
}

export async function setProactiveSettings(c: Context, input: Partial<ProactiveSettings>) {
  if (c.demo) throw new HttpError(403, "Não disponível na demonstração.");
  const changes = {
    ...(input.checkin !== undefined ? { checkinEnabled: input.checkin } : {}),
    ...(input.agenda !== undefined ? { agendaEnabled: input.agenda } : {}),
    ...(input.retomada !== undefined ? { retomadaEnabled: input.retomada } : {}),
  };
  await db.insert(lumeLuaSettings).values({ id: randomUUID(), scope: c.scope, userId: c.userId, ...changes, updatedAt: new Date() })
    .onConflictDoUpdate({ target: [lumeLuaSettings.scope, lumeLuaSettings.userId], set: { ...changes, updatedAt: new Date() } });
  for (const kind of PROACTIVE_KINDS) {
    if (input[kind] === false) await cancelPersonApproaches(c.scope, c.userId, kind);
  }
  return proactiveSettings(c.scope, c.userId);
}

// ---------------------------------------------------------------------------------------------
// Rules at the delivery time
// ---------------------------------------------------------------------------------------------

/** Who can be approached at all: the Lua is on, and a participant accepted the current beta term. */
async function eligibility(scope: string, userId: string): Promise<string | null> {
  if (!getLuaApiKey()) return "lua_desligada";
  const [person] = await db.select({ id: lumeParticipants.id }).from(lumeParticipants)
    .where(and(eq(lumeParticipants.scope, scope), eq(lumeParticipants.ownerId, userId))).limit(1);
  if (!person) return null;
  const [consent] = await db.select({ id: lumeConsents.id }).from(lumeConsents).where(and(
    eq(lumeConsents.scope, scope), eq(lumeConsents.userId, userId),
    eq(lumeConsents.termVersion, currentBetaTermVersion()), isNull(lumeConsents.revokedAt),
  )).limit(1);
  return consent ? null : "sem_consentimento";
}

/** A sign of care today or yesterday: the Lua does not come asking for tasks. The care protocol comes first. */
async function careRecently(scope: string, userId: string, now: Date) {
  const rows = await db.select({ id: lumeCareIncidents.id }).from(lumeCareIncidents)
    .innerJoin(lumeParticipants, eq(lumeParticipants.id, lumeCareIncidents.participantId))
    .where(and(
      eq(lumeCareIncidents.scope, scope), eq(lumeParticipants.ownerId, userId),
      gte(lumeCareIncidents.incidentDate, saoPauloDay(new Date(now.getTime() - DAY))),
    )).limit(1);
  return rows.length > 0;
}

/** The person paused the Lua's messages in the floor: her own initiatives wait too (agreed check-ins do not). */
async function messagesPaused(scope: string, userId: string, now: Date) {
  const [row] = await db.select({ mode: lumeFloorMessagePreferences.mode, pausedUntil: lumeFloorMessagePreferences.pausedUntil })
    .from(lumeFloorMessagePreferences)
    .innerJoin(lumeParticipants, eq(lumeParticipants.id, lumeFloorMessagePreferences.participantId))
    .where(and(eq(lumeFloorMessagePreferences.scope, scope), eq(lumeParticipants.ownerId, userId))).limit(1);
  return row ? row.mode === "paused" && !friendMessageAllowedToday(row.mode, row.pausedUntil, saoPauloDay(now)) : false;
}

function agendaStart(targetId: string) {
  const at = targetId.lastIndexOf("@");
  const start = at > 0 ? new Date(targetId.slice(at + 1)) : new Date(Number.NaN);
  return { eventId: at > 0 ? targetId.slice(0, at) : targetId, start };
}

async function laterAttemptExists(scope: string, userId: string, episode: { id: string; intention: string; taskId: string | null; updatedAt: Date }) {
  const newer = await db.select({ intention: lumeLuaEpisodes.intention, taskId: lumeLuaEpisodes.taskId }).from(lumeLuaEpisodes).where(and(
    eq(lumeLuaEpisodes.scope, scope), eq(lumeLuaEpisodes.ownerId, userId),
    sql`${lumeLuaEpisodes.id} <> ${episode.id}`,
    sql`${lumeLuaEpisodes.createdAt} > ${episode.updatedAt}`,
  )).limit(50);
  const intention = normalized(episode.intention);
  return newer.some((row) => (episode.taskId !== null && row.taskId === episode.taskId) || normalized(row.intention) === intention);
}

/** Is there still something to say? Checked again at the time, because life moved on since it was scheduled. */
async function targetStillValid(row: DeliveryRow, now: Date, settings: { episodes: boolean }) {
  if (row.kind === "checkin") {
    if (!settings.episodes) return false;
    const [episode] = await db.select().from(lumeLuaEpisodes).where(and(
      eq(lumeLuaEpisodes.scope, row.scope), eq(lumeLuaEpisodes.ownerId, row.userId), eq(lumeLuaEpisodes.id, row.targetId),
    )).limit(1);
    return Boolean(episode && CHECKIN_STATES.includes(episode.state) && episode.checkinAt?.getTime() === row.scheduledFor.getTime());
  }
  if (row.kind === "agenda") {
    const { start } = agendaStart(row.targetId);
    return Number.isFinite(start.getTime()) && start.getTime() > now.getTime();
  }
  if (row.targetId.startsWith("task:")) {
    const [task] = await db.select().from(lumeTasks).where(and(
      eq(lumeTasks.scope, row.scope), eq(lumeTasks.ownerId, row.userId), eq(lumeTasks.id, row.targetId.slice(5)),
    )).limit(1);
    return Boolean(task && task.isDeterminant && !task.archived && !task.completed && task.status !== "done" && task.status !== "not_done");
  }
  const [episode] = await db.select().from(lumeLuaEpisodes).where(and(
    eq(lumeLuaEpisodes.scope, row.scope), eq(lumeLuaEpisodes.ownerId, row.userId), eq(lumeLuaEpisodes.id, row.targetId),
  )).limit(1);
  return Boolean(episode && (RETOMADA_STATES as readonly string[]).includes(episode.state) && !(await laterAttemptExists(row.scope, row.userId, episode)));
}

async function deliveredToday(scope: string, userId: string, kinds: ProactiveKind[], now: Date) {
  const dayStart = saoPauloAt(saoPauloDay(now), 0);
  const [row] = await db.select({ count: sql<number>`count(*)::int` }).from(lumeLuaProactiveDeliveries).where(and(
    eq(lumeLuaProactiveDeliveries.scope, scope), eq(lumeLuaProactiveDeliveries.userId, userId),
    eq(lumeLuaProactiveDeliveries.status, "entregue"), inArray(lumeLuaProactiveDeliveries.kind, kinds),
    gte(lumeLuaProactiveDeliveries.deliveredAt, dayStart),
  ));
  return row?.count ?? 0;
}

/** Every rule, in order. Null = deliver; otherwise the reason it was skipped (kept for the measurement). */
export async function proactiveGate(row: DeliveryRow, now: Date): Promise<string | null> {
  if (!isProactiveKind(row.kind)) return null;
  const notEligible = await eligibility(row.scope, row.userId);
  if (notEligible) return notEligible;
  const settings = await proactiveSettings(row.scope, row.userId);
  if (!settings[row.kind]) return "desligado";
  if (await careRecently(row.scope, row.userId, now)) return "cuidado";
  if (row.kind !== "checkin" && await messagesPaused(row.scope, row.userId, now)) return "pausado";
  if (!withinProactiveHours(row.kind, now)) return "silencio";
  if (!(await targetStillValid(row, now, settings))) return "encerrado";
  const limit = row.kind === "checkin" ? DAILY_LIMIT.checkin : DAILY_LIMIT.initiative;
  const kinds: ProactiveKind[] = row.kind === "checkin" ? ["checkin"] : ["agenda", "retomada"];
  if (await deliveredToday(row.scope, row.userId, kinds, now) >= limit) return "limite_do_dia";
  return null;
}

/** Delivery at the time: the rules, then the in-app approach, then the browser notice (generic text only). */
export async function deliverApproach(scope: string, key: string, attempt: number, now = new Date(), options: { record?: boolean; push?: boolean } = {}) {
  const result = await runDelivery(scope, key, attempt, now, proactiveGate, { record: options.record ?? true });
  if (result === "entregue" && (options.push ?? true)) {
    try {
      const [row] = await db.select().from(lumeLuaProactiveDeliveries)
        .where(and(eq(lumeLuaProactiveDeliveries.scope, scope), eq(lumeLuaProactiveDeliveries.dedupeKey, key))).limit(1);
      if (row && isProactiveKind(row.kind)) {
        await avisar(scope, row.userId, { ...NOTICE_TEXT[row.kind], url: `app?abordagem=${encodeURIComponent(row.id)}`, tag: row.id });
      }
    } catch {
      logger.warn("O aviso no navegador não pôde ser enviado");
    }
  }
  return result;
}

// ---------------------------------------------------------------------------------------------
// Silence is its own state (not a failure)
// ---------------------------------------------------------------------------------------------

export async function markSilentEpisodes(scope: string, now: Date, userId?: string) {
  const rows = await db.update(lumeLuaEpisodes).set({ state: "sem_informacao", updatedAt: now }).where(and(
    eq(lumeLuaEpisodes.scope, scope),
    userId ? eq(lumeLuaEpisodes.ownerId, userId) : undefined,
    eq(lumeLuaEpisodes.state, "planejada"),
    or(
      lt(lumeLuaEpisodes.checkinAt, new Date(now.getTime() - SILENT_AFTER_CHECKIN_HOURS * HOUR)),
      and(isNull(lumeLuaEpisodes.checkinAt), lt(lumeLuaEpisodes.createdAt, new Date(now.getTime() - SILENT_WITHOUT_CHECKIN_DAYS * DAY))),
    ),
  )).returning({ id: lumeLuaEpisodes.id });
  return rows.length;
}

// ---------------------------------------------------------------------------------------------
// Scans (run by the scheduler; in the workspace, when the person opens the app)
// ---------------------------------------------------------------------------------------------

async function quickSkip(scope: string, userId: string, kind: ProactiveKind) {
  if (await eligibility(scope, userId)) return true;
  const settings = await proactiveSettings(scope, userId);
  return !settings[kind];
}

/** Meetings starting in about two hours, from the person's own Google Calendar: offer to prepare. */
export async function scanAgenda(scope: string, now = new Date(), onlyUserIds?: string[]) {
  const connections = await db.select({ userId: lumeGoogleCalendarConnections.userId }).from(lumeGoogleCalendarConnections)
    .where(and(eq(lumeGoogleCalendarConnections.scope, scope), onlyUserIds ? inArray(lumeGoogleCalendarConnections.userId, onlyUserIds) : undefined));
  let scheduled = 0;
  for (const { userId } of connections) {
    try {
      if (await quickSkip(scope, userId, "agenda")) continue;
      const events = await listGoogleCalendarEventsForUser(backgroundContext(scope, userId), new Date(now.getTime() + 30 * 60_000), new Date(now.getTime() + 165 * 60_000));
      for (const event of events) {
        if (!isMeetingToPrepare(event)) continue;
        const start = new Date(event.start!.dateTime!);
        const at = agendaNoticeTime(start, now);
        // Scheduled close to the time, so a meeting moved meanwhile is picked up by a later scan.
        if (!at || at.getTime() > now.getTime() + 75 * 60_000) continue;
        const targetId = `${event.id}@${start.toISOString()}`;
        const [existing] = await db.select({ id: lumeLuaProactiveDeliveries.id }).from(lumeLuaProactiveDeliveries).where(and(
          eq(lumeLuaProactiveDeliveries.scope, scope), eq(lumeLuaProactiveDeliveries.userId, userId),
          eq(lumeLuaProactiveDeliveries.kind, "agenda"), eq(lumeLuaProactiveDeliveries.targetId, targetId),
        )).limit(1);
        if (existing) continue;
        await agendar({ scope, kind: "agenda", userId, targetId, when: at });
        scheduled += 1;
      }
    } catch {
      logger.warn("A agenda de uma pessoa não pôde ser lida para a proatividade");
    }
  }
  return scheduled;
}

async function retomadaTarget(scope: string, userId: string, now: Date) {
  const cooledDown = async (targetId: string) => {
    const [recent] = await db.select({ id: lumeLuaProactiveDeliveries.id }).from(lumeLuaProactiveDeliveries).where(and(
      eq(lumeLuaProactiveDeliveries.scope, scope), eq(lumeLuaProactiveDeliveries.userId, userId),
      eq(lumeLuaProactiveDeliveries.kind, "retomada"), eq(lumeLuaProactiveDeliveries.targetId, targetId),
      gte(lumeLuaProactiveDeliveries.createdAt, new Date(now.getTime() - RETOMADA_COOLDOWN_DAYS * DAY)),
    )).limit(1);
    return !recent;
  };
  const stopped = await db.select().from(lumeLuaEpisodes).where(and(
    eq(lumeLuaEpisodes.scope, scope), eq(lumeLuaEpisodes.ownerId, userId),
    inArray(lumeLuaEpisodes.state, [...RETOMADA_STATES]),
    lte(lumeLuaEpisodes.updatedAt, new Date(now.getTime() - RETOMADA_AFTER_DAYS * DAY)),
    gte(lumeLuaEpisodes.updatedAt, new Date(now.getTime() - RETOMADA_UNTIL_DAYS * DAY)),
  )).orderBy(desc(lumeLuaEpisodes.updatedAt)).limit(10);
  for (const episode of stopped) {
    if (await laterAttemptExists(scope, userId, episode)) continue;
    if (await cooledDown(episode.id)) return episode.id;
  }
  // A Determinante past its date with no attempt in the last days.
  const today = saoPauloDay(now);
  const overdue = await db.select({ id: lumeTasks.id }).from(lumeTasks).where(and(
    eq(lumeTasks.scope, scope), eq(lumeTasks.ownerId, userId), eq(lumeTasks.isDeterminant, true),
    eq(lumeTasks.archived, false), sql`coalesce(${lumeTasks.completed}, false) = false`,
    sql`${lumeTasks.status} not in ('done', 'not_done')`, lt(lumeTasks.dueDate, today),
  )).limit(10);
  for (const task of overdue) {
    const [attempt] = await db.select({ id: lumeLuaEpisodes.id }).from(lumeLuaEpisodes).where(and(
      eq(lumeLuaEpisodes.scope, scope), eq(lumeLuaEpisodes.ownerId, userId), eq(lumeLuaEpisodes.taskId, task.id),
      gte(lumeLuaEpisodes.updatedAt, new Date(now.getTime() - RETOMADA_AFTER_DAYS * DAY)),
    )).limit(1);
    if (!attempt && await cooledDown(`task:${task.id}`)) return `task:${task.id}`;
  }
  return null;
}

/** Once a day: what stopped a few days ago gets a guilt-free invitation to come back with 2 minutes. One per person. */
export async function scanRetomada(scope: string, now = new Date(), onlyUserIds?: string[]) {
  await markSilentEpisodes(scope, now, onlyUserIds?.length === 1 ? onlyUserIds[0] : undefined);
  const owners = new Set<string>();
  const episodeOwners = await db.selectDistinct({ userId: lumeLuaEpisodes.ownerId }).from(lumeLuaEpisodes).where(and(
    eq(lumeLuaEpisodes.scope, scope), inArray(lumeLuaEpisodes.state, [...RETOMADA_STATES]),
    onlyUserIds ? inArray(lumeLuaEpisodes.ownerId, onlyUserIds) : undefined,
  ));
  const taskOwners = await db.selectDistinct({ userId: lumeTasks.ownerId }).from(lumeTasks).where(and(
    eq(lumeTasks.scope, scope), eq(lumeTasks.isDeterminant, true), eq(lumeTasks.archived, false),
    lt(lumeTasks.dueDate, saoPauloDay(now)), onlyUserIds ? inArray(lumeTasks.ownerId, onlyUserIds) : undefined,
  ));
  for (const row of [...episodeOwners, ...taskOwners]) owners.add(row.userId);
  let scheduled = 0;
  for (const userId of owners) {
    try {
      if (await quickSkip(scope, userId, "retomada")) continue;
      const [today] = await db.select({ id: lumeLuaProactiveDeliveries.id }).from(lumeLuaProactiveDeliveries).where(and(
        eq(lumeLuaProactiveDeliveries.scope, scope), eq(lumeLuaProactiveDeliveries.userId, userId),
        eq(lumeLuaProactiveDeliveries.kind, "retomada"),
        gte(lumeLuaProactiveDeliveries.scheduledFor, saoPauloAt(saoPauloDay(now), 0)),
      )).limit(1);
      if (today) continue;
      const targetId = await retomadaTarget(scope, userId, now);
      if (!targetId) continue;
      await agendar({ scope, kind: "retomada", userId, targetId, when: ceilToMinute(now) });
      scheduled += 1;
    } catch {
      logger.warn("A retomada de uma pessoa não pôde ser avaliada");
    }
  }
  return scheduled;
}

// ---------------------------------------------------------------------------------------------
// What the person sees and answers
// ---------------------------------------------------------------------------------------------

export type ApproachAction = { id: string; label: string; primary?: boolean };
export type Approach = {
  id: string;
  kind: ProactiveKind;
  title: string;
  text: string;
  actions: ApproachAction[];
  taskId: string | null;
  deliveredAt: string;
};

const ACTIONS: Record<ProactiveKind, ApproachAction[]> = {
  checkin: [
    { id: "comecei", label: "Comecei", primary: true },
    { id: "feito", label: "Já fiz" },
    { id: "ajuda", label: "Ainda não, me ajuda" },
    { id: "depois", label: "Me lembra em 1 hora" },
  ],
  agenda: [{ id: "preparar", label: "Preparar comigo", primary: true }],
  retomada: [
    { id: "bora", label: "Bora, 2 minutos", primary: true },
    { id: "hoje_nao", label: "Hoje não" },
  ],
};
const COMMON_ACTIONS = ["dispensar", "desligar"] as const;

const clock = (instant: Date) => {
  const minutes = saoPauloMinutes(instant);
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
};
const quote = (value: string) => value.replace(/[.!]+$/, "");

type Described = Omit<Approach, "id" | "kind" | "actions" | "deliveredAt"> & { subject: string | null };

async function describe(c: Context, row: DeliveryRow): Promise<Described | null> {
  if (row.kind === "checkin" || (row.kind === "retomada" && !row.targetId.startsWith("task:"))) {
    const [episode] = await db.select().from(lumeLuaEpisodes).where(and(
      eq(lumeLuaEpisodes.scope, c.scope), eq(lumeLuaEpisodes.ownerId, c.userId), eq(lumeLuaEpisodes.id, row.targetId),
    )).limit(1);
    if (!episode) return null;
    if (row.kind === "checkin") {
      if (!CHECKIN_STATES.includes(episode.state)) return null;
      return {
        title: "Hora do combinado",
        text: episode.state === "iniciada"
          ? `Como está indo "${quote(episode.intention)}"?`
          : `Combinamos: ${quote(episode.nextStep)}. Conseguiu começar?`,
        taskId: episode.taskId,
        subject: `"${quote(episode.intention)}" (${quote(episode.nextStep)})`,
      };
    }
    if (!(RETOMADA_STATES as readonly string[]).includes(episode.state)) return null;
    return {
      title: "Retomar sem culpa",
      text: `"${quote(episode.intention)}" ficou pelo caminho, e tudo bem. Que tal voltar só com 2 minutos hoje?`,
      taskId: episode.taskId,
      subject: `"${quote(episode.intention)}"`,
    };
  }
  if (row.kind === "retomada") {
    const [task] = await db.select({ id: lumeTasks.id, title: lumeTasks.title, completed: lumeTasks.completed, status: lumeTasks.status })
      .from(lumeTasks).where(and(eq(lumeTasks.scope, c.scope), eq(lumeTasks.ownerId, c.userId), eq(lumeTasks.id, row.targetId.slice(5)))).limit(1);
    if (!task || task.completed || task.status === "done") return null;
    return {
      title: "Retomar sem culpa",
      text: `"${quote(task.title)}" passou da data, e tudo bem. Que tal só 2 minutos nela hoje?`,
      taskId: task.id,
      subject: `"${quote(task.title)}"`,
    };
  }
  const { eventId, start } = agendaStart(row.targetId);
  let summary: string | null = null;
  try {
    const events = await listGoogleCalendarEventsForUser(c, new Date(start.getTime() - 60_000), new Date(start.getTime() + 60_000));
    summary = events.find((event) => event.id === eventId)?.summary?.trim() || null;
  } catch {
    summary = null;
  }
  return {
    title: "Compromisso chegando",
    text: summary
      ? `Você tem "${quote(summary)}" às ${clock(start)}. Quer que eu prepare a pauta e o que ficou pendente?`
      : `Você tem um compromisso às ${clock(start)}. Quer preparar comigo?`,
    taskId: null,
    subject: summary ? `"${quote(summary)}"` : null,
  };
}

const lastOpenScan = new Map<string, number>();

/**
 * Without the scheduler (the Replit workspace, or no keys), what is due is delivered when the person opens the app,
 * and the scans run for this person at most every 10 minutes. With the scheduler, nothing is delivered here.
 */
async function deliverOnOpen(c: Context, now: Date) {
  const key = `${c.scope}:${c.userId}`;
  if (now.getTime() - (lastOpenScan.get(key) ?? 0) > 10 * 60_000) {
    lastOpenScan.set(key, now.getTime());
    await scanRetomada(c.scope, now, [c.userId]);
    await scanAgenda(c.scope, now, [c.userId]);
  }
  const due = await db.select({ key: lumeLuaProactiveDeliveries.dedupeKey }).from(lumeLuaProactiveDeliveries).where(and(
    eq(lumeLuaProactiveDeliveries.scope, c.scope), eq(lumeLuaProactiveDeliveries.userId, c.userId),
    eq(lumeLuaProactiveDeliveries.status, "agendado"), inArray(lumeLuaProactiveDeliveries.kind, [...PROACTIVE_KINDS]),
    lte(lumeLuaProactiveDeliveries.scheduledFor, now),
  )).limit(10);
  for (const row of due) await deliverApproach(c.scope, row.key, 0, now, { record: false, push: false });
}

export function resetOpenScanThrottleForTests() {
  lastOpenScan.clear();
}

export async function listApproaches(c: Context, now = new Date()) {
  const settings = c.demo ? { episodes: false, checkin: false, agenda: false, retomada: false } : await proactiveSettings(c.scope, c.userId);
  const config = notifyConfig();
  const push = { configured: config.enabled, publicKey: config.publicKey, devices: c.demo ? 0 : await countSubscriptions(c.scope, c.userId) };
  if (c.demo) return { items: [] as Approach[], settings: { checkin: false, agenda: false, retomada: false }, push };
  await markSilentEpisodes(c.scope, now, c.userId);
  if (!schedulerConfigured().enabled) await deliverOnOpen(c, now);
  const rows = await db.select().from(lumeLuaProactiveDeliveries).where(and(
    eq(lumeLuaProactiveDeliveries.scope, c.scope), eq(lumeLuaProactiveDeliveries.userId, c.userId),
    eq(lumeLuaProactiveDeliveries.status, "entregue"), isNull(lumeLuaProactiveDeliveries.answer),
    inArray(lumeLuaProactiveDeliveries.kind, [...PROACTIVE_KINDS]),
    gte(lumeLuaProactiveDeliveries.deliveredAt, new Date(now.getTime() - APPROACH_EXPIRES_HOURS * HOUR)),
  )).orderBy(desc(lumeLuaProactiveDeliveries.deliveredAt)).limit(5);
  const items: Approach[] = [];
  for (const row of rows) {
    if (!isProactiveKind(row.kind) || !settings[row.kind]) continue;
    const described = await describe(c, row);
    if (!described) continue;
    const { subject: _subject, ...shown } = described;
    items.push({ id: row.id, kind: row.kind, ...shown, actions: ACTIONS[row.kind], deliveredAt: (row.deliveredAt ?? row.scheduledFor).toISOString() });
  }
  return { items, settings: { checkin: settings.checkin, agenda: settings.agenda, retomada: settings.retomada }, push };
}

export type ApproachAnswerResult = {
  answer: LumeProactiveAnswer;
  message: string | null;
  openLua: { prompt: string; taskId: string | null } | null;
};

/** The person answers with a tap. Each answer is recorded for the measurement (accepted, done, postponed, dismissed, turned off). */
export async function answerApproach(c: Context, approachId: string, action: string, now = new Date()): Promise<ApproachAnswerResult> {
  if (c.demo) throw new HttpError(403, "Não disponível na demonstração.");
  const [row] = await db.select().from(lumeLuaProactiveDeliveries).where(and(
    eq(lumeLuaProactiveDeliveries.scope, c.scope), eq(lumeLuaProactiveDeliveries.userId, c.userId),
    eq(lumeLuaProactiveDeliveries.id, approachId), eq(lumeLuaProactiveDeliveries.status, "entregue"),
  )).limit(1);
  if (!row || !isProactiveKind(row.kind)) throw new HttpError(404, "Essa mensagem da Lua não está mais aqui.");
  const kind = row.kind;
  if (!ACTIONS[kind].some((item) => item.id === action) && !(COMMON_ACTIONS as readonly string[]).includes(action)) {
    throw new HttpError(400, "Resposta não reconhecida.");
  }
  if (row.answer) return { answer: row.answer, message: null, openLua: null };
  const described = await describe(c, row);
  let result: ApproachAnswerResult = { answer: "dispensada", message: null, openLua: null };

  if (action === "desligar") {
    await setProactiveSettings(c, { [kind]: false });
    result = { answer: "desligada", message: "Combinado, não te chamo mais para isso. Dá para ligar de novo em Configurações.", openLua: null };
  } else if (action === "dispensar" || action === "hoje_nao") {
    result = { answer: "dispensada", message: action === "hoje_nao" ? "Tudo bem. Fica para quando fizer sentido." : null, openLua: null };
  } else if (kind === "checkin") {
    if (action === "comecei") {
      await updateEpisode(c, row.targetId, { estado: "iniciada" }, "pessoa", "chat", now);
      result = { answer: "aceita", message: "Boa! Começar era a parte mais difícil.", openLua: null };
    } else if (action === "feito") {
      await updateEpisode(c, row.targetId, { estado: "realizada" }, "pessoa", "chat", now);
      result = { answer: "feito", message: "Que orgulho. Ficou guardado como conquista no seu jeito que funciona.", openLua: null };
    } else if (action === "depois") {
      const at = ceilToMinute(new Date(now.getTime() + HOUR));
      await db.update(lumeLuaEpisodes).set({ checkinAt: at, updatedAt: now }).where(and(
        eq(lumeLuaEpisodes.scope, c.scope), eq(lumeLuaEpisodes.ownerId, c.userId), eq(lumeLuaEpisodes.id, row.targetId),
      ));
      await scheduleCheckin(c.scope, c.userId, row.targetId, at);
      result = { answer: "adiada", message: `Combinado, volto às ${clock(at)}.`, openLua: null };
    } else {
      result = {
        answer: "aceita", message: null,
        openLua: { prompt: `Combinei ${described?.subject ?? "uma coisa"} e ainda não consegui começar. Me ajuda?`, taskId: described?.taskId ?? null },
      };
    }
  } else if (kind === "agenda") {
    const { start } = agendaStart(row.targetId);
    result = {
      answer: "aceita", message: null,
      openLua: { prompt: `Tenho ${described?.subject ?? "um compromisso"} às ${clock(start)}. Me ajuda a preparar a pauta e ver o que ficou pendente?`, taskId: null },
    };
  } else {
    result = {
      answer: "aceita", message: null,
      openLua: { prompt: `Quero retomar ${described?.subject ?? "o que ficou parado"} sem culpa, só com 2 minutos. Qual é o primeiro passo?`, taskId: described?.taskId ?? null },
    };
  }
  await db.update(lumeLuaProactiveDeliveries).set({ answer: result.answer, answeredAt: now, seenAt: sql`coalesce(${lumeLuaProactiveDeliveries.seenAt}, ${now})` })
    .where(and(eq(lumeLuaProactiveDeliveries.id, row.id), isNull(lumeLuaProactiveDeliveries.answer)));
  return result;
}
