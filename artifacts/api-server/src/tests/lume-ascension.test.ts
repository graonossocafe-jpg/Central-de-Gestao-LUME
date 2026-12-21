import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { and, eq } from "drizzle-orm";
import {
  db,
  lumeAscensionStrategies,
  lumeLuaEpisodes,
  lumeLuaMemories,
  lumeLuaSettings,
  lumeTasks,
} from "@workspace/db";
import type { Context } from "../lib/lume-context";
import { ASCENSION_CATALOG, OBSTACLE_STRATEGIES } from "../lib/ascension/catalog";
import {
  clearEpisodes,
  deleteEpisode,
  ensureAscensionCatalog,
  episodesEnabledFor,
  listEpisodes,
  loadLuaEpisodesContext,
  luaStrategyCatalog,
  planTaskFor,
  registerEpisode,
  resetAscensionCatalogCacheForTests,
  setEpisodesEnabled,
  syncEpisodesWithTask,
  updateEpisode,
} from "../lib/ascension/episodes";
import { LUA_TOOL_REGISTRY, luaToolDefinitions, parseLuaToolArguments } from "../lib/lume-lua-tools";

const scope = `motor-${randomUUID()}`;
const me: Context = {
  scope, userId: `user:${randomUUID()}`, name: "Vitor Luiz Evangelista", role: "participant",
  demo: false, participantId: null, assignedIds: [],
};
const someoneElse: Context = { ...me, userId: `user:${randomUUID()}`, name: "Outra Pessoa" };
const now = new Date("2026-12-26T13:00:00.000Z"); // 10:00 em São Paulo

const intention = (overrides: Partial<Parameters<typeof registerEpisode>[1]> = {}) => ({
  intencao: "Arrumar o quarto",
  tarefaId: null,
  obstaculo: "grande_demais" as const,
  barreiraRelatada: "Parece coisa demais",
  estrategia: 2,
  proximoPasso: "Arrumar só a cama",
  checkinData: "2026-12-26",
  checkinHorario: "10:30",
  ...overrides,
});

after(async () => {
  await db.delete(lumeLuaEpisodes).where(eq(lumeLuaEpisodes.scope, scope));
  await db.delete(lumeLuaMemories).where(eq(lumeLuaMemories.scope, scope));
  await db.delete(lumeLuaSettings).where(eq(lumeLuaSettings.scope, scope));
  await db.delete(lumeAscensionStrategies).where(eq(lumeAscensionStrategies.scope, scope));
  await db.delete(lumeTasks).where(eq(lumeTasks.scope, scope));
});

test("o catálogo semeia 1 a 17 aprovadas e 19, 20, 23, 24 como proposta; a Lua só recebe as aprovadas", async () => {
  await ensureAscensionCatalog(scope);
  const rows = await db.select().from(lumeAscensionStrategies).where(eq(lumeAscensionStrategies.scope, scope));
  assert.equal(rows.length, ASCENSION_CATALOG.length);
  assert.deepEqual(rows.filter((row) => row.status === "aprovada").map((row) => row.number).sort((a, b) => a - b),
    Array.from({ length: 17 }, (_, index) => index + 1));
  assert.deepEqual(rows.filter((row) => row.status === "proposta").map((row) => row.number).sort((a, b) => a - b), [19, 20, 23, 24]);
  assert.ok(rows.find((row) => row.number === 2)!.obstacles.includes("grande_demais"));

  const catalog = await luaStrategyCatalog(scope);
  assert.equal(catalog.estrategias.length, 17);
  assert.ok(!catalog.estrategias.some((item) => [19, 20, 23, 24].includes(item.n)));
  assert.deepEqual(catalog.obstaculos.imprevisto.tentar, [9], "a 23 ainda é proposta: a Lua usa a alternativa aprovada");
  assert.deepEqual(catalog.obstaculos.burocracia.tentar, [4]);
  assert.deepEqual(catalog.obstaculos.grande_demais.tentar, OBSTACLE_STRATEGIES.grande_demais);
});

test("uma versão maior no código atualiza o banco; a mesma versão não sobrescreve a revisão da equipe", async () => {
  await db.update(lumeAscensionStrategies).set({ name: "Nome revisado pela equipe" })
    .where(and(eq(lumeAscensionStrategies.scope, scope), eq(lumeAscensionStrategies.number, 1)));
  resetAscensionCatalogCacheForTests();
  await ensureAscensionCatalog(scope);
  const [kept] = await db.select().from(lumeAscensionStrategies)
    .where(and(eq(lumeAscensionStrategies.scope, scope), eq(lumeAscensionStrategies.number, 1)));
  assert.equal(kept!.name, "Nome revisado pela equipe");
  await db.update(lumeAscensionStrategies).set({ version: 0 })
    .where(and(eq(lumeAscensionStrategies.scope, scope), eq(lumeAscensionStrategies.number, 1)));
  resetAscensionCatalogCacheForTests();
  await ensureAscensionCatalog(scope);
  const [updated] = await db.select().from(lumeAscensionStrategies)
    .where(and(eq(lumeAscensionStrategies.scope, scope), eq(lumeAscensionStrategies.number, 1)));
  assert.equal(updated!.name, "Primeiro Movimento");
  assert.equal(updated!.version, 1);
});

test("o episódio guarda a intenção sem nome nem saúde, só para a própria conta, e não duplica", async () => {
  const first = await registerEpisode(me, intention({ intencao: "Vitor quer arrumar o quarto" }), "chat", now);
  assert.equal(first.registered, true);
  const again = await registerEpisode(me, intention({ intencao: "vitor quer arrumar o quarto" }), "chat", now);
  assert.ok(again.registered && first.registered && again.id === first.id, "a mesma intenção do dia atualiza o episódio aberto");
  assert.deepEqual(await registerEpisode(me, intention({ intencao: "Tomar 30 mg do remédio" }), "chat", now),
    { registered: false, reason: "privado" });

  const [mine] = await listEpisodes(me);
  assert.equal(mine!.intention, "A pessoa quer arrumar o quarto");
  assert.equal(mine!.strategyName, "Escada de Ascensão");
  assert.equal(mine!.obstacleLabel, "tarefa parece grande demais");
  assert.equal(mine!.state, "planejada");
  assert.equal(mine!.checkinAt, "2026-12-26T13:30:00.000Z", "10:30 em São Paulo");
  assert.equal((await listEpisodes(someoneElse)).length, 0);
  await assert.rejects(updateEpisode(someoneElse, mine!.id, { estado: "realizada" }, "pessoa", "chat"), /não está no seu histórico/);
  await assert.rejects(deleteEpisode(someoneElse, mine!.id), /não está no seu histórico/);
});

test("só estratégia aprovada, check-in futuro e tarefa própria", async () => {
  await assert.rejects(registerEpisode(me, intention({ intencao: "Planejar a semana", estrategia: 23 }), "chat", now), /estratégia aprovada/);
  await assert.rejects(registerEpisode(me, intention({ intencao: "Planejar a semana", checkinHorario: "08:00" }), "chat", now), /já passou/);
  await assert.rejects(registerEpisode(me, intention({ intencao: "Planejar a semana", checkinData: "2027-02-20" }), "chat", now), /14 dias/);
  await assert.rejects(registerEpisode(me, intention({ intencao: "Planejar a semana", tarefaId: randomUUID() }), "chat", now), /não está no seu espaço/);
  const noCheckin = await registerEpisode(me, intention({ intencao: "Planejar a semana", checkinData: null, checkinHorario: null }), "chat", now);
  assert.equal(noCheckin.registered, true);
});

test("começou conta como iniciada; feito vira conquista no caderno, uma vez só", async () => {
  const person: Context = { ...me, userId: `user:${randomUUID()}` };
  const result = await registerEpisode(person, intention(), "chat", now);
  assert.ok(result.registered);
  const started = await updateEpisode(person, result.id, { estado: "iniciada" }, "pessoa", "chat", new Date(now.getTime() + 20 * 60_000));
  assert.equal(started.state, "iniciada");
  assert.equal(started.startedAt?.toISOString(), "2026-12-26T13:20:00.000Z");
  const done = await updateEpisode(person, result.id, { estado: "realizada", resultado: "Depois da cama veio o resto" }, "pessoa", "chat");
  assert.equal(done.confirmedBy, "pessoa");
  assert.equal(done.startedAt?.toISOString(), "2026-12-26T13:20:00.000Z", "o início não muda ao terminar");
  await updateEpisode(person, result.id, { estado: "realizada" }, "pessoa", "chat");
  const achievements = await db.select().from(lumeLuaMemories).where(and(
    eq(lumeLuaMemories.scope, scope), eq(lumeLuaMemories.ownerId, person.userId), eq(lumeLuaMemories.kind, "conquista"),
  ));
  assert.equal(achievements.length, 1);
  assert.match(achievements[0]!.text, /Arrumar o quarto, com Escada de Ascensão: Arrumar só a cama, e deu certo \(Depois da cama veio o resto\)\./);
});

test("a Central viu a tarefa concluída: o episódio ligado vira realizado, confirmado pela Central", async () => {
  const person: Context = { ...me, userId: `user:${randomUUID()}` };
  const taskId = randomUUID();
  await db.insert(lumeTasks).values({ id: taskId, scope, ownerId: person.userId, title: "Enviar o relatório", visibility: "private" });
  const result = await registerEpisode(person, intention({ intencao: "Enviar o relatório", tarefaId: taskId, estrategia: 4, proximoPasso: "Abrir o rascunho" }), "voz", now);
  assert.ok(result.registered);
  assert.equal(await syncEpisodesWithTask(person, taskId), 0, "tarefa ainda aberta não muda nada");
  assert.equal(await syncEpisodesWithTask(someoneElse, taskId), 0, "outra conta não mexe nos episódios");
  await db.update(lumeTasks).set({ completed: true, status: "done" }).where(eq(lumeTasks.id, taskId));
  assert.equal(await syncEpisodesWithTask(person, taskId), 1);
  const [episode] = await listEpisodes(person);
  assert.equal(episode!.state, "realizada");
  assert.equal(episode!.confirmedBy, "central");
  assert.ok(episode!.startedAt);
  const notebook = await db.select().from(lumeLuaMemories).where(and(eq(lumeLuaMemories.scope, scope), eq(lumeLuaMemories.ownerId, person.userId)));
  assert.equal(notebook.length, 1);
  assert.equal(notebook[0]!.source, "voz");
});

test("o cartão de passos só oferece concluir uma tarefa própria e ainda aberta", async () => {
  const person: Context = { ...me, userId: `user:${randomUUID()}` };
  const taskId = randomUUID();
  await db.insert(lumeTasks).values({ id: taskId, scope, ownerId: person.userId, title: "Lavar a roupa", visibility: "private" });
  const result = await registerEpisode(person, intention({ intencao: "Lavar a roupa", tarefaId: taskId, proximoPasso: "Juntar a roupa num cesto" }), "chat", now);
  assert.ok(result.registered);
  assert.deepEqual(await planTaskFor(person, { episodeId: result.id }), { id: taskId, titulo: "Lavar a roupa" }, "pela tarefa do episódio");
  assert.deepEqual(await planTaskFor(person, { contextTaskId: taskId }), { id: taskId, titulo: "Lavar a roupa" }, "pelo cartão aberto");
  assert.equal(await planTaskFor(someoneElse, { contextTaskId: taskId }), null, "tarefa de outra pessoa não aparece");
  assert.equal(await planTaskFor(someoneElse, { episodeId: result.id }), null, "episódio de outra pessoa não aparece");
  assert.equal(await planTaskFor(person, {}), null);
  await db.update(lumeTasks).set({ completed: true, status: "done" }).where(eq(lumeTasks.id, taskId));
  assert.equal(await planTaskFor(person, { contextTaskId: taskId }), null, "já concluída: nada a oferecer");
});

test("a Biblioteca traz abertos, parecidos e recentes, só da própria pessoa", async () => {
  const person: Context = { ...me, userId: `user:${randomUUID()}` };
  const old = await registerEpisode(person, intention({ intencao: "Organizar a mesa do escritório", proximoPasso: "Tirar os papéis da mesa" }), "chat", now);
  assert.ok(old.registered);
  await updateEpisode(person, old.id, { estado: "realizada" }, "pessoa", "chat");
  await registerEpisode(person, intention({ intencao: "Ligar para o banco", estrategia: 10, proximoPasso: "Separar o número" }), "chat", now);
  await registerEpisode(someoneElse, intention({ intencao: "Organizar a mesa da cozinha" }), "chat", now);

  const context = await loadLuaEpisodesContext(person, { text: "preciso organizar o escritório" });
  assert.ok(context);
  assert.deepEqual(context.abertos.map((item) => item.intencao), ["Ligar para o banco"]);
  assert.deepEqual(context.parecidos.map((item) => item.intencao), ["Organizar a mesa do escritório"]);
  assert.equal(context.parecidos[0]!.estado, "realizada");
  assert.ok(!JSON.stringify(context).includes("cozinha"), "nunca lê episódios de outra pessoa");
});

test("desligar o registro para na hora e a Lua não lê o histórico; apagar tudo só apaga o da própria conta", async () => {
  const person: Context = { ...me, userId: `user:${randomUUID()}` };
  assert.equal(await episodesEnabledFor(person), true, "ligado por padrão, como aceito no termo do beta");
  await registerEpisode(person, intention(), "chat", now);
  await setEpisodesEnabled(person, false);
  assert.deepEqual(await registerEpisode(person, intention({ intencao: "Outra coisa" }), "chat", now), { registered: false, reason: "desligado" });
  assert.equal(await loadLuaEpisodesContext(person), null);
  assert.equal((await listEpisodes(person)).length, 1, "o histórico continua visível para a pessoa até ela apagar");
  await setEpisodesEnabled(person, true);
  await clearEpisodes(person);
  assert.equal((await listEpisodes(person)).length, 0);
  assert.ok((await listEpisodes(me)).length > 0);
  assert.equal(await episodesEnabledFor({ ...person, demo: true }), false);
});

test("as ferramentas do Motor validam os dados; passos e opções só existem na tela", () => {
  const names = LUA_TOOL_REGISTRY.map(({ name }) => name);
  for (const name of ["registrar_intencao", "atualizar_episodio", "mostrar_passos", "oferecer_opcoes"]) assert.ok(names.includes(name as never));
  const voice = luaToolDefinitions("voice").map(({ name }) => name);
  assert.ok(voice.includes("registrar_intencao") && voice.includes("atualizar_episodio"));
  assert.ok(!voice.includes("mostrar_passos") && !voice.includes("oferecer_opcoes"));
  assert.throws(() => parseLuaToolArguments("registrar_intencao", { ...intention(), obstaculo: "preguica" }));
  assert.throws(() => parseLuaToolArguments("atualizar_episodio", { episodioId: "x", estado: "fracasso", resultado: null, proximaDecisao: null, estrategia: null, proximoPasso: null }));
  assert.throws(() => parseLuaToolArguments("oferecer_opcoes", { opcoes: ["Só uma"] }));
  assert.throws(() => parseLuaToolArguments("mostrar_passos", { titulo: "Quarto", passos: [], episodioId: null, fazerJunto: true }));
  assert.deepEqual(parseLuaToolArguments("mostrar_passos", { titulo: "Quarto", passos: ["Arrumar a cama"], episodioId: null, fazerJunto: true }),
    { titulo: "Quarto", passos: ["Arrumar a cama"], episodioId: null, fazerJunto: true });
});
