import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, test } from "node:test";
import { eq } from "drizzle-orm";
import {
  db, lumeActivity, lumeAiUsage, lumeBetaLuaUsage, lumeBoardRooms, lumeBoards, lumeBoardSections, lumeConsents, lumeGoogleCalendarConnections,
  lumeLuaActions, lumeParticipants, lumePersonalCalendarEvents, lumePersonalReminders, lumeTasks,
} from "@workspace/db";
import { flushAiUsage, runWithAiActor, setEconomyMode } from "../lib/ai";
import { encryptGoogleRefreshToken } from "../lib/google-calendar-provider";
import { businessDate } from "../lib/lume-catalog";
import { currentBetaTermVersion } from "../lib/lume-consent";
import type { Context } from "../lib/lume-context";
import { luaActionExplicitlyRequested, saoPauloInstant, undoLuaAction } from "../lib/lume-lua-executor";
import { invalidateLuaTodayContext } from "../lib/lume-lua-context-cache";
import { luaToolDefinitions } from "../lib/lume-lua-tools";
import { mentionedDates, mentionedRange, mentionedTimes, oneItemOnly, onlyDate, orderAcrossTurns, settleTime, shiftDate } from "../lib/lua-when";
import { LUA_ROTA, luaCurrentInstructions, processLuaChat } from "../routes/lume-lua";
import { voiceInstructions } from "../routes/lume-voice";

const scope = `test-lua-when:${randomUUID()}`;
const participantId = randomUUID();
const person = {
  scope, userId: `participant:${participantId}`, name: "Conta Fictícia", email: `p-${participantId}@example.invalid`,
  role: "participant", demo: false, participantId, assignedIds: [],
} as unknown as Context;
const today = businessDate();
const tomorrow = shiftDate(today, 1);
const [roomId, boardId, sectionId] = [randomUUID(), randomUUID(), randomUUID()];

type Call = { type: "function_call"; call_id: string; name: string; arguments: string };
let calls: Call[] = [];
let bodies: Array<{ input?: unknown; instructions?: string; tools?: Array<{ name?: string }> }> = [];
let google: Array<{ method: string; url: string; body: any }> = [];
let googleDown = false;
const realFetch = globalThis.fetch.bind(globalThis);
const call = (name: string, args: Record<string, unknown>): Call => ({ type: "function_call", call_id: `call-${randomUUID()}`, name, arguments: JSON.stringify(args) });
const change = (tarefaId: string, data: string | null, horario: string | null, extra = {}) =>
  call("atualizar_tarefa", { tarefaId, titulo: null, descricao: null, data, horario, prioridade: null, ...extra });
const chat = (message: string, history: Array<{ role: "user" | "assistant"; content: string }> = []) =>
  runWithAiActor({ scope, userId: person.userId }, () => processLuaChat(person, { message, history }));
const toolOutputs = () => JSON.stringify(bodies.at(-1)?.input ?? "");

async function addTask(title: string, values: Partial<typeof lumeTasks.$inferInsert> = {}) {
  const taskId = randomUUID();
  await db.insert(lumeTasks).values({
    id: taskId, scope, ownerId: person.userId, title, description: "", status: "week", priority: "medium", position: 0,
    assignee: "", area: "Pessoal", visibility: "private", version: 1, ...values,
  } as typeof lumeTasks.$inferInsert);
  return taskId;
}
const read = async (taskId: string) => (await db.select().from(lumeTasks).where(eq(lumeTasks.id, taskId)))[0]!;

before(async () => {
  Object.assign(process.env, {
    LUME_AI_ENABLED: "true", LUME_OPENAI_API_KEY: "test-only-placeholder", LUME_LUA_WEB_SEARCH: "off",
    GOOGLE_OAUTH_CLIENT_ID: "test-client", GOOGLE_OAUTH_CLIENT_SECRET: "test-secret",
  });
  await db.insert(lumeParticipants).values({ id: participantId, scope, ownerId: person.userId, name: "Pessoa Fictícia", email: person.email! });
  await db.insert(lumeConsents).values({ id: randomUUID(), scope, userId: person.userId, participantId: null, termVersion: currentBetaTermVersion(), acceptedAt: new Date() });
  await setEconomyMode(scope, person.userId, "desligado");
  await db.insert(lumeBoardRooms).values({ id: roomId, scope, ownerId: person.userId, name: "Quadros de teste", visibility: "private", isPersonal: true });
  await db.insert(lumeBoards).values({ id: boardId, scope, roomId, name: "Meu quadro", isDefault: true });
  await db.insert(lumeBoardSections).values({ id: sectionId, scope, boardId, name: "Semana", status: "week" });
  globalThis.fetch = (async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
    if (url.startsWith("https://oauth2.googleapis.com/token")) return json({ access_token: "test-access", expires_in: 3600 });
    if (url.startsWith("https://www.googleapis.com/")) {
      const method = init?.method ?? "GET";
      google.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : null });
      return googleDown && method === "PATCH" ? json({}, 500) : json(method === "GET" ? { items: [] } : { id: "g" });
    }
    if (url !== "https://api.openai.com/v1/responses") return realFetch(input, init);
    const body = JSON.parse(String(init?.body));
    if (body.tools?.[0]?.name === "classify_care_risk") {
      return json({ output: [{ type: "function_call", name: "classify_care_risk", arguments: JSON.stringify({ risk: false }) }] });
    }
    bodies.push(body);
    const output = calls.length ? calls : [{ type: "message", content: [{ type: "output_text", text: "Pronto." }] }];
    calls = [];
    return json({ id: `r-${bodies.length}`, output });
  }) as typeof fetch;
});

beforeEach(async () => {
  calls = []; bodies = []; google = []; googleDown = false;
  for (const table of [lumeLuaActions, lumePersonalReminders, lumePersonalCalendarEvents, lumeGoogleCalendarConnections, lumeTasks]) {
    await db.delete(table).where(eq(table.scope, scope));
  }
});

after(async () => {
  await flushAiUsage();
  globalThis.fetch = realFetch;
  for (const key of ["LUME_AI_ENABLED", "LUME_OPENAI_API_KEY", "LUME_LUA_WEB_SEARCH", "GOOGLE_OAUTH_CLIENT_ID", "GOOGLE_OAUTH_CLIENT_SECRET"]) delete process.env[key];
  for (const table of [
    lumeLuaActions, lumePersonalReminders, lumePersonalCalendarEvents, lumeGoogleCalendarConnections, lumeTasks, lumeActivity,
    lumeBoardSections, lumeBoards, lumeBoardRooms, lumeAiUsage, lumeBetaLuaUsage, lumeConsents, lumeParticipants,
  ]) await db.delete(table).where(eq(table.scope, scope));
});

test("a tarefa que a Lua criou muda de horário na hora, só com o horário, e volta com Desfazer", async () => {
  const taskId = await addTask("Academia", { dueDate: tomorrow, dueTime: "07:00" });
  calls = [change(taskId, null, "08:00")];
  const reply = await chat("Muda a academia para as 8");
  assert.equal(reply.proposal, null, "sem toque");
  assert.equal(reply.actions.length, 1);
  assert.deepEqual([(await read(taskId)).dueDate, (await read(taskId)).dueTime], [tomorrow, "08:00"]);
  await undoLuaAction(person, reply.actions[0]!.id);
  assert.deepEqual([(await read(taskId)).dueDate, (await read(taskId)).dueTime], [tomorrow, "07:00"]);
  assert.equal((await read(taskId)).archived, false, "desfazer não arquiva a tarefa");
});

test("duas tarefas na mesma mensagem, cada uma com o seu horário", async () => {
  const gym = await addTask("Academia", { dueDate: today, dueTime: "06:00", boardId, sectionId });
  const doctor = await addTask("Médico", { dueDate: tomorrow, dueTime: "10:00" });
  calls = [change(gym, null, "07:00"), change(doctor, null, "15:00")];
  const reply = await chat("Muda a academia para às 7 e o médico para às 15");
  assert.equal(reply.actions.length, 2);
  assert.deepEqual([(await read(gym)).dueTime, (await read(doctor)).dueTime], ["07:00", "15:00"]);
  assert.deepEqual([(await read(gym)).dueDate, (await read(doctor)).dueDate], [today, tomorrow]);

  calls = [change(gym, null, "08:00"), change(doctor, shiftDate(today, 2), null)];
  await chat("Passa a academia para às 8 e o médico para depois de amanhã");
  assert.deepEqual([(await read(gym)).dueDate, (await read(gym)).dueTime], [today, "08:00"], "o dia do médico não vaza para a academia");
  assert.deepEqual([(await read(doctor)).dueDate, (await read(doctor)).dueTime], [shiftDate(today, 2), "15:00"]);
});

test("muda onde a data aparece: agenda primeiro, depois planejado; de hoje para amanhã vale o destino", async () => {
  const agenda = await addTask("Estudar", { boardId, sectionId, dueDate: tomorrow, dueTime: "20:00", agendaConfigured: true, agendaDate: today, agendaTime: "09:00" });
  const planned = await addTask("Ler", { plannedDate: today, plannedTime: "11:00", dueDate: shiftDate(today, 5) });
  calls = [change(agenda, tomorrow, null), change(planned, null, "12:00")];
  await chat("Passa o estudar de hoje para amanhã e o ler para às 12");
  const [a, p] = [await read(agenda), await read(planned)];
  assert.deepEqual([a.agendaDate, a.agendaTime, a.dueDate, a.dueTime], [tomorrow, "09:00", tomorrow, "20:00"]);
  assert.deepEqual([p.plannedDate, p.plannedTime, p.dueDate], [today, "12:00", shiftDate(today, 5)]);
});

test("o lembrete anda junto e volta junto", async () => {
  const taskId = await addTask("Remarcar exame", { dueDate: tomorrow, dueTime: "09:00" });
  const at = saoPauloInstant(tomorrow, "09:00");
  await db.insert(lumePersonalReminders).values({ id: randomUUID(), scope, userId: person.userId, taskId, actionId: randomUUID(), title: "Remarcar exame", remindAt: at });
  const reminder = async () => (await db.select().from(lumePersonalReminders).where(eq(lumePersonalReminders.taskId, taskId)))[0]!.remindAt.toISOString();
  calls = [change(taskId, null, "14:00")];
  const reply = await chat("Adia o lembrete do exame para as 14h");
  assert.equal(await reminder(), saoPauloInstant(tomorrow, "14:00").toISOString());
  await undoLuaAction(person, reply.actions[0]!.id);
  assert.equal(await reminder(), at.toISOString());
});

test("continua pedindo o toque: outra coisa além do horário, tarefa que se repete e pedido sem certeza", async () => {
  const inbox = await addTask("Dentista", { dueDate: tomorrow, dueTime: "09:00" });
  calls = [change(inbox, null, "10:00", { titulo: "Dentista da Ana" })];
  const title = await chat("Muda o dentista para as 10 e põe Dentista da Ana");
  assert.equal(title.actions.length, 0);
  assert.equal(title.proposal?.title, "Dentista da Ana", "a Entrada também aceita proposta de edição");
  assert.equal(title.proposal?.dueTime, "10:00");

  calls = [change(inbox, null, "11:00", { titulo: "Dentista", descricao: "" })];
  assert.equal((await chat("Muda o dentista para as 11")).actions.length, 1, "repetir o que não muda não é outra mudança");

  const daily = await addTask("Remédio do gato", { boardId, sectionId, agendaConfigured: true, agendaDate: today, agendaTime: "08:00", agendaFrequency: "daily", agendaStartDate: today });
  calls = [change(daily, null, "09:00")];
  const recurring = await chat("Muda o do gato para as 9");
  assert.equal(recurring.actions.length, 0);
  assert.deepEqual([recurring.proposal?.dateField, recurring.proposal?.dueDate, recurring.proposal?.dueTime], ["agenda", today, "09:00"]);

  const weekly = await addTask("Feira", { boardId, sectionId, agendaConfigured: true, agendaDate: today, agendaTime: "08:00", agendaFrequency: "weekly", agendaStartDate: today });
  calls = [change(daily, null, "09:00"), change(weekly, null, "10:00")];
  const two = await chat("Muda o do gato para as 9 e a feira para as 10");
  assert.equal(two.proposal?.dueTime, "09:00", "o primeiro cartão não é trocado pelo segundo");
  assert.match(toolOutputs(), /Só cabe uma confirmação/);

  for (const message of ["Não muda o dentista para as 8", "Acho que o dentista podia passar para as 8", "E se eu mudar o dentista para as 8?"]) {
    calls = [change(inbox, null, "08:00")];
    assert.equal((await chat(message)).actions.length, 0, message);
  }
  assert.equal((await read(inbox)).dueTime, "11:00");
});

test("sem dia, a Lua pergunta; a resposta curta completa o pedido", async () => {
  const taskId = await addTask("Ligar para o banco");
  calls = [change(taskId, null, "10:00")];
  assert.equal((await chat("Coloca ligar para o banco às 10")).actions.length, 0);
  assert.match(toolOutputs(), /ainda não tem dia/);

  calls = [change(taskId, tomorrow, "10:00")];
  const reply = await chat("Amanhã às 10", [
    { role: "user", content: "Muda o dia de ligar para o banco" }, { role: "assistant", content: "Para que dia e horário?" },
  ]);
  assert.equal(reply.actions.length, 1);
  assert.deepEqual([(await read(taskId)).dueDate, (await read(taskId)).dueTime], [tomorrow, "10:00"]);
});

test("criar vários itens: o dia de um não vai parar no outro", async () => {
  calls = [
    call("criar_tarefa", { titulo: "Academia", descricao: "", data: null, horario: null, quadroId: null, colunaId: null }),
    call("criar_tarefa", { titulo: "Médico", descricao: "", data: tomorrow, horario: "15:00", quadroId: null, colunaId: null }),
  ];
  assert.equal((await chat("Cria a tarefa academia e a tarefa médico amanhã às 15h")).actions.length, 2);
  const rows = await db.select().from(lumeTasks).where(eq(lumeTasks.scope, scope));
  const of = (title: string) => rows.filter((row) => row.title === title).map((row) => [row.dueDate, row.dueTime])[0];
  assert.deepEqual([of("Academia"), of("Médico")], [[null, null], [tomorrow, "15:00"]]);
});

test("tarefa de outra pessoa não muda, e trocar o dia nunca vira ida para a caixa de entrada", async () => {
  const foreign = await addTask("De outra pessoa", { ownerId: "outra-conta", dueDate: today, dueTime: "09:00" });
  calls = [change(foreign, null, "10:00")];
  assert.equal((await chat("Muda essa para as 10")).actions.length, 0);
  assert.match(toolOutputs(), /Não encontrei essa tarefa/);
  assert.equal((await read(foreign)).dueTime, "09:00");

  const mine = await addTask("Academia", { boardId, sectionId, dueDate: today });
  calls = [call("mover_tarefa", { tarefaId: mine, quadroId: null, colunaId: null })];
  await chat("Passa a academia para amanhã");
  assert.equal((await read(mine)).boardId, boardId);
  assert.match(toolOutputs(), /use atualizar_tarefa/);
});

test("compromisso: remarca mantendo a duração, recusa conflito, atualiza o Google e desfaz", async () => {
  await db.insert(lumeGoogleCalendarConnections).values({
    id: randomUUID(), scope, userId: person.userId, googleSubject: randomUUID(), email: person.email!, refreshTokenCiphertext: encryptGoogleRefreshToken("test-refresh"),
  });
  const eventId = randomUUID();
  const event = async () => {
    const [row] = await db.select().from(lumePersonalCalendarEvents).where(eq(lumePersonalCalendarEvents.id, eventId));
    return [row!.startsAt.toISOString(), row!.endsAt.toISOString(), row!.status];
  };
  const at = (time: string) => saoPauloInstant(tomorrow, time).toISOString();
  await db.insert(lumePersonalCalendarEvents).values([
    { id: eventId, scope, userId: person.userId, title: "Dentista", startsAt: new Date(at("10:00")), endsAt: new Date(at("11:30")), googleEventId: "lumeabc" },
    { id: randomUUID(), scope, userId: person.userId, title: "Almoço", startsAt: new Date(at("12:00")), endsAt: new Date(at("13:00")) },
  ]);
  const move = (inicio: string) => call("remarcar_compromisso", { compromissoId: eventId, data: null, inicio, fim: null });

  calls = [move("11:30")];
  assert.equal((await chat("Remarca o dentista para as 11:30")).actions.length, 0);
  assert.match(toolOutputs(), /Há conflito com “Almoço”/);

  calls = [move("13:00")];
  const reply = await chat("Remarca o dentista para as 13h");
  assert.equal(reply.actions.length, 1);
  assert.deepEqual(await event(), [at("13:00"), at("14:30"), "scheduled"], "encostar no almoço não é conflito");
  const patch = google.filter((item) => item.method === "PATCH");
  assert.equal(patch.length, 1);
  assert.match(patch[0]!.url, /lumeabc/);
  assert.equal(patch[0]!.body.start.dateTime, at("13:00"));

  await undoLuaAction(person, reply.actions[0]!.id);
  assert.deepEqual(await event(), [at("10:00"), at("11:30"), "scheduled"], "desfazer volta o horário, não cancela");
  assert.equal(google.filter((item) => item.method === "PATCH").at(-1)!.body.start.dateTime, at("10:00"));

  googleDown = true;
  calls = [move("14:00")];
  await chat("Remarca o dentista para as 14h");
  assert.deepEqual(await event(), [at("14:00"), at("15:30"), "scheduled"]);
  assert.match(toolOutputs(), /não consegui atualizar o Google/);

  await db.delete(lumeGoogleCalendarConnections).where(eq(lumeGoogleCalendarConnections.scope, scope));
  calls = [move("16:00")];
  const offline = await chat("Remarca o dentista para as 16h");
  assert.equal(offline.actions.length, 1);
  assert.deepEqual(await event(), [at("16:00"), at("17:30"), "scheduled"], "funciona também sem Google conectado");
});

test("o contexto do dia leva o código das tarefas e dos compromissos da Central", async () => {
  const taskId = await addTask("Academia", { dueDate: tomorrow, dueTime: "07:00" });
  const eventId = randomUUID();
  await db.insert(lumePersonalCalendarEvents).values({ id: eventId, scope, userId: person.userId, title: "Dentista", startsAt: saoPauloInstant(tomorrow, "10:00"), endsAt: saoPauloInstant(tomorrow, "11:00") });
  invalidateLuaTodayContext(scope, person.userId);
  await chat("Oi");
  const sent = JSON.stringify(bodies[0]!.input);
  assert.ok(sent.includes(taskId) && sent.includes(eventId));
});

test("quem deu a ordem: verbos, dúvida, negação e comentário na mesma mensagem", () => {
  for (const text of [
    "Muda a academia pras 8", "Adia o dentista pro dia 31, por favor? Acho melhor.", "Pode mudar pra amanhã?", "Você consegue passar a reunião para sexta?",
    "Não consegui ir hoje, passa pra amanhã", "Não esquece de mudar o médico para as 15", "Altera o horário do almoço", "joga isso pra semana que vem", "pode mudá-la para as 9",
  ]) assert.equal(luaActionExplicitlyRequested(text, "reschedule"), true, text);
  for (const text of [
    "Não muda a academia", "Será que eu passo a academia para as 8?", "Devo mudar o dentista?", "Como ficou o jogo do Corinthians de ontem?",
    "Ontem foi difícil", "Muda para as 8... deixa pra lá", "Mudei a academia para as 8", "O que mudou na agenda?",
  ]) assert.equal(luaActionExplicitlyRequested(text, "reschedule"), false, text);
});

test("dia e hora da mensagem: só corrige quando há um só, e sem trocar tarde por madrugada", () => {
  const base = "2026-12-22"; // terça
  assert.deepEqual(mentionedDates("de hoje para amanhã", base), ["2026-12-22", "2026-12-23"]);
  assert.deepEqual(mentionedDates("depois de amanhã", base), ["2026-12-24"]);
  assert.equal(onlyDate("passa para sexta", base), "2026-12-25");
  assert.equal(onlyDate("a de ontem", base), null);
  assert.equal(onlyDate("adia pro dia 31", base), null, "quem completa o mês é a Lua");
  assert.equal(onlyDate("terça dia 5", base), null);
  assert.equal(onlyDate("em 05/01/2027", base), "2027-01-05");
  assert.deepEqual(mentionedTimes("às 3 da tarde").map((item) => item.value), ["15:00"]);
  assert.deepEqual(mentionedTimes("para as 7 e meia da noite").map((item) => item.value), ["19:30"]);
  assert.deepEqual(mentionedTimes("academia às 7 e médico 15h30").map((item) => item.value), ["07:00", "15:30"]);
  assert.deepEqual(mentionedTimes("em 2 horas, por 1h, dia 15/01/2027"), []);
  assert.equal(settleTime("15:00", mentionedTimes("às 3")[0]!), "15:00", "3 da tarde é a mesma hora no relógio");
  assert.equal(settleTime("16:00", mentionedTimes("às 3")[0]!), "03:00");
  assert.equal(settleTime("09:00", mentionedTimes("às 14h")[0]!), "14:00");
  assert.deepEqual([mentionedRange("das 14 às 15h30")?.inicio.value, mentionedRange("das 14 às 15h30")?.fim.value], ["14:00", "15:30"]);
  assert.equal(oneItemOnly("muda a academia para as 7 e meia"), true);
  assert.equal(oneItemOnly("academia às 7 e médico amanhã"), false);
  const turns = (answer: string) => orderAcrossTurns([
    { role: "user", content: "Muda a academia" }, { role: "assistant", content: "Para que horas?" }, { role: "user", content: answer },
  ]);
  assert.equal(turns("8h"), "Muda a academia\n8h");
  assert.equal(turns("9"), "Muda a academia\n9");
  assert.equal(turns("não, deixa às 7"), "não, deixa às 7");
  assert.equal(turns("como ficou o jogo do Corinthians, você viu?"), "como ficou o jogo do Corinthians, você viu?");
});

test("primeiro o assunto: a rota está no chat e na voz, e o manual não ficou maior", async () => {
  const manual = await luaCurrentInstructions(scope);
  assert.ok(manual.includes(LUA_ROTA));
  assert.match(LUA_ROTA, /sem puxar para tarefa/);
  const voice = voiceInstructions({ floorItems: [], weeklyCommitment: null, pointB: null, currentDate: today, currentTime: "10:00" });
  assert.ok(voice.includes(LUA_ROTA));
  assert.match(voice, /não pesquisa na internet/);
  // Every message pays for this text: 29,966 letters was the size before decision 013.
  assert.ok(manual.length + JSON.stringify(luaToolDefinitions()).length <= 29_966);
  await chat("Como ficou o jogo do Corinthians de ontem?");
  assert.match(bodies[0]!.instructions ?? "", /diga em uma frase que não consegue ver isso agora/);
});
