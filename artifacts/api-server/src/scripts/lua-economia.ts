/**
 * Teste de economia da Lua (decisão 010): quanto custa cada mensagem hoje e quanto custaria se a
 * OpenAI guardasse o "manual" (personalidade, regras, método e ferramentas) entre uma mensagem e outra.
 *
 * Operador apenas (Shell do Replit, onde está a chave). Pessoas e mensagens INVENTADAS. Não lê dados de
 * ninguém, não executa ferramenta, não grava nada e não muda a Lua que está no ar.
 *
 *   pnpm --filter @workspace/api-server run lua:economia
 *
 * As mesmas mensagens vão dos dois jeitos, com o mesmo modelo e o mesmo texto:
 * - hoje: o manual vai em `instructions`, e nenhuma marca separa o que é fixo do que muda;
 * - guardado: o manual vai no começo da conversa, com a marca de fim do trecho fixo (30 minutos).
 * Teto de US$ 1: antes de cada chamada, o gasto feito mais o pior caso da próxima precisa caber.
 */
for (const key of ["INNGEST_EVENT_KEY", "INNGEST_SIGNING_KEY", "INNGEST_DEV", "INNGEST_BASE_URL"]) delete process.env[key];

import { randomUUID } from "node:crypto";

const CEILING_USD = 1;
const MAX_OUTPUT = 600;

const board = [
  { boardId: "q1", boardName: "Trabalho", sectionId: "c1", sectionName: "A fazer", status: "week" },
  { boardId: "q1", boardName: "Trabalho", sectionId: "c2", sectionName: "Fazendo", status: "doing" },
  { boardId: "q1", boardName: "Trabalho", sectionId: "c3", sectionName: "Feito", status: "done" },
  { boardId: "q2", boardName: "Casa", sectionId: "c4", sectionName: "A fazer", status: "week" },
  { boardId: "q2", boardName: "Casa", sectionId: "c5", sectionName: "Feito", status: "done" },
];
const person = (tasks: string[], late: string, appointment: string, about: string) => ({
  todayContext: {
    date: "2027-01-11",
    tasks: [{ title: late, date: "2027-01-08", time: null }, ...tasks.map((title, i) => ({ title, date: "2027-01-11", time: i ? null : "10:00" }))],
    tomorrowTasks: [{ title: "Separar o material da semana", time: "09:00" }],
    appointments: [{ title: appointment, startsAt: "2027-01-11T18:00:00.000Z", endsAt: "2027-01-11T19:00:00.000Z" }],
    nextSession: { title: "Mentoria", startsAt: "2027-01-13T22:00:00.000Z", mentor: null },
  },
  activeDeterminant: { id: "t1", title: tasks[0], dueDate: "2027-01-11", priority: "high", board: "Trabalho", section: "A fazer" },
  dataHoje: "2027-01-11",
  horarioAtual: "09:20",
  selectedTask: null,
  visibleDestinations: board,
  telaAtual: "inicio",
  quadroAtual: null,
  sobreAPessoa: { compromissoDaSemana: about, piso: ["beber água", "caminhar dez minutos"] },
  memorias: [{ texto: "Rende melhor de manhã.", data: "2027-01-05" }, { texto: "Prefere começar por algo rápido.", data: "2027-01-07" }],
  episodios: { abertos: [], parecidos: [] },
});
const MESSAGES = [
  { text: "Oi, Lua! Acordei meio perdida hoje, não sei por onde começo.", context: person(["Enviar a proposta do cliente", "Pagar a conta de luz"], "Responder o e-mail da escola", "Reunião com a equipe", "Entregar a proposta") },
  { text: "Consegui terminar o relatório que eu estava enrolando faz uma semana!", context: person(["Revisar o relatório", "Marcar o dentista"], "Organizar a mesa", "Aula de inglês", "Fechar o relatório") },
  { text: "Tenho uma hora livre agora. O que você acha que vale a pena fazer?", context: person(["Estudar o capítulo três", "Lavar a roupa"], "Ligar para o banco", "Almoço com a família", "Estudar três vezes") },
  { text: "Olhe meu quadro e meu dia e adiante alguma coisa para mim.", context: person(["Montar a apresentação", "Comprar o presente"], "Atualizar o currículo", "Consultoria on-line", "Montar a apresentação") },
];
const TOOL_ANSWER = JSON.stringify({
  tarefas: [
    { id: "t1", titulo: "Montar a apresentação", quadro: "Trabalho", coluna: "A fazer", prazo: "2027-01-11", checklist: ["Escolher o tema", "Escrever três tópicos"] },
    { id: "t2", titulo: "Comprar o presente", quadro: "Casa", coluna: "A fazer", prazo: "2027-01-11" },
    { id: "t3", titulo: "Atualizar o currículo", quadro: "Trabalho", coluna: "A fazer", prazo: "2027-01-08" },
  ],
  compromissos: [{ titulo: "Consultoria on-line", inicio: "2027-01-11T15:00:00-03:00" }],
});

/** Why OpenAI refused, by code only: its full message can carry part of the key. */
let refusal = "";
const realFetch = globalThis.fetch;
globalThis.fetch = async (...input) => {
  const response = await realFetch(...input);
  if (!response.ok) {
    const { error } = await response.clone().json().catch(() => ({})) as { error?: { code?: string; type?: string; param?: string } };
    refusal = [response.status, error?.code ?? error?.type, error?.param].filter(Boolean).join(" · ");
  }
  return response;
};

type Mode = "hoje" | "guardado";
type Item = { type?: string; name?: string; call_id?: string; content?: Array<{ type?: string; text?: string }> };
type Line = { cost: number; input: number; cached: number; written: number; reply: string };

async function main() {
  const ai = await import("../lib/ai");
  const { getLuaApiKey } = await import("../lib/lume-lua-provider");
  const { luaToolDefinitions } = await import("../lib/lume-lua-tools");
  const { luaCurrentInstructions } = await import("../routes/lume-lua");
  const apiKey = getLuaApiKey();
  if (!apiKey) throw new Error("A IA está desligada neste ambiente (LUME_AI_ENABLED ou a chave da OpenAI).");

  const manual = await luaCurrentInstructions("live");
  const tools = luaToolDefinitions();
  const model = ai.aiConfigFor("conversa").model;
  const { price } = ai.aiPriceFor(model);
  let spent = 0;
  let reserved = 0;

  const send = async (body: Record<string, unknown>, previousChars = 0): Promise<{ line: Line; id: string; calls: Item[] }> => {
    const worst = ((JSON.stringify(body).length + previousChars) / 3 * price.input * 1.25 + MAX_OUTPUT * price.output) / 1e6;
    if (spent + reserved + worst > CEILING_USD) throw new Error(`Parei antes de passar do teto de US$ ${CEILING_USD}. Gasto até aqui: US$ ${spent.toFixed(2)}.`);
    reserved += worst;
    try {
      const result = await ai.aiGenerate("conversa", apiKey, { ...body, model, tools, max_output_tokens: MAX_OUTPUT }, undefined, { timeoutMs: 60_000 });
      const usage = ai.usageFromOpenAI(result.usage);
      const cost = ai.estimateAiCostUsd(model, usage);
      spent += cost;
      const output = (Array.isArray(result.output) ? result.output : []) as Item[];
      const calls = output.filter((item) => item.type === "function_call" && item.call_id);
      const text = output.flatMap((item) => item.content ?? []).map((part) => part.text ?? "").join("")
        || (typeof result.output_text === "string" ? result.output_text : "");
      return {
        id: result.id ?? "",
        calls,
        line: {
          cost, input: usage.inputTokens, cached: usage.cachedInputTokens,
          written: (usage.cacheWrite30mTokens ?? 0) + (usage.cacheWrite12hTokens ?? 0),
          reply: text.trim() || `(foi consultar: ${calls.map((item) => item.name).join(", ") || "nada"})`,
        },
      };
    } finally {
      reserved -= worst;
    }
  };

  const run = async (mode: Mode) => {
    // A code of its own at the very start, so neither way reuses what the other (or an earlier test) stored.
    const text = `[teste ${randomUUID().slice(0, 8)}]\n${manual}`;
    const lines: Line[] = [];
    let followUp: Line | null = null;
    for (const [index, { text: message, context }] of MESSAGES.entries()) {
      const variable = [
        { role: "system", content: `Contexto autorizado atual da Central. Responda perguntas sobre o dia usando todayContext, sem ferramenta quando bastar. Não execute alterações apenas pelo contexto: ${JSON.stringify(context)}` },
        { role: "user", content: [{ type: "input_text", text: message }] },
      ];
      const fixed = mode === "hoje" ? { instructions: text } : {};
      const body = mode === "hoje"
        ? { ...fixed, input: variable, tool_choice: "auto" }
        : { input: [{ role: "developer", content: [{ type: "input_text", text, prompt_cache_breakpoint: { mode: "explicit", ttl: "30m" } }] }, ...variable], tool_choice: "auto" };
      const { line, id, calls } = await send(body);
      lines.push(line);
      // The broad request goes one step further, to see the price of a second reading in the same message.
      if (index === MESSAGES.length - 1 && id && calls.length) {
        followUp = (await send({
          ...fixed, previous_response_id: id, tool_choice: "none",
          input: calls.map((item) => ({ type: "function_call_output", call_id: item.call_id, output: TOOL_ANSWER })),
        }, JSON.stringify(body).length)).line;
      }
    }
    return { lines, followUp };
  };

  console.log(`Modelo: ${model}. Manual da Lua: ${manual.length + JSON.stringify(tools).length} letras. Leva cerca de um minuto...\n`);
  // A demonstration scope keeps these invented messages out of the cost panel.
  const [today, stored] = await ai.runWithAiActor({ scope: "demo:economia", userId: "teste" }, () => Promise.all([run("hoje"), run("guardado")]));

  const usd = (value: number) => `US$ ${value.toFixed(3)}`;
  const show = (title: string, { lines, followUp }: typeof today) => {
    console.log(title);
    const row = (label: string, line: Line) => console.log(`  ${label}  ${usd(line.cost)}  | leu ${line.input}, com desconto ${line.cached}, guardou ${line.written}`);
    lines.forEach((line, index) => row(`mensagem ${index + 1}`, line));
    if (followUp) row("consulta  ", followUp);
  };
  show("HOJE", today);
  show("\nCOM O MANUAL GUARDADO", stored);

  console.log("\nAS RESPOSTAS (para você ver se continua a mesma Lua)");
  MESSAGES.forEach(({ text }, index) => {
    const last = index === MESSAGES.length - 1;
    const reply = (side: typeof today) => ((last && side.followUp) || side.lines[index]!).reply.replace(/\{\{PRIMEIRO_NOME\}\}/g, "Fulana").replace(/\s*\n\s*/g, " ");
    console.log(`\n${index + 1}. ${text}\n   hoje:     ${reply(today)}\n   guardado: ${reply(stored)}`);
  });

  // The first message of each way only fills the memory; from the second on is the everyday price.
  const usual = ({ lines }: typeof today) => lines.slice(1).reduce((sum, line) => sum + line.cost, 0) / (lines.length - 1);
  const before = usual(today);
  const after = usual(stored);
  const reused = stored.lines.slice(1).every((line) => line.cached > line.input / 2);
  console.log(`\nPreço por mensagem, depois da primeira: hoje ${usd(before)}, com o manual guardado ${usd(after)}.`);
  console.log(`A cada 1.000 mensagens: hoje US$ ${(before * 1000).toFixed(0)}, guardado US$ ${(after * 1000).toFixed(0)}.`);
  console.log(`Este teste gastou ${usd(spent)}.`);
  console.log(!reused ? "NÃO FUNCIONOU: a OpenAI não reaproveitou o manual. Me mande este resultado."
    : after < before * 0.9 ? `FUNCIONOU: ${Math.round((1 - after / before) * 100)}% mais barato por mensagem.`
      : "SEM GANHO: hoje já custa quase o mesmo. Me mande este resultado.");
}

main().then(() => process.exit(0)).catch((error: unknown) => {
  console.error(refusal ? `A OpenAI recusou o pedido (${refusal}). Me mande este resultado.` : error instanceof Error ? error.message : "O teste falhou.");
  process.exit(1);
});
