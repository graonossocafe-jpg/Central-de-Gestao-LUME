import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type { AddressInfo } from "node:net";
import express from "express";
import { and, eq, like } from "drizzle-orm";
import { db, lumeLuaProactiveDeliveries, lumeSchedulerRuns, pool } from "@workspace/db";
import { ZodError } from "zod";
import { HttpError, type Context } from "../lib/lume-context";
import {
  agendar,
  cancelar,
  deliveryKey,
  expectedHeartbeatSlots,
  heartbeatEveryMinutes,
  heartbeatKey,
  heartbeatSlot,
  HEARTBEAT_CRON,
  inngest,
  isHeartbeatSlot,
  runDelivery,
  schedulerConfigured,
  summarizeSchedulerRuns,
  type SchedulerRunRow,
} from "../lib/scheduler";
import { HEARTBEAT_SCOPE, runHeartbeat } from "../lib/scheduler/functions";
import schedulerRoutes, { schedulerHealthWindow } from "../routes/lume-scheduler";

const scope = `test-scheduler:${randomUUID()}`;
const actors: Record<string, Context> = {
  admin: { scope, userId: `admin:${randomUUID()}`, name: "Admin fictício", role: "admin", demo: false, participantId: null, assignedIds: [] },
  participant: { scope, userId: `participant:${randomUUID()}`, name: "Iluminado fictício", role: "participant", demo: false, participantId: randomUUID(), assignedIds: [] },
};
const sent: Array<Record<string, unknown>> = [];
const realSend = inngest.send.bind(inngest);
let server: ReturnType<ReturnType<typeof express>["listen"]>;
let base = "";
// Heartbeat slots used here sit far in the past so they never mix with real rows.
const heartbeatTestDay = "2020-03-10";

before(async () => {
  (inngest as unknown as { send: (payload: unknown) => Promise<unknown> }).send = async (payload) => {
    for (const item of Array.isArray(payload) ? payload : [payload]) sent.push(item as Record<string, unknown>);
    return { ids: [] };
  };
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { res.locals.lume = actors[req.get("x-test-actor") ?? "participant"]; next(); });
  app.use(schedulerRoutes);
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = error instanceof HttpError ? error.status : error instanceof ZodError ? 400 : 500;
    res.status(status).json({ error: error instanceof Error ? error.message : "unknown" });
  });
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  (inngest as unknown as { send: typeof realSend }).send = realSend;
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  await db.delete(lumeLuaProactiveDeliveries).where(eq(lumeLuaProactiveDeliveries.scope, scope));
  await db.delete(lumeSchedulerRuns).where(eq(lumeSchedulerRuns.scope, scope));
  await db.delete(lumeSchedulerRuns).where(and(
    eq(lumeSchedulerRuns.scope, HEARTBEAT_SCOPE),
    like(lumeSchedulerRuns.runKey, `batimento:${heartbeatTestDay}%`),
  ));
  await pool.end();
});

const withSchedulerEnv = async (fn: () => Promise<void>) => {
  const previous = { dev: process.env.INNGEST_DEV, event: process.env.INNGEST_EVENT_KEY, signing: process.env.INNGEST_SIGNING_KEY, devDomain: process.env.REPLIT_DEV_DOMAIN };
  process.env.INNGEST_EVENT_KEY = "test-event-key";
  process.env.INNGEST_SIGNING_KEY = "test-signing-key";
  delete process.env.REPLIT_DEV_DOMAIN; // os testes também rodam dentro do ambiente de trabalho do Replit
  try { await fn(); } finally {
    for (const [name, value] of [["INNGEST_DEV", previous.dev], ["INNGEST_EVENT_KEY", previous.event], ["INNGEST_SIGNING_KEY", previous.signing], ["REPLIT_DEV_DOMAIN", previous.devDomain]] as const) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
};

test("batimento: das 7h às 23h de São Paulo, 5 min na prova e 15 min depois", () => {
  assert.match(HEARTBEAT_CRON, /^TZ=America\/Sao_Paulo \*\/5 7-22 \* \* \*$/);
  assert.equal(heartbeatEveryMinutes("2026-12-28"), 5);
  assert.equal(heartbeatEveryMinutes("2027-01-02"), 15);
  assert.equal(isHeartbeatSlot(new Date("2026-12-28T10:00:00Z")), true); // 7h00 SP
  assert.equal(isHeartbeatSlot(new Date("2026-12-28T09:55:00Z")), false); // 6h55 SP
  assert.equal(isHeartbeatSlot(new Date("2026-12-29T01:55:00Z")), true); // 22h55 SP
  assert.equal(isHeartbeatSlot(new Date("2026-12-29T02:00:00Z")), false); // 23h00 SP
  assert.equal(isHeartbeatSlot(new Date("2027-01-05T12:05:00Z")), false); // fora do passo de 15
  assert.equal(isHeartbeatSlot(new Date("2027-01-05T12:15:00Z")), true);
  assert.equal(heartbeatSlot(new Date("2026-12-28T12:07:41Z")).toISOString(), "2026-12-28T12:05:00.000Z");
  const day = expectedHeartbeatSlots(new Date("2026-12-28T03:00:00Z"), new Date("2026-12-29T02:59:00Z"));
  assert.equal(day.length, 192);
  const after = expectedHeartbeatSlots(new Date("2027-01-05T03:00:00Z"), new Date("2027-01-06T02:59:00Z"));
  assert.equal(after.length, 64);
});

test("resumo da prova: no horário, faltando, duplicados e critério de aceite", () => {
  const row = (over: Partial<SchedulerRunRow>): SchedulerRunRow => ({
    kind: "batimento", runKey: randomUUID(), scheduledFor: new Date(), delayMs: 1000, executions: 1, attempt: 0, outcome: "ok", ...over,
  });
  const rows = Array.from({ length: 99 }, () => row({}));
  const passing = summarizeSchedulerRuns(rows, 100);
  assert.equal(passing.heartbeat.missing, 1);
  assert.equal(passing.heartbeat.onTimePercent, 99);
  assert.equal(passing.passing, true);

  const late = summarizeSchedulerRuns([...rows.slice(1), row({ delayMs: 6 * 60 * 1000 })], 100);
  assert.equal(late.heartbeat.onTimePercent, 98);
  assert.equal(late.passing, false);

  const duplicated = summarizeSchedulerRuns([...rows, row({ kind: "entrega", executions: 2 })], 99);
  assert.equal(duplicated.deliveries.duplicates, 1);
  assert.equal(duplicated.passing, false);
});

test("o batimento grava o horário planejado; repetir o mesmo horário vira duplicado, não outra linha", async () => {
  const at = new Date(`${heartbeatTestDay}T13:07:12Z`); // 10h07 SP
  const first = await runHeartbeat(at, 0);
  assert.deepEqual(first, { skipped: false, slot: `${heartbeatTestDay}T13:05:00.000Z` });
  await runHeartbeat(new Date(at.getTime() + 2000), 0);
  const rows = await db.select().from(lumeSchedulerRuns).where(and(
    eq(lumeSchedulerRuns.scope, HEARTBEAT_SCOPE),
    eq(lumeSchedulerRuns.runKey, heartbeatKey(new Date(`${heartbeatTestDay}T13:05:00Z`))),
  ));
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.executions, 2);
  assert.equal(rows[0]!.delayMs, 132_000);
  assert.deepEqual(await runHeartbeat(new Date(`${heartbeatTestDay}T05:00:00Z`), 0), { skipped: true }); // 2h SP
});

test("sem chaves do Inngest nada é agendado e a Central segue funcionando", async () => {
  const previous = { event: process.env.INNGEST_EVENT_KEY, signing: process.env.INNGEST_SIGNING_KEY, dev: process.env.INNGEST_DEV };
  delete process.env.INNGEST_EVENT_KEY; delete process.env.INNGEST_SIGNING_KEY; delete process.env.INNGEST_DEV;
  try {
    assert.equal(schedulerConfigured().enabled, false);
    const result = await agendar({ scope, kind: "teste", userId: actors.admin!.userId, targetId: "teste-x", when: new Date() });
    assert.equal(result.scheduled, false);
    const response = await fetch(`${base}/scheduler/tests`, {
      method: "POST", headers: { "content-type": "application/json", "x-test-actor": "admin" }, body: JSON.stringify({ minutes: 2 }),
    });
    assert.equal(response.status, 503);
  } finally {
    if (previous.event) process.env.INNGEST_EVENT_KEY = previous.event;
    if (previous.signing) process.env.INNGEST_SIGNING_KEY = previous.signing;
    if (previous.dev) process.env.INNGEST_DEV = previous.dev;
  }
});

test("três camadas contra duplicidade: id do evento, chave única no banco e entrega que só acontece uma vez", async () => {
  await withSchedulerEnv(async () => {
    const when = new Date(Date.now() + 60_000);
    const targetId = `episodio-${randomUUID()}`;
    const input = { scope, kind: "checkin" as const, userId: actors.participant!.userId, targetId, when };
    const first = await agendar(input);
    const again = await agendar(input);
    assert.equal(first.scheduled, true);
    assert.equal(again.scheduled, false);
    assert.equal(again.reason, "ja_agendado");
    const key = deliveryKey("checkin", targetId, when);
    const events = sent.filter((event) => event.id === key);
    assert.equal(events.length, 1);
    assert.deepEqual(Object.keys((events[0]!.data as object)).sort(), ["key", "scheduledFor", "scope"]);
    assert.doesNotMatch(JSON.stringify(events[0]), /Iluminado|participant:/);

    const at = new Date(when.getTime() + 30_000);
    assert.equal(await runDelivery(scope, key, 0, at), "entregue");
    assert.equal(await runDelivery(scope, key, 0, new Date(at.getTime() + 1000)), "ja_entregue");
    const [delivery] = await db.select().from(lumeLuaProactiveDeliveries).where(eq(lumeLuaProactiveDeliveries.dedupeKey, key));
    assert.equal(delivery!.status, "entregue");
    assert.equal(delivery!.deliveredAt!.getTime(), at.getTime());
    const [run] = await db.select().from(lumeSchedulerRuns).where(and(eq(lumeSchedulerRuns.scope, scope), eq(lumeSchedulerRuns.runKey, key)));
    assert.equal(run!.executions, 2);
    assert.equal(run!.delayMs, 30_000);
  });
});

test("vários check-ins no mesmo dia são legítimos; remarcar cancela só o antigo", async () => {
  await withSchedulerEnv(async () => {
    const targetId = `episodio-${randomUUID()}`;
    const morning = new Date(Date.now() + 60 * 60_000);
    const evening = new Date(Date.now() + 8 * 60 * 60_000);
    const userId = actors.participant!.userId;
    assert.equal((await agendar({ scope, kind: "checkin", userId, targetId, when: morning })).scheduled, true);
    assert.equal((await agendar({ scope, kind: "checkin", userId, targetId, when: evening })).scheduled, true);
    const cancelled = await cancelar(scope, targetId);
    assert.equal(cancelled.length, 2);
    assert.equal(sent.filter((event) => event.name === "lume/entrega.cancelada" && cancelled.includes((event.data as { key: string }).key)).length, 2);
    const later = new Date(morning.getTime() + 30 * 60_000);
    assert.equal((await agendar({ scope, kind: "checkin", userId, targetId, when: later })).scheduled, true);
    // A espera antiga que mesmo assim acordar confere o banco e não fala com a pessoa.
    assert.equal(await runDelivery(scope, deliveryKey("checkin", targetId, morning), 0), "cancelado");
    assert.equal(await runDelivery(scope, deliveryKey("checkin", targetId, later), 0, later), "entregue");
  });
});

test("saúde do agendador: só equipe; teste agendado para a própria conta e cancelável", async () => {
  const forbidden = await fetch(`${base}/scheduler/health`, { headers: { "x-test-actor": "participant" } });
  assert.equal(forbidden.status, 403);
  await withSchedulerEnv(async () => {
    const created = await fetch(`${base}/scheduler/tests`, {
      method: "POST", headers: { "content-type": "application/json", "x-test-actor": "admin" }, body: JSON.stringify({ minutes: 3 }),
    });
    assert.equal(created.status, 201);
    const { targetId } = await created.json() as { targetId: string };
    const invalid = await fetch(`${base}/scheduler/tests`, {
      method: "POST", headers: { "content-type": "application/json", "x-test-actor": "admin" }, body: JSON.stringify({ minutes: 999 }),
    });
    assert.equal(invalid.status, 400);
    const health = await fetch(`${base}/scheduler/health?period=24h`, { headers: { "x-test-actor": "admin" } });
    assert.equal(health.status, 200);
    const data = await health.json() as { configured: boolean; tests: Array<{ targetId: string; status: string }> };
    assert.equal(data.configured, true);
    assert.equal(data.tests[0]?.targetId, targetId);
    assert.equal(data.tests[0]?.status, "agendado");
    const cancel = await fetch(`${base}/scheduler/tests/${targetId}/cancel`, { method: "POST", headers: { "x-test-actor": "admin" } });
    assert.deepEqual(await cancel.json(), { cancelled: 1 });
  });
});

test("no ambiente de trabalho do Replit o agendador fica desligado; na publicação e no servidor local, ligado", () => {
  const keys = { INNGEST_EVENT_KEY: "e", INNGEST_SIGNING_KEY: "s" };
  assert.deepEqual(schedulerConfigured({ ...keys, NODE_ENV: "development", REPLIT_DEV_DOMAIN: "x.replit.dev" }).disabledReason, "ambiente_de_trabalho");
  assert.equal(schedulerConfigured({ ...keys, NODE_ENV: "production", REPLIT_DEV_DOMAIN: "x.replit.dev" }).enabled, true);
  assert.equal(schedulerConfigured({ ...keys, NODE_ENV: "production" }).enabled, true);
  assert.equal(schedulerConfigured({ NODE_ENV: "production" }).disabledReason, "sem_chaves");
  assert.equal(schedulerConfigured({ INNGEST_DEV: "http://127.0.0.1:8288", REPLIT_DEV_DOMAIN: "x.replit.dev" }).enabled, true);
});

test("janela da prova vai de 25/12 a 01/01 no horário de São Paulo", () => {
  const window = schedulerHealthWindow("proof", new Date("2027-01-20T12:00:00Z"));
  assert.equal(window.from.toISOString(), "2026-12-25T03:00:00.000Z");
  assert.equal(window.to.toISOString(), "2027-01-02T02:59:59.000Z");
});
