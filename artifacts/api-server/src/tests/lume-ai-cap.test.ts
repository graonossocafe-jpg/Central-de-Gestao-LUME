import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";
import type { AddressInfo } from "node:net";
import express from "express";
import { eq } from "drizzle-orm";
import { db, lumeAiModelChanges, lumeAiUsage, lumeBetaLuaUsage, lumeConsents, lumeParticipants, pool } from "@workspace/db";
import type { Context } from "../lib/lume-context";
import { currentBetaTermVersion } from "../lib/lume-consent";
import { aiActorHash, aiPersonCapUsd, aiPersonLevel, flushAiUsage, runWithAiActor, saoPauloToday } from "../lib/ai";
import betaRoutes from "../routes/lume-beta";
import { processLuaChat } from "../routes/lume-lua";

const scope = `test-trava:${randomUUID()}`;
const SOL = "gpt-6.2-sol";
const LUNA = "gpt-6-luna";
const account = (role: Context["role"]): Context => ({
  scope, userId: `${role}:${randomUUID()}`, name: "Fulana Fictícia", email: `${role}@example.test`, role, demo: false,
  participantId: role === "participant" ? randomUUID() : null, assignedIds: [],
});
const admin = account("admin");
const heavy = account("participant");
const light = account("participant");
const realFetch = globalThis.fetch;
let server: ReturnType<ReturnType<typeof express>["listen"]>;
let base = "";
let asked: Array<{ model: string; care: boolean; stored: boolean }> = [];
let refuse: string | null = null;

const chat = async (c: Context) => {
  asked = [];
  const reply = await runWithAiActor({ scope, userId: c.userId }, () => processLuaChat(c, { message: "Me conta o que você acha do meu dia?" }));
  return { reply, models: asked.filter((call) => !call.care).map((call) => call.model) };
};
/** Reading 1M tokens on Sol costs US$ 2. */
const spend = (c: Context, usd: number) => db.insert(lumeAiUsage).values({
  id: randomUUID(), scope, eventDate: saoPauloToday(), purpose: "conversa", provider: "openai", model: SOL,
  actorHash: aiActorHash(scope, c.userId), inputTokens: usd * 500_000, ok: true,
});
const panel = async () => (await (await realFetch(`${base}/beta/costs`)).json() as { personCap: Record<string, number | null> }).personCap;

before(async () => {
  process.env.LUME_AI_ENABLED = "true";
  process.env.LUME_OPENAI_API_KEY = "test-only-placeholder";
  await db.insert(lumeParticipants).values([heavy, light].map((who) => ({
    id: who.participantId!, scope, ownerId: who.userId, name: "Pessoa Fictícia", email: `${who.participantId}@example.invalid`,
  })));
  await db.insert(lumeConsents).values([admin, heavy, light].map((who) => ({
    id: randomUUID(), scope, userId: who.userId, participantId: null, termVersion: currentBetaTermVersion(), acceptedAt: new Date(),
  })));
  globalThis.fetch = (async (input, init) => {
    if (String(input) !== "https://api.openai.com/v1/responses") return realFetch(input, init);
    const body = JSON.parse(String(init?.body)) as { model: string; tools?: Array<{ name?: string }> };
    const care = body.tools?.[0]?.name === "classify_care_risk";
    asked.push({ model: body.model, care, stored: String(init?.body).includes("prompt_cache_breakpoint") });
    if (care) return Response.json({ output: [{ type: "function_call", name: "classify_care_risk", arguments: JSON.stringify({ risk: false }) }] });
    if (body.model === refuse) return Response.json({ error: { code: "x" } }, { status: 400 });
    return Response.json({ id: "r", output: [{ type: "message", content: [{ type: "output_text", text: "Eu começaria pelo relatório." }] }], usage: { input_tokens: 100, output_tokens: 10 } });
  }) as typeof fetch;
  const app = express();
  app.use((_req, res, next) => { res.locals.lume = admin; next(); });
  app.use(betaRoutes);
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

beforeEach(async () => {
  await flushAiUsage();
  await db.delete(lumeAiUsage).where(eq(lumeAiUsage.scope, scope));
  refuse = null;
});

after(async () => {
  await flushAiUsage();
  globalThis.fetch = realFetch;
  delete process.env.LUME_AI_ENABLED;
  delete process.env.LUME_OPENAI_API_KEY;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  for (const table of [lumeAiUsage, lumeAiModelChanges, lumeBetaLuaUsage, lumeConsents, lumeParticipants]) await db.delete(table).where(eq(table.scope, scope));
  await pool.end();
});

test("a trava é de US$ 9: a voz para em 7,20 e a conversa economiza em 8,10", () => {
  assert.deepEqual([aiPersonCapUsd({}), aiPersonCapUsd({ LUME_AI_PERSON_CAP_USD: "12" }), aiPersonCapUsd({ LUME_AI_PERSON_CAP_USD: "zero" })], [9, 12, 9]);
  assert.deepEqual([0, 7.19, 7.2, 8.09, 8.1, 20].map((value) => aiPersonLevel(value, 9)),
    ["normal", "normal", "sem_voz", "sem_voz", "economico", "economico"]);
});

test("perto do teto, só aquela pessoa passa para o modelo mais barato, e o cuidado continua", async () => {
  await spend(heavy, 7.5);
  assert.deepEqual((await chat(heavy)).models, [SOL], "sem voz, a conversa ainda é a de sempre");
  await flushAiUsage();
  await spend(heavy, 1);
  assert.deepEqual((await chat(heavy)).models, [LUNA]);
  assert.equal(asked.filter((call) => call.care).length, 1);
  assert.equal(asked.some((call) => call.stored), false);
  assert.deepEqual((await chat(light)).models, [SOL]);
  await spend(admin, 50);
  assert.deepEqual((await chat(admin)).models, [SOL], "a equipe fica fora da trava");
});

test("se a OpenAI recusar o modelo barato, a pessoa recebe a resposta do modelo de sempre", async () => {
  await spend(heavy, 9);
  refuse = LUNA;
  const { models, reply } = await chat(heavy);
  assert.deepEqual(models, [LUNA, SOL]);
  assert.match(reply.message, /relatório/);
});

test("o painel mostra quantas pessoas estão perto do teto, sem dizer quem e sem contar a equipe", async () => {
  assert.deepEqual(await panel(), { limitUsd: 9, voiceStopsUsd: 7.2, saverStartsUsd: 8.1, people: 0, highestUsd: null, withoutVoice: 0, inSaver: 0 });
  await Promise.all([spend(heavy, 8.5), spend(light, 7.5), spend(admin, 50)]);
  assert.deepEqual(await panel(), { limitUsd: 9, voiceStopsUsd: 7.2, saverStartsUsd: 8.1, people: 2, highestUsd: 8.5, withoutVoice: 2, inSaver: 1 });
});
