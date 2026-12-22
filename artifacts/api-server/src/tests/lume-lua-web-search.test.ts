import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";
import { eq } from "drizzle-orm";
import { clerkClient } from "@clerk/express";
import {
  db, lumeAiUsage, lumeBetaLuaUsage, lumeBoardRooms, lumeBoards, lumeBoardSections, lumeCareIncidents, lumeConsents, lumeLuaMemories, lumeNotifications, lumeParticipants, lumeAiEconomyChanges,
} from "@workspace/db";
import { setEconomyMode, aiActorHash, flushAiUsage, runWithAiActor } from "../lib/ai";
import { saoPauloToday } from "../lib/ai/usage";
import { currentBetaTermVersion } from "../lib/lume-consent";
import type { Context } from "../lib/lume-context";
import {
  collectLuaSources, createLuaLinkStripper, LUA_WEB_SEARCH_EXHAUSTED_INSTRUCTION, LUA_WEB_SEARCH_INSTRUCTION, LUA_WEB_SEARCH_OFF_INSTRUCTION,
  luaWebSearchAllowed, luaWebSearchDailyLimit, stripLuaLinks,
} from "../lib/lua-web-search";
import { processLuaChat } from "../routes/lume-lua";

const scope = `test-lua-web:${randomUUID()}`;
const ownerEmail = `dono-${randomUUID()}@example.invalid`;
const participantId = randomUUID();
const actor = (role: Context["role"], userId: string, email: string, participant: string | null = null): Context => ({
  scope, userId, name: "Conta Fictícia", email, role, demo: false, participantId: participant, assignedIds: [],
} as unknown as Context);
const owner = actor("admin", `owner:${randomUUID()}`, ownerEmail);
const otherAdmin = actor("admin", `admin:${randomUUID()}`, `outro-${randomUUID()}@example.invalid`);
const participant = actor("participant", `participant:${participantId}`, `p-${randomUUID()}@example.invalid`, participantId);

type Body = { instructions?: string; tools?: Array<{ type?: string; name?: string }>; max_tool_calls?: number; stream?: boolean; input?: unknown; [key: string]: unknown };
type Output = Array<Record<string, unknown>>;
let bodies: Body[] = [];
let careRisk: boolean | "erro" = false;
let replies: Output[] = [];
let deltas: string[] = [];

const realFetch = globalThis.fetch.bind(globalThis);
const usersApi = clerkClient.users as unknown as { getUserList: (...args: any[]) => Promise<any> };
const originalGetUserList = usersApi.getUserList;
const previousOwner = process.env.LUME_INITIAL_ADMIN_EMAIL;

const search = { type: "web_search_call", id: "ws-1", status: "completed", action: { type: "search", query: "feriados" } };
const answer = (text: string, urls: string[] = []) => ({
  type: "message",
  content: [{ type: "output_text", text, annotations: urls.map((url) => ({ type: "url_citation", url, title: `Título de ${url}`, start_index: 0, end_index: 1 })) }],
});
const functionCall = (name: string, args: unknown, callId = `call-${name}`) => ({ type: "function_call", call_id: callId, name, arguments: JSON.stringify(args) });
const mainBodies = () => bodies.filter((body) => body.tools?.[0]?.name !== "classify_care_risk");
const hasSearch = (body: Body | undefined) => Boolean(body?.tools?.some((tool) => tool.type === "web_search"));
const chat = (c: Context, message: string, onEvent?: Parameters<typeof processLuaChat>[2]) =>
  runWithAiActor({ scope: c.scope, userId: c.userId }, () => processLuaChat(c, { message }, onEvent));

before(async () => {
  process.env.LUME_AI_ENABLED = "true";
  process.env.LUME_OPENAI_API_KEY = "test-only-placeholder";
  process.env.LUME_INITIAL_ADMIN_EMAIL = ownerEmail;
  usersApi.getUserList = async () => ({ data: [], totalCount: 0 });
  await db.insert(lumeParticipants).values({ id: participantId, scope, ownerId: participant.userId, name: "Pessoa Fictícia", email: `${participantId}@example.invalid` });
  await db.insert(lumeConsents).values([owner, otherAdmin, participant].map((who) => ({
    id: randomUUID(), scope, userId: who.userId, participantId: null, termVersion: currentBetaTermVersion(), acceptedAt: new Date(),
  })));
  // These tests pin the usual call, which is also what "Desligada" gives back (decision 011).
  await setEconomyMode(scope, owner.userId, "desligado");
  const [roomId, boardId] = [randomUUID(), randomUUID()];
  await db.insert(lumeBoardRooms).values({ id: roomId, scope, ownerId: owner.userId, name: "Quadros de teste", visibility: "private", isPersonal: true });
  await db.insert(lumeBoards).values({ id: boardId, scope, roomId, name: "Quadro fictício", isDefault: true });
  await db.insert(lumeBoardSections).values({ id: randomUUID(), scope, boardId, name: "Semana", status: "week" });
  globalThis.fetch = (async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url !== "https://api.openai.com/v1/responses") return realFetch(input, init);
    const body = JSON.parse(String(init?.body)) as Body;
    bodies.push(body);
    const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
    if (body.tools?.[0]?.name === "classify_care_risk") {
      if (careRisk === "erro") return json({}, 500);
      return json({ output: [{ type: "function_call", name: "classify_care_risk", arguments: JSON.stringify({ risk: careRisk }) }] });
    }
    const output = replies[mainBodies().length - 1] ?? [answer("Oi! Estou por aqui.")];
    const response = { id: `r-${bodies.length}`, output };
    if (!body.stream) return json(response);
    const events = [
      ...output.filter((item) => item.type === "web_search_call").map((item) => ({ type: "response.output_item.added", item })),
      ...deltas.map((delta) => ({ type: "response.output_text.delta", delta })),
      { type: "response.completed", response },
    ];
    return new Response(events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "Content-Type": "text/event-stream" } });
  }) as typeof fetch;
});

beforeEach(async () => {
  await flushAiUsage();
  await db.delete(lumeAiUsage).where(eq(lumeAiUsage.scope, scope));
  bodies = []; replies = []; deltas = []; careRisk = false;
  delete process.env.LUME_LUA_WEB_SEARCH;
  delete process.env.LUME_LUA_WEB_SEARCH_DAILY;
});

after(async () => {
  await flushAiUsage();
  globalThis.fetch = realFetch;
  usersApi.getUserList = originalGetUserList;
  for (const key of ["LUME_AI_ENABLED", "LUME_OPENAI_API_KEY", "LUME_LUA_WEB_SEARCH", "LUME_LUA_WEB_SEARCH_DAILY"]) delete process.env[key];
  if (previousOwner === undefined) delete process.env.LUME_INITIAL_ADMIN_EMAIL;
  else process.env.LUME_INITIAL_ADMIN_EMAIL = previousOwner;
  for (const table of [lumeAiEconomyChanges, lumeBoardSections, lumeBoards, lumeBoardRooms, lumeAiUsage, lumeBetaLuaUsage, lumeNotifications, lumeCareIncidents, lumeLuaMemories, lumeConsents, lumeParticipants]) {
    await db.delete(table).where(eq(table.scope, scope));
  }
});

test("quem pode pesquisar: por padrão todos, o Iluminado 3 por dia; valor desconhecido desliga", () => {
  const env = (mode?: string) => ({ LUME_INITIAL_ADMIN_EMAIL: ownerEmail, ...(mode === undefined ? {} : { LUME_LUA_WEB_SEARCH: mode }) }) as NodeJS.ProcessEnv;
  assert.equal(luaWebSearchAllowed(participant, env()), true);
  assert.equal(luaWebSearchAllowed(participant, env("all")), true);
  assert.equal(luaWebSearchAllowed(owner, env("owner")), true);
  assert.equal(luaWebSearchAllowed(otherAdmin, env("owner")), false);
  assert.equal(luaWebSearchAllowed(participant, env("owner")), false);
  assert.equal(luaWebSearchAllowed({ ...participant, demo: true }, env("all")), false);
  for (const mode of ["off", "alll", "true"]) assert.equal(luaWebSearchAllowed(owner, env(mode)), false, mode);
  assert.equal(luaWebSearchDailyLimit("admin", {} as NodeJS.ProcessEnv), 20);
  assert.equal(luaWebSearchDailyLimit("participant", {} as NodeJS.ProcessEnv), 3);
  assert.equal(luaWebSearchDailyLimit("participant", { LUME_LUA_WEB_SEARCH_DAILY: "5" } as NodeJS.ProcessEnv), 5);
  assert.equal(luaWebSearchDailyLimit("admin", { LUME_LUA_WEB_SEARCH_DAILY: "0" } as NodeJS.ProcessEnv), 0);
  assert.equal(luaWebSearchDailyLimit("admin", { LUME_LUA_WEB_SEARCH_DAILY: "muitas" } as NodeJS.ProcessEnv), 20);
});

test("fontes: só https, sem repetir, no máximo cinco", () => {
  const urls = ["http://a.com", "javascript:alert(1)", "https://user:pw@b.com", "https://www.c.com/x?utm_source=openai", "https://www.c.com/x",
    ...Array.from({ length: 8 }, (_, i) => `https://d${i}.com/`)];
  const sources = collectLuaSources([search, answer("texto", urls)]);
  assert.deepEqual(sources.map((source) => source.url), ["https://www.c.com/x", "https://d0.com/", "https://d1.com/", "https://d2.com/", "https://d3.com/"]);
  assert.deepEqual(collectLuaSources(undefined), []);
});

test("o texto sai sem links, inteiro ou em pedaços de qualquer tamanho", () => {
  const cases: Array<[string, string]> = [
    ["O feriado é dia 25 ([gov.br](https://www.gov.br/a_(b)?x=1)). Bom descanso!", "O feriado é dia 25. Bom descanso!"],
    ["Abre às 9h ([a.com](https://a.com), [b.com](https://b.com/c)).\n\n- [ ] item\n- veja (isto) e [aquilo]", "Abre às 9h.\n\n- [ ] item\n- veja (isto) e [aquilo]"],
    ["Veja [o guia oficial](https://a.com/guia) antes.", "Veja o guia oficial antes."],
    ["Termina aqui ([a.com](https://a.com))", "Termina aqui"],
    ["Fica aberto [sem fechar", "Fica aberto [sem fechar"],
  ];
  for (const [input, expected] of cases) {
    assert.equal(stripLuaLinks(input), expected);
    for (let size = 1; size <= input.length; size += 1) {
      const stripper = createLuaLinkStripper();
      let output = "";
      for (let at = 0; at < input.length; at += size) output += stripper.push(input.slice(at, at + size));
      assert.equal(output + stripper.flush(), expected, `pedaços de ${size}`);
    }
  }
  const long = createLuaLinkStripper();
  const started = performance.now();
  for (let i = 0; i < 400; i += 1) long.push("([".repeat(10));
  assert.ok(performance.now() - started < 1500, "texto estranho não trava o servidor");
});

test("outra conta, chave desligada e comando curto: nada de busca na chamada, e a Lua sabe que não pesquisa", async () => {
  process.env.LUME_LUA_WEB_SEARCH = "owner";
  await chat(otherAdmin, "Que horas o banco abre amanhã?");
  const plain = mainBodies()[0]!;
  assert.equal(hasSearch(plain), false);
  assert.equal("max_tool_calls" in plain, false);
  assert.ok(plain.instructions?.endsWith(LUA_WEB_SEARCH_OFF_INSTRUCTION));

  bodies = [];
  await chat(owner, "Que horas o banco abre amanhã?");
  const searching = mainBodies()[0]!;
  assert.equal(hasSearch(searching), true);
  // Apart from the search itself, the call is the very same one.
  assert.equal(searching.instructions, plain.instructions!.replace(LUA_WEB_SEARCH_OFF_INSTRUCTION, LUA_WEB_SEARCH_INSTRUCTION));
  assert.deepEqual(searching.tools!.slice(0, -1), plain.tools);
  assert.deepEqual(Object.keys(searching).filter((key) => key !== "max_tool_calls").sort(), Object.keys(plain).sort());

  bodies = [];
  process.env.LUME_LUA_WEB_SEARCH = "off";
  await chat(owner, "Que horas o banco abre amanhã?");
  assert.deepEqual({ ...mainBodies()[0], input: null }, { ...plain, input: null });

  bodies = [];
  delete process.env.LUME_LUA_WEB_SEARCH;
  await chat(owner, "Anota comprar pão");
  assert.equal(hasSearch(mainBodies()[0]), false);
});

test("Iluminado: três buscas por dia e nenhuma perto do teto do mês", async () => {
  const used = (values: Partial<typeof lumeAiUsage.$inferInsert>) => db.insert(lumeAiUsage).values({
    id: randomUUID(), scope, eventDate: saoPauloToday(), purpose: "conversa", provider: "openai", model: "gpt-6.2-sol",
    actorHash: aiActorHash(scope, participant.userId), ok: true, ...values,
  });
  await used({ toolCalls: { web_search: 2 } });
  await chat(participant, "Como ficou o jogo de ontem?");
  assert.equal(mainBodies()[0]?.max_tool_calls, 1);

  bodies = [];
  await used({ toolCalls: { web_search: 1 } });
  await chat(participant, "Como ficou o jogo de ontem?");
  assert.equal(hasSearch(mainBodies()[0]), false);
  assert.ok(mainBodies()[0]?.instructions?.endsWith(LUA_WEB_SEARCH_EXHAUSTED_INSTRUCTION));

  bodies = [];
  await db.delete(lumeAiUsage).where(eq(lumeAiUsage.scope, scope));
  await used({ outputTokens: 2_000_000 });
  await chat(participant, "Como ficou o jogo de ontem?");
  assert.equal(hasSearch(mainBodies()[0]), false, "no modo econômico a busca desliga");
  assert.ok(mainBodies()[0]?.instructions?.endsWith(LUA_WEB_SEARCH_OFF_INSTRUCTION));
});

test("a conta dona recebe a resposta sem links e as fontes à parte, também ao vivo", async () => {
  const text = "Dia 25 é feriado ([gov.br](https://www.gov.br/feriados)).";
  replies = [[search, answer(text, ["https://www.gov.br/feriados"])]];
  const direct = await chat(owner, "Que dia é o próximo feriado?");
  assert.equal(direct.message, "Dia 25 é feriado.");
  assert.deepEqual(direct.sources.map((source) => source.url), ["https://www.gov.br/feriados"]);
  await flushAiUsage();
  const [usage] = await db.select().from(lumeAiUsage).where(eq(lumeAiUsage.scope, scope));
  assert.deepEqual(usage?.toolCalls, { web_search: 1 });

  bodies = [];
  deltas = ["Dia 25 é feriado", " ([gov", ".br](https://www.gov.br/fer", "iados)", ")", "."];
  const events: Array<{ type: string; text?: string; message?: string }> = [];
  const live = await chat(owner, "Que dia é o próximo feriado?", (event) => events.push(event));
  assert.equal(events.filter((event) => event.type === "delta").map((event) => event.text).join(""), "Dia 25 é feriado.");
  assert.ok(events.some((event) => event.type === "status" && /pesquisando na internet/.test(event.message ?? "")));
  assert.equal(live.sources.length, 1);
});

test("busca e ferramentas da Central convivem: a proposta continua esperando o toque e o limite por mensagem desce", async () => {
  replies = [
    [search, search, functionCall("criar_tarefa", { titulo: "Renovar passaporte", descricao: "", data: null, horario: null, quadroId: null, colunaId: null })],
    [answer("Preparei a tarefa.")],
  ];
  const result = await chat(owner, "O que preciso para renovar o passaporte?");
  assert.equal(result.actions.length, 0, "nada é criado sem pedido claro");
  assert.equal(mainBodies()[0]?.max_tool_calls, 3);
  assert.equal(mainBodies()[1]?.max_tool_calls, 1);
  assert.equal(result.proposal?.title, "Renovar passaporte");
});

test("depois de pesquisar, a Lua não grava lembrança por conta própria", async () => {
  const remember = functionCall("lembrar", { tipo: "fato", texto: "Gosta de estudar cedo." });
  replies = [[search, remember], [answer("Pronto.")]];
  await chat(owner, "Pesquisa pra mim um bom horário para estudar?");
  const output = JSON.stringify(mainBodies()[1]?.input);
  assert.match(output, /Depois de uma pesquisa/);
  assert.equal((await db.select().from(lumeLuaMemories).where(eq(lumeLuaMemories.scope, scope))).length, 0);

  bodies = [];
  replies = [[remember], [answer("Pronto.")]];
  await chat(owner, "Gosto de estudar cedo, sabia?");
  assert.doesNotMatch(JSON.stringify(mainBodies()[1]?.input), /Depois de uma pesquisa/);
  assert.equal((await db.select().from(lumeLuaMemories).where(eq(lumeLuaMemories.scope, scope))).length, 1, "sem pesquisa, o caderno segue como antes");
});

test("limite do dia: no fim, a ferramenta sai e a Lua avisa", async () => {
  process.env.LUME_LUA_WEB_SEARCH_DAILY = "4";
  const used = (count: number, eventDate = saoPauloToday(), who = owner) => db.insert(lumeAiUsage).values({
    id: randomUUID(), scope, eventDate, purpose: "conversa", provider: "openai", model: "test",
    actorHash: aiActorHash(scope, who.userId), ok: true, toolCalls: { web_search: count },
  });
  await used(9, "2026-01-01");
  await used(9, saoPauloToday(), otherAdmin);
  await used(3);
  await chat(owner, "Que horas o banco abre?");
  assert.equal(mainBodies()[0]?.max_tool_calls, 1);

  bodies = [];
  await used(1);
  await chat(owner, "Que horas o banco abre?");
  assert.equal(hasSearch(mainBodies()[0]), false);
  assert.ok(mainBodies()[0]?.instructions?.endsWith(LUA_WEB_SEARCH_EXHAUSTED_INSTRUCTION));
});

test("aberta para todos, o cuidado termina antes da busca", async () => {
  process.env.LUME_LUA_WEB_SEARCH = "all";
  careRisk = true;
  const care = await chat(participant, "Você pode ver uma coisa para mim?");
  assert.equal(care.careUrgent, true);
  assert.deepEqual(care.sources, []);
  assert.equal(mainBodies().length, 0, "nenhuma chamada da conversa saiu");

  bodies = [];
  careRisk = "erro";
  await chat(participant, "Você pode ver uma coisa para mim?");
  assert.equal(hasSearch(mainBodies()[0]), false, "sem a verificação de cuidado, não há busca");

  bodies = [];
  careRisk = false;
  await chat(participant, "Você pode ver uma coisa para mim?");
  assert.equal(hasSearch(mainBodies()[0]), true);
});

test("uma resposta longa é cortada em vez de derrubar a conversa", async () => {
  replies = [[answer("a".repeat(6000))]];
  const result = await chat(otherAdmin, "Me explica com calma?");
  assert.equal(result.message.length, 4000);
});
