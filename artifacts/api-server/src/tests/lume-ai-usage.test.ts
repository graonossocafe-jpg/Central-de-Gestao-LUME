import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type { AddressInfo } from "node:net";
import express from "express";
import { eq } from "drizzle-orm";
import { db, lumeAiUsage, pool } from "@workspace/db";
import { ZodError } from "zod";
import { HttpError, type Context } from "../lib/lume-context";
import {
  aggregateAiCosts,
  aiActorHash,
  aiConfigFor,
  aiCostAlertUsd,
  aiGenerate,
  estimateAiCostUsd,
  flushAiUsage,
  nativeToolCallsFrom,
  runWithAiActor,
  usageFromOpenAI,
  type AiUsageRow,
} from "../lib/ai";
import betaRoutes from "../routes/lume-beta";

const scope = `test-ai:${randomUUID()}`;
const actors: Record<string, Context> = {
  admin: { scope, userId: `admin:${randomUUID()}`, name: "Admin fictício", role: "admin", demo: false, participantId: null, assignedIds: [] },
  participant: { scope, userId: `participant:${randomUUID()}`, name: "Iluminado fictício", role: "participant", demo: false, participantId: randomUUID(), assignedIds: [] },
};
const realFetch = globalThis.fetch;
let server: ReturnType<ReturnType<typeof express>["listen"]>;
let base = "";

before(async () => {
  const app = express();
  app.use((req, res, next) => { res.locals.lume = actors[req.get("x-test-actor") ?? "participant"]; next(); });
  app.use(betaRoutes);
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = error instanceof HttpError ? error.status : error instanceof ZodError ? 400 : 500;
    res.status(status).json({ error: error instanceof Error ? error.message : "unknown" });
  });
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  globalThis.fetch = realFetch;
  if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  await flushAiUsage();
  await db.delete(lumeAiUsage).where(eq(lumeAiUsage.scope, scope));
  await db.delete(lumeAiUsage).where(eq(lumeAiUsage.scope, `demo:${scope}`));
  await pool.end();
});

test("lê contadores de tokens dos formatos de texto, voz e ditado", () => {
  assert.deepEqual(usageFromOpenAI({
    input_tokens: 1200, output_tokens: 300,
    input_tokens_details: { cached_tokens: 1000 }, output_tokens_details: { reasoning_tokens: 50 },
  }), { inputTokens: 1200, cachedInputTokens: 1000, outputTokens: 300, audioInputTokens: 0, audioOutputTokens: 0, audioSeconds: 0, cacheWrite30mTokens: 0, cacheWrite12hTokens: 0 });
  assert.deepEqual(usageFromOpenAI({
    input_tokens: 900, output_tokens: 700,
    input_token_details: { audio_tokens: 800, cached_tokens: 0 }, output_token_details: { audio_tokens: 650 },
  }), { inputTokens: 900, cachedInputTokens: 0, outputTokens: 700, audioInputTokens: 800, audioOutputTokens: 650, audioSeconds: 0, cacheWrite30mTokens: 0, cacheWrite12hTokens: 0 });
  const writes = usageFromOpenAI({
    input_tokens: 12000, output_tokens: 10,
    input_tokens_details: { cached_tokens: 4000, cache_write_tokens: 7000, cache_write_tokens_details: { ttl_30m_tokens: 3000, ttl_12h_tokens: 4000 } },
  });
  assert.equal(writes.cacheWrite30mTokens, 3000);
  assert.equal(writes.cacheWrite12hTokens, 4000);
  assert.equal(usageFromOpenAI({ input_tokens: 10, input_tokens_details: { cache_write_tokens: 7 } }).cacheWrite30mTokens, 7);
  assert.equal(usageFromOpenAI({ type: "duration", seconds: 12.4 }).audioSeconds, 12);
  assert.deepEqual(usageFromOpenAI("lixo"), usageFromOpenAI(null));
  assert.equal(usageFromOpenAI({ input_tokens: -5 }).inputTokens, 0);
});

test("estima custo pela tabela oficial, com escrita de cache e ferramentas, e superestima modelo desconhecido", () => {
  const usage = { inputTokens: 1_000_000, cachedInputTokens: 0, outputTokens: 1_000_000, audioInputTokens: 0, audioOutputTokens: 0, audioSeconds: 0 };
  assert.equal(estimateAiCostUsd("gpt-6-luna", usage), 0.1 + 0.5);
  assert.equal(estimateAiCostUsd("gpt-6.2-astra", usage), 8 + 40);
  assert.equal(estimateAiCostUsd("gpt-6.2-astra", { ...usage, cachedInputTokens: 1_000_000 }), 0.4 + 40);
  assert.equal(estimateAiCostUsd("modelo-novo", usage), estimateAiCostUsd("gpt-6.2-astra", usage));
  assert.equal(estimateAiCostUsd("gpt-transcribe", { ...usage, inputTokens: 0, outputTokens: 0, audioSeconds: 60 }), 0.0045);
  // The documentation's example shape: 1,000 plain + 4,000 cached + 3,000 written for 30 min + 4,000 for 12 h.
  assert.equal(estimateAiCostUsd("gpt-realtime-whisper", { ...usage, inputTokens: 0, outputTokens: 0, audioSeconds: 120 }), 0.034);
  const docExample = { inputTokens: 12_000, cachedInputTokens: 4_000, outputTokens: 0, audioInputTokens: 0, audioOutputTokens: 0, audioSeconds: 0,
    cacheWrite30mTokens: 3_000, cacheWrite12hTokens: 4_000 };
  // At astra prices: 1,000×$8 + 4,000×$0.40 + 3,000×$10 + 4,000×$20 = $0.1196.
  assert.ok(Math.abs(estimateAiCostUsd("gpt-6.2-astra", docExample) - 0.1196) < 1e-9);
  // Rows recorded before the new columns still price the same way.
  const old = { inputTokens: 1000, cachedInputTokens: 0, outputTokens: 0, audioInputTokens: 0, audioOutputTokens: 0, audioSeconds: 0 };
  assert.equal(estimateAiCostUsd("gpt-6.2-astra", { ...old, cacheWrite30mTokens: 0, cacheWrite12hTokens: 0, toolCalls: null }), estimateAiCostUsd("gpt-6.2-astra", old));
  assert.ok(Math.abs(estimateAiCostUsd("gpt-6.2-astra", { ...old, toolCalls: { web_search: 2 } }) - (estimateAiCostUsd("gpt-6.2-astra", old) + 0.02)) < 1e-12);
});

test("conta as ferramentas nativas da resposta, sem contar as nossas", () => {
  assert.deepEqual(nativeToolCallsFrom([
    { type: "web_search_call" }, { type: "web_search_call" }, { type: "function_call" }, { type: "message" }, { type: "file_search_call" },
  ]), { web_search: 2, file_search: 1 });
  assert.deepEqual(nativeToolCallsFrom(null), {});
});

test("cada finalidade tem modelo por configuração e aceita troca por variável de ambiente", () => {
  const previous = process.env.LUME_AI_MODEL_CUIDADO;
  try {
    assert.equal(aiConfigFor("conversa").maxOutputTokens, 1800);
    for (const purpose of ["conversa", "mensagem_amigo", "sugestao_piso", "resumo_voz"] as const) assert.equal(aiConfigFor(purpose).model, "gpt-6.2-sol");
    assert.equal(aiConfigFor("mentoria").model, "gpt-6.2-astra");
    assert.equal(aiConfigFor("rapido").maxOutputTokens, 400);
    process.env.LUME_AI_MODEL_CUIDADO = "outro-modelo-1";
    assert.equal(aiConfigFor("cuidado").model, "outro-modelo-1");
    process.env.LUME_AI_MODEL_CUIDADO = "modelo com espaço; drop";
    assert.notEqual(aiConfigFor("cuidado").model, "modelo com espaço; drop");
  } finally {
    if (previous === undefined) delete process.env.LUME_AI_MODEL_CUIDADO;
    else process.env.LUME_AI_MODEL_CUIDADO = previous;
  }
});

test("a chamada registra consumo da pessoa em hash, sem conteúdo, e também os erros", async () => {
  const actor = actors.participant!;
  let sentModel = "";
  globalThis.fetch = (async (_input, init) => {
    const body = JSON.parse(String(init?.body));
    sentModel = body.model;
    assert.equal(body.max_output_tokens, 40);
    return Response.json({ id: "r1", output: [], usage: { input_tokens: 120, output_tokens: 8 } });
  }) as typeof fetch;
  try {
    await runWithAiActor({ scope, userId: actor.userId }, () =>
      aiGenerate("cuidado", "test-only", { instructions: "segredo da conversa", input: "Maria disse algo" }));
    globalThis.fetch = (async () => new Response("no", { status: 500 })) as typeof fetch;
    await assert.rejects(runWithAiActor({ scope, userId: actor.userId }, () =>
      aiGenerate("conversa", "test-only", { input: "oi" })));
  } finally {
    globalThis.fetch = realFetch;
  }
  await flushAiUsage();
  const rows = await db.select().from(lumeAiUsage).where(eq(lumeAiUsage.scope, scope));
  const ok = rows.find((row) => row.purpose === "cuidado");
  const failed = rows.find((row) => row.purpose === "conversa");
  assert.ok(ok && failed);
  assert.equal(ok.model, sentModel);
  assert.equal(ok.inputTokens, 120);
  assert.equal(ok.outputTokens, 8);
  assert.equal(ok.ok, true);
  assert.equal(ok.actorHash, aiActorHash(scope, actor.userId));
  assert.equal(failed.ok, false);
  assert.equal(failed.errorKind, "response");
  const serialized = JSON.stringify(rows);
  assert.doesNotMatch(serialized, /segredo|Maria|Iluminado fictício/);
  assert.doesNotMatch(serialized, new RegExp(actor.userId));
});

test("a demonstração não grava consumo", async () => {
  globalThis.fetch = (async () => Response.json({ output: [], usage: { input_tokens: 5, output_tokens: 5 } })) as typeof fetch;
  try {
    await runWithAiActor({ scope: `demo:${scope}`, userId: "demo" }, () => aiGenerate("rapido", "test-only", { input: "oi" }));
  } finally {
    globalThis.fetch = realFetch;
  }
  await flushAiUsage();
  const rows = await db.select().from(lumeAiUsage).where(eq(lumeAiUsage.scope, `demo:${scope}`));
  assert.equal(rows.length, 0);
});

test("o painel soma por finalidade, modelo, dia e pessoa, projeta o mês e dispara alerta", () => {
  const row = (over: Partial<AiUsageRow>): AiUsageRow => ({
    eventDate: "2026-12-20", purpose: "conversa", provider: "openai", model: "gpt-6-luna", actorHash: "a",
    ok: true, inputTokens: 1_000_000, cachedInputTokens: 0, outputTokens: 0,
    audioInputTokens: 0, audioOutputTokens: 0, audioSeconds: 0, ...over,
  });
  const rows = [
    row({}),
    row({ actorHash: "b", purpose: "cuidado" }),
    row({ eventDate: "2026-12-21" }),
    row({ eventDate: "2026-12-01" }),
    row({ eventDate: "2026-12-21", ok: false, inputTokens: 0, model: "x-desconhecido" }),
  ];
  const summary = aggregateAiCosts(rows, "7d", "2026-12-21", 1);
  assert.equal(summary.startDate, "2026-12-15");
  assert.equal(summary.calls, 4);
  assert.equal(summary.failedCalls, 1);
  assert.equal(summary.people, 2);
  assert.equal(summary.totalUsd, 0.3);
  assert.equal(summary.perPersonPerDayUsd, 0.1);
  assert.equal(summary.maxPersonDayUsd, 0.1);
  assert.equal(summary.projectedMonthUsd, Math.round((0.3 / 7) * 30 * 10_000) / 10_000);
  assert.equal(summary.alertTriggered, true);
  assert.deepEqual(summary.unknownPriceModels, ["x-desconhecido"]);
  assert.equal(summary.byPurpose[0]!.purpose, "conversa");
  assert.deepEqual(summary.byDay.map((day) => day.date), ["2026-12-20", "2026-12-21"]);

  const month = aggregateAiCosts(rows, "month", "2026-12-21", null);
  assert.equal(month.startDate, "2026-12-01");
  assert.equal(month.days, 21);
  assert.equal(month.calls, 5);
  assert.equal(month.projectedMonthUsd, Math.round((0.4 / 21) * 31 * 10_000) / 10_000);
  assert.equal(month.alertTriggered, false);
  assert.equal(aiCostAlertUsd({ LUME_AI_COST_ALERT_USD: "30" }), 30);
  assert.equal(aiCostAlertUsd({ LUME_AI_COST_ALERT_USD: "abc" }), null);
});

test("só administração e operação veem os custos", async () => {
  const forbidden = await realFetch(`${base}/beta/costs`, { headers: { "x-test-actor": "participant" } });
  assert.equal(forbidden.status, 403);
  const response = await realFetch(`${base}/beta/costs?period=month`, { headers: { "x-test-actor": "admin" } });
  assert.equal(response.status, 200);
  const data = await response.json() as { period: string; pricesAreEstimates: boolean; calls: number };
  assert.equal(data.period, "month");
  assert.equal(data.pricesAreEstimates, true);
  assert.ok(data.calls >= 1);
});
