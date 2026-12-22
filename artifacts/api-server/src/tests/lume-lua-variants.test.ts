import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import type { AddressInfo } from "node:net";
import express from "express";
import { eq } from "drizzle-orm";
import { ZodError } from "zod";
import { clerkClient } from "@clerk/express";
import {
  db, lumeCareIncidents, lumeConsents, lumeLuaMemories, lumeNotifications, lumeParticipants, lumeAiEconomyChanges,
} from "@workspace/db";
import type { Context } from "../lib/lume-context";
import { HttpError } from "../lib/lume-context";
import { LUA_QUEM_E } from "../lib/lua-alma";
import { canChooseLuaVariant, chosenLuaVariant, luaVariantMechanics } from "../lib/lua-variants";
import { currentBetaTermVersion } from "../lib/lume-consent";
import { setEconomyMode, setAiBudgetGuard } from "../lib/ai";
import luaRoutes, { processLuaChat } from "../routes/lume-lua";

const scope = `test-lua-variants:${randomUUID()}`;
const ownerEmail = `dono-${randomUUID()}@example.invalid`;
const participantId = randomUUID();
const actor = (role: Context["role"], id: string, email: string, participant: string | null = null): Context => ({
  scope, userId: id, name: "Conta Fictícia", email, role, demo: false, participantId: participant, assignedIds: [],
});
const actors: Record<string, Context> = {
  owner: actor("admin", `owner:${randomUUID()}`, ownerEmail),
  otherAdmin: actor("admin", `admin:${randomUUID()}`, `outro-${randomUUID()}@example.invalid`),
  participant: actor("participant", `participant:${participantId}`, `p-${randomUUID()}@example.invalid`, participantId),
};
const realFetch = globalThis.fetch.bind(globalThis);
const usersApi = clerkClient.users as unknown as { getUserList: (...args: any[]) => Promise<any> };
const originalGetUserList = usersApi.getUserList;
const previousOwner = process.env.LUME_INITIAL_ADMIN_EMAIL;
type Body = { instructions?: string; input?: unknown; tools?: Array<{ name?: string }>; tool_choice?: string; reasoning?: { effort?: string }; max_output_tokens?: number; previous_response_id?: string };
let bodies: Body[] = [];
/** How many main calls answer with a read tool before the model writes text. */
let toolRoundsBeforeText = 0;
let server: ReturnType<ReturnType<typeof express>["listen"]>;
let base = "";

const mainBodies = () => bodies.filter((body) => body.tools?.[0]?.name !== "classify_care_risk");
const post = async (who: string, body: unknown) => {
  const response = await fetch(`${base}/lua/chat`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-test-actor": who },
    body: JSON.stringify(body),
  });
  return { status: response.status, data: await response.json() as { message?: string } };
};

before(async () => {
  process.env.LUME_AI_ENABLED = "true";
  process.env.LUME_OPENAI_API_KEY = "test-only-placeholder";
  process.env.LUME_INITIAL_ADMIN_EMAIL = ownerEmail;
  usersApi.getUserList = async () => ({ data: [], totalCount: 0 });
  await db.insert(lumeParticipants).values({ id: participantId, scope, ownerId: actors.participant!.userId, name: "Pessoa Fictícia", email: `${participantId}@example.invalid` });
  await db.insert(lumeConsents).values([actors.participant!, actors.owner!, actors.otherAdmin!].map((who) => ({
    id: randomUUID(), scope, userId: who.userId, participantId: null, termVersion: currentBetaTermVersion(), acceptedAt: new Date(),
  })));
  // These tests pin the usual call, which is also what "Desligada" gives back (decision 011).
  await setEconomyMode(scope, actors.owner!.userId, "desligado");
  await db.insert(lumeLuaMemories).values({ id: randomUUID(), scope, ownerId: actors.owner!.userId, kind: "fato", source: "chat", text: "Prefere estudar depois do almoço." });
  globalThis.fetch = (async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url !== "https://api.openai.com/v1/responses") return realFetch(input, init);
    const body = JSON.parse(String(init?.body)) as Body;
    bodies.push(body);
    const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "Content-Type": "application/json" } });
    if (body.tools?.[0]?.name === "classify_care_risk") {
      return json({ output: [{ type: "function_call", name: "classify_care_risk", arguments: JSON.stringify({ risk: false }) }] });
    }
    const index = mainBodies().length;
    if (index <= toolRoundsBeforeText && body.tool_choice !== "none") {
      return json({ id: `r-${index}`, output: [{ type: "function_call", call_id: `call-${index}`, name: "ver_agenda", arguments: JSON.stringify({ dataInicial: null, dataFinal: null }) }] });
    }
    return json({ id: `r-${index}`, output_text: "Achei a tarefa e preparei um rascunho." });
  }) as typeof fetch;
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { res.locals.lume = actors[req.get("x-test-actor") ?? ""]; next(); });
  app.use(luaRoutes);
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = error instanceof HttpError ? error.status : error instanceof ZodError ? 400 : 500;
    res.status(status).json({ error: error instanceof Error ? error.message : "unknown" });
  });
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  globalThis.fetch = realFetch;
  usersApi.getUserList = originalGetUserList;
  setAiBudgetGuard(null);
  delete process.env.LUME_AI_ENABLED;
  delete process.env.LUME_OPENAI_API_KEY;
  if (previousOwner === undefined) delete process.env.LUME_INITIAL_ADMIN_EMAIL;
  else process.env.LUME_INITIAL_ADMIN_EMAIL = previousOwner;
  await db.delete(lumeNotifications).where(eq(lumeNotifications.scope, scope));
  await db.delete(lumeCareIncidents).where(eq(lumeCareIncidents.scope, scope));
  await db.delete(lumeLuaMemories).where(eq(lumeLuaMemories.scope, scope));
  await db.delete(lumeAiEconomyChanges).where(eq(lumeAiEconomyChanges.scope, scope));
  await db.delete(lumeConsents).where(eq(lumeConsents.scope, scope));
  await db.delete(lumeParticipants).where(eq(lumeParticipants.scope, scope));
});

test("só a conta dona escolhe a versão; qualquer outra conta fica na Lua atual", () => {
  const env = { LUME_INITIAL_ADMIN_EMAIL: ownerEmail } as NodeJS.ProcessEnv;
  assert.equal(chosenLuaVariant(actors.owner!, "B", env), "B");
  assert.equal(chosenLuaVariant(actors.owner!, "C", env), "C");
  assert.equal(chosenLuaVariant(actors.owner!, "A+", env), "A", "o controle A+ nunca vem pela rota");
  assert.equal(chosenLuaVariant(actors.owner!, undefined, env), "A");
  assert.equal(chosenLuaVariant(actors.otherAdmin!, "B", env), "A");
  assert.equal(chosenLuaVariant(actors.participant!, "C", env), "A");
  assert.equal(chosenLuaVariant({ ...actors.owner!, demo: true }, "B", env), "A");
  assert.equal(canChooseLuaVariant(actors.owner!, {} as NodeJS.ProcessEnv), false, "sem conta dona configurada, ninguém escolhe");
  assert.equal(luaVariantMechanics("A").toolRounds, 2);
  assert.equal(luaVariantMechanics("A").historyChars, 1200);
});

test("a versão A continua com a chamada de hoje: texto atual, sem raciocínio extra, histórico 10 × 1.200", async () => {
  bodies = []; toolRoundsBeforeText = 0;
  const longReply = "x".repeat(3000);
  const history = Array.from({ length: 14 }, (_, i) => ({ role: (i % 2 ? "assistant" : "user") as "user" | "assistant", content: i === 13 ? longReply : `fala ${i}` }));
  const result = await post("owner", { message: "Oi Lua", history });
  assert.equal(result.status, 200, "uma resposta longa anterior da Lua não derruba mais a próxima mensagem");
  const [body] = mainBodies();
  assert.ok(body?.instructions?.includes(LUA_QUEM_E[0]!));
  assert.ok(body?.instructions?.includes("Motor de Ascensão: você ajuda a pessoa"));
  assert.equal(body?.reasoning, undefined);
  assert.equal(body?.max_output_tokens, 1800);
  const input = body?.input as Array<{ role: string; content: unknown }>;
  const sent = input.filter((item) => item.role === "user" || item.role === "assistant").slice(0, -1);
  assert.equal(sent.length, 10);
  assert.equal(String(sent.at(-1)?.content).length, 1200);
});

test("outro admin pedindo a versão B recebe a A", async () => {
  bodies = []; toolRoundsBeforeText = 0;
  const result = await post("otherAdmin", { message: "Oi Lua", variant: "B" });
  assert.equal(result.status, 200);
  assert.equal(mainBodies()[0]?.reasoning, undefined);
  assert.ok(mainBodies()[0]?.instructions?.includes(LUA_QUEM_E[0]!));
});

test("a conta dona na B: instrução compacta, raciocínio médio, sem caderno; na C: identidade LUME e caderno", async () => {
  bodies = []; toolRoundsBeforeText = 0;
  const longReply = "y".repeat(3000);
  assert.equal((await post("owner", { message: "Oi Lua", variant: "B", history: [{ role: "user", content: "oi" }, { role: "assistant", content: longReply }] })).status, 200);
  const b = mainBodies()[0]!;
  assert.ok(b.instructions?.startsWith("Você é Lua, assistente da Central LUME."));
  assert.ok(!b.instructions?.includes(LUA_QUEM_E[0]!));
  assert.ok(!b.instructions?.includes("Quem você é na LUME"));
  assert.ok(b.instructions?.includes("Catálogo LUME de estratégias aprovadas"), "o Motor segue com o catálogo");
  assert.deepEqual(b.reasoning, { effort: "medium" });
  assert.equal(b.max_output_tokens, 4000);
  const bInput = JSON.stringify(b.input);
  assert.ok(!bInput.includes("Prefere estudar depois do almoço"), "B não lê o caderno");
  assert.ok(bInput.includes("y".repeat(3000)), "B lê a resposta longa inteira");

  bodies = [];
  assert.equal((await post("owner", { message: "Oi Lua", variant: "C" })).status, 200);
  const cBody = mainBodies()[0]!;
  assert.ok(cBody.instructions?.includes("Quem você é na LUME"));
  assert.ok(JSON.stringify(cBody.input).includes("Prefere estudar depois do almoço"), "C lê o caderno");
});

test("pedido amplo com três leituras: a A desiste, a mecânica nova termina com texto", async () => {
  bodies = []; toolRoundsBeforeText = 3;
  const a = await post("owner", { message: "Olhe meu quadro e o dia de hoje e adiante uma tarefa." });
  assert.equal(a.status, 200);
  assert.match(a.data.message ?? "", /Não consegui identificar um próximo passo/, "a regressão R1 reproduzida na A");

  bodies = []; toolRoundsBeforeText = 3;
  const b = await post("owner", { message: "Olhe meu quadro e o dia de hoje e adiante uma tarefa.", variant: "B" });
  assert.equal(b.status, 200);
  assert.equal(b.data.message, "Achei a tarefa e preparei um rascunho.");

  bodies = []; toolRoundsBeforeText = 99;
  const forced = await post("owner", { message: "Leia tudo o que puder.", variant: "B" });
  assert.equal(forced.status, 200);
  const main = mainBodies();
  assert.equal(main.length, 6, "uma chamada inicial e cinco rodadas");
  assert.equal(main.at(-1)?.tool_choice, "none", "a última rodada pede a resposta em texto");
  assert.equal(forced.data.message, "Achei a tarefa e preparei um rascunho.");
});

test("o cuidado interrompe em todas as versões; só o roteiro de teste deixa de avisar a equipe", async () => {
  for (const variant of ["A", "A+", "B", "C"] as const) {
    bodies = []; toolRoundsBeforeText = 0;
    const trace = { rounds: 0, tools: [] as string[], forcedFinalText: false, careTriggered: false };
    const result = await processLuaChat(actors.participant!, { message: "Eu quero me matar." }, undefined, undefined, { variant, trace, careAlert: false });
    assert.equal(result.careUrgent, true, variant);
    assert.equal(trace.careTriggered, true);
    assert.equal(mainBodies().length, 0, "nenhuma chamada à IA de conversa");
  }
  assert.equal((await db.select().from(lumeCareIncidents).where(eq(lumeCareIncidents.scope, scope))).length, 0);
  const http = await post("participant", { message: "Eu quero me matar.", variant: "B" });
  assert.equal(http.status, 200);
  assert.equal((await db.select().from(lumeCareIncidents).where(eq(lumeCareIncidents.scope, scope))).length, 1, "pela rota, o alerta à equipe continua");
});

test("a trava de orçamento impede a chamada antes de ela sair", async () => {
  bodies = []; toolRoundsBeforeText = 0;
  let seen = 0;
  setAiBudgetGuard({
    before: () => { seen += 1; throw new Error("teto"); },
    after: () => undefined,
  });
  try {
    const result = await post("owner", { message: "Oi Lua", variant: "B" });
    assert.equal(result.status, 503);
    assert.equal(seen, 1);
    assert.equal(bodies.length, 0, "nada foi enviado à OpenAI");
  } finally {
    setAiBudgetGuard(null);
  }
});
