import { Router } from "express";
import { and, eq, gte, inArray, isNotNull, isNull, lte } from "drizzle-orm";
import {
  db,
  lumeCareIncidents,
  lumeConsents,
  lumeEnrollments,
  lumeFloorCheckins,
  lumeFloorDailyMessages,
  lumeFloorItems,
  lumeFloorProfiles,
  lumeFloorReturns,
  lumeFloorSuggestions,
  lumeParticipants,
  lumeBetaLuaUsage,
  lumeVoiceCallMetrics,
  lumeAiUsage,
  lumeLuaEpisodes,
  lumeLuaProactiveDeliveries,
  lumeLuaSettings,
} from "@workspace/db";
import * as V from "@workspace/api-zod";
import { businessDate } from "../lib/lume-catalog";
import { context, HttpError, requireRole } from "../lib/lume-context";
import { canChooseLuaVariant } from "../lib/lua-variants";
import {
  aggregateBetaDashboard,
  betaDateRanges,
  betaParticipantHash,
  LUME_BETA_START_DATE,
  type BetaInput,
  type BetaParticipantWindow,
} from "../lib/lume-beta-metrics";
import { currentBetaTermVersion } from "../lib/lume-consent";
import { aggregateExecution, executionRanges } from "../lib/lume-execution-metrics";
import {
  aggregateAiCosts, aiCostAlertUsd, aiPersonCapSummary, aiCostRange, AI_SWITCHABLE, aiModelOptions, aiModelSettings, economySettings, setAiModel,
  setEconomyMode,
} from "../lib/ai";

const router = Router();

router.get("/beta/dashboard", async (req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, "admin", "operational");
  const query = V.GetBetaDashboardQueryParams.parse(req.query);
  const period = query.period ?? "7d";
  const today = businessDate();
  const ranges = betaDateRanges(period, today);
  const windowsById = new Map<string, BetaParticipantWindow>();
  if (today >= LUME_BETA_START_DATE) {
    const rows = await db.select({
      participantId: lumeParticipants.id,
      profileStartedOn: lumeFloorProfiles.startedOn,
      enrollmentStart: lumeEnrollments.ecosystemStart,
      enrollmentEnd: lumeEnrollments.ecosystemEnd,
    }).from(lumeParticipants)
      .innerJoin(lumeFloorProfiles, and(
        eq(lumeFloorProfiles.scope, c.scope),
        eq(lumeFloorProfiles.participantId, lumeParticipants.id),
      ))
      .innerJoin(lumeFloorItems, and(
        eq(lumeFloorItems.scope, c.scope),
        eq(lumeFloorItems.participantId, lumeParticipants.id),
        eq(lumeFloorItems.active, true),
      ))
      .innerJoin(lumeEnrollments, and(
        eq(lumeEnrollments.scope, c.scope),
        eq(lumeEnrollments.participantId, lumeParticipants.id),
        eq(lumeEnrollments.productId, "jornada"),
        lte(lumeEnrollments.ecosystemStart, today),
        gte(lumeEnrollments.ecosystemEnd, LUME_BETA_START_DATE),
      ))
      .where(eq(lumeParticipants.scope, c.scope));
    for (const row of rows) {
      const existing = windowsById.get(row.participantId);
      if (existing) {
        if (!existing.enrollments.some((enrollment) =>
          enrollment.startDate === row.enrollmentStart && enrollment.endDate === row.enrollmentEnd)) {
          existing.enrollments.push({ startDate: row.enrollmentStart, endDate: row.enrollmentEnd });
        }
      } else {
        windowsById.set(row.participantId, {
          participantId: row.participantId,
          participantHash: betaParticipantHash(c.scope, row.participantId),
          floorStartedOn: row.profileStartedOn,
          enrollments: [{ startDate: row.enrollmentStart, endDate: row.enrollmentEnd }],
        });
      }
    }
  }

  const windows = [...windowsById.values()];
  const participantIds = windows.map((window) => window.participantId);
  const participantHashes = windows.map((window) => window.participantHash);
  const hasBetaDates = today >= LUME_BETA_START_DATE && participantIds.length > 0;
  const emptyInput: BetaInput = {
    windows,
    checkins: [],
    returns: [],
    messages: [],
    suggestions: [],
    careIncidents: [],
    luaUsage: [],
    voiceCalls: [],
  };
  if (!hasBetaDates) {
    res.json(V.GetBetaDashboardResponse.parse(aggregateBetaDashboard(emptyInput, period, today)));
    return;
  }

  const dateStart = ranges.previous?.startDate ?? ranges.current.startDate;
  const [checkinRows, returnRows, messageRows, suggestionRows, careRows, usageRows, voiceCallRows] = await Promise.all([
    db.select({
      participantId: lumeFloorCheckins.participantId,
      date: lumeFloorCheckins.checkinDate,
      completed: lumeFloorCheckins.completed,
      state: lumeFloorCheckins.state,
    }).from(lumeFloorCheckins).where(and(
      eq(lumeFloorCheckins.scope, c.scope),
      inArray(lumeFloorCheckins.participantId, participantIds),
      gte(lumeFloorCheckins.checkinDate, dateStart),
      lte(lumeFloorCheckins.checkinDate, today),
    )),
    db.select({
      participantId: lumeFloorReturns.participantId,
      date: lumeFloorCheckins.checkinDate,
      daysAway: lumeFloorReturns.daysAway,
    }).from(lumeFloorReturns).innerJoin(lumeFloorCheckins, and(
      eq(lumeFloorCheckins.scope, lumeFloorReturns.scope),
      eq(lumeFloorCheckins.id, lumeFloorReturns.checkinId),
    )).where(and(
      eq(lumeFloorReturns.scope, c.scope),
      inArray(lumeFloorReturns.participantId, participantIds),
      gte(lumeFloorCheckins.checkinDate, dateStart),
      lte(lumeFloorCheckins.checkinDate, today),
    )),
    db.select({
      participantId: lumeFloorDailyMessages.participantId,
      date: lumeFloorDailyMessages.messageDate,
      response: lumeFloorDailyMessages.response,
    }).from(lumeFloorDailyMessages).where(and(
      eq(lumeFloorDailyMessages.scope, c.scope),
      inArray(lumeFloorDailyMessages.participantId, participantIds),
      gte(lumeFloorDailyMessages.messageDate, dateStart),
      lte(lumeFloorDailyMessages.messageDate, today),
    )),
    db.select({
      participantId: lumeFloorSuggestions.participantId,
      date: lumeFloorSuggestions.evaluatedOn,
      action: lumeFloorSuggestions.action,
      status: lumeFloorSuggestions.status,
    }).from(lumeFloorSuggestions).where(and(
      eq(lumeFloorSuggestions.scope, c.scope),
      inArray(lumeFloorSuggestions.participantId, participantIds),
      gte(lumeFloorSuggestions.evaluatedOn, dateStart),
      lte(lumeFloorSuggestions.evaluatedOn, today),
    )),
    db.select({
      participantId: lumeCareIncidents.participantId,
      date: lumeCareIncidents.incidentDate,
      createdAt: lumeCareIncidents.createdAt,
      claimedAt: lumeCareIncidents.claimedAt,
    }).from(lumeCareIncidents).where(and(
      eq(lumeCareIncidents.scope, c.scope),
      eq(lumeCareIncidents.kind, "care_urgent"),
      inArray(lumeCareIncidents.participantId, participantIds),
      gte(lumeCareIncidents.incidentDate, dateStart),
      lte(lumeCareIncidents.incidentDate, today),
    )),
    db.select({
      participantHash: lumeBetaLuaUsage.participantHash,
      date: lumeBetaLuaUsage.eventDate,
      kind: lumeBetaLuaUsage.kind,
      proposalKind: lumeBetaLuaUsage.proposalKind,
      outcome: lumeBetaLuaUsage.outcome,
      metricName: lumeBetaLuaUsage.metricName,
      durationMs: lumeBetaLuaUsage.durationMs,
    }).from(lumeBetaLuaUsage).where(and(
      eq(lumeBetaLuaUsage.scope, c.scope),
      inArray(lumeBetaLuaUsage.participantHash, participantHashes),
      isNotNull(lumeBetaLuaUsage.participantHash),
      gte(lumeBetaLuaUsage.eventDate, dateStart),
      lte(lumeBetaLuaUsage.eventDate, today),
    )),
    db.select({
      participantHash: lumeVoiceCallMetrics.participantHash,
      date: lumeVoiceCallMetrics.callDate,
      durationSeconds: lumeVoiceCallMetrics.durationSeconds,
    }).from(lumeVoiceCallMetrics).where(and(
      eq(lumeVoiceCallMetrics.scope, c.scope),
      inArray(lumeVoiceCallMetrics.participantHash, participantHashes),
      gte(lumeVoiceCallMetrics.callDate, dateStart),
      lte(lumeVoiceCallMetrics.callDate, today),
    )),
  ]);
  const dashboard = aggregateBetaDashboard({
    windows,
    checkins: checkinRows,
    returns: returnRows,
    messages: messageRows,
    suggestions: suggestionRows,
    careIncidents: careRows,
    luaUsage: usageRows,
    voiceCalls: voiceCallRows,
  }, period, today);
  res.json(V.GetBetaDashboardResponse.parse(dashboard));
});

// Custo estimado da IA (decisão 005): só contadores, pessoa em hash, nunca conteúdo.
router.get("/beta/costs", async (req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, "admin", "operational");
  const { period = "7d" } = V.GetAiCostSummaryQueryParams.parse(req.query);
  const today = businessDate();
  const range = aiCostRange(period, today);
  const rows = await db.select({
    eventDate: lumeAiUsage.eventDate,
    purpose: lumeAiUsage.purpose,
    provider: lumeAiUsage.provider,
    model: lumeAiUsage.model,
    actorHash: lumeAiUsage.actorHash,
    ok: lumeAiUsage.ok,
    inputTokens: lumeAiUsage.inputTokens,
    cachedInputTokens: lumeAiUsage.cachedInputTokens,
    outputTokens: lumeAiUsage.outputTokens,
    audioInputTokens: lumeAiUsage.audioInputTokens,
    audioOutputTokens: lumeAiUsage.audioOutputTokens,
    audioSeconds: lumeAiUsage.audioSeconds,
    cacheWrite30mTokens: lumeAiUsage.cacheWrite30mTokens,
    cacheWrite12hTokens: lumeAiUsage.cacheWrite12hTokens,
    toolCalls: lumeAiUsage.toolCalls,
    messageId: lumeAiUsage.messageId,
    conversationHash: lumeAiUsage.conversationHash,
    promptParts: lumeAiUsage.promptParts,
    latencyMs: lumeAiUsage.latencyMs,
  }).from(lumeAiUsage).where(and(
    eq(lumeAiUsage.scope, c.scope),
    gte(lumeAiUsage.eventDate, range.startDate),
    lte(lumeAiUsage.eventDate, range.endDate),
  ));
  const iluminados = await db.select({ userId: lumeParticipants.ownerId }).from(lumeParticipants)
    .where(and(eq(lumeParticipants.scope, c.scope), isNotNull(lumeParticipants.ownerId)));
  const personCap = await aiPersonCapSummary(c.scope, iluminados.map((row) => row.userId!));
  res.json(V.GetAiCostSummaryResponse.parse({ ...aggregateAiCosts(rows, period, today, aiCostAlertUsd()), personCap }));
});

// Modelo de cada uso da Lua (decisão 010): a equipe vê, só a conta dona da Central troca.
router.get("/beta/ai-models", async (_req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, "admin", "operational");
  res.json(V.GetAiModelsResponse.parse(await aiModelSettings(c.scope, c.userId, canChooseLuaVariant(c))));
});

router.put("/beta/ai-models", async (req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, "admin", "operational");
  if (!canChooseLuaVariant(c)) throw new HttpError(403, "Só a conta dona da Central troca o modelo da Lua.");
  const { purpose, audience, model } = V.SetAiModelBody.parse(req.body);
  const use = AI_SWITCHABLE.find((item) => item.purpose === purpose)!;
  if (audience === "eu" && !use.testable) throw new HttpError(400, "Este uso vai para os Iluminados, então não dá para testar só na sua conta.");
  if (model !== null && !aiModelOptions(purpose).some((option) => option.model === model)) {
    throw new HttpError(400, "Esse modelo não serve para este uso.");
  }
  await setAiModel({ scope: c.scope, userId: c.userId, purpose, audience, model });
  res.json(V.SetAiModelResponse.parse(await aiModelSettings(c.scope, c.userId, true)));
});

// Economia da conversa (decisão 011): a equipe vê, só a conta dona da Central liga e desliga.
router.get("/beta/ai-economy", async (_req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, "admin", "operational");
  res.json(V.GetAiEconomyResponse.parse(await economySettings(c.scope, canChooseLuaVariant(c))));
});

router.put("/beta/ai-economy", async (req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, "admin", "operational");
  if (!canChooseLuaVariant(c)) throw new HttpError(403, "Só a conta dona da Central muda a economia da Lua.");
  const { mode } = V.SetAiEconomyBody.parse(req.body);
  await setEconomyMode(c.scope, c.userId, mode);
  res.json(V.SetAiEconomyResponse.parse(await economySettings(c.scope, true)));
});

// Da intenção à ação (decisão 009). O texto da intenção, do passo e do resultado nem é lido do banco.
router.get("/beta/execution", async (req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, "admin", "operational");
  const { period = "7d", who = "grupo" } = V.GetExecutionSummaryQueryParams.parse(req.query);
  const today = businessDate();
  const ranges = executionRanges(period, who, today);
  // The group is who accepted the current term as an Iluminado; the team's own accounts never count.
  let userIds = [c.userId];
  if (who === "grupo") {
    const [accepted, off] = await Promise.all([
      db.select({ userId: lumeConsents.userId }).from(lumeConsents).where(and(
        eq(lumeConsents.scope, c.scope),
        eq(lumeConsents.termVersion, currentBetaTermVersion()),
        isNotNull(lumeConsents.participantId),
        isNull(lumeConsents.revokedAt),
      )),
      db.select({ userId: lumeLuaSettings.userId }).from(lumeLuaSettings).where(and(
        eq(lumeLuaSettings.scope, c.scope), eq(lumeLuaSettings.episodesEnabled, false),
      )),
    ]);
    const turnedOff = new Set(off.map((row) => row.userId));
    userIds = accepted.map((row) => row.userId).filter((userId) => !turnedOff.has(userId));
  }
  // Midnight UTC is 21h of the day before in São Paulo: nothing is missed, and the aggregation cuts at the exact day.
  const since = new Date(Date.parse(`${(ranges.previous ?? ranges.current).startDate}T00:00:00Z`));
  const empty = !userIds.length || ranges.current.days === 0;
  const [episodes, approaches] = empty ? [[], []] : await Promise.all([
    db.select({
      ownerId: lumeLuaEpisodes.ownerId,
      state: lumeLuaEpisodes.state,
      confirmedBy: lumeLuaEpisodes.confirmedBy,
      strategyNumber: lumeLuaEpisodes.strategyNumber,
      startedAt: lumeLuaEpisodes.startedAt,
      finishedAt: lumeLuaEpisodes.finishedAt,
      createdAt: lumeLuaEpisodes.createdAt,
    }).from(lumeLuaEpisodes).where(and(
      eq(lumeLuaEpisodes.scope, c.scope),
      inArray(lumeLuaEpisodes.ownerId, userIds),
      gte(lumeLuaEpisodes.createdAt, since),
    )),
    db.select({
      userId: lumeLuaProactiveDeliveries.userId,
      kind: lumeLuaProactiveDeliveries.kind,
      answer: lumeLuaProactiveDeliveries.answer,
      deliveredAt: lumeLuaProactiveDeliveries.deliveredAt,
    }).from(lumeLuaProactiveDeliveries).where(and(
      eq(lumeLuaProactiveDeliveries.scope, c.scope),
      inArray(lumeLuaProactiveDeliveries.userId, userIds),
      eq(lumeLuaProactiveDeliveries.status, "entregue"),
      gte(lumeLuaProactiveDeliveries.deliveredAt, since),
    )),
  ]);
  res.json(V.GetExecutionSummaryResponse.parse(aggregateExecution({
    episodes,
    approaches: approaches.flatMap((row) => row.deliveredAt ? [{ ...row, deliveredAt: row.deliveredAt }] : []),
  }, period, who, today)));
});

export default router;
