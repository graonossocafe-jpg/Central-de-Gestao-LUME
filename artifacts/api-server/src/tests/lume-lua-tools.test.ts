import assert from "node:assert/strict";
import { test } from "node:test";
import { luaActionExplicitlyRequested } from "../lib/lume-lua-executor";
import { runLuaCallsInReadBatches } from "../lib/lume-lua-tool-batches";
import { isLuaParallelReadTool, LUA_PARALLEL_READ_TOOLS, LUA_TOOL_REGISTRY, parseLuaToolArguments } from "../lib/lume-lua-tools";

test("o registro único expõe todas as ferramentas com nomes sem colisão", () => {
  const names = LUA_TOOL_REGISTRY.map(({ name }) => name);
  assert.equal(new Set(names).size, names.length);
  for (const required of [
    "buscar_tarefas", "ver_quadro", "ver_agenda", "ver_sessoes", "ver_piso_e_semana",
    "criar_tarefa", "criar_lembrete", "criar_compromisso", "atualizar_tarefa",
    "mover_tarefa", "concluir_tarefa", "arquivar_tarefa", "organizar_dia",
  ]) assert.ok(names.includes(required as typeof names[number]));
  assert.ok(LUA_TOOL_REGISTRY.every(({ definition }) => definition.strict));
});

test("somente leituras puras paralelizam; resultados mantêm a ordem e escritas ficam sequenciais", async () => {
  assert.deepEqual(LUA_PARALLEL_READ_TOOLS, [
    "buscar_tarefas", "ver_quadro", "ver_agenda", "ver_sessoes", "ver_piso_e_semana",
  ]);
  assert.equal(isLuaParallelReadTool("organizar_dia"), false);
  assert.equal(isLuaParallelReadTool("preparar_documento"), false);
  assert.equal(isLuaParallelReadTool("lembrar"), false);

  const calls = [
    { name: "ver_quadro", id: "read-1" },
    { name: "ver_agenda", id: "read-2" },
    { name: "concluir_tarefa", id: "write-1" },
    { name: "ver_sessoes", id: "read-3" },
    { name: "arquivar_tarefa", id: "write-2" },
  ];
  let activeReads = 0;
  let peakReads = 0;
  const writes: string[] = [];
  const results = await runLuaCallsInReadBatches(calls, (call) => isLuaParallelReadTool(call.name), async (call) => {
    if (isLuaParallelReadTool(call.name)) {
      activeReads += 1;
      peakReads = Math.max(peakReads, activeReads);
      try {
        await new Promise((resolve) => setTimeout(resolve, 15));
        if (call.id === "read-2") throw new Error("falha somente nesta leitura");
        return { id: call.id, output: `resultado-${call.id}` };
      } catch {
        return { id: call.id, output: "erro individual da leitura" };
      } finally {
        activeReads -= 1;
      }
    }
    assert.equal(activeReads, 0, "escritas só começam depois das leituras anteriores");
    writes.push(call.id);
    return { id: call.id, output: `resultado-${call.id}` };
  });

  assert.ok(peakReads >= 2);
  assert.deepEqual(writes, ["write-1", "write-2"]);
  assert.deepEqual(results.map((result) => result.id), calls.map((call) => call.id));
  assert.equal(results[1]?.output, "erro individual da leitura");
});

test("argumentos são validados no servidor, inclusive datas impossíveis e campos extras", () => {
  assert.throws(() => parseLuaToolArguments("criar_compromisso", {
    titulo: "Conversa",
    descricao: "",
    data: "2027-02-31",
    inicio: "10:00",
    fim: "11:00",
  }));
  assert.throws(() => parseLuaToolArguments("ver_piso_e_semana", { participanteId: "outra-conta" }));
  assert.throws(() => parseLuaToolArguments("concluir_tarefa", { tarefaId: "task", confirmar: true }));
});

test("ações diretas exigem um pedido explícito, mas uma sugestão não é suficiente", () => {
  assert.equal(luaActionExplicitlyRequested("Coloca uma tarefa para ligar para a Aline", "create"), true);
  assert.equal(luaActionExplicitlyRequested("Você poderia me ajudar a pensar nisso?", "create"), false);
  assert.equal(luaActionExplicitlyRequested("Não coloca isso na agenda ainda", "commitment"), false);
  assert.equal(luaActionExplicitlyRequested("não precisa criar tarefa", "create"), false);
  assert.equal(luaActionExplicitlyRequested("Não esquece: coloca na minha agenda falar com a Aline das 10 às 11", "commitment"), true);
  assert.equal(luaActionExplicitlyRequested("não esquece de colocar na agenda a reunião com a Aline", "commitment"), true);
  assert.equal(luaActionExplicitlyRequested("Agenda minha conversa amanhã das 10 às 11", "commitment"), true);
  assert.equal(luaActionExplicitlyRequested("Talvez eu devesse terminar essa tarefa", "complete"), false);
});

test("mover vale na hora só com pedido claro de mover", () => {
  assert.equal(luaActionExplicitlyRequested("Manda o dentista pro meu quadro pessoal", "move"), true);
  assert.equal(luaActionExplicitlyRequested("Lu, coloca tal coisa aqui em feito", "move"), true);
  assert.equal(luaActionExplicitlyRequested("Move a tarefa do relatório para Fazendo", "move"), true);
  assert.equal(luaActionExplicitlyRequested("Passa isso pra próxima coluna", "move"), true);
  assert.equal(luaActionExplicitlyRequested("Acho que o dentista ficaria melhor no quadro pessoal", "move"), false);
  assert.equal(luaActionExplicitlyRequested("Não manda isso pro quadro ainda", "move"), false);
  assert.equal(luaActionExplicitlyRequested("O que eu tenho pra hoje?", "move"), false);
});

test("na voz, um sim curto à pergunta da Lua vale como o pedido; um não nunca vale", async () => {
  const { voiceActionMessage } = await import("../lib/lume-voice-runtime");
  const asked = [
    { role: "user" as const, content: "A hora que você fizesse me avisa." },
    { role: "assistant" as const, content: "Posso criar “ligar pro Gean” na sua caixa de entrada?" },
  ];
  const yes = voiceActionMessage([...asked, { role: "user", content: "Tá." }]);
  assert.equal(luaActionExplicitlyRequested(yes, "create"), true);
  const no = voiceActionMessage([...asked, { role: "user", content: "Não, pode deixar." }]);
  assert.equal(luaActionExplicitlyRequested(no, "create"), false);
  const unrelated = voiceActionMessage([
    { role: "assistant" as const, content: "Que tal começar pelo e-mail?" },
    { role: "user", content: "Tá bom, mas hoje estou cansado e quero só conversar um pouco." },
  ]);
  assert.equal(luaActionExplicitlyRequested(unrelated, "create"), false);
  assert.equal(voiceActionMessage([]), "");
});
