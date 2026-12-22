import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";
import type { AddressInfo } from "node:net";
import express from "express";
import { eq } from "drizzle-orm";
import { db, lumeAiModelChanges, lumeAiUsage, pool } from "@workspace/db";
import { ZodError } from "zod";
import { HttpError, type Context } from "../lib/lume-context";
import {
  aggregateAiCosts, aiGenerate, aiGenerateStream, chosenAiModel, flushAiUsage, promptPartsOf, runWithAiActor, runWithAiMessage,
  type AiUsageRow,
} from "../lib/ai";
import { luaVoiceModel } from "../lib/lume-voice-provider";
import betaRoutes from "../routes/lume-beta";

const scope = `test-modelos:${randomUUID()}`;
const ASTRA = "gpt-6.2-astra";
const SOL = "gpt-6.2-sol";
const LUNA = "gpt-6-luna";
const ownerEmail = "dona@example.test";
const actor = (role: Context["role"], email: string): Context => ({
  scope, userId: `${role}:${randomUUID()}`, name: `${role} fictício`, email, role, demo: false, participantId: null, assignedIds: [],
});
const actors = {
  owner: actor("admin", ownerEmail),
  admin: actor("admin", "outra@example.test"),
  operational: actor("operational", "operacao@example.test"),
  participant: actor("participant", "iluminado@example.test"),
};
type Who = keyof typeof actors;
const realFetch = globalThis.fetch;
const previousOwner = process.env.LUME_INITIAL_ADMIN_EMAIL;
let server: ReturnType<ReturnType<typeof express>["listen"]>;
let base = "";
let sent: string[] = [];

const put = (who: Who, body: object) => realFetch(`${base}/beta/ai-models`, {
  method: "PUT", headers: { "x-test-actor": who, "content-type": "application/json" }, body: JSON.stringify(body),
});
const get = async (who: Who) => (await realFetch(`${base}/beta/ai-models`, { headers: { "x-test-actor": who } })).json() as Promise<{
  canChange: boolean; purposes: Array<{ purpose: string; everyone: string; mine: string | null; defaultModel: string }>; changes: unknown[];
}>;
const as = <T>(who: Who, fn: () => Promise<T>) => runWithAiActor({ scope, userId: actors[who].userId }, fn);
/** Fake OpenAI: records the model and refuses the ones listed. */
const fakeOpenAI = (refuse: string[] = []) => {
  sent = [];
  globalThis.fetch = (async (_url, init) => {
    const { model } = JSON.parse(String(init?.body)) as { model: string };
    sent.push(model);
    return refuse.includes(model)
      ? new Response("no", { status: 400 })
      : Response.json({ id: "r1", output_text: "oi", output: [], usage: { input_tokens: 100, output_tokens: 10 } });
  }) as typeof fetch;
};

before(async () => {
  process.env.LUME_INITIAL_ADMIN_EMAIL = ownerEmail;
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { res.locals.lume = actors[req.get("x-test-actor") as Who]; next(); });
  app.use(betaRoutes);
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(error instanceof HttpError ? error.status : error instanceof ZodError ? 400 : 500).json({ error: String(error) });
  });
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

beforeEach(async () => {
  globalThis.fetch = realFetch;
  for (const purpose of ["conversa", "voz"]) {
    for (const audience of purpose === "voz" ? ["todos"] : ["eu", "todos"]) assert.equal((await put("owner", { purpose, audience, model: null })).status, 200);
  }
});

after(async () => {
  globalThis.fetch = realFetch;
  if (previousOwner === undefined) delete process.env.LUME_INITIAL_ADMIN_EMAIL;
  else process.env.LUME_INITIAL_ADMIN_EMAIL = previousOwner;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await flushAiUsage();
  await db.delete(lumeAiUsage).where(eq(lumeAiUsage.scope, scope));
  await db.delete(lumeAiModelChanges).where(eq(lumeAiModelChanges.scope, scope));
  await pool.end();
});

test("só a conta dona troca; a equipe vê e o Iluminado nem isso", async () => {
  const change = { purpose: "conversa", audience: "todos", model: SOL };
  for (const who of ["admin", "operational", "participant"] as const) assert.equal((await put(who, change)).status, 403);
  assert.equal((await realFetch(`${base}/beta/ai-models`, { headers: { "x-test-actor": "participant" } })).status, 403);
  assert.equal((await get("operational")).canChange, false);
  assert.equal((await get("owner")).canChange, true);
  assert.equal(await chosenAiModel("conversa", { scope, userId: actors.participant.userId }), null);
});

test("recusa modelo fora da lista, voz no texto e a verificação de cuidado", async () => {
  assert.equal((await put("owner", { purpose: "conversa", audience: "todos", model: "qualquer" })).status, 400);
  assert.equal((await put("owner", { purpose: "conversa", audience: "todos", model: "gpt-realtime-2.1" })).status, 400);
  assert.equal((await put("owner", { purpose: "cuidado", audience: "todos", model: SOL })).status, 400);
  assert.equal((await put("owner", { purpose: "mensagem_amigo", audience: "eu", model: SOL })).status, 400);
});

test("o teste vale só na conta dona; depois vale para todos; depois volta ao padrão", async () => {
  fakeOpenAI();
  const ask = async (who: Who) => { await as(who, () => aiGenerate("conversa", "test-only", { input: "oi" })); return sent.at(-1); };
  await put("owner", { purpose: "conversa", audience: "eu", model: SOL });
  assert.deepEqual([await ask("owner"), await ask("participant")], [SOL, ASTRA]);
  await put("owner", { purpose: "conversa", audience: "todos", model: LUNA });
  assert.deepEqual([await ask("owner"), await ask("participant")], [SOL, LUNA]);
  await put("owner", { purpose: "conversa", audience: "eu", model: null });
  assert.deepEqual([await ask("owner"), await ask("participant")], [LUNA, LUNA]);
  await put("owner", { purpose: "conversa", audience: "todos", model: null });
  assert.equal(await ask("participant"), ASTRA);
  const conversa = (await get("owner")).purposes.find((item) => item.purpose === "conversa");
  assert.deepEqual([conversa?.everyone, conversa?.mine], [ASTRA, null]);
  // O cuidado nunca muda junto.
  await as("participant", () => aiGenerate("cuidado", "test-only", { input: "oi" }));
  assert.equal(sent.at(-1), LUNA);
});

test("se a OpenAI recusar o modelo escolhido, a mensagem inteira segue no padrão", async () => {
  await put("owner", { purpose: "conversa", audience: "todos", model: SOL });
  fakeOpenAI([SOL]);
  await as("participant", () => runWithAiMessage(scope, "conversa-1", async () => {
    await aiGenerate("conversa", "test-only", { input: "oi" });
    await aiGenerate("conversa", "test-only", { input: [], previous_response_id: "r1" });
  }));
  assert.deepEqual(sent, [SOL, ASTRA, ASTRA]);
  // Sem modelo escolhido, um erro continua sendo um erro: nada de chamada em dobro.
  await put("owner", { purpose: "conversa", audience: "todos", model: null });
  fakeOpenAI([ASTRA]);
  await assert.rejects(as("participant", () => aiGenerate("conversa", "test-only", { input: "oi" })));
  assert.deepEqual(sent, [ASTRA]);
});

test("a troca não recomeça uma resposta que a pessoa já está lendo", async () => {
  await put("owner", { purpose: "conversa", audience: "todos", model: SOL });
  sent = [];
  globalThis.fetch = (async (_url, init) => {
    sent.push((JSON.parse(String(init?.body)) as { model: string }).model);
    return new Response(`data: {"type":"response.output_text.delta","delta":"Oi"}\n\ndata: {"type":"response.failed"}\n\n`);
  }) as typeof fetch;
  let text = "";
  await assert.rejects(as("participant", () => aiGenerateStream("conversa", "test-only", { input: "oi" }, { onText: (part) => { text += part; }, onStatus: () => undefined })));
  assert.deepEqual([text, sent], ["Oi", [SOL]]);
});

test("a escolha da voz vale sobre o Secret, e só entre modelos de voz", async () => {
  const chosen = () => chosenAiModel("voz", { scope, userId: actors.participant.userId });
  assert.equal(luaVoiceModel({}, await chosen()), "gpt-realtime-2.1-mini", "sem escolha, a mini");
  assert.equal(luaVoiceModel({ LUME_VOICE_MODEL: "gpt-realtime-2.1" }, await chosen()), "gpt-realtime-2.1");
  await put("owner", { purpose: "voz", audience: "todos", model: "gpt-realtime-2.1" });
  assert.equal(luaVoiceModel({ LUME_VOICE_MODEL: "gpt-realtime-2.1-mini" }, await chosen()), "gpt-realtime-2.1");
});

test("na voz não há teste só na conta dona: ela não liga, e um teste antigo não conta mais", async () => {
  assert.equal((await put("owner", { purpose: "voz", audience: "eu", model: "gpt-realtime-2.1" })).status, 400);
  await db.insert(lumeAiModelChanges).values({
    id: randomUUID(), scope, purpose: "voz", appliesTo: actors.owner.userId, model: "gpt-realtime-2.1", changedBy: actors.owner.userId,
  });
  const voz = (await get("owner")).purposes.find((item) => item.purpose === "voz");
  assert.deepEqual([voz?.everyone, voz?.mine], ["gpt-realtime-2.1-mini", null]);
});

test("mede o tamanho de cada parte lida, sem guardar o texto nem o código da conversa", async () => {
  const body = {
    instructions: "12345", tools: [{ a: 1 }],
    input: [
      { role: "system", content: "contexto" }, { role: "user", content: "antes" }, { role: "assistant", content: "resposta" },
      { role: "user", content: [{ type: "input_text", text: "segredo" }, { type: "input_image", image_url: "data:xxxxxxxxxxxx" }] },
    ],
  };
  assert.deepEqual(promptPartsOf(body), { instrucoes: 5, ferramentas: 9, contexto: 8, historico: 13, mensagem: 7 });
  assert.equal(promptPartsOf({ ...body, previous_response_id: "r1" }), null);
  fakeOpenAI();
  await as("owner", () => runWithAiMessage(scope, "conversa-secreta", async () => {
    await aiGenerate("cuidado", "test-only", { input: "segredo" });
    await aiGenerate("conversa", "test-only", body);
  }));
  await flushAiUsage();
  const rows = (await db.select().from(lumeAiUsage).where(eq(lumeAiUsage.scope, scope))).filter((row) => row.promptParts?.contexto === 8);
  assert.equal(rows.length, 1);
  const together = await db.select().from(lumeAiUsage).where(eq(lumeAiUsage.messageId, rows[0]!.messageId!));
  assert.deepEqual(together.map((row) => row.purpose).sort(), ["conversa", "cuidado"]);
  assert.doesNotMatch(JSON.stringify(together), /segredo|conversa-secreta/);
});

test("o painel mostra custo por mensagem, por conversa, por tipo de token e modelo contra modelo", () => {
  const row = (over: Partial<AiUsageRow>): AiUsageRow => ({
    eventDate: "2026-12-22", purpose: "conversa", provider: "openai", model: ASTRA, actorHash: "a", ok: true,
    inputTokens: 100_000, cachedInputTokens: 0, outputTokens: 0, audioInputTokens: 0, audioOutputTokens: 0, audioSeconds: 0, latencyMs: 1000, ...over,
  });
  const summary = aggregateAiCosts([
    // Mensagem 1: cuidado + duas rodadas no Astra = 0,01 + 0,8 + 0,8.
    row({ messageId: "m1", conversationHash: "c1", purpose: "cuidado", model: LUNA }),
    row({ messageId: "m1", conversationHash: "c1", promptParts: { instrucoes: 750, mensagem: 250 } }),
    row({ messageId: "m1", conversationHash: "c1" }),
    // Mensagem 2, mesma conversa, no Sol = 0,2 lendo + 0,1 escrevendo.
    row({ messageId: "m2", conversationHash: "c1", model: SOL, outputTokens: 10_000 }),
    // Antiga, de antes da medição: entra no total, não na média por mensagem.
    row({}),
  ], "7d", "2026-12-22", null);
  assert.equal(summary.messages, 2);
  assert.equal(summary.perMessageUsd, 0.955);
  assert.equal(summary.conversations, 1);
  assert.equal(summary.perConversationUsd, 1.91);
  assert.deepEqual(summary.readParts, [{ part: "instrucoes", percent: 75 }, { part: "mensagem", percent: 25 }]);
  assert.deepEqual(summary.byKind, [{ kind: "entrada_nova", costUsd: 2.61 }, { kind: "resposta", costUsd: 0.1 }]);
  assert.equal(summary.totalUsd, 2.71);
  const chat = summary.comparison.filter((item) => item.purpose === "conversa");
  assert.deepEqual(chat.map(({ model, uses, averageUsd, medianMs }) => ({ model, uses, averageUsd, medianMs })), [
    { model: ASTRA, uses: 1, averageUsd: 1.6, medianMs: 2000 },
    { model: SOL, uses: 1, averageUsd: 0.3, medianMs: 1000 },
  ]);
  const simulated = summary.simulations.find((item) => item.purpose === "conversa")!;
  assert.equal(simulated.currentUsd, 2.7);
  assert.deepEqual(simulated.options, [{ model: ASTRA, costUsd: 3.6 }, { model: SOL, costUsd: 0.9 }, { model: LUNA, costUsd: 0.045 }]);
});
