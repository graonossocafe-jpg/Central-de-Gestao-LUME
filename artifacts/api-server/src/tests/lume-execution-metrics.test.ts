import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type { AddressInfo } from "node:net";
import express from "express";
import { eq } from "drizzle-orm";
import {
  db, lumeConsents, lumeLuaEpisodes, lumeLuaProactiveDeliveries, lumeLuaSettings, lumeParticipants, pool,
} from "@workspace/db";
import { ZodError } from "zod";
import { DEFAULT_BETA_TERM_VERSION } from "../lib/lume-consent";
import { HttpError, type Context } from "../lib/lume-context";
import {
  aggregateExecution, EXECUTION_MIN_PEOPLE, type ExecutionApproach, type ExecutionEpisode,
} from "../lib/lume-execution-metrics";
import betaRoutes from "../routes/lume-beta";

const today = "2027-01-20";
const at = (value: string) => new Date(value);
const episode = (ownerId: string, over: Partial<ExecutionEpisode> = {}): ExecutionEpisode => ({
  ownerId, state: "planejada", confirmedBy: null, strategyNumber: null,
  startedAt: null, finishedAt: null, createdAt: at("2027-01-18T13:00:00Z"), ...over,
});

test("conta quanto do combinado começou e terminou, e onde cada um está", () => {
  const done = at("2027-01-18T15:00:00Z");
  const summary = aggregateExecution({ approaches: [], episodes: [
    episode("a", { state: "realizada", confirmedBy: "pessoa", startedAt: at("2027-01-18T13:20:00Z"), finishedAt: done }),
    episode("b", { state: "realizada", confirmedBy: "central", startedAt: done, finishedAt: done }),
    episode("c", { state: "iniciada", startedAt: at("2027-01-18T13:40:00Z") }),
    episode("a", { state: "parcial", startedAt: done, finishedAt: done }),
    // Começou, contou, e depois não conseguiu: o começo continua valendo.
    episode("b", { state: "nao_realizada", startedAt: at("2027-01-18T14:00:00Z"), finishedAt: done }),
    episode("c", { state: "nao_realizada", finishedAt: done }),
    episode("c"),
    episode("c", { state: "sem_informacao" }),
  ] }, "7d", "grupo", today);
  assert.equal(summary.people, 3);
  assert.equal(summary.hidden, false);
  assert.deepEqual(summary.current, {
    intentions: 8, started: 5, finished: 2, startedPercent: 62.5, finishedPercent: 25,
    partial: 1, inProgress: 1, notDone: 2, noNews: 2, confirmedByCentral: 1, medianMinutesToStart: 40,
  });
  const now = summary.current!;
  assert.equal(now.finished + now.partial + now.inProgress + now.notDone + now.noNews, now.intentions);
});

test("com menos de 3 pessoas nada aparece; estratégia usada por poucos também fica de fora", () => {
  const two = aggregateExecution({ approaches: [], episodes: [episode("a"), episode("a"), episode("b", { strategyNumber: 2 })] }, "7d", "grupo", today);
  assert.equal(EXECUTION_MIN_PEOPLE, 3);
  assert.equal(two.hidden, true);
  assert.equal(two.current, null);
  assert.deepEqual(two.strategies, []);

  const three = aggregateExecution({
    episodes: [
      episode("a", { strategyNumber: 2, state: "iniciada" }), episode("b", { strategyNumber: 2 }), episode("c", { strategyNumber: 2 }),
      episode("a", { strategyNumber: 7 }), episode("a", { strategyNumber: 7 }),
    ],
    approaches: ["a", "b"].map((userId): ExecutionApproach => ({ userId, kind: "retomada", answer: null, deliveredAt: at("2027-01-18T13:00:00Z") })),
  }, "7d", "grupo", today);
  assert.deepEqual(three.strategies, [{ number: 2, name: "Escada de Ascensão", intentions: 3, started: 1, finished: 0 }]);
  assert.equal(three.strategiesHidden, 1);
  assert.deepEqual(three.approaches, []);
});

test("o dia é o de São Paulo, e o período anterior só entra se também tiver 3 pessoas", () => {
  const rows = ["a", "b", "c"].flatMap((owner) => [
    episode(owner),
    episode(owner, { createdAt: at("2027-01-14T02:59:00Z"), state: "realizada" }), // 13/01 às 23h59 em SP
    episode(owner, { createdAt: at("2027-01-14T03:01:00Z") }), // 14/01, primeiro dia do período
  ]);
  const summary = aggregateExecution({ approaches: [], episodes: rows }, "7d", "grupo", today);
  assert.equal(summary.startDate, "2027-01-14");
  assert.equal(summary.current?.intentions, 6);
  assert.equal(summary.previous?.finishedPercent, 100);
  assert.equal(aggregateExecution({ approaches: [], episodes: rows.filter((_, index) => index !== 1) }, "7d", "grupo", today).previous, null);
});

test("as respostas aos chamados da Lua somam o total entregue", () => {
  const answers: ExecutionApproach["answer"][] = ["aceita", "feito", "adiada", "dispensada", "desligada", null];
  const summary = aggregateExecution({ episodes: [], approaches: answers.map((answer, index) => ({
    userId: `u${index % 3}`, kind: "checkin", answer, deliveredAt: at("2027-01-18T13:00:00Z"),
  })) }, "7d", "grupo", today);
  assert.deepEqual(summary.approaches, [{ kind: "checkin", delivered: 6, accepted: 2, postponed: 1, dismissed: 1, turnedOff: 1, unanswered: 1 }]);
});

test("antes do beta o grupo fica vazio, mas a visão “só eu” já funciona", () => {
  const mine = [episode("eu", { createdAt: at("2026-12-22T13:00:00Z"), state: "iniciada" })];
  const group = aggregateExecution({ approaches: [], episodes: mine }, "28d", "grupo", "2026-12-22");
  assert.equal(group.days, 0);
  assert.equal(group.current, null);
  const me = aggregateExecution({ approaches: [], episodes: mine }, "28d", "eu", "2026-12-22");
  assert.equal(me.current?.startedPercent, 100);
});

const scope = `test-execucao:${randomUUID()}`;
const actor = (role: Context["role"]): Context => ({
  scope, userId: `${role}:${randomUUID()}`, name: `${role} fictício`, role, demo: false, participantId: null, assignedIds: [],
});
const actors = { admin: actor("admin"), operational: actor("operational"), mentor: actor("mentor"), participant: actor("participant") };
let server: ReturnType<ReturnType<typeof express>["listen"]>;
let base = "";
const get = (role: keyof typeof actors, query = "") => fetch(`${base}/beta/execution${query}`, { headers: { "x-test-actor": role } });

before(async () => {
  const app = express();
  app.use((req, res, next) => { res.locals.lume = actors[req.get("x-test-actor") as keyof typeof actors]; next(); });
  app.use(betaRoutes);
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(error instanceof HttpError ? error.status : error instanceof ZodError ? 400 : 500).json({ error: String(error) });
  });
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  for (const table of [lumeLuaEpisodes, lumeLuaProactiveDeliveries, lumeLuaSettings, lumeConsents, lumeParticipants]) {
    await db.delete(table).where(eq(table.scope, scope));
  }
  await pool.end();
});

test("a rota é só da administração e operação, e nunca devolve texto nem pessoa", async () => {
  const secret = "Ligar para o contador";
  await db.insert(lumeLuaEpisodes).values([actors.admin.userId, actors.participant.userId].map((ownerId) => ({
    id: randomUUID(), scope, ownerId, intention: secret, nextStep: secret, outcome: secret, reportedBarrier: secret,
    state: "iniciada" as const, source: "chat", startedAt: new Date(),
  })));
  assert.equal((await get("mentor")).status, 403);
  assert.equal((await get("participant", "?who=eu")).status, 403);
  assert.equal((await get("admin", "?who=outro")).status, 400);
  assert.equal((await get("operational")).status, 200);
  const response = await get("admin", "?who=eu&period=28d");
  assert.equal(response.status, 200);
  const text = await response.text();
  assert.equal(JSON.parse(text).current.intentions, 1); // só o próprio, não o do Iluminado
  assert.ok(!text.includes(secret));
  for (const person of Object.values(actors)) assert.ok(!text.includes(person.userId));
});

test("o grupo soma só Iluminados com o termo aceito e o registro ligado", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: at("2027-01-20T15:00:00Z") });
  const seed = async (name: string, options: { term?: string; revoked?: boolean; off?: boolean; team?: boolean } = {}) => {
    const userId = `user:${name}:${randomUUID()}`;
    const participantId = options.team ? null : randomUUID();
    if (participantId) await db.insert(lumeParticipants).values({ id: participantId, scope, name, email: `${participantId}@example.test` });
    await db.insert(lumeConsents).values({
      id: randomUUID(), scope, userId, participantId, termVersion: options.term ?? DEFAULT_BETA_TERM_VERSION,
      revokedAt: options.revoked ? new Date() : null,
    });
    if (options.off) await db.insert(lumeLuaSettings).values({ id: randomUUID(), scope, userId, episodesEnabled: false });
    await db.insert(lumeLuaEpisodes).values({
      id: randomUUID(), scope, ownerId: userId, intention: "Arrumar", nextStep: "Cama", source: "chat", createdAt: at("2027-01-19T15:00:00Z"),
    });
  };
  await seed("um"); await seed("dois");
  await seed("saiu", { revoked: true }); await seed("desligou", { off: true });
  await seed("termo antigo", { term: "antigo" }); await seed("equipe", { team: true });
  const hidden = await (await get("admin")).json() as { people: number; hidden: boolean };
  assert.deepEqual([hidden.people, hidden.hidden], [2, true]);
  await seed("três");
  const shown = await (await get("admin")).json() as { people: number; current: { intentions: number } };
  assert.deepEqual([shown.people, shown.current.intentions], [3, 3]);
});
