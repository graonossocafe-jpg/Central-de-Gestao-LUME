import { Router } from "express";
import { and, eq, sql, inArray } from "drizzle-orm";
import { db, lumeSettings as settings, lumeGameEntries as entries, lumeWelcomeProfiles as welcomeProfiles } from "@workspace/db";
import * as V from "@workspace/api-zod";
import { context, requireRole, HttpError } from "../lib/lume-context";
import { personDtos, listTasksFor, listMeetingsFor, listActivityFor, audit } from "../lib/lume-data";
import { dependencies, businessDate } from "../lib/lume-catalog";
import { WELCOME_TEST_DEFAULTS } from "../lib/lume-welcome-config";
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
  const open = tasks.filter((t) => t.status !== "done" && t.status !== "not_done");
  const attention = ps.filter((p) => p.needsAttention || p.status === "pending" || (!p.lastContact && p.status === "active"));
  res.json(V.GetDashboardResponse.parse({
    updatedAt: new Date().toISOString(), activeParticipants: ps.filter((p) => p.status === "active").length,
    pendingApprovals: ps.filter((p) => p.status === "pending").length,
    meetingsThisWeek: ms.length, completedMeetings: ms.filter((m) => m.status === "completed").length,
    openTasks: open.length, overdueTasks: open.filter((t) => t.dueDate && t.dueDate < today).length,
    needsContact: ps.filter((p) => p.status === "active" && !p.lastContact).length,
    productCounts: [{ id: "jornada", name: "Jornada de Ascensão" }, { id: "circulo", name: "Círculo dos Iluminados" }, { id: "black", name: "LUME Black" }].map((p) => ({ ...p, count: ps.filter((person) => person.status === "active" && person.confirmedProductId === p.id).length })),
    priorities: open.sort((a, b) => ({ high: 0, medium: 1, low: 2 }[a.priority as "high" | "medium" | "low"] - { high: 0, medium: 1, low: 2 }[b.priority as "high" | "medium" | "low"])).slice(0, 6),
    upcomingMeetings: meetings.filter((m) => ["scheduled", "rescheduled"].includes(m.status) && m.startsAt.slice(0, 10) >= today).slice(0, 5),
    attention: attention.slice(0, 5), activity: activity.slice(0, 6), dose: null,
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
    timezone: "America/Sao_Paulo", googleCalendarStatus: "per-mentor", luaStatus: "pending", dependencies,
  };
}
router.get("/settings", async (_req, res) => {
  const c = context(res); requireRole(c, "admin");
  res.json(V.GetSettingsResponse.parse(await settingsDto(c.scope)));
});
router.patch("/settings", async (req, res) => {
  const c = context(res); requireRole(c, "admin");
  const { version, ...data } = V.UpdateSettingsBody.parse(req.body);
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
  const c = context(res); const { period } = V.GetGameQueryParams.parse(req.query);
  const people = await personDtos(c);
  if (c.role === "participant" && !people.some((p) => p.status === "active")) throw new HttpError(403, "O Game será liberado após a confirmação e vigência do seu pacote.");
  requireRole(c, "admin", "mentor", "participant", "operational");
  const eligible = people.filter((p) => p.status === "active");
  const ids = eligible.map((p) => p.id);
  const raw = ids.length ? await db.select().from(entries).where(and(eq(entries.scope, c.scope), eq(entries.status, "validated"), inArray(entries.participantId, ids))) : [];
  const day = businessDate();
  const filtered = raw.filter((e) => period === "perpetual" || (e.effectiveDate && (period === "yearly" ? e.effectiveDate.slice(0, 4) === day.slice(0, 4) : e.effectiveDate.slice(0, 7) === day.slice(0, 7))));
  const totals = new Map<string, number>();
  for (const e of filtered) totals.set(e.participantId, (totals.get(e.participantId) ?? 0) + e.points);
  const ranking = [...totals].sort((a, b) => b[1] - a[1]).map(([participantId, points], index, all) => {
    const person = eligible.find((p) => p.id === participantId)!;
    return { participantId, points, name: person.name, productId: person.confirmedProductId ?? person.productId, position: all.findIndex((r) => r[1] === points) + 1 };
  });
  res.json(V.GetGameResponse.parse({
    period, reference: period === "perpetual" ? "Todo o histórico validado" : period === "yearly" ? day.slice(0, 4) : day.slice(0, 7), ranking, migrationStatus: "Aguardando dados atuais e importação revisável. Não há pontos oficiais importados.",
    rules: [
      { id: "morning", title: "Ritual da manhã", points: 100, description: "Pelo menos 30 minutos sem telas, conforme instruções LUME.", status: "reference" },
      { id: "night", title: "Ritual da noite", points: 100, description: "Sem telas após 22h, conforme regra cadastrada.", status: "reference" },
      { id: "sport", title: "Treino ou esporte", points: 100, description: "Prática conforme critério da edição; limites pendentes.", status: "pending" },
      { id: "reading", title: "Leitura", points: 100, description: "Cinco minutos ou três páginas; limites pendentes.", status: "pending" },
      { id: "challenge", title: "Desafio extra", points: 100, description: "Desafio oficial identificado; configuração pendente.", status: "pending" },
      { id: "feedback", title: "Feedback da mentoria", points: 150, description: "Não confundir com avaliação institucional da LUME.", status: "pending" },
    ],
  }));
});
export default router;
