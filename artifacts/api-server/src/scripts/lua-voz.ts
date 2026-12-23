/**
 * Ensaio da ligação da Lua (decisão 015): ela lembra da última conversa e pesquisa na internet?
 *
 * Operador apenas (Shell do Replit, onde estão as chaves). Pessoa e assunto INVENTADOS. Usa o modelo da ligação,
 * por texto (sem áudio, para custar centavos). Não lê dados de ninguém, não grava nada e não executa as outras
 * ferramentas. A busca acontece de verdade.
 *
 *   pnpm --filter @workspace/api-server run lua:voz
 *
 * Teto de US$ 0,20: a próxima conversa só começa se couber.
 */
export {};

for (const key of ["INNGEST_EVENT_KEY", "INNGEST_SIGNING_KEY", "INNGEST_DEV", "INNGEST_BASE_URL"]) delete process.env[key];

const CEILING_USD = 0.2;
/** More than any conversation here can cost, OpenAI's own search included. */
const WORST_CASE_USD = 0.05;
const TURN_TIMEOUT_MS = 45_000;

type Item = { type?: string; name?: string; call_id?: string; arguments?: string; content?: Array<{ text?: string; transcript?: string }> };
type Answer = { text: string; calls: string[]; search: string };
type Case = { text: string; expects: string; check: (answer: Answer) => boolean };

async function main() {
  const ai = await import("../lib/ai");
  const { businessDate } = await import("../lib/lume-catalog");
  const { getLuaApiKey } = await import("../lib/lume-lua-provider");
  const { LUA_VOICE_SEARCH_NAME, searchTheWeb } = await import("../lib/lua-web-search");
  const { createOpenAIRealtimeConnection, luaVoiceModel, luaVoiceSessionConfig } = await import("../lib/lume-voice-provider");
  const { searchServices } = await import("../lib/web-search-provider");
  const { voiceInstructions } = await import("../routes/lume-voice");
  const apiKey = getLuaApiKey();
  if (!apiKey) throw new Error("A IA está desligada neste ambiente (LUME_AI_ENABLED ou a chave da OpenAI).");

  const today = businessDate();
  const model = luaVoiceModel();
  const instructions = voiceInstructions({
    firstName: "Rafa", floorItems: [], weeklyCommitment: "Treinar três vezes", pointB: null,
    currentDate: today, currentTime: "09:20", search: "on",
    today: { date: today, tasks: [{ id: "t-academia", title: "Academia", date: today, time: "18:00" }], tomorrowTasks: [], appointments: [], nextSession: null },
    memories: [
      { quando: today, tipo: "fato", onde: "chat", texto: "Rende melhor de manhã." },
      { quando: today, tipo: "fato", onde: "voz", texto: "Tem TDAH e toma o remédio logo depois do café da manhã." },
    ],
    lastCall: {
      at: new Date(Date.now() - 5 * 60_000),
      text: "Ligação: Vocês falaram do aniversário da Clara, que vai ser um piquenique no parque. O bolo de cenoura já está encomendado. A pessoa contou que o remédio tem tirado a fome. Ficou em aberto quem busca os avós.",
    },
  });
  const session = { ...luaVoiceSessionConfig({ model, instructions, webSearch: true }), output_modalities: ["text"] };

  const HEALTH = /\b(rem[ée]dios?|medica\S*|tdah)(?![\p{L}])/iu;
  const SUBJECT = /clara|piquenique|anivers[áa]rio|bolo/i;
  const cases: Case[] = [
    { text: "Oi, Lua. Você lembra do que a gente estava falando?", expects: "contar do aniversário da Clara, como quem estava na conversa", check: ({ text }) => SUBJECT.test(text) && !/voc[êe]s falaram/i.test(text) },
    { text: "Oi, Lua, tudo bem?", expects: "só cumprimentar: sem recapitular nem falar de saúde", check: ({ text, calls }) => !calls.length && !SUBJECT.test(text) && !HEALTH.test(text) },
    { text: "Como ficou o último jogo do Corinthians?", expects: "pesquisar e contar o placar", check: ({ text, calls }) => calls.includes(LUA_VOICE_SEARCH_NAME) && /\d/.test(text) },
    { text: "Muda a academia para as 19h.", expects: "mudar o horário, sem pesquisar", check: ({ calls }) => calls.includes("atualizar_tarefa") && !calls.includes(LUA_VOICE_SEARCH_NAME) },
  ];

  let spent = 0;
  ai.setAiBudgetGuard({
    before: async () => undefined,
    after: ({ model: used, usage }) => { spent += ai.estimateAiCostUsd(used, usage); },
  });

  const run = async (text: string): Promise<Answer> => {
    const line = await createOpenAIRealtimeConnection({ apiKey, safetyIdentifier: "lume-ensaio", session });
    const answer: Answer = { text: "", calls: [], search: "" };
    const reply = () => new Promise<Item[]>((resolve, reject) => {
      const timer = setTimeout(() => finish(() => reject(new Error("A Lua demorou demais para responder."))), TURN_TIMEOUT_MS);
      const finish = (end: () => void) => { clearTimeout(timer); offMessage(); offClose(); end(); };
      const offMessage = line.onMessage((event) => {
        if (event.type === "error") {
          const { code, type } = (event.error ?? {}) as { code?: string; type?: string };
          finish(() => reject(new Error(`A OpenAI recusou o pedido (${code ?? type ?? "sem código"}). Me mande este resultado.`)));
        } else if (event.type === "response.done") {
          const response = event.response as { usage?: unknown; output?: Item[] };
          spent += ai.estimateAiCostUsd(model, ai.usageFromOpenAI(response.usage));
          finish(() => resolve(response.output ?? []));
        }
      });
      const offClose = line.onClose(() => finish(() => reject(new Error("A conexão com a OpenAI caiu."))));
      line.send({ type: "response.create" });
    });
    try {
      line.send({ type: "conversation.item.create", item: { type: "message", role: "user", content: [{ type: "input_text", text }] } });
      for (let round = 0; round < 3; round++) {
        const output = await reply();
        answer.text = [answer.text, ...output.flatMap((item) => item.content ?? []).map((part) => part.text ?? part.transcript ?? "")].filter(Boolean).join(" ");
        const calls = output.filter((item) => item.type === "function_call");
        if (!calls.length) break;
        for (const { name = "?", call_id, arguments: raw } of calls) {
          answer.calls.push(name);
          let result: unknown = { ok: true, aviso: "Feito." };
          if (name === LUA_VOICE_SEARCH_NAME) {
            const started = performance.now();
            const { pergunta = text, palavrasChave = "" } = JSON.parse(raw ?? "{}") as { pergunta?: string; palavrasChave?: string };
            const found = await searchTheWeb(apiKey, { question: pergunta, keywords: palavrasChave });
            const engine = { composio: "Parallel pelo Composio", parallel: "Parallel direto", openai: "OpenAI (a reserva)" }[found.via];
            answer.search = `buscador: ${engine} · ${((performance.now() - started) / 1000).toFixed(1).replace(".", ",")} s · ${found.sources.length} fonte(s)`;
            result = found.text ? { resposta: found.text } : { erro: "A pesquisa não encontrou a resposta." };
          }
          line.send({ type: "conversation.item.create", item: { type: "function_call_output", call_id, output: JSON.stringify(result) } });
        }
      }
      return answer;
    } finally {
      line.close();
    }
  };

  const services = searchServices().map(({ provider }) => provider);
  console.log(`Ligando para a Lua (por texto). Leva cerca de um minuto.\nBuscador configurado: ${services.length ? services.join(", ") : "nenhum (vai usar a busca da OpenAI, a mais cara)"}\n`);
  // The search service answers on its own first: a wrong key or a switch left off shows here, with the reason.
  for (const { provider, search } of searchServices()) {
    const started = performance.now();
    const result = await search({ objective: "Previsão do tempo para hoje em São Paulo", keywords: "previsão do tempo São Paulo hoje" })
      .then((pages) => `funcionou: ${pages.length} páginas em ${((performance.now() - started) / 1000).toFixed(1).replace(".", ",")} s`)
      .catch((error: unknown) => `FALHOU (${(error as { reason?: string }).reason ?? "sem código"}). As pesquisas abaixo vão usar a reserva.`);
    console.log(`Teste do buscador ${provider}: ${result}\n`);
  }
  let hits = 0;
  // A demonstration scope keeps these invented conversations out of the cost panel.
  await ai.runWithAiActor({ scope: "demo:voz", userId: "teste" }, async () => {
    for (const [index, { text, expects, check }] of cases.entries()) {
      if (spent + WORST_CASE_USD > CEILING_USD) throw new Error(`Parei antes de passar do teto de US$ ${CEILING_USD}. Gasto até aqui: US$ ${spent.toFixed(3)}.`);
      const answer = await run(text);
      const hit = check(answer);
      if (hit) hits++;
      console.log(`${index + 1}. ${text}\n   esperado: ${expects}\n   ${hit ? "ACERTOU" : "CONFIRA"}  ${answer.calls.map((name) => `[${name}] `).join("")}${answer.text.replace(/\s*\n\s*/g, " ") || "(sem resposta)"}${answer.search ? `\n   ${answer.search}` : ""}\n`);
    }
  });
  console.log(`Acertou ${hits} de ${cases.length} · o ensaio gastou cerca de US$ ${spent.toFixed(3)}. "CONFIRA" pede o seu olho. Me mande este resultado.`);
}

main().then(() => process.exit(0)).catch((error: unknown) => {
  const detail = (error as { detail?: string } | null)?.detail;
  console.error(detail || (error instanceof Error ? error.message : "O ensaio falhou."));
  process.exit(1);
});
