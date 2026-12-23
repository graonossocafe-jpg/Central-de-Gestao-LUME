import { randomUUID } from "node:crypto";
import { LUA_NA_VOZ, luaAlma, luaMotor } from "../lib/lua-alma";
import { loadLuaPersonContext, type LuaPersonContext } from "../lib/lume-lua-person";
import { CALL_SUMMARY_PREFIX, lastLuaCall, loadLuaMemories, saveLuaMemory } from "../lib/lume-lua-memory";
import { loadLuaEpisodesContext } from "../lib/ascension/episodes";
import { and, desc, eq, isNotNull, lte, sql } from "drizzle-orm";
import { Router } from "express";
import {
  db,
  lumeFloorItems,
  lumeFloorWeeklyCommitments,
  lumeParticipants,
  lumeVoiceActiveCalls,
  lumeVoiceCallMetrics,
  lumeVoiceEligibility,
} from "@workspace/db";
import * as V from "@workspace/api-zod";
import { careUrgentReply, careUrgentReplyWithoutTeam, classifyCareRisk } from "../lib/lume-floor-messages";
import { createCareUrgentIncident } from "../lib/lume-care-alerts";
import { context, HttpError, requireRole } from "../lib/lume-context";
import { businessDate } from "../lib/lume-catalog";
import { saoPauloDateFromInstant, weekStartInSaoPaulo } from "../lib/lume-floor-logic";
import { betaParticipantHash } from "../lib/lume-beta-metrics";
import { getLuaApiKey } from "../lib/lume-lua-provider";
import { aiPersonLevelOf, chosenAiModel, recordAiUsage, runWithAiActor, usageFromOpenAI } from "../lib/ai";
import {
  LUA_VOICE_EXTRA_STEP_MINUTES,
  LUA_VOICE_MAX_BETA_PARTICIPANTS,
  LUA_VOICE_MAX_CALL_SECONDS,
  LUA_VOICE_MAX_DAILY_MINUTES,
  LuaVoiceRuntime,
  luaVoiceDailyLimitMinutes,
  luaVoiceFeatureEnabled,
  luaVoicePersonLimitMinutes,
  LUA_VOICE_GENERIC_SUMMARY,
  summarizeLuaVoiceCall,
} from "../lib/lume-voice-runtime";
import {
  createOpenAIRealtimeConnection,
  LUA_VOICE_TRANSCRIPTION_MODEL,
  luaVoiceModel,
  luaVoiceSessionConfig,
  VoiceProviderError,
  voiceFailureReason,
} from "../lib/lume-voice-provider";
import { logger } from "../lib/logger";
import { LUA_VOICE_SEARCH_INSTRUCTIONS, LUA_VOICE_SEARCH_NAME, luaVoiceSearchState, searchForCall, type LuaVoiceSearch } from "../lib/lua-web-search";
import { recordLuaLatency } from "../lib/lume-lua-latency";
import { safeStackFrames } from "../lib/error-stack";
import { luaVoiceSocketGateway } from "../lib/lume-voice-socket";
import type { VoiceSideband } from "../lib/lume-voice-provider";
import { hasAcceptedBetaConsent, requireBetaConsent } from "../lib/lume-consent";
import { executeLuaToolForContext, loadLuaTodayContext, LUA_ROTA } from "./lume-lua";

const router = Router();
const runtime: LuaVoiceRuntime = luaVoiceSocketGateway.runtime;
type VoiceConnectionInput = Parameters<typeof createOpenAIRealtimeConnection>[0];
let voiceConnectionFactory: (input: VoiceConnectionInput) => Promise<VoiceSideband> = createOpenAIRealtimeConnection;

export function setLuaVoiceConnectionFactoryForTests(
  factory: ((input: VoiceConnectionInput) => Promise<VoiceSideband>) | null,
) {
  voiceConnectionFactory = factory ?? createOpenAIRealtimeConnection;
}

function requireParticipant(c: ReturnType<typeof context>) {
  requireRole(c, "participant");
  if (c.demo || !c.participantId) throw new HttpError(403, "A ligação beta está disponível apenas para participantes autorizados.");
  return c.participantId;
}

function featureReady() {
  if (!luaVoiceFeatureEnabled() || !getLuaApiKey()) return false;
  try { luaVoiceModel(); return true; } catch { return false; }
}

async function participantEligible(scope: string, participantId: string) {
  const [row] = await db.select({
    eligible: lumeVoiceEligibility.eligible,
    consentedAt: lumeVoiceEligibility.consentedAt,
    extraDate: lumeVoiceEligibility.extraDate,
    extraMinutes: lumeVoiceEligibility.extraMinutes,
  }).from(lumeVoiceEligibility).where(and(
    eq(lumeVoiceEligibility.scope, scope),
    eq(lumeVoiceEligibility.participantId, participantId),
  )).limit(1);
  return row;
}

async function usedSeconds(scope: string, participantHash: string, day: string) {
  const [row] = await db.select({
    total: sql<number>`coalesce(sum(${lumeVoiceCallMetrics.durationSeconds}), 0)`,
  }).from(lumeVoiceCallMetrics).where(and(
    eq(lumeVoiceCallMetrics.scope, scope),
    eq(lumeVoiceCallMetrics.participantHash, participantHash),
    eq(lumeVoiceCallMetrics.callDate, day),
  ));
  return Number(row?.total ?? 0);
}

async function remainingVoiceSeconds(scope: string, participantHash: string, limitMinutes: number, day = businessDate()) {
  return Math.max(0, limitMinutes * 60 - await usedSeconds(scope, participantHash, day));
}

/** "há 5 minutos", "hoje às 09:10", "ontem", "há 4 dias": how a person would place the last call. */
export function timeSince(at: Date, now = new Date()): string {
  const minutes = Math.floor((now.getTime() - at.getTime()) / 60_000);
  if (minutes < 2) return "agora há pouco";
  if (minutes < 60) return `há ${minutes} minutos`;
  const days = Math.round((Date.parse(saoPauloDateFromInstant(now)) - Date.parse(saoPauloDateFromInstant(at))) / 86_400_000);
  if (days > 1) return `há ${days} dias`;
  const time = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
  return `${days === 1 ? "ontem" : "hoje"} às ${time}`;
}

export function voiceInstructions(input: {
  floorItems: Array<{ behavior: string; pillar: string }>;
  weeklyCommitment: string | null;
  pointB: string | null;
  currentDate: string;
  currentTime: string;
  about?: LuaPersonContext | null;
  firstName?: string | null;
  history?: Array<{ role: "user" | "assistant"; content: string }>;
  today?: unknown;
  memories?: unknown[];
  episodes?: unknown;
  lastCall?: { at: Date; text: string } | null;
  search?: LuaVoiceSearch;
  now?: Date;
}) {
  // The last call has its own place, at the end: anywhere else it would be read twice.
  const lastCall = input.lastCall ? { when: timeSince(input.lastCall.at, input.now), text: input.lastCall.text.slice(CALL_SUMMARY_PREFIX.length) } : null;
  const isLastCall = (text: unknown) => Boolean(lastCall && typeof text === "string" && text.includes(lastCall.text.slice(0, 120)));
  const memories = (input.memories ?? []).filter((memory) => !isLastCall((memory as { texto?: unknown } | null)?.texto));
  // What the person already shared with the LUME, the same picture the text chat has.
  const sobreAPessoa = input.about ?? {
    piso: input.floorItems.map(({ behavior, pillar }) => ({ comportamento: behavior.slice(0, 180), pilar: pillar })),
    compromissoDaSemana: input.weeklyCommitment?.slice(0, 300) ?? null,
    pontoB: input.pointB?.slice(0, 500) ?? null,
  };
  const firstName = input.firstName?.trim().split(/\s+/)[0]?.slice(0, 40) || null;
  const history = (input.history ?? []).filter(({ content }) => !isLastCall(content)).slice(-10).map(({ role, content }) => ({
    quem: role === "user" ? "pessoa" : "Lua",
    fala: content.slice(0, 900),
  }));
  return [
    ...luaAlma(),
    ...LUA_NA_VOZ,
    LUA_ROTA,
    LUA_VOICE_SEARCH_INSTRUCTIONS[input.search ?? "off"],
    "Use as ferramentas para agir somente no espaço próprio da pessoa. Leia apenas o mínimo necessário. Nunca consulte dados de participantes para contas de equipe.",
    "Crie tarefa, lembrete e compromisso, conclua tarefa e mude dia ou horário sem pedir toque somente quando a pessoa pediu explicitamente. Repita o título e o campo quando/dataPorExtenso que o servidor fornecer, sem recalcular, e avise que pode desfazer em 24 horas.",
    "Mudar título ou descrição, arquivar, organizar o dia e tarefa que se repete viram proposta com toque. A proposta deve aparecer na tela da ligação.",
    "Se faltar dia, horário ou a tarefa não estiver clara, pergunte antes. Se houver conflito na agenda, não grave; explique e pergunte outro horário.",
    `Data local: ${input.currentDate}; hora local: ${input.currentTime}. Interprete datas em America/Sao_Paulo e deixe o servidor resolver hoje, amanhã e dias da semana.`,
    "Se a pessoa quiser organizar o dia, mantenha a ordem que ela pediu. Não invente agenda.",
    "Use apenas o contexto autorizado abaixo, sem repetir textos sensíveis desnecessários. Não peça nome completo ou contato.",
    "Nunca dê diagnóstico, conteúdo clínico, orientação sobre remédios ou doses, sermão ou promessa de resultado.",
    "Se perceber risco à vida ou autolesão, interrompa a conversa normal e oriente a procurar o CVV pelo 188 ou cvv.org.br; em emergência, SAMU 192.",
    firstName
      ? `A pessoa se chama ${firstName}. Chame pelo primeiro nome ao cumprimentar e nos momentos que importam (celebrar um retorno, acolher), não em toda frase. Nunca diga ou pergunte sobrenome.`
      : "Você não sabe o nome da pessoa; não pergunte.",
    "sobreAPessoa traz o que a própria pessoa já registrou na LUME (ponto A e B, piso, compromisso da semana, retorno). Use para personalizar e reconhecer conquistas reais, com leveza: não recite tudo, não cobre.",
    `sobreAPessoa: ${JSON.stringify(sobreAPessoa)}`,
    ...(input.today ? [
      "hojeEPendencias traz as tarefas de hoje e as que ficaram para trás, as tarefas de amanhã (tomorrowTasks), os próximos compromissos e a próxima sessão. Use para responder sobre o dia sem precisar buscar; para outras tarefas e quadros, use as ferramentas de leitura.",
      `hojeEPendencias: ${JSON.stringify(input.today)}`,
    ] : []),
    "Se a pessoa perguntar se você lembra do que conversavam, responda com o assunto concreto: procure primeiro em ultimaLigacao, depois em conversaRecente e nas memorias, da mais nova para a mais antiga (as que começam com \"Ligação:\" são de ligações mais antigas). Só diga que não lembra se não houver nada ali, e então peça um pedacinho do assunto. Nunca invente uma lembrança.",
    "Uma fala sua que aparece cortada foi interrompida: a pessoa só ouviu até ali. Responda ao que ela disse agora e, se ainda fizer sentido, retome o ponto em uma frase.",
    `memorias: ${JSON.stringify(memories)}`,
    // The Motor works on the call too; the tappable cards only exist on screen.
    ...luaMotor().filter((line) => !line.includes("mostrar_passos")),
    `episodios: ${JSON.stringify(input.episodes ?? null)}`,
    ...(history.length ? [
      "conversaRecente é o que vocês escreveram no chat há pouco, e a ligação continua dali. Não recapitule por conta própria; se ela perguntar do assunto, conte.",
      `conversaRecente: ${JSON.stringify(history)}`,
    ] : []),
    ...(lastCall ? [
      "ultimaLigacao é o que vocês conversaram na ligação anterior, e você se lembra dela. Se a pessoa perguntar se você lembra, do que falavam ou onde pararam, conte o assunto na hora, com os detalhes que estão aqui, como quem estava lá (\"a gente falou\", nunca \"vocês falaram\"): nunca diga que não lembra e não pergunte qual era. Se ela só cumprimentar ou vier com outro assunto, siga com ela: não recapitule nem toque em saúde por conta própria.",
      `ultimaLigacao (${lastCall.when}): ${JSON.stringify(lastCall.text)}`,
    ] : []),
  ].join(" ");
}

async function finalizeExpiredReservation(row: typeof lumeVoiceActiveCalls.$inferSelect) {
  const now = new Date();
  const durationSeconds = Math.max(0, Math.min(LUA_VOICE_MAX_CALL_SECONDS, Math.floor((now.getTime() - row.startedAt.getTime()) / 1000)));
  await db.transaction(async (tx) => {
    const [active] = await tx.select().from(lumeVoiceActiveCalls).where(and(
      eq(lumeVoiceActiveCalls.scope, row.scope),
      eq(lumeVoiceActiveCalls.id, row.id),
      eq(lumeVoiceActiveCalls.participantHash, row.participantHash),
      lte(lumeVoiceActiveCalls.expiresAt, now),
    )).for("update").limit(1);
    if (!active) return;
    await tx.delete(lumeVoiceActiveCalls).where(eq(lumeVoiceActiveCalls.id, active.id));
    await tx.insert(lumeVoiceCallMetrics).values({
      id: active.id,
      scope: active.scope,
      participantHash: active.participantHash,
      callDate: saoPauloDateFromInstant(active.startedAt),
      durationSeconds,
      alertTriggered: active.alertTriggered,
    }).onConflictDoNothing();
  });
}

router.get("/lua/voice/status", async (_req, res): Promise<void> => {
  const c = context(res);
  const unavailable = () => {
    res.json(V.GetLuaVoiceStatusResponse.parse({
      available: false,
      consentAccepted: false,
      dailyLimitMinutes: luaVoiceDailyLimitMinutes(),
      remainingSeconds: 0,
      monthlyLimitReached: false,
    }));
  };
  if (c.demo || c.role !== "participant" || !c.participantId || !featureReady() || !(await hasAcceptedBetaConsent(c))) {
    unavailable();
    return;
  }
  // Who talks live is decided by administration in the voice beta list; no enrollment or approval is required.
  const day = businessDate();
  const access = await participantEligible(c.scope, c.participantId);
  const available = Boolean(access?.eligible);
  const hash = betaParticipantHash(c.scope, c.participantId);
  const monthlyLimitReached = available && await aiPersonLevelOf(c.scope, c.userId) !== "normal";
  const dailyLimitMinutes = luaVoicePersonLimitMinutes(access, day);
  const remainingSeconds = available && !monthlyLimitReached ? await remainingVoiceSeconds(c.scope, hash, dailyLimitMinutes, day) : 0;
  res.json(V.GetLuaVoiceStatusResponse.parse({
    available,
    consentAccepted: Boolean(access?.consentedAt),
    dailyLimitMinutes,
    remainingSeconds,
    monthlyLimitReached,
  }));
});

router.post("/lua/voice/consent", async (req, res): Promise<void> => {
  const c = context(res);
  const participantId = requireParticipant(c);
  await requireBetaConsent(c);
  const input = V.AcceptLuaVoiceConsentBody.parse(req.body);
  if (!input.accepted || !featureReady()) throw new HttpError(403, "A ligação com a Lua não está disponível agora.");
  const access = await participantEligible(c.scope, participantId);
  if (!access?.eligible) throw new HttpError(403, "Sua conta ainda não foi incluída no grupo beta de voz.");
  if (!access.consentedAt) {
    await db.update(lumeVoiceEligibility).set({
      consentedAt: new Date(),
      updatedAt: new Date(),
    }).where(and(
      eq(lumeVoiceEligibility.scope, c.scope),
      eq(lumeVoiceEligibility.participantId, participantId),
      eq(lumeVoiceEligibility.eligible, true),
    ));
  }
  const hash = betaParticipantHash(c.scope, participantId);
  const monthlyLimitReached = await aiPersonLevelOf(c.scope, c.userId) !== "normal";
  const day = businessDate();
  const dailyLimitMinutes = luaVoicePersonLimitMinutes(access, day);
  res.json(V.AcceptLuaVoiceConsentResponse.parse({
    available: true,
    consentAccepted: true,
    dailyLimitMinutes,
    remainingSeconds: monthlyLimitReached ? 0 : await remainingVoiceSeconds(c.scope, hash, dailyLimitMinutes, day),
    monthlyLimitReached,
  }));
});

router.get("/lua/voice/eligibility", async (_req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, "admin", "operational");
  // Every Iluminado with an account can be picked, approved or not, with or without an enrollment.
  const rows = await db.select({
    participantId: lumeParticipants.id,
    name: lumeParticipants.name,
    eligible: lumeVoiceEligibility.eligible,
    consentedAt: lumeVoiceEligibility.consentedAt,
    extraDate: lumeVoiceEligibility.extraDate,
    extraMinutes: lumeVoiceEligibility.extraMinutes,
  }).from(lumeParticipants)
    .leftJoin(lumeVoiceEligibility, and(
      eq(lumeVoiceEligibility.scope, c.scope),
      eq(lumeVoiceEligibility.participantId, lumeParticipants.id),
    ))
    .where(and(eq(lumeParticipants.scope, c.scope), isNotNull(lumeParticipants.ownerId)))
    .orderBy(lumeParticipants.name);
  const unique = new Map<string, (typeof rows)[number]>();
  for (const row of rows) if (!unique.has(row.participantId)) unique.set(row.participantId, row);
  const day = businessDate();
  const participants = [...unique.values()].map((row) => ({
    participantId: row.participantId,
    name: row.name,
    eligible: Boolean(row.eligible),
    consentAccepted: Boolean(row.consentedAt),
    dailyLimitMinutes: luaVoicePersonLimitMinutes(row, day),
  }));
  const eligibleCount = participants.filter((person) => person.eligible).length;
  res.json(V.ListLuaVoiceEligibilityResponse.parse({
    participants,
    enabled: featureReady(),
    eligibleCount,
    maxEligible: LUA_VOICE_MAX_BETA_PARTICIPANTS,
  }));
});

router.patch("/lua/voice/eligibility/:participantId", async (req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, "admin", "operational");
  const participantId = V.SetLuaVoiceEligibilityParams.parse(req.params).participantId;
  const input = V.SetLuaVoiceEligibilityBody.parse(req.body);
  const [target] = await db.select({ id: lumeParticipants.id }).from(lumeParticipants).where(and(
    eq(lumeParticipants.scope, c.scope),
    eq(lumeParticipants.id, participantId),
    isNotNull(lumeParticipants.ownerId),
  )).limit(1);
  if (!target) throw new HttpError(404, "Iluminado com conta não encontrado.");

  const [saved] = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`lua-voice-eligibility:${c.scope}`}))`);
    if (input.eligible) {
      const [count] = await tx.select({
        value: sql<number>`count(distinct ${lumeVoiceEligibility.participantId})`,
      }).from(lumeVoiceEligibility).where(and(
        eq(lumeVoiceEligibility.scope, c.scope),
        eq(lumeVoiceEligibility.eligible, true),
      ));
      const [existing] = await tx.select({ id: lumeVoiceEligibility.id, eligible: lumeVoiceEligibility.eligible })
        .from(lumeVoiceEligibility).where(and(
          eq(lumeVoiceEligibility.scope, c.scope),
          eq(lumeVoiceEligibility.participantId, participantId),
        )).limit(1);
      if (!existing?.eligible && Number(count?.value ?? 0) >= LUA_VOICE_MAX_BETA_PARTICIPANTS) {
        throw new HttpError(409, "O grupo beta já atingiu o limite de dez participantes.");
      }
    }
    const [row] = await tx.insert(lumeVoiceEligibility).values({
      id: randomUUID(),
      scope: c.scope,
      participantId,
      eligible: input.eligible,
      updatedBy: c.userId,
    }).onConflictDoUpdate({
      target: [lumeVoiceEligibility.scope, lumeVoiceEligibility.participantId],
      set: { eligible: input.eligible, updatedBy: c.userId, updatedAt: new Date() },
    }).returning();
    return [row];
  });
  if (!saved) throw new HttpError(500, "Não foi possível atualizar o acesso beta.");
  if (!input.eligible) {
    const hash = betaParticipantHash(c.scope, participantId);
    const active = await db.select({ id: lumeVoiceActiveCalls.id }).from(lumeVoiceActiveCalls).where(and(
      eq(lumeVoiceActiveCalls.scope, c.scope),
      eq(lumeVoiceActiveCalls.participantHash, hash),
    ));
    await Promise.all(active.map((call) => runtime.end(call.id, "error")));
  }
  const [person] = await db.select({ name: lumeParticipants.name }).from(lumeParticipants).where(and(
    eq(lumeParticipants.scope, c.scope),
    eq(lumeParticipants.id, participantId),
  )).limit(1);
  res.json(V.SetLuaVoiceEligibilityResponse.parse({
    participantId,
    name: person?.name ?? "Participante",
    eligible: saved.eligible,
    consentAccepted: Boolean(saved.consentedAt),
    dailyLimitMinutes: luaVoicePersonLimitMinutes(saved, businessDate()),
  }));
});

/** Ten more minutes of call for one person, only today. The monthly limit of decision 012 still wins. */
router.post("/lua/voice/eligibility/:participantId/extra", async (req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, "admin", "operational");
  const participantId = V.AddLuaVoiceExtraMinutesParams.parse(req.params).participantId;
  const [person] = await db.select({ name: lumeParticipants.name, ownerId: lumeParticipants.ownerId }).from(lumeParticipants).where(and(
    eq(lumeParticipants.scope, c.scope),
    eq(lumeParticipants.id, participantId),
    isNotNull(lumeParticipants.ownerId),
  )).limit(1);
  if (!person?.ownerId) throw new HttpError(404, "Iluminado com conta não encontrado.");
  if (await aiPersonLevelOf(c.scope, person.ownerId) !== "normal") {
    throw new HttpError(409, "Esta pessoa já usou o limite de ligação do mês. A voz volta no dia 1º; o chat continua.");
  }
  const saved = await db.transaction(async (tx) => {
    const mine = and(eq(lumeVoiceEligibility.scope, c.scope), eq(lumeVoiceEligibility.participantId, participantId));
    // The lock makes two taps at the same time add up instead of overwriting each other.
    const [current] = await tx.select().from(lumeVoiceEligibility).where(mine).for("update").limit(1);
    if (!current?.eligible) throw new HttpError(409, "Libere a voz desta pessoa antes de dar mais tempo.");
    const day = businessDate();
    if (luaVoicePersonLimitMinutes(current, day) >= LUA_VOICE_MAX_DAILY_MINUTES) {
      throw new HttpError(409, `Esta pessoa já está no máximo de ${LUA_VOICE_MAX_DAILY_MINUTES} minutos por dia.`);
    }
    const [row] = await tx.update(lumeVoiceEligibility).set({
      extraDate: day,
      extraMinutes: (current.extraDate === day ? current.extraMinutes : 0) + LUA_VOICE_EXTRA_STEP_MINUTES,
      updatedBy: c.userId,
      updatedAt: new Date(),
    }).where(mine).returning();
    return row!;
  });
  res.json(V.AddLuaVoiceExtraMinutesResponse.parse({
    participantId,
    name: person.name,
    eligible: saved.eligible,
    consentAccepted: Boolean(saved.consentedAt),
    dailyLimitMinutes: luaVoicePersonLimitMinutes(saved, businessDate()),
  }));
});

router.post("/lua/voice/calls", async (req, res): Promise<void> => {
  const c = context(res);
  const participantId = requireParticipant(c);
  await requireBetaConsent(c);
  if (!featureReady()) throw new HttpError(503, "A ligação com a Lua está temporariamente indisponível.");
  const access = await participantEligible(c.scope, participantId);
  if (!access?.eligible || !access.consentedAt) throw new HttpError(403, "Confirme o consentimento e a elegibilidade para iniciar a ligação.");
  const apiKey = getLuaApiKey();
  if (!apiKey) throw new HttpError(503, "A ligação com a Lua está temporariamente indisponível.");
  if (await aiPersonLevelOf(c.scope, c.userId) !== "normal") throw new HttpError(429, "A ligação deste mês já foi toda usada e volta no dia 1º. No chat, a Lua continua com você.");
  let model: string;
  const chosenModel = await chosenAiModel("voz", { scope: c.scope, userId: c.userId });
  try { model = luaVoiceModel(process.env, chosenModel); } catch { throw new HttpError(503, "A ligação com a Lua está temporariamente indisponível."); }

  const day = businessDate();
  const participantHash = betaParticipantHash(c.scope, participantId);
  const oldActive = (await db.select().from(lumeVoiceActiveCalls).where(and(
    eq(lumeVoiceActiveCalls.scope, c.scope),
    eq(lumeVoiceActiveCalls.participantHash, participantHash),
  )).limit(1))[0];
  if (oldActive && oldActive.expiresAt <= new Date()) {
    if (runtime.getCall(oldActive.id)) await runtime.end(oldActive.id, "timeout");
    else await finalizeExpiredReservation(oldActive);
  }

  const now = new Date();
  const reservation = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`lua-voice-call:${c.scope}:${participantHash}`}))`);
    const [active] = await tx.select().from(lumeVoiceActiveCalls).where(and(
      eq(lumeVoiceActiveCalls.scope, c.scope),
      eq(lumeVoiceActiveCalls.participantHash, participantHash),
    )).for("update").limit(1);
    if (active) throw new HttpError(409, "Sua ligação anterior ainda está sendo encerrada.");
    const [usage] = await tx.select({
      total: sql<number>`coalesce(sum(${lumeVoiceCallMetrics.durationSeconds}), 0)`,
    }).from(lumeVoiceCallMetrics).where(and(
      eq(lumeVoiceCallMetrics.scope, c.scope),
      eq(lumeVoiceCallMetrics.participantHash, participantHash),
      eq(lumeVoiceCallMetrics.callDate, day),
    ));
    const remaining = Math.max(0, luaVoicePersonLimitMinutes(access, day) * 60 - Number(usage?.total ?? 0));
    const allowedSeconds = Math.min(LUA_VOICE_MAX_CALL_SECONDS, remaining);
    if (allowedSeconds < 1) throw new HttpError(429, "Você chegou ao limite de minutos de voz de hoje. A Lua continua disponível pelo chat.");
    const callId = randomUUID();
    const expiresAt = new Date(now.getTime() + allowedSeconds * 1000);
    await tx.insert(lumeVoiceActiveCalls).values({
      id: callId,
      scope: c.scope,
      participantHash,
      startedAt: now,
      expiresAt,
      alertTriggered: false,
    });
    return { callId, allowedSeconds, expiresAt };
  });

  try {
    const body = V.StartLuaVoiceCallBody.safeParse(req.body ?? {});
    const [person, floorItems, [commitment], personContext, todayContext, memories, episodes, lastCall, search] = await Promise.all([
      db.select({ pointB: lumeParticipants.pointB }).from(lumeParticipants).where(and(
        eq(lumeParticipants.scope, c.scope),
        eq(lumeParticipants.id, participantId),
      )).limit(1),
      db.select({ behavior: lumeFloorItems.behavior, pillar: lumeFloorItems.pillar }).from(lumeFloorItems).where(and(
        eq(lumeFloorItems.scope, c.scope),
        eq(lumeFloorItems.participantId, participantId),
        eq(lumeFloorItems.active, true),
      )).orderBy(lumeFloorItems.position).limit(3),
      db.select({ text: lumeFloorWeeklyCommitments.text }).from(lumeFloorWeeklyCommitments).where(and(
        eq(lumeFloorWeeklyCommitments.scope, c.scope),
        eq(lumeFloorWeeklyCommitments.participantId, participantId),
        eq(lumeFloorWeeklyCommitments.weekStart, weekStartInSaoPaulo(day)),
      )).orderBy(desc(lumeFloorWeeklyCommitments.version)).limit(1),
      loadLuaPersonContext(c).catch(() => null),
      loadLuaTodayContext(c).catch(() => null),
      loadLuaMemories(c).catch(() => []),
      loadLuaEpisodesContext(c).catch(() => null),
      lastLuaCall(c).catch(() => null),
      luaVoiceSearchState(c),
    ]);
    const instructions = voiceInstructions({
      floorItems,
      weeklyCommitment: commitment?.text ?? null,
      pointB: person[0]?.pointB ?? null,
      about: personContext?.about ?? null,
      firstName: personContext?.privateName ?? c.name,
      history: body.success ? body.data.history ?? [] : [],
      today: todayContext,
      memories,
      episodes,
      lastCall,
      search,
      now,
      currentDate: day,
      currentTime: new Intl.DateTimeFormat("pt-BR", {
        timeZone: "America/Sao_Paulo",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).format(now),
    });
    const sideband = await voiceConnectionFactory({
      apiKey,
      safetyIdentifier: participantHash,
      session: luaVoiceSessionConfig({ model, instructions, webSearch: search === "on" }),
    });
    const aiActor = { scope: c.scope, userId: c.userId };
    runtime.addCall({
      callId: reservation.callId,
      scope: c.scope,
      participantHash,
      startedAt: now,
      expiresAt: reservation.expiresAt,
      sideband,
      privateName: c.name,
      callbacks: {
        // Voice events arrive outside the HTTP request, so AI usage names the caller explicitly.
        classifyRisk: (transcript) => runWithAiActor(aiActor, () => classifyCareRisk(apiKey, transcript, "")),
        executeTool: async (name, args, toolCallId, message) => {
          if (name !== LUA_VOICE_SEARCH_NAME) return executeLuaToolForContext(c, name, args, toolCallId, message);
          await requireBetaConsent(c);
          return runWithAiActor(aiActor, () => searchForCall(c, apiKey, args));
        },
        onRisk: async () => {
          const incident = await createCareUrgentIncident(c, participantId, businessDate());
          const notified = Boolean(incident?.recipientCount);
          return { reply: notified ? careUrgentReply : careUrgentReplyWithoutTeam, notified };
        },
        summarize: async (turns) => {
          const result = await runWithAiActor(aiActor, () => summarizeLuaVoiceCall(apiKey, turns));
          // The call's summary goes into the Lua's notebook (never for care calls: those are not summarized).
          if (turns.some((turn) => turn.role === "user") && result.summary !== LUA_VOICE_GENERIC_SUMMARY) {
            await saveLuaMemory(c, { kind: "resumo", source: "voz", text: `${CALL_SUMMARY_PREFIX}${result.summary}` })
              .catch(() => logger.warn("Lua voice summary could not be kept in memory"));
          }
          return result;
        },
        // Feeds the beta panel: first spoken reply and finished actions, same table as the chat.
        onLatency: (metric, durationMs, traceId) => { void recordLuaLatency(c, metric, durationMs, traceId); },
        onUsage: (usage) => {
          void recordAiUsage({ purpose: "voz", provider: "openai", model, usage: usageFromOpenAI(usage), latencyMs: null, ok: true, actor: aiActor });
        },
        onHeard: (seconds) => {
          void recordAiUsage({
            purpose: "voz_escuta", provider: "openai", model: LUA_VOICE_TRANSCRIPTION_MODEL,
            usage: usageFromOpenAI({ type: "duration", seconds }), latencyMs: null, ok: true, actor: aiActor,
          });
        },
        hangup: async () => { sideband.close(); },
        persist: (callId, startedAt, alertTriggered) => persistVoiceCall({
          callId, scope: c.scope, participantHash, startedAt, alertTriggered,
        }),
      },
    });
    res.status(201).json(V.StartLuaVoiceCallResponse.parse({
      callId: reservation.callId,
      expiresAt: reservation.expiresAt,
      allowedSeconds: reservation.allowedSeconds,
    }));
  } catch (error) {
    await db.delete(lumeVoiceActiveCalls).where(and(
      eq(lumeVoiceActiveCalls.scope, c.scope),
      eq(lumeVoiceActiveCalls.id, reservation.callId),
    ));
    if (error instanceof VoiceProviderError) {
      logger.warn({ detail: error.detail, model, stack: safeStackFrames(error) }, "Lua voice call could not connect to the provider");
      throw new HttpError(503, `Não consegui conectar a ligação agora: ${voiceFailureReason(error.detail)}.`);
    }
    throw error;
  }
});

async function persistVoiceCall(input: {
  callId: string;
  scope: string;
  participantHash: string;
  startedAt: Date;
  alertTriggered: boolean;
}) {
  const endedAt = new Date();
  const durationSeconds = Math.max(0, Math.min(LUA_VOICE_MAX_CALL_SECONDS, Math.floor((endedAt.getTime() - input.startedAt.getTime()) / 1000)));
  await db.transaction(async (tx) => {
    const [active] = await tx.select().from(lumeVoiceActiveCalls).where(and(
      eq(lumeVoiceActiveCalls.scope, input.scope),
      eq(lumeVoiceActiveCalls.id, input.callId),
      eq(lumeVoiceActiveCalls.participantHash, input.participantHash),
    )).for("update").limit(1);
    if (!active) return;
    await tx.delete(lumeVoiceActiveCalls).where(eq(lumeVoiceActiveCalls.id, active.id));
    await tx.insert(lumeVoiceCallMetrics).values({
      id: input.callId,
      scope: input.scope,
      participantHash: input.participantHash,
      callDate: saoPauloDateFromInstant(input.startedAt),
      durationSeconds,
      alertTriggered: input.alertTriggered,
    }).onConflictDoNothing();
  });
  return durationSeconds;
}

router.post("/lua/voice/calls/:callId/socket-ticket", async (req, res): Promise<void> => {
  const c = context(res);
  const participantId = requireParticipant(c);
  await requireBetaConsent(c);
  const callId = V.CreateLuaVoiceSocketTicketParams.parse(req.params).callId;
  const participantHash = betaParticipantHash(c.scope, participantId);
  const ticket = luaVoiceSocketGateway.issueTicket(callId, c.scope, participantHash);
  if (!ticket) throw new HttpError(403, "Esta ligação não está disponível para sua conta.");
  res.status(201).json(V.CreateLuaVoiceSocketTicketResponse.parse({
    ticket: ticket.ticket,
    expiresAt: ticket.expiresAt,
  }));
});

router.post("/lua/voice/calls/:callId/end", async (req, res): Promise<void> => {
  const c = context(res);
  const participantId = requireParticipant(c);
  await requireBetaConsent(c);
  const callId = V.EndLuaVoiceCallParams.parse(req.params).callId;
  const hash = betaParticipantHash(c.scope, participantId);
  const active = runtime.getCall(callId);
  if (active && !runtime.isCallOwnedBy(callId, c.scope, hash)) {
    throw new HttpError(403, "Esta ligação não está disponível para sua conta.");
  }
  const metric = (await db.select({ id: lumeVoiceCallMetrics.id }).from(lumeVoiceCallMetrics).where(and(
    eq(lumeVoiceCallMetrics.scope, c.scope),
    eq(lumeVoiceCallMetrics.participantHash, hash),
    eq(lumeVoiceCallMetrics.id, callId),
  )).limit(1))[0];
  if (!active && !metric) throw new HttpError(403, "Esta ligação não está disponível para sua conta.");
  const result = active ? await runtime.end(callId, "participant") : runtime.getFinished(callId);
  const summary = result?.summary ?? null;
  const day = businessDate();
  const dailyRemaining = await remainingVoiceSeconds(c.scope, hash, luaVoicePersonLimitMinutes(await participantEligible(c.scope, participantId), day), day);
  res.json(V.EndLuaVoiceCallResponse.parse({
    summary,
    suggestOrganizeDay: Boolean(result?.suggestOrganizeDay),
    durationSeconds: result?.durationSeconds ?? 0,
    remainingSeconds: dailyRemaining,
    pendingProposal: result?.pendingProposal ?? null,
  }));
});

export default router;
