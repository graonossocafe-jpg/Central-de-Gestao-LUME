import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";
import type { AddressInfo } from "node:net";
import { clerkClient } from "@clerk/express";
import express from "express";
import { eq } from "drizzle-orm";
import {
  db, lumeAiEconomyChanges, lumeAiUsage, lumeBetaLuaUsage, lumeConsents, lumeLuaMemories, lumeParticipants, lumePushSubscriptions, pool,
} from "@workspace/db";
import { ZodError } from "zod";
import { HttpError, type Context } from "../lib/lume-context";
import { currentBetaTermVersion } from "../lib/lume-consent";
import { economyPause, ECONOMY_REFUSED, flushAiUsage, runWithAiActor, setEconomyMode, type EconomyRow } from "../lib/ai";
import { LUA_WEB_SEARCH_INSTRUCTION, LUA_WEB_SEARCH_OFF_INSTRUCTION } from "../lib/lua-web-search";
import { setPushSenderForTests } from "../lib/notify";
import attentionRoutes from "../routes/lume-attention";
import betaRoutes from "../routes/lume-beta";
import { processLuaChat } from "../routes/lume-lua";

const scope = `test-economia:${randomUUID()}`;
const ownerEmail = "dona-economia@example.test";
const participantId = randomUUID();
const account = (role: Context["role"], email: string): Context => ({
  scope, userId: `${role}:${randomUUID()}`, name: "Fulana Fictícia", email, role, demo: false,
  participantId: role === "participant" ? participantId : null, assignedIds: [],
});
const owner = account("admin", ownerEmail);
const admin = account("admin", "outra@example.test");
const participant = account("participant", "pessoa@example.test");
const actors: Record<string, Context> = { owner, admin, participant };

type Part = { text?: string; prompt_cache_breakpoint?: { mode: string; ttl: string } };
type Body = { instructions?: string; input: Array<{ role?: string; type?: string; content?: string | Part[] }>; tools?: Array<{ name?: string }>; previous_response_id?: string; stream?: boolean; [key: string]: unknown };
let bodies: Body[] = [];
let refuse: "guardado" | "tudo" | null = null;
let useTool = false;
const main = () => bodies.filter((body) => body.tools?.[0]?.name !== "classify_care_risk");
const isStored = (body: Body) => JSON.stringify(body.input).includes("prompt_cache_breakpoint");
const text = (item: Body["input"][number] | undefined) => typeof item?.content === "string" ? item.content : item?.content?.[0]?.text ?? "";
const jsonOf = (value: string) => JSON.parse(value.slice(value.indexOf("{"))) as Record<string, unknown>;

const realFetch = globalThis.fetch;
const usersApi = clerkClient.users as unknown as { getUserList: (query?: unknown) => Promise<unknown> };
const originalGetUserList = usersApi.getUserList;
const previousOwner = process.env.LUME_INITIAL_ADMIN_EMAIL;
let server: ReturnType<ReturnType<typeof express>["listen"]>;
let base = "";
const pushed: string[] = [];

const chat = (c: Context, message = "Me conta o que você acha do meu dia?", onEvent?: Parameters<typeof processLuaChat>[2]) =>
  runWithAiActor({ scope, userId: c.userId }, () => processLuaChat(c, { message }, onEvent));
const api = (who: string, path: string, body?: object) => realFetch(`${base}${path}`, {
  method: body ? "PUT" : "GET", headers: { "x-test-actor": who, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}),
});
const settings = async () => (await api("owner", "/beta/ai-economy")).json() as Promise<{
  mode: string; active: boolean; refused: number; pausedReason: string | null; discountedPercent: number | null;
  before: { messages: number; usd: number | null }; now: { messages: number; usd: number | null };
  signals: Array<{ key: string; beforePercent: number | null; nowPercent: number | null }>; changes: unknown[];
}>;
const bell = async (who: string) => ((await (await api(who, "/notifications")).json()) as Array<{ kind: string }>).filter((item) => item.kind === "economia");

before(async () => {
  process.env.LUME_AI_ENABLED = "true";
  process.env.LUME_OPENAI_API_KEY = "test-only-placeholder";
  process.env.LUME_INITIAL_ADMIN_EMAIL = ownerEmail;
  process.env.LUME_LUA_WEB_SEARCH = "owner";
  usersApi.getUserList = async () => ({ data: [{ id: owner.userId, primaryEmailAddress: { emailAddress: ownerEmail } }], totalCount: 1 });
  setPushSenderForTests(async (_subscription, payload) => { pushed.push(payload); });
  await db.insert(lumePushSubscriptions).values({ id: randomUUID(), scope, userId: owner.userId, endpoint: `https://fcm.googleapis.com/${randomUUID()}`, p256dh: "x", auth: "y" });
  await db.insert(lumeParticipants).values({ id: participantId, scope, ownerId: participant.userId, name: "Pessoa Fictícia", email: `${participantId}@example.invalid` });
  await db.insert(lumeConsents).values([owner, admin, participant].map((who) => ({
    id: randomUUID(), scope, userId: who.userId, participantId: null, termVersion: currentBetaTermVersion(), acceptedAt: new Date(),
  })));
  await db.insert(lumeLuaMemories).values({ id: randomUUID(), scope, ownerId: participant.userId, kind: "fato", source: "chat", text: "Prefere estudar cedo." });
  globalThis.fetch = (async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url !== "https://api.openai.com/v1/responses") return realFetch(input, init);
    const body = JSON.parse(String(init?.body)) as Body;
    bodies.push(body);
    if (body.tools?.[0]?.name === "classify_care_risk") {
      return Response.json({ output: [{ type: "function_call", name: "classify_care_risk", arguments: JSON.stringify({ risk: false }) }] });
    }
    if (refuse === "tudo" || (refuse === "guardado" && isStored(body))) return Response.json({ error: { code: "unknown_parameter" } }, { status: 400 });
    const response = {
      id: `r-${bodies.length}`,
      output: useTool && !body.previous_response_id
        ? [{ type: "function_call", call_id: "c1", name: "ver_agenda", arguments: JSON.stringify({ dataInicial: null, dataFinal: null }) }]
        : [{ type: "message", content: [{ type: "output_text", text: "Eu começaria pelo relatório." }] }],
      usage: { input_tokens: 7500, output_tokens: 100, input_tokens_details: { cached_tokens: isStored(body) ? 7000 : 0 } },
    };
    if (!body.stream) return Response.json(response);
    return new Response([{ type: "response.output_text.delta", delta: "Eu começaria pelo relatório." }, { type: "response.completed", response }]
      .map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "Content-Type": "text/event-stream" } });
  }) as typeof fetch;
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { res.locals.lume = actors[req.get("x-test-actor") ?? ""]; next(); });
  app.use(betaRoutes, attentionRoutes);
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(error instanceof HttpError ? error.status : error instanceof ZodError ? 400 : 500).json({ error: String(error) });
  });
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

beforeEach(async () => {
  await flushAiUsage();
  await db.delete(lumeAiUsage).where(eq(lumeAiUsage.scope, scope));
  await db.delete(lumeAiEconomyChanges).where(eq(lumeAiEconomyChanges.scope, scope));
  await settings(); // also forgets the remembered switch
  bodies = []; refuse = null; useTool = false; pushed.length = 0;
});

after(async () => {
  await flushAiUsage();
  globalThis.fetch = realFetch;
  usersApi.getUserList = originalGetUserList;
  setPushSenderForTests(null);
  delete process.env.LUME_AI_ENABLED;
  delete process.env.LUME_OPENAI_API_KEY;
  delete process.env.LUME_LUA_WEB_SEARCH;
  if (previousOwner === undefined) delete process.env.LUME_INITIAL_ADMIN_EMAIL;
  else process.env.LUME_INITIAL_ADMIN_EMAIL = previousOwner;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  for (const table of [lumeAiUsage, lumeAiEconomyChanges, lumeBetaLuaUsage, lumePushSubscriptions, lumeLuaMemories, lumeConsents, lumeParticipants]) {
    await db.delete(table).where(eq(table.scope, scope));
  }
  await pool.end();
});

test("ligada, a Lua lê os mesmos textos: só a ordem e as marcas mudam", async () => {
  await setEconomyMode(scope, owner.userId, "desligado");
  await chat(participant);
  const usual = main()[0]!;
  assert.equal(isStored(usual), false);
  bodies = [];
  await setEconomyMode(scope, owner.userId, "automatico");
  await chat(participant);
  const stored = main()[0]!;
  assert.equal("instructions" in stored, false);
  assert.equal(`${text(stored.input[0])}\n${text(stored.input[1])}`, usual.instructions, "o manual é o mesmo, palavra por palavra");
  assert.equal(text(stored.input[1]), LUA_WEB_SEARCH_OFF_INSTRUCTION, "o que é só desta mensagem fica fora da parte guardada");
  assert.deepEqual((stored.input[0]!.content as Part[])[0]!.prompt_cache_breakpoint, { mode: "explicit", ttl: "12h" });
  assert.deepEqual((stored.input[2]!.content as Part[])[0]!.prompt_cache_breakpoint, { mode: "explicit", ttl: "30m" });
  const steady = jsonOf(text(stored.input[2]));
  const current = jsonOf(text(stored.input[3]));
  assert.deepEqual(Object.keys(steady).sort(), ["memorias", "sobreAPessoa", "visibleDestinations"]);
  const { horarioAtual: _a, ...before } = jsonOf(text(usual.input[0]));
  const { horarioAtual: _b, ...after } = { ...steady, ...current };
  assert.deepEqual(after, before, "nada do contexto se perde");
  assert.deepEqual(stored.input.at(-1), usual.input.at(-1));
  assert.deepEqual([stored.tools, stored.tool_choice, stored.model, stored.max_output_tokens], [usual.tools, usual.tool_choice, usual.model, usual.max_output_tokens]);
  assert.equal(text(stored.input[0]).includes("Prefere estudar cedo"), false, "nada da pessoa vai na parte guardada por 12 horas");
});

test("a parte guardada é igual para pessoas diferentes, e a consulta seguinte não repete o manual", async () => {
  useTool = true;
  await chat(participant);
  await chat(admin);
  const [first, followUp, other] = main() as [Body, Body, Body];
  assert.deepEqual(first.input[0], other.input[0]);
  assert.deepEqual(first.tools, other.tools);
  assert.equal(followUp.previous_response_id !== undefined, true);
  assert.equal("instructions" in followUp, false);
  await flushAiUsage();
  assert.ok((await db.select().from(lumeAiUsage).where(eq(lumeAiUsage.scope, scope))).filter((row) => row.purpose === "conversa").every((row) => row.economy === true));
});

test("com busca na internet, a regra da busca vem depois da marca e o manual guardado é o mesmo", async () => {
  await chat(participant);
  await chat(owner);
  const [plain, searching] = main() as [Body, Body];
  assert.ok(searching.tools!.length > plain.tools!.length);
  assert.deepEqual(searching.input[0], plain.input[0]);
  assert.equal(searching.input[1]!.content, LUA_WEB_SEARCH_INSTRUCTION);
});

test("comando rápido fica como sempre", async () => {
  await chat(participant, "Anota comprar pão");
  assert.equal(isStored(main()[0]!), false);
  assert.ok(main()[0]!.instructions);
});

test("recusa da OpenAI: a mesma mensagem sai do jeito de sempre, inteira, com e sem texto ao vivo", async () => {
  refuse = "guardado";
  useTool = true;
  const reply = await chat(participant);
  assert.equal(reply.message, "Eu começaria pelo relatório.");
  await flushAiUsage();
  assert.equal((await settings()).refused, 1);
  assert.deepEqual(main().map((body) => [isStored(body), Boolean(body.instructions)]), [[true, false], [false, true], [false, true]], "a consulta seguinte leva o manual");
  bodies = []; useTool = false;
  const deltas: string[] = [];
  await chat(participant, undefined, (event) => { if (event.type === "delta") deltas.push(event.text ?? ""); });
  assert.equal(deltas.join(""), "Eu começaria pelo relatório.", "o texto não aparece duas vezes");
});

test("cinco recusas seguidas: a Central desliga, avisa uma vez e só volta quando a dona liga", async () => {
  refuse = "guardado";
  for (let index = 0; index < 4; index++) { await chat(participant); await flushAiUsage(); }
  assert.equal((await settings()).active, true);
  await Promise.all([chat(participant), chat(admin)]);
  await flushAiUsage();
  const paused = await settings();
  assert.deepEqual([paused.mode, paused.active, paused.pausedReason, paused.changes.length], ["automatico", false, "recusas", 1]);
  assert.equal(pushed.length, 1);
  assert.doesNotMatch(pushed[0]!, /Fictícia|relatório/);
  assert.deepEqual([(await bell("owner")).length, (await bell("admin")).length, (await bell("participant")).length], [1, 0, 0]);

  bodies = []; refuse = null;
  await chat(participant);
  assert.equal(isStored(main()[0]!), false, "desligada, nem tenta");
  assert.equal((await api("owner", "/beta/ai-economy", { mode: "automatico" })).status, 200);
  assert.equal((await bell("owner")).length, 0);
  bodies = [];
  await chat(participant);
  await flushAiUsage();
  assert.equal(isStored(main()[0]!), true);
  assert.equal((await settings()).active, true, "as recusas antigas não contam de novo");
});

test("OpenAI fora do ar não é culpa da economia; no sempre ligada ela nunca desliga", async () => {
  refuse = "tudo";
  for (let index = 0; index < 6; index++) await assert.rejects(chat(participant));
  await flushAiUsage();
  assert.equal((await settings()).active, true);
  await setEconomyMode(scope, owner.userId, "ligado");
  refuse = "guardado";
  for (let index = 0; index < 6; index++) await chat(participant);
  await flushAiUsage();
  assert.deepEqual([(await settings()).active, pushed.length], [true, 0]);
});

const MODEL = "gpt-6.2-astra";
const row = (patch: Partial<EconomyRow> = {}): EconomyRow => ({
  model: MODEL, ok: true, errorKind: null, latencyMs: 4000, createdAt: new Date(), inputTokens: 9000, cachedInputTokens: 7000,
  cacheWrite30mTokens: 1500, cacheWrite12hTokens: 0, ...patch,
});
const many = (count: number, patch: Partial<EconomyRow> = {}) => Array.from({ length: count }, () => row(patch));

test("regras: falhas, lentidão e desconto que não vem; com poucos dados, nada muda", () => {
  const usual = new Map([[MODEL, many(20).map(() => 4000)]]);
  const none = () => 0;
  assert.equal(economyPause(many(20), usual, none), null);
  assert.equal(economyPause(many(4, { ok: false, errorKind: ECONOMY_REFUSED }), usual, none), null);
  const failing = [...many(5, { ok: false, errorKind: "connection" }), ...many(5)];
  assert.equal(economyPause(failing, usual, none), "falhas");
  assert.equal(economyPause(failing, usual, () => 5), null, "as outras chamadas também falharam: é a OpenAI");
  assert.equal(economyPause(many(20, { latencyMs: 9000 }), usual, none), "lentidao");
  assert.equal(economyPause(many(20, { latencyMs: 9000 }), new Map(), none), null, "sem comparação, não conclui");
  assert.equal(economyPause(many(20, { cachedInputTokens: 0 }), usual, none), "sem_desconto");
  assert.equal(economyPause(many(19, { cachedInputTokens: 0 }), usual, none), null);
  assert.equal(economyPause([...many(19), row({ cachedInputTokens: 0, cacheWrite12hTokens: 7000 })], usual, none), null, "guardar uma vez faz parte");
});

test("só a conta dona muda; a equipe vê; o painel compara o antes e o agora", async () => {
  assert.equal((await api("admin", "/beta/ai-economy", { mode: "desligado" })).status, 403);
  assert.equal((await api("participant", "/beta/ai-economy")).status, 403);
  assert.equal((await api("admin", "/beta/ai-economy")).status, 200);
  assert.equal((await api("owner", "/beta/ai-economy", { mode: "talvez" })).status, 400);
  await setEconomyMode(scope, owner.userId, "desligado");
  await chat(participant);
  await setEconomyMode(scope, owner.userId, "automatico");
  await db.insert(lumeBetaLuaUsage).values(Array.from({ length: 10 }, (_, index) => ({
    id: randomUUID(), scope, eventDate: "2026-12-20", kind: "task_proposal" as const, referenceId: randomUUID(), actorHash: "x",
    outcome: index < 8 ? "confirmed" as const : "cancelled" as const, createdAt: new Date(Date.now() - 86_400_000),
  })));
  await chat(participant);
  await flushAiUsage();
  const now = await settings();
  assert.deepEqual([now.before.messages, now.now.messages, now.discountedPercent], [1, 1, 93]);
  assert.ok(now.now.usd! < now.before.usd! / 3);
  assert.deepEqual(now.signals, [{ key: "propostas", beforePercent: 80, nowPercent: null }, { key: "combinados", beforePercent: null, nowPercent: null }]);
});
