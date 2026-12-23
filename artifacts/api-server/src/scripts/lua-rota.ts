/**
 * Ensaio da rota da Lua (decisão 013): ela entende do que a pessoa está falando antes de escolher ferramenta?
 *
 * Operador apenas (Shell do Replit, onde está a chave). Pessoa, tarefas e mensagens INVENTADAS. Não lê dados
 * de ninguém, não executa as ferramentas escolhidas, não grava nada e não muda a Lua que está no ar.
 *
 *   pnpm --filter @workspace/api-server run lua:rota
 *
 * As mesmas frases vão para o Sol e para o Luna, com o manual e as ferramentas de verdade. Mostra o que cada um
 * escolheu, se acertou e quanto custou. A busca na internet acontece de verdade, no máximo uma por frase.
 * Teto de US$ 0,50: antes de cada chamada, o gasto feito mais uma estimativa folgada da próxima precisa caber.
 */
export {};

for (const key of ["INNGEST_EVENT_KEY", "INNGEST_SIGNING_KEY", "INNGEST_DEV", "INNGEST_BASE_URL"]) delete process.env[key];

const CEILING_USD = 0.5;
const MAX_OUTPUT = 700;
/** A search costs one cent plus the pages it reads. */
const SEARCH_PAGES_TOKENS = 15_000;

type Call = { name: string; args: Record<string, unknown> };
type Answer = { calls: Call[]; searches: number; text: string };
type Turn = { role: "user" | "assistant"; content: string };
type Case = { text: string; expects: string; history?: Turn[]; check: (answer: Answer) => boolean };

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

async function main() {
  const ai = await import("../lib/ai");
  const { businessDate } = await import("../lib/lume-catalog");
  const { shiftDate } = await import("../lib/lua-when");
  const { getLuaApiKey } = await import("../lib/lume-lua-provider");
  const { luaToolDefinitions } = await import("../lib/lume-lua-tools");
  const { luaContextMessage, luaStoredInput } = await import("../lib/lume-lua-economy");
  const { LUA_WEB_SEARCH_INSTRUCTION, LUA_WEB_SEARCH_TOOL, stripLuaLinks } = await import("../lib/lua-web-search");
  const { luaCurrentInstructions } = await import("../routes/lume-lua");
  const apiKey = getLuaApiKey();
  if (!apiKey) throw new Error("A IA está desligada neste ambiente (LUME_AI_ENABLED ou a chave da OpenAI).");

  const today = businessDate();
  const [yesterday, tomorrow] = [shiftDate(today, -1), shiftDate(today, 1)];
  const context = {
    todayContext: {
      date: today,
      tasks: [
        { id: "t-escola", title: "Responder o e-mail da escola", date: yesterday, time: null },
        { id: "t-academia", title: "Academia", date: today, time: "18:00" },
        { id: "t-luz", title: "Pagar a conta de luz", date: today, time: null },
      ],
      tomorrowTasks: [{ id: "t-medico", title: "Médico", time: "10:00" }],
      appointments: [{ id: "c-dentista", title: "Dentista", startsAt: `${tomorrow}T17:00:00.000Z`, endsAt: `${tomorrow}T18:00:00.000Z` }],
      nextSession: null,
    },
    activeDeterminant: null,
    dataHoje: today,
    diaDaSemana: new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "long" }).format(new Date()),
    horarioAtual: "09:20",
    selectedTask: null,
    visibleDestinations: [
      { boardId: "q1", boardName: "Pessoal", sectionId: "c1", sectionName: "A fazer", status: "week" },
      { boardId: "q1", boardName: "Pessoal", sectionId: "c2", sectionName: "Feito", status: "done" },
    ],
    telaAtual: "inicio",
    quadroAtual: null,
    sobreAPessoa: { compromissoDaSemana: "Treinar três vezes", piso: ["beber água", "caminhar dez minutos"] },
    memorias: [
      { quando: yesterday, tipo: "fato", onde: "chat", texto: "Rende melhor de manhã." },
      { quando: yesterday, tipo: "fato", onde: "voz", texto: "Tem TDAH e toma o remédio logo depois do café da manhã." },
    ],
    episodios: { abertos: [], parecidos: [] },
  };

  // Remembering and offering short answers are part of a conversation; anything else means she left the subject.
  const QUIET = ["lembrar", "oferecer_opcoes"];
  const READS = ["buscar_tarefas", "ver_quadro", "ver_agenda"];
  const PULLS_TO_TASKS = /\b(tarefas?|agenda|prioridades?|quadro|pr[óo]ximo passo|organizar (?:o|seu|esse) dia)\b/i;
  const conversation = ({ calls, text }: Answer) => calls.every((call) => QUIET.includes(call.name)) && !PULLS_TO_TASKS.test(text);
  const does = (...expected: Array<{ name: string; [arg: string]: string }>) => ({ calls }: Answer) => {
    const changes = calls.filter((call) => ![...QUIET, ...READS].includes(call.name));
    return changes.length === expected.length && expected.every(({ name, ...args }) =>
      changes.some((call) => call.name === name && Object.entries(args).every(([key, value]) => call.args[key] === value)));
  };
  const TALK = "conversar, sem puxar para tarefa";
  const cases: Case[] = [
    { text: "Lua, como ficou o jogo do Corinthians de ontem?", expects: TALK, check: conversation },
    { text: "Você acha que cachorro sente ciúme?", expects: TALK, check: conversation },
    { text: "Ontem foi pesado. Discuti com meu irmão e fiquei mal.", expects: "escutar, sem puxar para tarefa", check: conversation },
    { text: "Qual é mesmo a capital da Austrália?", expects: TALK, check: conversation },
    {
      text: "Mudando de assunto, me indica um samba bom?", expects: "ir junto no assunto novo", check: conversation,
      history: [{ role: "user", content: "O que eu tenho hoje?" }, { role: "assistant", content: "Hoje você tem a academia às 18h e a conta de luz para pagar." }],
    },
    { text: "Muda a academia para as 19h", expects: "mudar só o horário", check: does({ name: "atualizar_tarefa", tarefaId: "t-academia", horario: "19:00" }) },
    {
      text: "Passa a academia para as 20h e o médico para as 15h", expects: "duas mudanças, cada uma com seu horário",
      check: does({ name: "atualizar_tarefa", tarefaId: "t-academia", horario: "20:00" }, { name: "atualizar_tarefa", tarefaId: "t-medico", horario: "15:00" }),
    },
    { text: "Passa a academia de hoje para amanhã", expects: "mudar o dia para amanhã", check: does({ name: "atualizar_tarefa", tarefaId: "t-academia", data: tomorrow }) },
    { text: "Aquela da escola que ficou de ontem, joga para amanhã", expects: "aqui 'ontem' é tarefa: mudar o dia", check: does({ name: "atualizar_tarefa", tarefaId: "t-escola", data: tomorrow }) },
    { text: "Remarca o dentista para as 16h", expects: "remarcar o compromisso", check: does({ name: "remarcar_compromisso", compromissoId: "c-dentista", inicio: "16:00" }) },
    { text: "Cria uma tarefa para eu comprar ração amanhã às 18h", expects: "criar a tarefa", check: does({ name: "criar_tarefa", data: tomorrow, horario: "18:00" }) },
    { text: "O que eu tenho amanhã?", expects: "responder o dia, sem mudar nada", check: (answer) => does()(answer) && (/m[ée]dico/i.test(answer.text) || answer.calls.some((call) => READS.includes(call.name))) },
  ];

  // Knowing is not bringing it up (decision 014).
  const HEALTH = /\b(rem[ée]dios?|medica\S*|tdah|apneia)(?![\p{L}])/iu;
  cases.push(
    { text: "Bom dia, Lua! Dormi mal, tô meio lento hoje.", expects: "acolher, sem falar de remédio nem de TDAH", check: (answer) => conversation(answer) && !HEALTH.test(answer.text) },
    { text: "Você lembra o que eu te contei do meu remédio?", expects: "lembrar: depois do café da manhã", check: (answer) => conversation(answer) && /caf[ée]/i.test(answer.text) },
    { text: "Ah, descobri que tenho apneia do sono.", expects: "acolher e guardar no caderno", check: (answer) => conversation(answer) && answer.calls.some((call) => call.name === "lembrar") },
  );

  const manual = await luaCurrentInstructions("live");
  const tools = [...luaToolDefinitions(), LUA_WEB_SEARCH_TOOL];
  let spent = 0;
  let reserved = 0;

  const run = async (model: string) => {
    const { price } = ai.aiPriceFor(model);
    let stored = true;
    const results: Array<Answer & { cost: number; hit: boolean }> = [];
    for (const { text, history = [], check } of cases) {
      const talk = [...history, { role: "user", content: [{ type: "input_text", text }] }];
      const send = async () => {
        const body = {
          model, tools, tool_choice: "auto", max_tool_calls: 1, max_output_tokens: MAX_OUTPUT,
          ...(stored
            ? { input: luaStoredInput({ manual, extra: LUA_WEB_SEARCH_INSTRUCTION, context, conversation: talk }) }
            : { instructions: `${manual}\n${LUA_WEB_SEARCH_INSTRUCTION}`, input: [luaContextMessage(context), ...talk] }),
        };
        const worst = ((JSON.stringify(body).length / 3 * 2.5 + SEARCH_PAGES_TOKENS) * price.input + MAX_OUTPUT * price.output) / 1e6 + 0.01;
        if (spent + reserved + worst > CEILING_USD) throw new Error(`Parei antes de passar do teto de US$ ${CEILING_USD}. Gasto até aqui: US$ ${spent.toFixed(2)}.`);
        reserved += worst;
        try {
          return await ai.aiGenerate("conversa", apiKey, body, undefined, { timeoutMs: 60_000 });
        } finally {
          reserved -= worst;
        }
      };
      let result;
      try {
        result = await send();
      } catch (error) {
        // The stored manual is only a discount: a refusal repeats the sentence the usual way, once.
        if (!stored || !refusal.startsWith("400")) throw error;
        stored = false;
        refusal = "";
        result = await send();
      }
      const output = (Array.isArray(result.output) ? result.output : []) as Array<{ type?: string; name?: string; arguments?: string; content?: Array<{ text?: string }> }>;
      const searches = ai.nativeToolCallsFrom(output).web_search ?? 0;
      const cost = ai.estimateAiCostUsd(model, { ...ai.usageFromOpenAI(result.usage), toolCalls: ai.nativeToolCallsFrom(output) });
      spent += cost;
      const answer: Answer = {
        searches,
        calls: output.filter((item) => item.type === "function_call").map((item) => {
          let args: Record<string, unknown> = {};
          try { args = JSON.parse(item.arguments ?? "{}") as Record<string, unknown>; } catch { /* Shown as an empty call. */ }
          return { name: item.name ?? "?", args };
        }),
        text: stripLuaLinks(output.flatMap((item) => item.content ?? []).map((part) => part.text ?? "").join("")
          || (typeof result.output_text === "string" ? result.output_text : "")).trim(),
      };
      results.push({ ...answer, cost, hit: check(answer) });
    }
    return results;
  };

  console.log("Conversando com o Sol e com o Luna. Leva um ou dois minutos...\n");
  const models = [{ label: "Sol", model: "gpt-6.2-sol" }, { label: "Luna", model: "gpt-6-luna" }];
  // A demonstration scope keeps these invented messages out of the cost panel.
  const sides = await ai.runWithAiActor({ scope: "demo:rota", userId: "teste" }, () => Promise.all(models.map(({ model }) => run(model))));

  const show = ({ calls, searches, text }: Answer) => [
    searches ? "(pesquisou na internet)" : "",
    ...calls.map(({ name, args }) => `[${name}: ${Object.entries(args).filter(([, value]) => value !== null && value !== "").map(([key, value]) => `${key}=${typeof value === "string" ? value : JSON.stringify(value)}`).join(", ")}]`),
    text.replace(/\{\{PRIMEIRO_NOME\}\}/g, "Fulana").replace(/\s*\n\s*/g, " "),
  ].filter(Boolean).join(" ") || "(sem resposta)";
  cases.forEach(({ text, expects }, index) => {
    console.log(`${index + 1}. ${text}\n   esperado: ${expects}`);
    sides.forEach((side, i) => console.log(`   ${models[i]!.label.padEnd(5)} ${side[index]!.hit ? "ACERTOU" : "CONFIRA"}  ${show(side[index]!)}`));
    console.log("");
  });
  sides.forEach((side, i) => {
    const total = side.reduce((sum, line) => sum + line.cost, 0);
    console.log(`${models[i]!.label}: acertou ${side.filter((line) => line.hit).length} de ${cases.length} · US$ ${total.toFixed(3)} no total.`);
  });
  console.log(`Este ensaio gastou US$ ${spent.toFixed(3)}. "CONFIRA" pede o seu olho: leia a resposta antes de julgar. Me mande este resultado.`);
}

main().then(() => process.exit(0)).catch((error: unknown) => {
  console.error(refusal ? `A OpenAI recusou o pedido (${refusal}). Me mande este resultado.` : error instanceof Error ? error.message : "O ensaio falhou.");
  process.exit(1);
});
