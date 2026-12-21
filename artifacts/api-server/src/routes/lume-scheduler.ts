import { randomUUID } from "node:crypto";
import { Router } from "express";
import { and, desc, eq, gte, lte } from "drizzle-orm";
import { db, lumeLuaProactiveDeliveries, lumeSchedulerRuns } from "@workspace/db";
import * as V from "@workspace/api-zod";
import { context, HttpError, requireRole } from "../lib/lume-context";
import {
  agendar,
  cancelar,
  expectedHeartbeatSlots,
  ON_TIME_LIMIT_MS,
  PROOF_END,
  PROOF_START,
  schedulerConfigured,
  summarizeSchedulerRuns,
} from "../lib/scheduler";
import { HEARTBEAT_SCOPE } from "../lib/scheduler/functions";

const router = Router();
const HOUR = 60 * 60 * 1000;

export function schedulerHealthWindow(period: "proof" | "24h" | "7d", now: Date) {
  if (period === "24h") return { from: new Date(now.getTime() - 24 * HOUR), to: now };
  if (period === "7d") return { from: new Date(now.getTime() - 7 * 24 * HOUR), to: now };
  const from = new Date(`${PROOF_START}T00:00:00-03:00`);
  const end = new Date(`${PROOF_END}T23:59:59-03:00`);
  return { from, to: now < end ? now : end };
}

router.get("/scheduler/health", async (req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, "admin", "operational");
  const { period = "proof" } = V.GetSchedulerHealthQueryParams.parse(req.query);
  const now = new Date();
  const window = schedulerHealthWindow(period, now);
  // Um horário só conta como "faltando" depois do prazo de 5 min.
  const countedUntil = new Date(Math.min(window.to.getTime(), now.getTime() - ON_TIME_LIMIT_MS));
  const started = window.from <= countedUntil;
  const monthStart = new Date(`${new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit" }).format(now)}-01T00:00:00-03:00`);

  const [runs, lastHeartbeat, monthRuns, tests] = await Promise.all([
    started ? db.select({
      kind: lumeSchedulerRuns.kind,
      runKey: lumeSchedulerRuns.runKey,
      scheduledFor: lumeSchedulerRuns.scheduledFor,
      delayMs: lumeSchedulerRuns.delayMs,
      executions: lumeSchedulerRuns.executions,
      attempt: lumeSchedulerRuns.attempt,
      outcome: lumeSchedulerRuns.outcome,
    }).from(lumeSchedulerRuns).where(and(
      eq(lumeSchedulerRuns.scope, HEARTBEAT_SCOPE),
      gte(lumeSchedulerRuns.scheduledFor, window.from),
      lte(lumeSchedulerRuns.scheduledFor, countedUntil),
    )) : Promise.resolve([]),
    db.select({ at: lumeSchedulerRuns.lastExecutedAt }).from(lumeSchedulerRuns)
      .where(and(eq(lumeSchedulerRuns.scope, HEARTBEAT_SCOPE), eq(lumeSchedulerRuns.kind, "batimento")))
      .orderBy(desc(lumeSchedulerRuns.lastExecutedAt)).limit(1),
    db.select({ executions: lumeSchedulerRuns.executions }).from(lumeSchedulerRuns)
      .where(and(eq(lumeSchedulerRuns.scope, HEARTBEAT_SCOPE), gte(lumeSchedulerRuns.firstExecutedAt, monthStart))),
    db.select().from(lumeLuaProactiveDeliveries).where(and(
      eq(lumeLuaProactiveDeliveries.scope, c.scope),
      eq(lumeLuaProactiveDeliveries.kind, "teste"),
      eq(lumeLuaProactiveDeliveries.userId, c.userId),
    )).orderBy(desc(lumeLuaProactiveDeliveries.createdAt)).limit(8),
  ]);
  const expected = started ? expectedHeartbeatSlots(window.from, countedUntil).length : 0;
  const summary = summarizeSchedulerRuns(runs, expected);
  const config = schedulerConfigured();
  res.json(V.GetSchedulerHealthResponse.parse({
    period,
    from: window.from.toISOString(),
    to: window.to.toISOString(),
    proofStart: PROOF_START,
    proofEnd: PROOF_END,
    configured: config.enabled,
    disabledReason: config.disabledReason,
    eventKeyPresent: config.eventKey,
    signingKeyPresent: config.signingKey,
    lastHeartbeatAt: lastHeartbeat[0]?.at.toISOString() ?? null,
    executionsThisMonth: monthRuns.reduce((total, row) => total + row.executions, 0),
    ...summary,
    tests: tests.map((row) => ({
      targetId: row.targetId,
      scheduledFor: row.scheduledFor.toISOString(),
      status: row.status,
      deliveredAt: row.deliveredAt?.toISOString() ?? null,
      delayMs: row.deliveredAt ? Math.max(0, row.deliveredAt.getTime() - row.scheduledFor.getTime()) : null,
    })),
  }));
});

/** Check-in de teste para a própria conta da equipe: prova o "acordar no minuto certo". */
router.post("/scheduler/tests", async (req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, "admin", "operational");
  if (c.demo) throw new HttpError(403, "A demonstração não agenda testes.");
  const { minutes } = V.StartSchedulerTestBody.parse(req.body);
  const when = new Date(Math.ceil((Date.now() + minutes * 60 * 1000) / 60_000) * 60_000);
  const targetId = `teste-${randomUUID()}`;
  const result = await agendar({ scope: c.scope, kind: "teste", userId: c.userId, targetId, when });
  if (!result.scheduled) {
    const reason = schedulerConfigured().disabledReason;
    throw new HttpError(503, result.reason !== "nao_configurado"
      ? "Este teste já estava agendado."
      : reason === "ambiente_de_trabalho"
        ? "O agendador funciona só na versão publicada da Central."
        : "O agendador ainda não está configurado. Confira as chaves do Inngest nos Secrets.");
  }
  res.status(201).json(V.StartSchedulerTestResponse.parse({ targetId, scheduledFor: when.toISOString() }));
});

router.post("/scheduler/tests/:targetId/cancel", async (req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, "admin", "operational");
  const targetId = String(req.params.targetId);
  if (!/^teste-[0-9a-f-]{36}$/.test(targetId)) throw new HttpError(400, "Teste inválido.");
  const [owned] = await db.select({ id: lumeLuaProactiveDeliveries.id }).from(lumeLuaProactiveDeliveries).where(and(
    eq(lumeLuaProactiveDeliveries.scope, c.scope),
    eq(lumeLuaProactiveDeliveries.targetId, targetId),
    eq(lumeLuaProactiveDeliveries.userId, c.userId),
  ));
  if (!owned) throw new HttpError(404, "Teste não encontrado.");
  const keys = await cancelar(c.scope, targetId);
  res.json({ cancelled: keys.length });
});

export default router;
