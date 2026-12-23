import { z } from "zod";
import { ASCENSION_OBSTACLE_KEYS } from "./ascension/catalog";

const dateValue = { type: ["string", "null"], pattern: "^\\d{4}-\\d{2}-\\d{2}$" };
const timeValue = { type: ["string", "null"], pattern: "^([01][0-9]|2[0-3]):[0-5][0-9]$" };
const nullableText = { type: ["string", "null"] };
const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(`${value}T12:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, "Confira a data.");
const nullableDate = dateString.nullable();
const properties = (entries: Record<string, unknown>) => ({
  type: "object",
  properties: entries,
  required: Object.keys(entries),
  additionalProperties: false,
});

function tool<T extends z.ZodTypeAny>(
  name: string,
  description: string,
  schema: T,
  parameters: Record<string, unknown>,
) {
  return {
    name,
    description,
    schema,
    definition: {
      type: "function" as const,
      name,
      description,
      strict: true,
      parameters,
    },
  };
}

const taskFilters = z.object({
  texto: z.string().max(200).nullable(),
  status: z.enum(["later", "week", "progress", "done", "not_done"]).nullable(),
  periodo: z.enum(["hoje", "semana", "atrasadas", "todas"]).nullable(),
  coluna: z.string().max(120).nullable(),
  atrasadas: z.boolean(),
  hoje: z.boolean(),
  semana: z.boolean(),
}).strict();
const ownBoard = z.object({ boardId: z.string().max(120).nullable() }).strict();
const dateRange = z.object({
  dataInicial: nullableDate,
  dataFinal: nullableDate,
}).strict();
const noArguments = z.object({}).strict();
const createTask = z.object({
  titulo: z.string().trim().min(1).max(250),
  descricao: z.string().max(5000),
  data: nullableDate,
  horario: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/).nullable(),
  quadroId: z.string().max(120).nullish(),
  colunaId: z.string().max(120).nullish(),
}).strict();
const createReminder = z.object({
  titulo: z.string().trim().min(1).max(250),
  descricao: z.string().max(5000),
  data: dateString,
  horario: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/),
}).strict();
const createCommitment = z.object({
  titulo: z.string().trim().min(1).max(250),
  descricao: z.string().max(5000),
  data: dateString,
  inicio: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/),
  fim: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/),
}).strict();
const updateTask = z.object({
  tarefaId: z.string().min(1).max(120),
  titulo: z.string().max(250).nullable(),
  descricao: z.string().max(5000).nullable(),
  data: nullableDate,
  horario: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/).nullable(),
  prioridade: z.enum(["low", "medium", "high"]).nullable(),
}).strict();
const moveCommitment = z.object({
  compromissoId: z.string().min(1).max(120),
  data: nullableDate,
  inicio: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/).nullable(),
  fim: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/).nullable(),
}).strict();
const moveTask = z.object({
  tarefaId: z.string().min(1).max(120),
  quadroId: z.string().max(120).nullable(),
  colunaId: z.string().max(120).nullable(),
}).strict();
const taskReference = z.object({ tarefaId: z.string().min(1).max(120) }).strict();

const dayPlanTask = z.object({
  titulo: z.string().trim().min(1).max(250),
  descricao: z.string().max(5000),
  data: nullableDate,
  horario: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/).nullable(),
}).strict();
const organizeDay = z.object({ tarefas: z.array(dayPlanTask).min(1).max(5) }).strict();
const remember = z.object({
  texto: z.string().trim().min(3).max(300),
  tipo: z.enum(["fato", "resumo", "conquista"]),
}).strict();

const documentSection = z.object({
  titulo: z.string().trim().min(1).max(120).nullable(),
  texto: z.string().trim().min(1).max(2000).nullable(),
  itens: z.array(z.string().trim().min(1).max(300)).max(20),
}).strict().refine((section) => section.texto !== null || section.itens.length > 0, "Seção vazia.");
export const LUA_DOCUMENT_TYPES = ["pauta", "lista", "roteiro", "mensagem", "resumo", "plano", "outro"] as const;
const prepareDocument = z.object({
  titulo: z.string().trim().min(3).max(120),
  tipo: z.enum(LUA_DOCUMENT_TYPES),
  secoes: z.array(documentSection).min(1).max(10),
}).strict();
export type LuaDocumentInput = z.infer<typeof prepareDocument>;

const episodeStates = ["planejada", "iniciada", "realizada", "parcial", "nao_realizada", "pausada", "sem_informacao"] as const;
const episodeDecisions = ["repetir", "adaptar", "outra", "pedir_ajuda"] as const;
const registerIntention = z.object({
  intencao: z.string().trim().min(3).max(300),
  tarefaId: z.string().max(120).nullable(),
  obstaculo: z.enum(ASCENSION_OBSTACLE_KEYS as [string, ...string[]]).nullable(),
  barreiraRelatada: z.string().trim().max(300).nullable(),
  estrategia: z.number().int().min(1).max(40).nullable(),
  proximoPasso: z.string().trim().min(3).max(300),
  checkinData: nullableDate,
  checkinHorario: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/).nullable(),
}).strict();
const updateEpisodeArgs = z.object({
  episodioId: z.string().min(1).max(120),
  estado: z.enum(episodeStates).nullable(),
  resultado: z.string().trim().max(300).nullable(),
  proximaDecisao: z.enum(episodeDecisions).nullable(),
  estrategia: z.number().int().min(1).max(40).nullable(),
  proximoPasso: z.string().trim().max(300).nullable(),
}).strict();
const showSteps = z.object({
  titulo: z.string().trim().min(3).max(120),
  passos: z.array(z.string().trim().min(2).max(160)).min(1).max(8),
  episodioId: z.string().max(120).nullable(),
  fazerJunto: z.boolean(),
}).strict();
export type LuaStepsInput = z.infer<typeof showSteps>;
const offerChoices = z.object({
  opcoes: z.array(z.string().trim().min(1).max(60)).min(2).max(4),
}).strict();
export type LuaChoicesInput = z.infer<typeof offerChoices>;

export const LUA_TOOL_REGISTRY = [
  tool("buscar_tarefas", "Busca somente tarefas próprias, com filtros de texto, estado, coluna e período.", taskFilters,
    properties({
      texto: nullableText,
      status: { type: ["string", "null"], enum: ["later", "week", "progress", "done", "not_done", null] },
      periodo: { type: ["string", "null"], enum: ["hoje", "semana", "atrasadas", "todas", null] },
      coluna: nullableText,
      atrasadas: { type: "boolean" },
      hoje: { type: "boolean" },
      semana: { type: "boolean" },
    })),
  tool("ver_quadro", "Mostra colunas e tarefas próprias nos quadros que a conta pode ver.", ownBoard,
    properties({ boardId: nullableText })),
  tool("ver_agenda", "Mostra compromissos, blocos próprios e tarefas com horário no período.", dateRange,
    properties({ dataInicial: dateValue, dataFinal: dateValue })),
  tool("ver_sessoes", "Mostra sessões próprias visíveis à conta; nunca consulta participantes de mentor/admin.", dateRange,
    properties({ dataInicial: dateValue, dataFinal: dateValue })),
  tool("ver_piso_e_semana", "Mostra somente o piso, check-in e compromisso semanal da própria pessoa.", noArguments,
    properties({})),
  tool("criar_tarefa", "Cria uma tarefa privada própria. Sem quadroId/colunaId vai para o quadro aberto na tela ou, fora de um quadro, para a caixa de entrada. Uma chamada por tarefa.", createTask,
    properties({ titulo: { type: "string" }, descricao: { type: "string" }, data: dateValue, horario: timeValue, quadroId: nullableText, colunaId: nullableText })),
  tool("criar_lembrete", "Cria uma tarefa própria com notificação no horário indicado.", createReminder,
    properties({ titulo: { type: "string" }, descricao: { type: "string" }, data: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" }, horario: { type: "string", pattern: "^([01][0-9]|2[0-3]):[0-5][0-9]$" } })),
  tool("criar_compromisso", "Cria um bloco privado na agenda e no Google Calendar pessoal quando conectado.", createCommitment,
    properties({ titulo: { type: "string" }, descricao: { type: "string" }, data: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" }, inicio: { type: "string", pattern: "^([01][0-9]|2[0-3]):[0-5][0-9]$" }, fim: { type: "string", pattern: "^([01][0-9]|2[0-3]):[0-5][0-9]$" } })),
  tool("atualizar_tarefa", "Muda dia ou horário de tarefa própria na hora, com Desfazer; título, descrição ou prioridade viram proposta. O que não muda vai nulo. Uma chamada por tarefa.", updateTask,
    properties({ tarefaId: { type: "string" }, titulo: nullableText, descricao: nullableText, data: dateValue, horario: timeValue, prioridade: { type: ["string", "null"], enum: ["low", "medium", "high", null] } })),
  tool("remarcar_compromisso", "Muda o dia ou o horário de um compromisso criado na Central, com Desfazer. Sem fim, mantém a duração.", moveCommitment,
    properties({ compromissoId: { type: "string" }, data: dateValue, inicio: timeValue, fim: timeValue })),
  tool("mover_tarefa", "Move tarefa própria para outra coluna ou quadro da pessoa (quadroId e colunaId nulos = caixa de entrada). Dia ou horário é com atualizar_tarefa.", moveTask,
    properties({ tarefaId: { type: "string" }, quadroId: nullableText, colunaId: nullableText })),
  tool("concluir_tarefa", "Conclui uma tarefa própria após pedido explícito; caso contrário, prepara proposta.", taskReference,
    properties({ tarefaId: { type: "string" } })),
  tool("arquivar_tarefa", "Prepara uma proposta para arquivar tarefa própria; exige toque para aplicar.", taskReference,
    properties({ tarefaId: { type: "string" } })),
  tool("organizar_dia", "Prepara uma proposta de organização do dia; nada é gravado sem confirmação.", organizeDay,
    properties({
      tarefas: {
        type: "array",
        minItems: 1,
        maxItems: 5,
        items: properties({
          titulo: { type: "string" },
          descricao: { type: "string" },
          data: dateValue,
          horario: timeValue,
        }),
      },
    })),
  tool("lembrar", "Guarda no caderno da Lua uma lembrança curta. Sem nome nem contatos.", remember,
    properties({ texto: { type: "string" }, tipo: { type: "string", enum: ["fato", "resumo", "conquista"] } })),
  tool("preparar_documento", "Prepara um documento pronto para a pessoa usar: pauta de reunião, checklist, roteiro, mensagem, resumo ou plano. Aparece na conversa como um cartão com botão para baixar em PDF. Escreva o conteúdo completo e útil, nas palavras dela, sem dados de saúde, senhas ou contatos.", prepareDocument,
    properties({
      titulo: { type: "string" },
      tipo: { type: "string", enum: [...LUA_DOCUMENT_TYPES] },
      secoes: {
        type: "array",
        minItems: 1,
        maxItems: 10,
        items: properties({
          titulo: nullableText,
          texto: nullableText,
          itens: { type: "array", maxItems: 20, items: { type: "string" } },
        }),
      },
    })),
  tool("registrar_intencao", "Abre um episódio no Motor de Ascensão quando a pessoa se compromete com um próximo passo concreto (\"vou começar pela cama agora\"), com a intenção nas palavras dela e, se ela aceitou, quando você volta para perguntar. Sem nome, saúde, crises ou contatos.", registerIntention,
    properties({
      intencao: { type: "string" },
      tarefaId: nullableText,
      obstaculo: { type: ["string", "null"], enum: [...ASCENSION_OBSTACLE_KEYS, null] },
      barreiraRelatada: nullableText,
      estrategia: { type: ["integer", "null"] },
      proximoPasso: { type: "string" },
      checkinData: dateValue,
      checkinHorario: timeValue,
    })),
  tool("atualizar_episodio", "Atualiza um episódio aberto (use o id de episodios.abertos): começou (iniciada), fez (realizada), fez uma parte (parcial), não rolou (nao_realizada), pausou, ou sem informação. Registre o resultado nas palavras dela e a próxima decisão (repetir, adaptar, outra estratégia, pedir ajuda).", updateEpisodeArgs,
    properties({
      episodioId: { type: "string" },
      estado: { type: ["string", "null"], enum: [...episodeStates, null] },
      resultado: nullableText,
      proximaDecisao: { type: ["string", "null"], enum: [...episodeDecisions, null] },
      estrategia: { type: ["integer", "null"] },
      proximoPasso: nullableText,
    })),
  tool("mostrar_passos", "Mostra na conversa os passos de uma tarefa como uma lista que a pessoa toca para marcar Feito. Use sempre que quebrar algo em passos: de três a seis, cada um uma ação concreta de dois a dez minutos. Com fazerJunto verdadeiro, o cartão oferece \"Começar 15 min comigo\". Passe o episodioId quando houver episódio aberto: tocar em Feito conta como começou. Depois responda em uma ou duas frases, sem repetir os passos no texto.", showSteps,
    properties({
      titulo: { type: "string" },
      passos: { type: "array", minItems: 1, maxItems: 8, items: { type: "string" } },
      episodioId: nullableText,
      fazerJunto: { type: "boolean" },
    })),
  tool("oferecer_opcoes", "Mostra de duas a quatro respostas curtas que a pessoa pode tocar em vez de digitar, para a pergunta que você acabou de fazer (por exemplo: \"Começar pela cama\", \"Prefiro a mesa\"). Escreva cada opção como a pessoa falaria, em até 60 caracteres. No máximo uma vez por resposta.", offerChoices,
    properties({
      opcoes: { type: "array", minItems: 2, maxItems: 4, items: { type: "string" } },
    })),
] as const;

/** Tools that only make sense where there is a screen to show their result. */
const SCREEN_ONLY_TOOLS = new Set<string>(["preparar_documento", "mostrar_passos", "oferecer_opcoes"]);

/** They change something that already exists, so the order may come from the message before. */
/** Written without a tap: after reading web pages, these wait for the person to ask in a new message. */
export const LUA_SILENT_WRITES: string[] = ["lembrar", "registrar_intencao", "atualizar_episodio"];
export const LUA_SILENT_WRITE_REFUSAL = "Depois de uma pesquisa na internet, só registro algo quando a pessoa pedir em uma nova mensagem. Continue a resposta sem registrar.";

export const LUA_EDIT_TOOLS: string[] = ["atualizar_tarefa", "remarcar_compromisso"];

export type LuaToolName = typeof LUA_TOOL_REGISTRY[number]["name"];

/** Only these audited server-side tools are side-effect-free and safe to run concurrently. */
export const LUA_PARALLEL_READ_TOOLS = [
  "buscar_tarefas",
  "ver_quadro",
  "ver_agenda",
  "ver_sessoes",
  "ver_piso_e_semana",
] as const satisfies readonly LuaToolName[];

export function isLuaParallelReadTool(name: string): name is typeof LUA_PARALLEL_READ_TOOLS[number] {
  return (LUA_PARALLEL_READ_TOOLS as readonly string[]).includes(name);
}

export function luaToolDefinitions(channel: "chat" | "voice" = "chat") {
  return LUA_TOOL_REGISTRY
    .filter(({ name }) => channel === "chat" || !SCREEN_ONLY_TOOLS.has(name))
    .map(({ definition }) => definition);
}

export function isLuaScreenOnlyTool(name: string) {
  return SCREEN_ONLY_TOOLS.has(name);
}

export function parseLuaToolArguments(name: string, value: unknown) {
  const selected = LUA_TOOL_REGISTRY.find((item) => item.name === name);
  if (!selected) throw new Error("Ferramenta não disponível.");
  return selected.schema.parse(value);
}
