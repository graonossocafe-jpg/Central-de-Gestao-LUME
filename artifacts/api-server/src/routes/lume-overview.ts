import { Router } from "express";
import { and, eq, sql } from "drizzle-orm";
import { db, lumeSettings as settings, lumeGameEntries as entries, lumeWelcomeProfiles as welcomeProfiles, lumeEnrollments, lumeParticipants } from "@workspace/db";
import * as V from "@workspace/api-zod";
import { context, requireRole, HttpError } from "../lib/lume-context";
import { personDtos, listTasksFor, listMeetingsFor, listActivityFor, audit } from "../lib/lume-data";
import { dependencies, businessDate } from "../lib/lume-catalog";
import { WELCOME_TEST_DEFAULTS } from "../lib/lume-welcome-config";
import { gameEntryIsInPeriod, normalizeGameText, publicGameParticipants } from "../lib/lume-game-reconciliation";
import { buildGameRounds, gameRoundKeyForDate } from "../lib/lume-game-rounds";
import { DEFAULT_BETA_END_DATE } from "../lib/lume-consent";
const router = Router();
router.get("/me", async (_req, res): Promise<void> => {
  const c = context(res);
  const [welcome] = c.role === "participant" ? await db.select({ preferredName: welcomeProfiles.preferredName })
    .from(welcomeProfiles).where(and(eq(welcomeProfiles.scope, c.scope), eq(welcomeProfiles.userId, c.userId))).limit(1) : [];
  const displayName = welcome
    ? welcome.preferredName.trim() || c.name.trim().split(/\s+/)[0] || c.name
    : c.name;
  res.json(V.GetMeResponse.parse({
    id: c.userId, name: displayName, role: c.role, demo: c.demo, participantId: c.participantId,
    workspaceRole: c.workspaceRole ?? null,
    trialStartedAt: c.trialStartedAt ?? null,
    trialExpiresAt: c.trialExpiresAt ?? null,
    trialExpired: c.trialExpired ?? false,
  }));
});
router.get("/dashboard", async (_req, res) => {
  const c = context(res);
  const [ps, tasks, meetings, activity] = await Promise.all([personDtos(c), listTasksFor(c), listMeetingsFor(c), listActivityFor(c)]);
  const today = businessDate();
  const weekStart = new Date(`${today}T03:00:00Z`);
  const weekday = weekStart.getUTCDay() || 7;
  weekStart.setUTCDate(weekStart.getUTCDate() - weekday + 1);
  const weekEnd = new Date(weekStart); weekEnd.setUTCDate(weekEnd.getUTCDate() + 7);
  const ms = meetings.filter((m) => new Date(m.startsAt) >= weekStart && new Date(m.startsAt) < weekEnd);
  const open = tasks.filter((t) => !t.completed);
  const attention = ps.filter((p) => p.needsAttention || p.status === "pending" || (!p.lastContact && p.status === "active"));
  res.json(V.GetDashboardResponse.parse({
    updatedAt: new Date().toISOString(), activeParticipants: ps.filter((p) => p.status === "active").length,
    pendingApprovals: ps.filter((p) => p.status === "pending").length,
    meetingsThisWeek: ms.length, completedMeetings: ms.filter((m) => m.status === "completed").length,
     openTasks: open.length, overdueTasks: open.filter((t) => {
       const agendaDate = t.agendaConfigured ? t.agendaDate : t.plannedDate ?? t.dueDate;
       return agendaDate !== null && agendaDate !== undefined && agendaDate < today;
     }).length,
    needsContact: ps.filter((p) => p.status === "active" && !p.lastContact).length,
    productCounts: [{ id: "jornada", name: "Jornada de Ascensão" }, { id: "circulo", name: "Círculo dos Iluminados" }, { id: "black", name: "LUME Black" }].map((p) => ({ ...p, count: ps.filter((person) => person.status === "active" && person.confirmedProductId === p.id).length })),
    priorities: open.sort((a, b) => ({ high: 0, medium: 1, low: 2 }[a.priority as "high" | "medium" | "low"] - { high: 0, medium: 1, low: 2 }[b.priority as "high" | "medium" | "low"])).slice(0, 6),
    upcomingMeetings: meetings.filter((m) => ["scheduled", "rescheduled"].includes(m.status) && m.startsAt.slice(0, 10) >= today).slice(0, 5),
     attention: attention.slice(0, 5), activity: activity.slice(0, 8), dose: null,
  }));
});
router.get("/activity", async (_req, res) => {
  res.json(V.ListActivityResponse.parse(await listActivityFor(context(res))));
});
async function settingsDto(scope: string) {
  const [row] = await db.select().from(settings).where(eq(settings.scope, scope));
  if (!row) throw new HttpError(500, "Configuração indisponível.");
  return {
    ...row,
    bigFiveUrl: row.bigFiveUrl || WELCOME_TEST_DEFAULTS.bigFive.url,
    bigFiveInstructions: row.bigFiveInstructions || row.externalTestInstructions || WELCOME_TEST_DEFAULTS.bigFive.instructions,
    predominanceUrl: row.predominanceUrl || WELCOME_TEST_DEFAULTS.predominance.url,
    predominanceInstructions: row.predominanceInstructions || row.externalTestInstructions || WELCOME_TEST_DEFAULTS.predominance.instructions,
    bigFiveExampleImageUrl: row.bigFiveExampleImageUrl,
    predominanceExampleImageUrl: row.predominanceExampleImageUrl,
    betaContactEmail: row.betaContactEmail.trim(),
    betaDataController: row.betaDataController.trim(),
    betaEndDate: row.betaEndDate.trim() || DEFAULT_BETA_END_DATE,
    timezone: "America/Sao_Paulo", googleCalendarStatus: "per-mentor", luaStatus: "pending", dependencies,
  };
}
router.get("/settings", async (_req, res) => {
  const c = context(res); requireRole(c, "admin");
  res.json(V.GetSettingsResponse.parse(await settingsDto(c.scope)));
});
router.patch("/settings", async (req, res) => {
  const c = context(res); requireRole(c, "admin");
  const { version, ...raw } = V.UpdateSettingsBody.parse(req.body);
  const data = {
    ...raw,
    ...(raw.betaContactEmail !== undefined ? { betaContactEmail: raw.betaContactEmail.trim() } : {}),
    ...(raw.betaDataController !== undefined ? { betaDataController: raw.betaDataController.trim() } : {}),
    ...(raw.betaEndDate !== undefined ? { betaEndDate: raw.betaEndDate.trim() || DEFAULT_BETA_END_DATE } : {}),
  };
  for (const field of ["bigFiveUrl", "predominanceUrl", "bigFiveExampleImageUrl", "predominanceExampleImageUrl", "communityUrl", "hotmartVideoUrl"] as const) {
    const value = data[field];
    if (value) {
      try { const u = new URL(value); if (u.protocol !== "https:") throw new Error(); } catch { throw new HttpError(400, "Use um link HTTPS válido ou deixe o campo vazio."); }
    }
  }
  await db.transaction(async (tx) => {
    const [before] = await tx.select().from(settings).where(eq(settings.scope, c.scope));
    const [row] = await tx.update(settings).set({ ...data, version: sql`${settings.version} + 1` }).where(and(eq(settings.scope, c.scope), eq(settings.version, version))).returning();
    if (!row) throw new HttpError(409, "A configuração mudou. Recarregue antes de salvar.");
    await audit(tx, c, { title: "Configurações atualizadas", kind: "settings", previous: before });
  });
  res.json(V.UpdateSettingsResponse.parse(await settingsDto(c.scope)));
});
router.get("/game", async (req, res) => {
  const c = context(res); const { period, reference: requestedReference } = V.GetGameQueryParams.parse(req.query);
  requireRole(c, "admin", "mentor", "participant", "operational");
  const day = businessDate();
  const [people, enrollments] = await Promise.all([
    db.select({ id: lumeParticipants.id, name: lumeParticipants.name, productId: lumeParticipants.productId })
      .from(lumeParticipants).where(eq(lumeParticipants.scope, c.scope)),
    db.select({
      participantId: lumeEnrollments.participantId,
      productId: lumeEnrollments.productId,
      ecosystemStart: lumeEnrollments.ecosystemStart,
      ecosystemEnd: lumeEnrollments.ecosystemEnd,
      createdAt: lumeEnrollments.createdAt,
    }).from(lumeEnrollments).where(eq(lumeEnrollments.scope, c.scope)),
  ]);
  const eligible = publicGameParticipants(people, enrollments, day);
  if (c.role === "participant" && !eligible.some((p) => p.id === c.participantId)) {
    throw new HttpError(403, "O Game será liberado após a confirmação e vigência do seu pacote.");
  }
  const currentMonth = day.slice(0, 7);
  const currentYear = day.slice(0, 4);
  const raw = await db.select().from(entries)
    .where(and(eq(entries.scope, c.scope), eq(entries.status, "validated")));
  const availableRounds = buildGameRounds(raw);
  const reference = period === "monthly"
    ? requestedReference ?? currentMonth
    : period === "yearly"
      ? requestedReference ?? currentYear
      : period === "round"
        ? requestedReference ?? availableRounds[0]?.key ?? gameRoundKeyForDate(day) ?? "2026-12-04__2027-01-04"
        : "Todo o histórico";
  if ((period === "monthly" && !/^\d{4}-(0[1-9]|1[0-2])$/.test(reference)) ||
      (period === "yearly" && !/^\d{4}$/.test(reference))) {
    throw new HttpError(400, "A referência do ranking não corresponde ao período selecionado.");
  }
  if (period === "round" && requestedReference && !availableRounds.some((round) => round.key === requestedReference)) {
    throw new HttpError(400, "A rodada selecionada não está disponível neste placar.");
  }
  const profileById = new Map(people.map((person) => [person.id, person]));
  const filtered = raw.filter((entry) => gameEntryIsInPeriod(entry, period, reference));
  const totals = new Map<string, { points: number; name: string; productId: string | null }>();
  for (const entry of filtered) {
    const person = entry.participantId ? profileById.get(entry.participantId) : undefined;
    const displayName = entry.leaderboardName?.trim() || person?.name || "";
    if (!displayName) continue;
    const key = entry.participantId
      ? `person:${entry.participantId}`
      : `legacy:${normalizeGameText(displayName)}`;
    const total = totals.get(key) ?? {
      points: 0,
      name: displayName,
      productId: person?.productId ?? null,
    };
    total.points += entry.points;
    if (entry.leaderboardName?.trim()) total.name = entry.leaderboardName.trim();
    totals.set(key, total);
  }
  const ordered = [...totals.entries()]
    .filter(([, row]) => row.points > 0)
    .sort((a, b) => b[1].points - a[1].points || a[1].name.localeCompare(b[1].name, "pt-BR"));
  let lastPoints: number | null = null;
  let lastPosition = 0;
  const ranking = ordered.map(([identity, row], index) => {
    if (row.points !== lastPoints) {
      lastPoints = row.points;
      lastPosition = index + 1;
    }
    return { participantId: identity, name: row.name, productId: row.productId, points: row.points, position: lastPosition };
  });
  const availableMonths = [...new Set([
    currentMonth,
    ...raw.flatMap((entry) => entry.effectiveDate ? [entry.effectiveDate.slice(0, 7)] : []),
  ])].sort((a, b) => b.localeCompare(a));
  const availableYears = [...new Set([
    currentYear,
    ...raw.flatMap((entry) => [
      ...(entry.effectiveDate ? [entry.effectiveDate.slice(0, 4)] : []),
      ...(entry.entryType === "opening_balance" ? [String(entry.openingYear ?? 2026)] : []),
    ]),
  ])].sort((a, b) => b.localeCompare(a));
  const responseReference = period === "perpetual" ? "Todo o histórico" : reference;
  const selectedRound = period === "round" ? availableRounds.find((round) => round.key === reference) : undefined;
  const migrationStatus = selectedRound?.status === "partial"
    ? "Apuração parcial: somente lançamentos validados entram nesta rodada; pendências de conferência não pontuam."
    : raw.length
      ? "O placar inclui os lançamentos oficiais agregados e as atividades validadas pela Gestão."
      : "Aguardando lançamentos oficiais e conciliação. Nenhum ponto foi estimado.";
  res.json(V.GetGameResponse.parse({
    period, reference: responseReference, availableMonths, availableYears, availableRounds, ranking,
    migrationStatus,
    rules: [],
  }));
});
export default router;
