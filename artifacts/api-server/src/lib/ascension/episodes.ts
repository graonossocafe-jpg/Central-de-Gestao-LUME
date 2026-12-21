import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import {
  db,
  lumeAscensionStrategies,
  lumeLuaEpisodes,
  lumeLuaSettings,
  lumeTasks,
  type LumeEpisodeConfirmation,
  type LumeEpisodeDecision,
  type LumeEpisodeState,
} from "@workspace/db";
import { type Context, HttpError } from "../lume-context";
import { cleanLuaMemoryText, saveLuaMemory } from "../lume-lua-memory";
import { saoPauloInstant } from "../lume-lua-executor";
import { cancelApproachesFor, cancelPersonApproaches, scheduleCheckin } from "../proactive/schedule";
import { logger } from "../logger";
import {
  ASCENSION_CATALOG,
  ASCENSION_OBSTACLE_KEYS,
  ASCENSION_OBSTACLES,
  OBSTACLE_STRATEGIES,
  obstaclesFor,
  type AscensionObstacle,
} from "./catalog";

export const EPISODE_STATES = ["planejada", "iniciada", "realizada", "parcial", "nao_realizada", "pausada", "sem_informacao"] as const;
export const EPISODE_DECISIONS = ["repetir", "adaptar", "outra", "pedir_ajuda"] as const;
/** States in which the episode is still waiting for something to happen. */
const OPEN_STATES: LumeEpisodeState[] = ["planejada", "iniciada", "parcial", "pausada", "sem_informacao"];
/** States in which an agreed check-in still has something to ask. */
export const CHECKIN_STATES: LumeEpisodeState[] = ["planejada", "iniciada"];
const EPISODES_KEPT = 500;
const CHECKIN_MAX_DAYS = 14;

// ---------------------------------------------------------------------------------------------
// Catalog
// ---------------------------------------------------------------------------------------------

const seededScopes = new Set<string>();

/** Writes the catalog in code to the database once per process and scope; a higher "versao" updates the row. */
export async function ensureAscensionCatalog(scope: string) {
  if (seededScopes.has(scope)) return;
  const now = new Date();
  for (const item of ASCENSION_CATALOG) {
    const row = {
      id: `${scope}:${item.numero}`,
      scope,
      number: item.numero,
      name: item.nome,
      barrier: item.barreira,
      expected: item.resultado,
      criterion: item.criterio,
      comeBack: item.volta,
      comeBackMinutes: item.voltaMinutos,
      whenToChange: item.mudar,
      source: item.fonte,
      obstacles: obstaclesFor(item.numero),
      status: item.status,
      version: item.versao,
      updatedAt: now,
    };
    const { id: _id, scope: _scope, number: _number, ...changes } = row;
    await db.insert(lumeAscensionStrategies).values(row).onConflictDoUpdate({
      target: lumeAscensionStrategies.id,
      set: changes,
      setWhere: sql`${lumeAscensionStrategies.version} < excluded.version`,
    });
  }
  seededScopes.add(scope);
}

export function resetAscensionCatalogCacheForTests() {
  seededScopes.clear();
}

export async function listAscensionStrategies(scope: string) {
  await ensureAscensionCatalog(scope);
  return db.select().from(lumeAscensionStrategies)
    .where(eq(lumeAscensionStrategies.scope, scope))
    .orderBy(lumeAscensionStrategies.number);
}

/**
 * What the Lua reads about the method: approved strategies only, and for each likely obstacle the
 * strategies to try, in order (a strategy still in "proposta" is skipped in favour of the approved one).
 */
export async function luaStrategyCatalog(scope: string) {
  const rows = await listAscensionStrategies(scope);
  const approved = rows.filter((row) => row.status === "aprovada");
  const approvedNumbers = new Set(approved.map((row) => row.number));
  return {
    estrategias: approved.map((row) => ({
      n: row.number,
      nome: row.name,
      barreira: row.barrier,
      resultado: row.expected,
      funcionou: row.criterion,
      mudar: row.whenToChange,
    })),
    obstaculos: Object.fromEntries(ASCENSION_OBSTACLE_KEYS.map((key) => [key, {
      texto: ASCENSION_OBSTACLES[key],
      tentar: OBSTACLE_STRATEGIES[key].filter((n): n is number => n !== null && approvedNumbers.has(n)),
    }])),
  };
}

// ---------------------------------------------------------------------------------------------
// Consent (first layer: automatic records, on by default as accepted in the beta term)
// ---------------------------------------------------------------------------------------------

export async function episodesEnabledFor(c: Context) {
  if (c.demo) return false;
  const [row] = await db.select({ enabled: lumeLuaSettings.episodesEnabled }).from(lumeLuaSettings)
    .where(and(eq(lumeLuaSettings.scope, c.scope), eq(lumeLuaSettings.userId, c.userId))).limit(1);
  return row?.enabled ?? true;
}

export async function setEpisodesEnabled(c: Context, enabled: boolean) {
  if (c.demo) throw new HttpError(403, "Não disponível na demonstração.");
  await db.insert(lumeLuaSettings).values({
    id: randomUUID(), scope: c.scope, userId: c.userId, episodesEnabled: enabled, updatedAt: new Date(),
  }).onConflictDoUpdate({
    target: [lumeLuaSettings.scope, lumeLuaSettings.userId],
    set: { episodesEnabled: enabled, updatedAt: new Date() },
  });
  // Turning the record off also stops the agreed check-ins: they are part of it.
  if (!enabled) await cancelPersonApproaches(c.scope, c.userId, "checkin");
  return enabled;
}

// ---------------------------------------------------------------------------------------------
// Episodes
// ---------------------------------------------------------------------------------------------

export type RegisterEpisodeInput = {
  intencao: string;
  tarefaId: string | null;
  obstaculo: AscensionObstacle | null;
  barreiraRelatada: string | null;
  estrategia: number | null;
  proximoPasso: string;
  checkinData: string | null;
  checkinHorario: string | null;
};

export type UpdateEpisodeInput = {
  estado?: LumeEpisodeState | null;
  resultado?: string | null;
  proximaDecisao?: LumeEpisodeDecision | null;
  estrategia?: number | null;
  proximoPasso?: string | null;
};

async function cleanOptional(c: Context, value: string | null | undefined) {
  if (!value?.trim()) return null;
  return cleanLuaMemoryText(c, value);
}

async function approvedStrategy(scope: string, number: number | null | undefined) {
  if (number === null || number === undefined) return null;
  await ensureAscensionCatalog(scope);
  const [row] = await db.select().from(lumeAscensionStrategies).where(and(
    eq(lumeAscensionStrategies.scope, scope), eq(lumeAscensionStrategies.number, number),
  )).limit(1);
  if (!row || row.status !== "aprovada") throw new HttpError(400, "Use uma estratégia aprovada do catálogo.");
  return row;
}

function checkinInstant(date: string | null, time: string | null, now: Date) {
  if (!date || !time) return null;
  const at = saoPauloInstant(date, time);
  if (!Number.isFinite(at.getTime())) throw new HttpError(400, "Confira o horário do check-in.");
  if (at.getTime() < now.getTime() - 60_000) throw new HttpError(400, "O horário do check-in já passou. Combine um horário futuro.");
  if (at.getTime() > now.getTime() + CHECKIN_MAX_DAYS * 86_400_000) throw new HttpError(400, "Combine um check-in nos próximos 14 dias.");
  return at;
}

function normalized(value: string) {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("pt-BR").replace(/\s+/g, " ").trim();
}

/** Opens an episode (or refreshes the same open one from the last day). Returns null when it is not something to record. */
export async function registerEpisode(c: Context, input: RegisterEpisodeInput, source: "chat" | "voz", now = new Date()) {
  if (!(await episodesEnabledFor(c))) return { registered: false as const, reason: "desligado" as const };
  const intention = await cleanLuaMemoryText(c, input.intencao);
  const nextStep = await cleanLuaMemoryText(c, input.proximoPasso);
  if (!intention || !nextStep) return { registered: false as const, reason: "privado" as const };
  const [reportedBarrier, strategy] = await Promise.all([
    cleanOptional(c, input.barreiraRelatada),
    approvedStrategy(c.scope, input.estrategia),
  ]);
  if (input.tarefaId) {
    const [task] = await db.select({ id: lumeTasks.id }).from(lumeTasks).where(and(
      eq(lumeTasks.scope, c.scope), eq(lumeTasks.id, input.tarefaId), eq(lumeTasks.ownerId, c.userId), eq(lumeTasks.archived, false),
    )).limit(1);
    if (!task) throw new HttpError(404, "Essa tarefa não está no seu espaço.");
  }
  const checkinAt = checkinInstant(input.checkinData, input.checkinHorario, now);
  const values = {
    intention,
    taskId: input.tarefaId,
    obstacle: input.obstaculo,
    reportedBarrier,
    strategyNumber: strategy?.number ?? null,
    strategyVersion: strategy?.version ?? null,
    nextStep,
    checkinAt,
    updatedAt: now,
  };
  const recentOpen = await db.select({ id: lumeLuaEpisodes.id, intention: lumeLuaEpisodes.intention, taskId: lumeLuaEpisodes.taskId })
    .from(lumeLuaEpisodes).where(and(
      eq(lumeLuaEpisodes.scope, c.scope),
      eq(lumeLuaEpisodes.ownerId, c.userId),
      inArray(lumeLuaEpisodes.state, ["planejada", "iniciada"]),
      sql`${lumeLuaEpisodes.createdAt} > ${new Date(now.getTime() - 86_400_000)}`,
    )).orderBy(desc(lumeLuaEpisodes.createdAt)).limit(20);
  const same = recentOpen.find((row) => normalized(row.intention) === normalized(intention) ||
    (input.tarefaId !== null && row.taskId === input.tarefaId));
  if (same) {
    await db.update(lumeLuaEpisodes).set(values).where(and(
      eq(lumeLuaEpisodes.scope, c.scope), eq(lumeLuaEpisodes.ownerId, c.userId), eq(lumeLuaEpisodes.id, same.id),
    ));
    await scheduleCheckin(c.scope, c.userId, same.id, checkinAt);
    return { registered: true as const, id: same.id, refreshed: true, checkinAt };
  }
  const episodeId = randomUUID();
  await db.insert(lumeLuaEpisodes).values({
    id: episodeId,
    scope: c.scope,
    ownerId: c.userId,
    ...values,
    state: "planejada",
    source,
    createdAt: now,
  });
  await trimEpisodes(c);
  if (checkinAt) await scheduleCheckin(c.scope, c.userId, episodeId, checkinAt);
  return { registered: true as const, id: episodeId, refreshed: false, checkinAt };
}

async function trimEpisodes(c: Context) {
  const overflow = await db.select({ id: lumeLuaEpisodes.id }).from(lumeLuaEpisodes)
    .where(and(eq(lumeLuaEpisodes.scope, c.scope), eq(lumeLuaEpisodes.ownerId, c.userId)))
    .orderBy(desc(lumeLuaEpisodes.createdAt)).offset(EPISODES_KEPT).limit(50);
  if (!overflow.length) return;
  await db.delete(lumeLuaEpisodes).where(and(
    eq(lumeLuaEpisodes.scope, c.scope), eq(lumeLuaEpisodes.ownerId, c.userId),
    inArray(lumeLuaEpisodes.id, overflow.map((row) => row.id)),
  ));
}

async function mustOwnEpisode(c: Context, episodeId: string) {
  const [row] = await db.select().from(lumeLuaEpisodes).where(and(
    eq(lumeLuaEpisodes.scope, c.scope), eq(lumeLuaEpisodes.ownerId, c.userId), eq(lumeLuaEpisodes.id, episodeId),
  )).limit(1);
  if (!row) throw new HttpError(404, "Esse episódio não está no seu histórico.");
  return row;
}

/** A conquista born from a done episode: what the person did and what helped, written once. */
async function saveEpisodeAchievement(c: Context, episode: typeof lumeLuaEpisodes.$inferSelect, source: "chat" | "voz") {
  if (episode.achievementSaved) return;
  const strategy = episode.strategyNumber !== null
    ? ASCENSION_CATALOG.find((item) => item.numero === episode.strategyNumber)?.nome ?? null
    : null;
  const intention = episode.intention.replace(/[.!]+$/, "");
  const how = strategy ? `com ${strategy}: ${episode.nextStep.replace(/[.!]+$/, "")}` : `começando por: ${episode.nextStep.replace(/[.!]+$/, "")}`;
  const text = `${intention}, ${how}, e deu certo${episode.outcome ? ` (${episode.outcome.replace(/[.!]+$/, "")})` : ""}.`;
  try {
    await saveLuaMemory(c, { kind: "conquista", source, text: text.slice(0, 300) });
    await db.update(lumeLuaEpisodes).set({ achievementSaved: true }).where(and(
      eq(lumeLuaEpisodes.scope, c.scope), eq(lumeLuaEpisodes.id, episode.id),
    ));
  } catch {
    logger.warn("A conquista do episódio não pôde ser guardada");
  }
}

function stateTimes(state: LumeEpisodeState | null | undefined, current: typeof lumeLuaEpisodes.$inferSelect, now: Date) {
  if (!state) return {};
  const started = ["iniciada", "realizada", "parcial"].includes(state);
  const finished = ["realizada", "parcial", "nao_realizada"].includes(state);
  return {
    ...(started && !current.startedAt ? { startedAt: now } : {}),
    ...(finished ? { finishedAt: now } : {}),
  };
}

export async function updateEpisode(
  c: Context,
  episodeId: string,
  input: UpdateEpisodeInput,
  confirmedBy: LumeEpisodeConfirmation,
  source: "chat" | "voz",
  now = new Date(),
) {
  const current = await mustOwnEpisode(c, episodeId);
  const [outcome, nextStep, strategy] = await Promise.all([
    input.resultado === undefined ? Promise.resolve(undefined) : cleanOptional(c, input.resultado),
    input.proximoPasso === undefined || input.proximoPasso === null ? Promise.resolve(undefined) : cleanLuaMemoryText(c, input.proximoPasso),
    input.estrategia === undefined || input.estrategia === null ? Promise.resolve(undefined) : approvedStrategy(c.scope, input.estrategia),
  ]);
  const state = input.estado ?? null;
  const changes = {
    ...(state ? { state, confirmedBy } : {}),
    ...(outcome !== undefined ? { outcome } : {}),
    ...(nextStep ? { nextStep } : {}),
    ...(input.proximaDecisao ? { nextDecision: input.proximaDecisao } : {}),
    ...(strategy ? { strategyNumber: strategy.number, strategyVersion: strategy.version } : {}),
    ...stateTimes(state, current, now),
    updatedAt: now,
  };
  const [updated] = await db.update(lumeLuaEpisodes).set(changes).where(and(
    eq(lumeLuaEpisodes.scope, c.scope), eq(lumeLuaEpisodes.ownerId, c.userId), eq(lumeLuaEpisodes.id, episodeId),
  )).returning();
  if (!updated) throw new HttpError(404, "Esse episódio não está no seu histórico.");
  if (updated.state === "realizada") await saveEpisodeAchievement(c, updated, source);
  // Once it is no longer open, the check-in has nothing to ask.
  if (state && !CHECKIN_STATES.includes(state)) await cancelApproachesFor(c.scope, [episodeId]);
  return updated;
}

/** The Central saw the linked task done: every open episode about it counts as done, confirmed by the Central. */
export async function completeEpisodesForTask(c: Context, taskId: string, now = new Date()) {
  if (c.demo) return 0;
  try {
    const done = await db.update(lumeLuaEpisodes).set({
      state: "realizada", confirmedBy: "central", finishedAt: now, updatedAt: now,
      startedAt: sql`coalesce(${lumeLuaEpisodes.startedAt}, ${now})`,
    }).where(and(
      eq(lumeLuaEpisodes.scope, c.scope),
      eq(lumeLuaEpisodes.ownerId, c.userId),
      eq(lumeLuaEpisodes.taskId, taskId),
      inArray(lumeLuaEpisodes.state, OPEN_STATES),
    )).returning();
    for (const episode of done) await saveEpisodeAchievement(c, episode, episode.source === "voz" ? "voz" : "chat");
    await cancelApproachesFor(c.scope, done.map((episode) => episode.id));
    return done.length;
  } catch {
    logger.warn("Os episódios da tarefa concluída não puderam ser atualizados");
    return 0;
  }
}

function episodeForLua(row: typeof lumeLuaEpisodes.$inferSelect) {
  return {
    id: row.id,
    quando: row.createdAt.toISOString().slice(0, 10),
    intencao: row.intention,
    obstaculo: row.obstacle,
    barreira: row.reportedBarrier,
    estrategia: row.strategyNumber,
    passo: row.nextStep,
    estado: row.state,
    resultado: row.outcome,
    tarefaId: row.taskId,
    checkin: row.checkinAt?.toISOString() ?? null,
  };
}

function words(value: string) {
  return new Set(normalized(value).split(/[^a-z0-9]+/).filter((word) => word.length >= 4));
}

/**
 * The person's own Biblioteca de Comportamentos for this conversation: open episodes (to update),
 * episodes like the one at hand (same task or shared words) and the latest ones. Never another person's.
 */
export async function loadLuaEpisodesContext(c: Context, hint: { taskId?: string | null; text?: string } = {}) {
  if (!(await episodesEnabledFor(c))) return null;
  const rows = await db.select().from(lumeLuaEpisodes)
    .where(and(eq(lumeLuaEpisodes.scope, c.scope), eq(lumeLuaEpisodes.ownerId, c.userId)))
    .orderBy(desc(lumeLuaEpisodes.createdAt)).limit(200);
  const open = rows.filter((row) => OPEN_STATES.includes(row.state)).slice(0, 6);
  const hintWords = words(hint.text ?? "");
  const similar = rows.filter((row) => !open.includes(row)).map((row) => {
    let score = hint.taskId && row.taskId === hint.taskId ? 5 : 0;
    for (const word of words(`${row.intention} ${row.nextStep}`)) if (hintWords.has(word)) score += 1;
    return { row, score };
  }).filter(({ score }) => score >= 2).sort((a, b) => b.score - a.score).slice(0, 5).map(({ row }) => row);
  const taken = new Set([...open, ...similar].map((row) => row.id));
  const recent = rows.filter((row) => !taken.has(row.id)).slice(0, 5);
  return {
    abertos: open.map(episodeForLua),
    parecidos: similar.map(episodeForLua),
    recentes: recent.map(episodeForLua),
  };
}

export async function listEpisodes(c: Context) {
  const rows = await db.select().from(lumeLuaEpisodes)
    .where(and(eq(lumeLuaEpisodes.scope, c.scope), eq(lumeLuaEpisodes.ownerId, c.userId)))
    .orderBy(desc(lumeLuaEpisodes.createdAt)).limit(EPISODES_KEPT);
  return rows.map((row) => ({
    id: row.id,
    intention: row.intention,
    nextStep: row.nextStep,
    obstacle: row.obstacle,
    obstacleLabel: row.obstacle && row.obstacle in ASCENSION_OBSTACLES
      ? ASCENSION_OBSTACLES[row.obstacle as AscensionObstacle]
      : null,
    reportedBarrier: row.reportedBarrier,
    strategyNumber: row.strategyNumber,
    strategyName: row.strategyNumber !== null
      ? ASCENSION_CATALOG.find((item) => item.numero === row.strategyNumber)?.nome ?? null
      : null,
    state: row.state,
    outcome: row.outcome,
    confirmedBy: row.confirmedBy,
    checkinAt: row.checkinAt?.toISOString() ?? null,
    startedAt: row.startedAt?.toISOString() ?? null,
    finishedAt: row.finishedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  }));
}

export async function deleteEpisode(c: Context, episodeId: string) {
  const removed = await db.delete(lumeLuaEpisodes).where(and(
    eq(lumeLuaEpisodes.scope, c.scope), eq(lumeLuaEpisodes.ownerId, c.userId), eq(lumeLuaEpisodes.id, episodeId),
  )).returning({ id: lumeLuaEpisodes.id });
  if (!removed.length) throw new HttpError(404, "Esse episódio não está no seu histórico.");
  await cancelApproachesFor(c.scope, [episodeId]);
}

export async function clearEpisodes(c: Context) {
  await db.delete(lumeLuaEpisodes).where(and(eq(lumeLuaEpisodes.scope, c.scope), eq(lumeLuaEpisodes.ownerId, c.userId)));
  await cancelPersonApproaches(c.scope, c.userId, "checkin");
}

/** After any change to a task: if it is now done, its open episodes count as done (confirmed by the Central). */
export async function syncEpisodesWithTask(c: Context, taskId: string) {
  if (c.demo) return 0;
  try {
    const [task] = await db.select({ completed: lumeTasks.completed, status: lumeTasks.status }).from(lumeTasks).where(and(
      eq(lumeTasks.scope, c.scope), eq(lumeTasks.id, taskId), eq(lumeTasks.ownerId, c.userId),
    )).limit(1);
    if (!task || !(task.completed || task.status === "done")) return 0;
    return await completeEpisodesForTask(c, taskId);
  } catch {
    logger.warn("Os episódios da tarefa não puderam ser sincronizados");
    return 0;
  }
}

/**
 * The open task a plan of steps belongs to: the episode's task, else the card the person opened.
 * Only the person's own, not archived and not done yet; otherwise null (the card then offers nothing).
 */
export async function planTaskFor(c: Context, hint: { episodeId?: string | null; contextTaskId?: string | null }) {
  if (c.demo) return null;
  let taskId: string | null = null;
  if (hint.episodeId) {
    const [episode] = await db.select({ taskId: lumeLuaEpisodes.taskId }).from(lumeLuaEpisodes).where(and(
      eq(lumeLuaEpisodes.scope, c.scope), eq(lumeLuaEpisodes.ownerId, c.userId), eq(lumeLuaEpisodes.id, hint.episodeId),
    )).limit(1);
    taskId = episode?.taskId ?? null;
  }
  taskId ??= hint.contextTaskId ?? null;
  if (!taskId) return null;
  const [task] = await db.select({ id: lumeTasks.id, title: lumeTasks.title, completed: lumeTasks.completed, status: lumeTasks.status })
    .from(lumeTasks).where(and(
      eq(lumeTasks.scope, c.scope), eq(lumeTasks.id, taskId), eq(lumeTasks.ownerId, c.userId), eq(lumeTasks.archived, false),
    )).limit(1);
  if (!task || task.completed || task.status === "done") return null;
  return { id: task.id, titulo: task.title };
}
