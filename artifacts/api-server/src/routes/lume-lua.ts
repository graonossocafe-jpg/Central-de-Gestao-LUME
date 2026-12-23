import express, { Router } from "express";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import {
  db,
  lumeBetaLuaUsage,
  lumeBoardRooms as rooms,
  lumeBoards as boards,
  lumeBoardSections as sections,
  lumeTaskDeliveries as taskDeliveries,
  lumeParticipants,
  lumeTaskChecklistItems,
} from "@workspace/db";
import * as V from "@workspace/api-zod";
import { context, HttpError, requireRole } from "../lib/lume-context";
import { id, listTasksFor, mustTask } from "../lib/lume-data";
import { canViewBoard } from "../lib/lume-board-access";
import { getBoardCollaboration } from "../lib/lume-collaboration-access";
import { resolveTaskPlacement } from "./lume-boards";
import { getLuaApiKey, LuaProviderError } from "../lib/lume-lua-provider";
import { aiGenerate, aiGenerateStream, aiPersonLevelOf, currentAiMessage, economyOn, nativeToolCallsFrom, runWithAiMessage, answerWithSaverModel, type AiCallOptions, type AiTextPurpose } from "../lib/ai";
import { careUrgentReply, careUrgentReplyWithoutTeam, classifyCareRisk, containsCareRiskSignal } from "../lib/lume-floor-messages";
import { createCareUrgentIncident } from "../lib/lume-care-alerts";
import { cleanupExpiredLuaImages, deleteLuaImageUploads, getLuaImageInputs } from "../lib/lume-lua-images";
import { betaActorHash, betaParticipantHash } from "../lib/lume-beta-metrics";
import { requireBetaConsent } from "../lib/lume-consent";
import { logger } from "../lib/logger";
import { executeLuaImmediateTool, executeLuaReadTool, listLuaUndoActions, luaActionExplicitlyRequested, taskWhen, undoLuaAction } from "../lib/lume-lua-executor";
import { runLuaCallsInReadBatches } from "../lib/lume-lua-tool-batches";
import { hasDate, mentionedRange, mentionedTimes, mondayOf, oneItemOnly, onlyDate, orderAcrossTurns, settleTime, shiftDate } from "../lib/lua-when";
import { isLuaParallelReadTool, LUA_EDIT_TOOLS, LUA_SILENT_WRITE_REFUSAL, LUA_SILENT_WRITES, LUA_TOOL_REGISTRY, luaToolDefinitions, parseLuaToolArguments, type LuaChoicesInput, type LuaDocumentInput, type LuaStepsInput, type LuaToolName } from "../lib/lume-lua-tools";
import {
  clearEpisodes,
  deleteEpisode,
  episodesEnabledFor,
  listEpisodes,
  loadLuaEpisodesContext,
  luaStrategyCatalog,
  planTaskFor,
  registerEpisode,
  setEpisodesEnabled,
  updateEpisode,
  type RegisterEpisodeInput,
  type UpdateEpisodeInput,
} from "../lib/ascension/episodes";
import { cacheLuaTodayContext, getCachedLuaTodayContext, invalidateLuaTodayContext } from "../lib/lume-lua-context-cache";
import { recordLuaLatency, recordLuaLatencySamples, type LuaLatencyMetric, type LuaLatencySample } from "../lib/lume-lua-latency";
import { luaAlma, luaMotor } from "../lib/lua-alma";
import { luaContextMessage, luaStoredInput } from "../lib/lume-lua-economy";
import {
  canChooseLuaVariant, chosenLuaVariant, luaNaturalInstructions, luaVariantMechanics, luaVariantUsesCurrentPrompt,
  luaVariantUsesPersonalContext, type LuaVariant,
} from "../lib/lua-variants";
import {
  collectLuaSources, createLuaLinkStripper, LUA_WEB_SEARCH_EXHAUSTED_INSTRUCTION, LUA_WEB_SEARCH_INSTRUCTION, LUA_WEB_SEARCH_OFF_INSTRUCTION, LUA_WEB_SEARCH_TIMEOUT_MS,
  LUA_WEB_SEARCH_TOOL, LUA_WEB_SEARCHES_PER_MESSAGE, luaWebSearchAllowed, luaWebSearchesLeftToday, stripLuaLinks, type LuaSource,
} from "../lib/lua-web-search";
import { loadLuaPersonContext } from "../lib/lume-lua-person";
import { clearLuaMemories, deleteLuaMemory, listLuaMemories, loadLuaMemories, saveLuaMemory } from "../lib/lume-lua-memory";
import { LUA_DICTATION_MAX_BYTES, LuaTranscribeError, transcribeLuaAudio } from "../lib/lume-lua-transcribe";
import { safeStackFrames } from "../lib/error-stack";

let transcribeFetch: typeof fetch = (...args) => fetch(...args);
export function setLuaTranscribeFetchForTests(value: typeof fetch | null) {
  transcribeFetch = value ?? ((...args) => fetch(...args));
}

const router = Router();
const toolArgs = z.object({
  kind: z.enum(["create", "update", "move", "archive"]),
  taskId: z.string().max(120).nullable(),
  boardId: z.string().max(120).nullable(),
  sectionId: z.string().max(120).nullable(),
  title: z.string().max(250).nullable(),
  description: z.string().max(5000).nullable(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }).nullable(),
  dueTime: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/).nullable(),
  priority: z.enum(["low", "medium", "high"]).nullable(),
  status: z.enum(["later", "week", "progress", "done", "not_done"]).nullable(),
}).strict().refine((value) => value.kind !== "create" || !value.dueTime || Boolean(value.dueDate), "Horário precisa de data.");

type LuaActionTask = {
  title: string;
  description: string;
  boardId: string;
  boardName: string;
  sectionId: string;
  sectionName: string;
  dueDate: string | null;
  dueTime: string | null;
  priority: "low" | "medium" | "high";
  status: "later" | "week" | "progress" | "done" | "not_done";
};
type Proposal = {
  id: string;
  kind: "create" | "update" | "move" | "archive" | "organize_day";
  summary: string;
  taskId: string | null;
  version: number | null;
  boardId: string | null;
  boardName: string;
  sectionId: string | null;
  sectionName: string;
  title: string | null;
  description: string | null;
  dueDate: string | null;
  dueTime: string | null;
  priority: "low" | "medium" | "high" | null;
  status: "later" | "week" | "progress" | "done" | "not_done" | null;
  tasks: LuaActionTask[];
  completed?: boolean;
  /** Which date of the task dueDate/dueTime stand for; without it, the deadline. */
  dateField?: "agenda" | "planned" | "due";
};

type VisibleBoardSection = {
  boardId: string;
  boardName: string;
  sectionId: string;
  sectionName: string;
  status: "later" | "week" | "progress" | "done" | "not_done";
};

const roles = ["admin", "mentor", "professional", "operational", "participant"] as const;

function openAIKey() {
  return getLuaApiKey();
}

function enabledFor(c: ReturnType<typeof context>) {
  return !c.demo && Boolean(openAIKey());
}

/** The message corrects the date or time the Lua chose. When editing, or with several items, it never adds one she left out. */
function normalizeToolDates(name: LuaToolName, raw: unknown, message: string) {
  const parsed = parseLuaToolArguments(name, raw) as Record<string, unknown>;
  const editing = LUA_EDIT_TOOLS.includes(name);
  // "Academia às 8 e o médico amanhã": each item keeps what the Lua separated for it.
  const single = oneItemOnly(message);
  if (editing && !single) return parsed;
  const keepsEmpty = editing || !single;
  const text = message.toLocaleLowerCase("pt-BR");
  const today = todayInSaoPaulo();
  const requestedDate = onlyDate(message);
  if ("dataInicial" in parsed && "dataFinal" in parsed) {
    const week = /\bpr[oó]xima semana\b/.test(text) ? shiftDate(mondayOf(today), 7)
      : /\b(?:esta|essa) semana\b/.test(text) ? mondayOf(today) : null;
    if (week) {
      parsed.dataInicial = week;
      parsed.dataFinal = shiftDate(week, 6);
    } else if (requestedDate) {
      parsed.dataInicial = requestedDate;
      parsed.dataFinal = requestedDate;
    }
  } else if (requestedDate) {
    if ("data" in parsed && !(keepsEmpty && parsed.data === null)) parsed.data = requestedDate;
    if (Array.isArray(parsed.tarefas)) {
      parsed.tarefas = parsed.tarefas.map((task) => task && typeof task === "object" && !(keepsEmpty && !(task as { data?: unknown }).data) ? { ...task, data: requestedDate } : task);
    }
  }
  const range = mentionedRange(message);
  const times = mentionedTimes(message);
  if (range) {
    if ("inicio" in parsed) parsed.inicio = settleTime(parsed.inicio, range.inicio);
    if ("fim" in parsed) parsed.fim = settleTime(parsed.fim, range.fim);
  } else if (times.length === 1) {
    const key = "horario" in parsed ? "horario" : editing && "inicio" in parsed ? "inicio" : null;
    if (key && !(keepsEmpty && parsed[key] === null)) parsed[key] = settleTime(parsed[key], times[0]!);
  }
  return parsed;
}

function todayInSaoPaulo() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date()).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function taskDate(value: Date | string | null | undefined): string | null {
  if (value == null) return null;
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
}

function sortDeterminants<T extends {
  dueDate: string | null;
  dueTime: string | null;
  isDeterminant: boolean;
  completed: boolean;
  status: string;
}>(tasks: T[]) {
  const today = todayInSaoPaulo();
  const urgency = (task: T) => !task.dueDate ? 3 : task.dueDate < today ? 0 : task.dueDate === today ? 1 : 2;
  return tasks.filter((task) => task.isDeterminant && !task.completed && task.status !== "not_done")
    .slice()
    .sort((a, b) => urgency(a) - urgency(b) ||
      (a.dueDate ?? "").localeCompare(b.dueDate ?? "") ||
      (a.dueTime ?? "").localeCompare(b.dueTime ?? ""));
}

async function visibleBoardSections(c: ReturnType<typeof context>): Promise<VisibleBoardSection[]> {
  const rows = await db.select({
    room: rooms,
    boardId: boards.id,
    boardName: boards.name,
    sectionId: sections.id,
    sectionName: sections.name,
    status: sections.status,
  }).from(boards)
    .innerJoin(rooms, and(eq(rooms.scope, c.scope), eq(rooms.id, boards.roomId)))
    .innerJoin(sections, and(eq(sections.scope, c.scope), eq(sections.boardId, boards.id)))
    .where(eq(boards.scope, c.scope))
    .orderBy(asc(rooms.position), asc(boards.position), asc(sections.position));
  return rows.filter((row) => row.room.ownerId === c.userId && canViewBoard(c, row.room, row.boardId))
    .map(({ boardId, boardName, sectionId, sectionName, status }) => ({
      boardId, boardName, sectionId, sectionName,
      status: status as VisibleBoardSection["status"],
    }));
}

async function prepareProposal(c: ReturnType<typeof context>, raw: unknown): Promise<Proposal> {
  const args = toolArgs.parse(raw);
  if (args.kind === "create") {
    requireRole(c, ...roles);
    if (!args.title?.trim()) throw new HttpError(400, "Informe o título antes de preparar a tarefa.");
    if (!args.boardId || !args.sectionId) throw new HttpError(400, "Escolha um quadro e uma coluna visíveis e editáveis.");
    const placement = await resolveTaskPlacement(c, args.boardId, args.sectionId, args.status);
    if (!placement.sectionId) throw new HttpError(409, "A sessão escolhida não está mais disponível.");
    const collaboration = await getBoardCollaboration(c, placement.boardId);
    if (!collaboration.canContribute) throw new HttpError(403, "Você não pode criar tarefas neste quadro.");
    const target = await destinationFor(c, placement.boardId, placement.sectionId);
    const title = args.title.trim();
    return {
      id: id(), kind: "create",
      summary: `Criar “${title}” em ${target.boardName} · ${target.sectionName}. A tarefa ficará privada para sua conta.`,
      taskId: null, version: null,
      ...target,
      title,
      description: args.description ?? "",
      dueDate: args.dueDate,
      dueTime: args.dueTime,
      priority: args.priority ?? "medium",
      status: placement.status as Proposal["status"],
      tasks: [],
    };
  }

  if (!args.taskId) throw new HttpError(400, "Escolha uma tarefa que você possa abrir.");
  const [ownTask] = await listTasksFor(c, { taskId: args.taskId, ownerOnly: true });
  if (!ownTask) throw new HttpError(404, "Essa tarefa não está disponível no seu espaço.");
  const sameTitle = (await listTasksFor(c, { ownerOnly: true })).filter((task) =>
    (task.id === ownTask.id || !task.completed) &&
    task.title.trim().toLocaleLowerCase("pt-BR") === ownTask.title.trim().toLocaleLowerCase("pt-BR"),
  );
  if (sameTitle.length > 1) throw new HttpError(409, "Encontrei tarefas com o mesmo título. Pergunte qual delas a pessoa quer alterar.");
  const current = await mustTask(c, args.taskId);
  if (args.kind === "archive") {
    const destination = current.boardId && current.sectionId
      ? await destinationFor(c, current.boardId, current.sectionId)
      : { boardId: null, boardName: "Entrada", sectionId: null, sectionName: "Entrada" };
    return {
      id: id(), kind: "archive",
      summary: `Arquivar “${current.title}”${destination.boardId ? ` em ${destination.boardName} · ${destination.sectionName}` : " da Entrada"}.`,
      taskId: current.id, version: current.version,
      ...destination,
      title: current.title,
      description: current.description,
      dueDate: taskDate(current.dueDate),
      dueTime: current.dueTime,
      priority: current.priority as Proposal["priority"],
      status: current.status as Proposal["status"],
      tasks: [],
    };
  }
  const [delivery] = await db.select().from(taskDeliveries).where(and(
    eq(taskDeliveries.scope, c.scope),
    eq(taskDeliveries.taskId, current.id),
  ));
  if (delivery?.state === "inbox") {
    throw new HttpError(400, "Esta tarefa foi enviada pela equipe e ainda está na Entrada. A pessoa organiza primeiro pela tela, em “Mover para…”.");
  }
  const inInbox = args.kind === "update" && !(current.boardId && current.sectionId);

  const boardId = args.kind === "move" ? args.boardId : current.boardId;
  const sectionId = args.kind === "move" ? args.sectionId : current.sectionId;
  if ((!boardId || !sectionId) && !inInbox) throw new HttpError(400, "Escolha um quadro e uma coluna de destino.");
  if (args.kind === "update" && (boardId !== current.boardId || sectionId !== current.sectionId)) {
    throw new HttpError(400, "Para mudar de quadro ou coluna, prepare uma movimentação.");
  }
  const placement = inInbox ? null
    : await resolveTaskPlacement(c, boardId!, sectionId!, args.kind === "move" ? args.status : current.status);
  if (placement && !placement.sectionId) throw new HttpError(409, "A sessão escolhida não está mais disponível.");
  if (placement && placement.boardId !== current.boardId) {
    const collaboration = await getBoardCollaboration(c, placement.boardId);
    if (!collaboration.canContribute) throw new HttpError(403, "Você não pode mover tarefas para este quadro.");
  }
  const target = placement
    ? await destinationFor(c, placement.boardId, placement.sectionId!)
    : { boardId: null, boardName: "Entrada", sectionId: null, sectionName: "Entrada" };
  const title = args.title?.trim() || current.title;
  const description = args.description ?? current.description;
  const when = taskWhen(current);
  const dueDate = args.dueDate ?? when.date;
  const dueTime = args.dueTime ?? when.time;
  if (dueTime && !dueDate) throw new HttpError(400, "Essa tarefa ainda não tem dia. Pergunte para que dia é esse horário.");
  const priority = args.priority ?? current.priority;
  const status = placement?.status ?? current.status;
  const summary = args.kind === "move"
    ? `Mover “${current.title}” para ${target.boardName} · ${target.sectionName}.`
    : `Atualizar “${current.title}”${placement ? ` em ${target.boardName} · ${target.sectionName}` : " na Entrada"}.`;
  return {
    id: id(),
    kind: args.kind,
    summary,
    taskId: current.id,
    version: current.version,
    ...target,
    title,
    description,
    dueDate,
    dueTime,
    dateField: when.field,
    priority: priority as Proposal["priority"],
    status: status as Proposal["status"],
    tasks: [],
  };
}

const dayPlanTaskArgs = z.object({
  title: z.string().min(1).max(250),
  description: z.string().max(5000),
  boardId: z.string().max(120),
  sectionId: z.string().max(120),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  dueTime: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/).nullable(),
  priority: z.enum(["low", "medium", "high"]),
  status: z.enum(["later", "week", "progress", "done", "not_done"]),
}).strict().refine((value) => !value.dueTime || Boolean(value.dueDate), "Horário precisa de data.");

async function prepareDayPlan(c: ReturnType<typeof context>, raw: unknown): Promise<Proposal> {
  const { tasks: requested } = z.object({ tasks: z.array(dayPlanTaskArgs).min(1).max(5) }).strict().parse(raw);
  const prepared = await Promise.all(requested.map((task) => prepareProposal(c, {
    kind: "create",
    taskId: null,
    ...task,
  })));
  const entries: LuaActionTask[] = prepared.map((item) => ({
    title: item.title!,
    description: item.description ?? "",
    boardId: item.boardId!,
    boardName: item.boardName,
    sectionId: item.sectionId!,
    sectionName: item.sectionName,
    dueDate: item.dueDate,
    dueTime: item.dueTime,
    priority: item.priority ?? "medium",
    status: item.status ?? "week",
  }));
  const first = entries[0]!;
  return {
    id: id(), kind: "organize_day",
    summary: `Organizar ${entries.length} ${entries.length === 1 ? "tarefa" : "tarefas"} para você confirmar.`,
    taskId: null, version: null,
    boardId: first.boardId, boardName: first.boardName,
    sectionId: first.sectionId, sectionName: first.sectionName,
    title: null, description: null, dueDate: null, dueTime: null, priority: null, status: null,
    tasks: entries,
  };
}

async function ownDefaultPlacement(c: ReturnType<typeof context>) {
  const sections = await visibleBoardSections(c);
  const personalBoard = await db.select({ boardId: boards.id }).from(boards)
    .innerJoin(rooms, and(eq(rooms.scope, c.scope), eq(rooms.id, boards.roomId)))
    .where(and(
      eq(boards.scope, c.scope),
      eq(rooms.ownerId, c.userId),
      eq(rooms.isPersonal, true),
      eq(boards.isDefault, true),
    )).limit(1);
  // Without a personal board (the team's own accounts), the first own board with a "semana" column takes it.
  const section = sections.find((item) => item.boardId === personalBoard[0]?.boardId && item.status === "week") ??
    sections.find((item) => item.status === "week");
  const boardId = section?.boardId;
  if (!boardId || !section) throw new HttpError(409, "Não encontrei um quadro pessoal pronto para receber essa tarefa.");
  return { boardId, sectionId: section.sectionId, status: section.status };
}

async function destinationFor(c: ReturnType<typeof context>, boardId: string, sectionId: string) {
  const rows = await visibleBoardSections(c);
  const target = rows.find((entry) => entry.boardId === boardId && entry.sectionId === sectionId);
  if (!target) throw new HttpError(404, "Quadro ou coluna não encontrado ou sem acesso.");
  return target;
}

const functionTools = luaToolDefinitions();

const methodInstructionsCache = new Map<string, { text: string; catalog: string; at: number }>();

/**
 * The LUME method the Lua reads (approved strategies and obstacles): same text for everyone, so it caches well.
 * `text` is what the current Lua reads (the Motor rules + the catalog); `catalog` is the catalog alone (versions B and C).
 */
async function luaMethodInstructions(scope: string) {
  const cached = methodInstructionsCache.get(scope);
  if (cached && Date.now() - cached.at < 10 * 60_000) return cached;
  const catalog = await luaStrategyCatalog(scope);
  const strategies = catalog.estrategias.map((item) =>
    `${item.n}. ${item.nome}: para ${item.barreira}; espera-se que ${item.resultado}; funcionou quando ${item.funcionou}; mudar: ${item.mudar}.`);
  const obstacles = Object.entries(catalog.obstaculos).map(([key, value]) =>
    `${key} (${value.texto}): ${value.tentar.length ? value.tentar.join(", depois ") : "conversa com o mentor"}`);
  const catalogLines = [
    "Catálogo LUME de estratégias aprovadas (use o número em registrar_intencao):",
    ...strategies,
    "Obstáculo provável → estratégias para tentar, em ordem:",
    ...obstacles,
  ];
  const entry = {
    text: [...luaMotor(), ...catalogLines].join("\n"),
    catalog: catalogLines.join("\n"),
    at: Date.now(),
  };
  methodInstructionsCache.set(scope, entry);
  return entry;
}

/** The road before the tools (decision 013): what the person is talking about comes first. Chat and voice share it. */
export const LUA_ROTA = "Antes de tudo, entenda do que a pessoa está falando agora. Conversa (futebol, curiosidade, notícia, opinião, qualquer assunto da vida): converse como parceira, sem ferramenta da Central e sem puxar para tarefa, organização ou método. Desabafo: escute primeiro. Pedido sobre tarefa, agenda, lembrete, quadro ou documento: aí sim, a ferramenta certa. \"Hoje\", \"ontem\" e \"amanhã\" sozinhos não indicam tarefa: \"como foi o jogo de ontem?\" é sobre o jogo. Se ela mudar de assunto, vá junto. Só na dúvida real, faça uma pergunta curta.";

function toolInstructions() {
  return [
    ...luaAlma(),
    LUA_ROTA,
    "sobreAPessoa traz o que a própria pessoa já registrou na LUME (ponto A e B, piso, compromisso da semana, retorno). Use para personalizar e reconhecer conquistas reais, com leveza, sem recitar tudo nem cobrar. Se for nulo, converse sem esses dados.",
    "As ferramentas leem e mudam somente a conta desta pessoa. Nunca peça nem consulte dados de participantes quando a conta for mentor ou administração.",
    "Se faltar um dia, horário ou tarefa, ou houver duas opções parecidas, faça uma pergunta; não chute.",
    "Com pedido claro, faça na hora: criar tarefa, lembrete ou compromisso, concluir, mover (\"manda o dentista pro quadro pessoal\") e mudar dia ou horário (\"passa a academia para as 8\"). Se forem vários itens, uma chamada para cada. Use o id que estiver no contexto, sem buscar de novo. Repita o título e a data por extenso que o servidor retornar (dataPorExtenso ou quando), sem recalcular, diga para onde foi se moveu, e que dá para desfazer em 24 horas.",
    "Mudar título, descrição ou prioridade, arquivar, organizar o dia, tarefa que se repete e qualquer mudança sem pedido claro viram proposta que a pessoa confirma com um toque. Não diga que já foram feitas.",
    "telaAtual diz onde a pessoa está. Se quadroAtual existir, \"aqui\", \"neste quadro\" e pedidos sem destino valem para ele: crie e mova nele, usando as colunas de quadroAtual (\"em feito\" é a coluna com status done). Fora de um quadro, tarefas novas vão para a caixa de entrada; não escolha quadro sozinha. Destino dito pela pessoa sempre vence.",
    "Quando a pessoa despejar várias coisas de uma vez (esvaziar a cabeça), crie uma tarefa curta por item, com verbo no início. No fim, diga quantas criou e ofereça ajuda para escolher a primeira, sem cobrar.",
    "Para mandar uma tarefa para a coluna de feito, prefira mover_tarefa; se o servidor disser que ela se repete, use concluir_tarefa.",
    "Quando telaAtual for dia, resuma o dia em até quatro frases curtas, usando todayContext: um próximo passo pequeno para agora, o que tem hoje com horário, e o que ficou de ontem, sem culpa. Não crie nem altere nada sem pedido.",
    "selectedTask é o cartão que a pessoa abriu (ou a Determinante ativa): leia título, descrição e checklist antes de sugerir e não repita passos já feitos.",
    "todayContext traz as tarefas de hoje e as que ficaram para trás, as de amanhã (tomorrowTasks), os próximos compromissos e a próxima sessão.",
    "Quando a pessoa pedir ou aceitar algo para levar ou usar (pauta, checklist, roteiro, rascunho de mensagem, resumo, plano) ou pedir PDF, use preparar_documento, com itens concretos, e responda só em uma ou duas frases. Pedido de PDF nunca é recusado: o cartão da conversa baixa o PDF.",
    "Use `{{PRIMEIRO_NOME}}` quando chamar a pessoa pelo nome; o servidor substitui esse marcador depois da resposta. Nunca tente inferir ou perguntar o nome.",
    "Interprete datas e horários em America/Sao_Paulo a partir de dataHoje, diaDaSemana e horarioAtual.",
    "Não invente quadros, colunas, prazos nem links.",
    "Se a pessoa enviar uma imagem, descreva o que aparece e ajude a organizar. Não diagnostique nem comente a aparência física.",
    "Se perceber sofrimento intenso, responda com acolhimento e sem conteúdo operacional.",
  ].join("\n");
}

/** What the current Lua reads before every message, for operator scripts that measure it. */
export async function luaCurrentInstructions(scope: string) {
  const method = await luaMethodInstructions(scope);
  return method.text ? `${toolInstructions()}\n${method.text}` : toolInstructions();
}

/** Only a short, direct command goes to the fast model; any conversation gets the full Lua. */
export function isSimpleLuaRequest(message: string) {
  const text = message.trim().toLocaleLowerCase("pt-BR").replace(/^(lua|oi lua|ei lua)[,!.\s]+/u, "");
  if (text.length > 120 || text.includes("?")) return false;
  if (/\b(pdf|pauta|roteiro|documento|checklist)\b/u.test(text)) return false;
  if (/\b(n[ãa]o consigo|n[ãa]o consegui|travei|travado|travada|cansad[oa]|ansios[oa]|triste|desanimad[oa]|sobrecarregad[oa]|me ajuda|ajuda|como|por que|porque|acho|sinto)\b/u.test(text)) return false;
  return /^(cria|crie|coloca|coloque|adiciona|adicione|anota|anote|marca|marque|conclui|conclua|finaliza|finalize|move|mova|manda|passa|leva|joga|p[õo]e|bota|lembra|lembre|agenda)\b/u.test(text);
}

type OpenAIOutputItem = {
  type?: string;
  name?: string;
  call_id?: string;
  arguments?: string;
  content?: Array<{ type?: string; text?: string }>;
};

function responseText(payload: { output_text?: unknown; output?: unknown }) {
  if (typeof payload.output_text === "string" && payload.output_text.trim()) return payload.output_text.trim();
  if (!Array.isArray(payload.output)) return "";
  return (payload.output as OpenAIOutputItem[])
    .flatMap((item) => item.type === "message" ? item.content ?? [] : [])
    .filter((part) => part.type === "output_text" && typeof part.text === "string")
    .map((part) => part.text)
    .join("\n")
    .trim();
}

async function callResponsesAPI(
  purpose: AiTextPurpose,
  apiKey: string,
  body: Record<string, unknown>,
  signal?: AbortSignal,
  options: AiCallOptions = {},
) {
  try {
    return await aiGenerate(purpose, apiKey, body, signal, options);
  } catch (error) {
    if (error instanceof LuaProviderError && error.kind === "response") {
      throw new HttpError(503, "A Lua não conseguiu responder agora. Tente novamente.");
    }
    if (error instanceof LuaProviderError && error.kind === "invalid_json") {
      throw new HttpError(503, "A Lua retornou uma resposta inválida. Tente novamente.");
    }
    throw new HttpError(503, "A Lua está temporariamente indisponível. Tente novamente.");
  }
}

async function callResponsesAPIStream(
  purpose: AiTextPurpose,
  apiKey: string,
  body: Record<string, unknown>,
  callbacks: { onText: (text: string) => void; onStatus: (message: string) => void },
  signal: AbortSignal,
  options: AiCallOptions = {},
) {
  try {
    return await aiGenerateStream(purpose, apiKey, body, callbacks, signal, options) as {
      id?: string;
      output_text?: unknown;
      output?: unknown;
    };
  } catch (error) {
    if (error instanceof LuaProviderError && error.kind === "response") {
      throw new HttpError(503, "A Lua não conseguiu responder agora. Tente novamente.");
    }
    if (error instanceof LuaProviderError && error.kind === "invalid_json") {
      throw new HttpError(503, "A Lua retornou uma resposta inválida. Tente novamente.");
    }
    throw new HttpError(503, "A Lua está temporariamente indisponível. Tente novamente.");
  }
}

type LuaDocument = LuaDocumentInput & { id: string; createdAt: string };
type LuaPlan = LuaStepsInput & { id: string; tarefa?: { id: string; titulo: string } | null };
const LUA_DOCUMENTS_PER_MESSAGE = 3;
const LUA_PLANS_PER_MESSAGE = 2;
/** Same ceiling as one message of the history the client sends back (LuaChatMessage). */
const LUA_REPLY_MAX = 4000;

type LuaEvent = {
  type: "status" | "delta" | "replace" | "action_started" | "action_failed" | "action_completed" | "result" | "error";
  message?: string;
  text?: string;
  proposal?: Proposal | null;
  action?: { id: string; action: string; title: string; createdAt: string; expiresAt: string; undone: boolean } | null;
  actions?: Array<NonNullable<LuaEvent["action"]>>;
  documents?: LuaDocument[];
  plans?: LuaPlan[];
  choices?: string[];
  sources?: LuaSource[];
  careUrgent?: boolean;
  tempId?: string;
  taskId?: string;
  title?: string;
  task?: Awaited<ReturnType<typeof listTasksFor>>[number];
  actionKind?: "create" | "complete" | "move";
};

type LuaScreen = "inicio" | "esvaziar" | "dia" | "quadro" | "agenda" | "outra";

type LuaChatInput = {
  message: string;
  conversationId?: string;
  contextTaskId?: string;
  screen?: LuaScreen;
  boardId?: string;
  history?: Array<{ role: "user" | "assistant"; content: string }>;
  imageIds?: string[];
  todayContextId?: string;
  /** Experiment (decision 006): only honoured for the Central's owner account; see chosenLuaVariant. */
  variant?: "A" | "B" | "C";
};

/** Operator-only options (the comparison script). The HTTP routes never pass A+ or a trace. */
export type LuaChatRunOptions = {
  variant?: LuaVariant;
  trace?: { rounds: number; tools: string[]; forcedFinalText: boolean; careTriggered?: boolean };
  /** false only in the comparison script (fictitious account): the care reply still happens, the team is not alerted. */
  careAlert?: boolean;
  traceId?: string;
  recordStage?: (metricName: LuaLatencyMetric, durationMs: number) => void;
};

/** Today's own tasks (and what is late), upcoming appointments and the next session: shared by chat and voice. */
export async function loadLuaTodayContext(c: ReturnType<typeof context>) {
  const today = todayInSaoPaulo();
  const [tasks, agenda] = await Promise.all([
    listTasksFor(c, { ownerOnly: true }),
    executeLuaReadTool(c, "ver_agenda", { dataInicial: today, dataFinal: shiftDate(today, 30) }) as Promise<{
      compromissos?: Array<Record<string, unknown>>;
    }>,
  ]);
  const tomorrow = shiftDate(today, 1);
  const openTasks = tasks.filter((task) => !(task.completed || task.status === "done" || task.status === "not_done"));
  // What is coming tomorrow lets the Lua offer to prepare it today (the gym bag, the material).
  const tomorrowTasks = openTasks.filter((task) => taskWhen(task).date === tomorrow)
    .map((task) => ({ id: task.id, title: task.title.slice(0, 180), time: taskWhen(task).time }))
    .sort((a, b) => (a.time ?? "99").localeCompare(b.time ?? "99")).slice(0, 5);
  const ownTasks = openTasks.flatMap((task) => {
    const { date, time } = taskWhen(task);
    if (!date || date > today) return [];
    return [{ id: task.id, title: task.title.slice(0, 180), date, time }];
  }).sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? "").localeCompare(b.time ?? "")).slice(0, 10);
  const agendaItems = (agenda.compromissos ?? []).filter((item) => item.tipo !== "tarefa");
  const appointments = agendaItems.flatMap((item) => {
    const startsAt = typeof item.inicio === "string" ? item.inicio : typeof item.dataHora === "string" ? item.dataHora : null;
    const endsAt = typeof item.fim === "string" ? item.fim : startsAt;
    if (!startsAt || !endsAt || new Date(startsAt).getTime() < Date.now()) return [];
    return [{
      // Only what was created in the Central can be moved from here, so only that carries an id.
      ...(item.tipo === "compromisso" && typeof item.id === "string" ? { id: item.id } : {}),
      title: String(item.titulo ?? "Compromisso").slice(0, 180), startsAt, endsAt,
    }];
  }).filter((item) => !agendaItems.some((candidate) =>
    candidate.tipo === "sessao" && candidate.dataHora === item.startsAt))
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt)).slice(0, 3);
  const session = agendaItems.find((item) => item.tipo === "sessao" &&
    typeof item.dataHora === "string" && new Date(item.dataHora).getTime() >= Date.now());
  return {
    date: today,
    tasks: ownTasks,
    tomorrowTasks,
    appointments,
    nextSession: session ? {
      title: String(session.titulo ?? "Sessão").slice(0, 180),
      startsAt: String(session.dataHora),
      mentor: typeof session.mentor === "string" ? session.mentor.slice(0, 120) : null,
    } : null,
  };
}

/** Every AI call made for one message shares an id, so the cost panel sees the whole message (decision 010). */
export function processLuaChat(...args: Parameters<typeof answerLuaChat>): ReturnType<typeof answerLuaChat> {
  const [c, input, onEvent, signal, runOptions = {}] = args;
  return runWithAiMessage(c.scope, input.conversationId, () => {
    const traceId = currentAiMessage()?.id ?? id();
    const samples: LuaLatencySample[] = [];
    const recordStage = (metricName: LuaLatencyMetric, durationMs: number) => {
      if (Number.isFinite(durationMs) && durationMs >= 0) samples.push({ metricName, durationMs });
    };
    const startedAt = performance.now();
    return answerLuaChat(c, input, onEvent, signal, { ...runOptions, traceId, recordStage }).finally(() => {
      recordStage("text_total_response", performance.now() - startedAt);
      void recordLuaLatencySamples(c, samples, traceId);
    });
  });
}

async function answerLuaChat(
  c: ReturnType<typeof context>,
  input: LuaChatInput,
  onEvent?: (event: LuaEvent) => void,
  signal?: AbortSignal,
  runOptions: LuaChatRunOptions = {},
) {
  const variant: LuaVariant = runOptions.variant ?? "A";
  const mechanics = luaVariantMechanics(variant);
  const personal = luaVariantUsesPersonalContext(variant);
  const requestStartedAt = performance.now();
  const recordStage = runOptions.recordStage ?? (() => undefined);
  const timed = async <T>(metricName: LuaLatencyMetric, work: () => Promise<T>): Promise<T> => {
    const startedAt = performance.now();
    try {
      return await work();
    } finally {
      recordStage(metricName, performance.now() - startedAt);
    }
  };
  let firstTextRecorded = false;
  let firstDeltaRecorded = false;
  const recordFirstText = () => {
    if (firstTextRecorded) return;
    firstTextRecorded = true;
    const durationMs = performance.now() - requestStartedAt;
    void recordLuaLatency(c, "chat_first_text", durationMs, runOptions.traceId);
  };
  requireRole(c, "admin", "mentor", "participant");
  if (c.demo) throw new HttpError(403, "Use a demonstração fictícia da Lua.");
  await requireBetaConsent(c);
  const apiKey = openAIKey();
  if (!apiKey) throw new HttpError(503, "A Lua ainda não foi ativada nesta Central.");
  const message = input.message.trim();
  if (!message) throw new HttpError(400, "Escreva uma mensagem para a Lua.");
  if (input.conversationId) {
    try {
      await db.insert(lumeBetaLuaUsage).values({
        id: id(),
        scope: c.scope,
        eventDate: todayInSaoPaulo(),
        kind: "conversation_started",
        referenceId: input.conversationId,
        actorHash: betaActorHash(c.scope, c.userId),
        participantHash: c.participantId ? betaParticipantHash(c.scope, c.participantId) : null,
        proposalKind: null,
        outcome: "started",
      }).onConflictDoNothing();
    } catch {
      logger.warn("Lua beta usage could not record a conversation start");
    }
  }
  const imageIds = input.imageIds ?? [];
  if (imageIds.length > 3 || new Set(imageIds).size !== imageIds.length) {
    throw new HttpError(400, "Use até três imagens diferentes por mensagem.");
  }

  let classifierPromise: Promise<boolean | null> | null = null;
  const responseAbort = new AbortController();
  const responseSignal = signal ? AbortSignal.any([signal, responseAbort.signal]) : responseAbort.signal;
  let teamNotified = false;
  const careReply = async () => {
    if (c.role !== "participant" || !c.participantId) throw new HttpError(403, "A conta ainda não tem um perfil de participante vinculado.");
    if (runOptions.trace) runOptions.trace.careTriggered = true;
    try {
      // Only the offline comparison script turns the team alert off, so a fictitious test account never
      // wakes the real team; every HTTP route keeps it on. The care reply itself is the same.
      const alert = runOptions.careAlert === false ? null : await createCareUrgentIncident(c, c.participantId, todayInSaoPaulo());
      teamNotified = Boolean(alert?.recipientCount);
    } catch (error) {
      // Preserve the immediate care reply if alert recording is unavailable.
      logger.warn({ stack: safeStackFrames(error) }, "Lua care incident could not be recorded");
    }
    const reply = teamNotified ? careUrgentReply : careUrgentReplyWithoutTeam;
    await deleteLuaImageUploads(c, imageIds);
    recordFirstText();
    onEvent?.({ type: "replace", text: reply, careUrgent: true });
    return { message: reply, proposal: null, careUrgent: true, action: null, actions: [], documents: [] as LuaDocument[], plans: [] as LuaPlan[], choices: [] as string[], sources: [] as LuaSource[] };
  };

  if (c.role === "participant") {
    if (!c.participantId) throw new HttpError(403, "A conta ainda não tem um perfil de participante vinculado.");
    const [participant] = await db.select({ id: lumeParticipants.id }).from(lumeParticipants).where(and(
      eq(lumeParticipants.scope, c.scope), eq(lumeParticipants.id, c.participantId),
    )).limit(1);
    if (!participant) throw new HttpError(403, "A conta não tem um perfil participante disponível.");
    if (containsCareRiskSignal(message)) return careReply();
    const classifierStartedAt = performance.now();
    classifierPromise = classifyCareRisk(apiKey, message, "").then((risk) => {
      if (risk) responseAbort.abort();
      return risk;
    }).catch((error) => {
      logger.warn({
        errorName: error instanceof Error ? error.name : "unknown",
        stack: safeStackFrames(error),
      }, "Lua care classifier failed; write tools are blocked for this turn");
      return null;
    }).finally(() => {
      recordStage("text_care_classifier", performance.now() - classifierStartedAt);
    });
  }

  onEvent?.({ type: "status", message: "Estou pensando com cuidado…" });
  if (imageIds.length) await cleanupExpiredLuaImages(c.scope);
  const contextAssemblyStartedAt = performance.now();
  const [tasks, boardSections, selectedTask, images, person, memorias, method] = await Promise.all([
    timed("text_context_tasks", () => listTasksFor(c, { ownerOnly: true })),
    timed("text_context_board", () => visibleBoardSections(c)),
    timed("text_context_selected_task", () => input.contextTaskId ? (async () => {
      // A card the person opened but does not own (a shared board) is simply not read: nothing leaks, nothing breaks.
      const [ownTask] = await listTasksFor(c, { taskId: input.contextTaskId, ownerOnly: true });
      return ownTask ? mustTask(c, input.contextTaskId!) : null;
    })() : Promise.resolve(null)),
    timed("text_context_images", () => getLuaImageInputs(c, imageIds)),
    timed("text_context_person", () => loadLuaPersonContext(c).catch((error) => {
      logger.warn({ stack: safeStackFrames(error) }, "Lua person context could not be loaded; continuing without it");
      return null;
    })),
    // Version B of the experiment reads no notebook; the person context still loads for the name marker.
    timed("text_context_memories", () => (personal ? loadLuaMemories(c) : Promise.resolve([])).catch((error) => {
      logger.warn({ stack: safeStackFrames(error) }, "Lua memories could not be loaded; continuing without them");
      return [];
    })),
    timed("text_context_method", () => luaMethodInstructions(c.scope).catch((error) => {
      logger.warn({ stack: safeStackFrames(error) }, "The strategy catalog could not be loaded; continuing without it");
      return { text: "", catalog: "" };
    })),
  ]);
  const determinant = sortDeterminants(tasks)[0] ?? null;
  const task = selectedTask ?? determinant;
  // The card's checklist, so the Lua sees what is already done and what is left.
  const taskChecklist = task ? (await timed("text_context_checklist", () => db.select({
    titulo: lumeTaskChecklistItems.title,
    feito: lumeTaskChecklistItems.completed,
  }).from(lumeTaskChecklistItems).where(and(
    eq(lumeTaskChecklistItems.scope, c.scope), eq(lumeTaskChecklistItems.taskId, task.id),
  )).orderBy(asc(lumeTaskChecklistItems.position)).limit(15).catch(() => [])))
    .map((item) => ({ titulo: item.titulo.slice(0, 160), feito: item.feito })) : [];
  // The board on screen only counts when it is one of the person's own boards; anything else is ignored.
  const currentBoardSections = input.boardId ? boardSections.filter((entry) => entry.boardId === input.boardId) : [];
  const currentBoard = currentBoardSections.length ? {
    id: currentBoardSections[0]!.boardId,
    nome: currentBoardSections[0]!.boardName,
    colunas: currentBoardSections.map(({ sectionId, sectionName, status }) => ({ id: sectionId, nome: sectionName, status })),
  } : null;
  const contextBoardId = input.screen === "esvaziar" ? null : currentBoard?.id ?? null;
  // Tapping "Esvaziar a cabeça" is itself the order to write things down: each item lands in the caixa de entrada.
  // "Muda a academia" → "para que horas?" → "8h": the answer completes the order from the message before.
  const order = orderAcrossTurns([...(input.history ?? []), { role: "user", content: message }]);
  const explicitCreate = input.screen === "esvaziar" || luaActionExplicitlyRequested(message, "create");
  const boardMap = new Map(boardSections.map((entry) => [entry.boardId, entry.boardName]));
  const sectionMap = new Map(boardSections.map((entry) => [entry.sectionId, entry.sectionName]));
  let todayContext = getCachedLuaTodayContext(c.scope, c.userId, input.todayContextId)?.value ?? null;
  if (!todayContext) {
    todayContext = await timed("text_context_today", () => loadLuaTodayContext(c));
    cacheLuaTodayContext(c.scope, c.userId, todayContext);
  } else {
    recordStage("text_context_today", 0);
  }
  const authorizedContext = {
    todayContext,
    activeDeterminant: determinant ? {
      id: determinant.id, title: determinant.title, dueDate: determinant.dueDate,
      priority: determinant.priority, board: determinant.boardId ? boardMap.get(determinant.boardId) ?? null : null,
      section: determinant.sectionId ? sectionMap.get(determinant.sectionId) ?? null : null,
    } : null,
    dataHoje: todayInSaoPaulo(),
    diaDaSemana: new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "long" }).format(new Date()),
    horarioAtual: new Intl.DateTimeFormat("pt-BR", {
      timeZone: "America/Sao_Paulo",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(new Date()),
    selectedTask: task ? {
      id: task.id, title: task.title, description: task.description.slice(0, 1200),
      dueDate: taskWhen(task).date, dueTime: taskWhen(task).time, priority: task.priority, status: task.status,
      isDeterminant: task.isDeterminant, board: task.boardId ? boardMap.get(task.boardId) ?? null : "Entrada",
      section: task.sectionId ? sectionMap.get(task.sectionId) ?? null : "Entrada",
      checklist: taskChecklist,
    } : null,
    visibleDestinations: boardSections.slice(0, 30).map(({ boardId, boardName, sectionId, sectionName, status }) => ({
      boardId, boardName, sectionId, sectionName, status,
    })),
    telaAtual: input.screen ?? "outra",
    quadroAtual: currentBoard,
    sobreAPessoa: personal ? person?.about ?? null : null,
    ...(personal ? { memorias } : {}),
    episodios: await timed("text_context_episodes", () => loadLuaEpisodesContext(c, {
      taskId: task?.id ?? null,
      text: `${message} ${task?.title ?? ""}`,
    }).then((episodes) => episodes && !personal ? { ...episodes, parecidos: [] } : episodes).catch((error) => {
      logger.warn({ stack: safeStackFrames(error) }, "Lua episodes could not be loaded; continuing without them");
      return null;
    })),
  };
  const marker = "{{PRIMEIRO_NOME}}";
  const serverName = c.name.trim().split(/\s+/)[0] || "você";
  // The Lua remembers her own side of the conversation too; both the account name and the participant
  // record name are turned back into the marker before it goes to the AI.
  const firstNames = [...new Set([c.name, person?.privateName ?? ""]
    .map((value) => value.trim().split(/\s+/)[0] ?? "")
    .filter((value) => value.length >= 2))];
  const namePattern = firstNames.length
    ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${firstNames.map((value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![\\p{L}\\p{N}])`, "giu")
    : null;
  const recentHistory = (input.history ?? []).slice(-mechanics.historyMessages).map(({ role, content }) => ({
    role: role === "assistant" ? "assistant" as const : "user" as const,
    content: (role === "assistant" && namePattern ? content.replace(namePattern, marker) : content).slice(0, mechanics.historyChars),
  })).filter(({ content }) => content.trim());
  const purpose: AiTextPurpose = isSimpleLuaRequest(message) ? "rapido" : "conversa";
  // Near the person's monthly limit (decision 012) the cheapest model answers, in the format it already uses.
  const saver = purpose === "conversa" && c.role === "participant" && await aiPersonLevelOf(c.scope, c.userId) === "economico";
  if (saver) answerWithSaverModel();
  // Web search (decisions 007 and 013). Without it, the Lua is told so, to say plainly what she cannot see.
  let webSearchesLeft = 0;
  let webInstruction = purpose === "conversa" ? LUA_WEB_SEARCH_OFF_INSTRUCTION : "";
  if (purpose === "conversa" && !saver && luaWebSearchAllowed(c)) {
    // The care check finishes before anything can be searched; if it fails, this turn has no search.
    const careCheck = classifierPromise ? await classifierPromise : false;
    if (careCheck === true) return careReply();
    const leftToday = careCheck === null ? null : await luaWebSearchesLeftToday(c).catch(() => {
      logger.warn("Lua web search allowance could not be read; continuing without search");
      return null;
    });
    webSearchesLeft = Math.min(leftToday ?? 0, LUA_WEB_SEARCHES_PER_MESSAGE);
    if (webSearchesLeft > 0) webInstruction = LUA_WEB_SEARCH_INSTRUCTION;
    else if (leftToday === 0) webInstruction = LUA_WEB_SEARCH_EXHAUSTED_INSTRUCTION;
  }
  const webSearchOn = webSearchesLeft > 0;
  let webSearched = false;
  let sources: LuaSource[] = [];
  const baseInstructions = luaVariantUsesCurrentPrompt(variant)
    ? (method.text ? `${toolInstructions()}\n${method.text}` : toolInstructions())
    : luaNaturalInstructions(variant === "C" ? "C" : "B", method.catalog);
  const instructions = webInstruction ? `${baseInstructions}\n${webInstruction}` : baseInstructions;
  // The new mechanics (A+, B, C) give the model room to think; A keeps today's call exactly.
  const callExtras: Record<string, unknown> = {
    ...(mechanics.reasoningEffort ? { reasoning: { effort: mechanics.reasoningEffort } } : {}),
    ...(mechanics.maxOutputTokens ? { max_output_tokens: mechanics.maxOutputTokens } : {}),
  };
  const callOptions = { timeoutMs: webSearchOn ? Math.max(mechanics.timeoutMs, LUA_WEB_SEARCH_TIMEOUT_MS) : mechanics.timeoutMs };
  // Decision 011: the same texts, with the ones that never change first and marked, so OpenAI charges less to read
  // them again. Only the current Lua (A) in a real conversation; a refusal sends this message the usual way.
  let stored = !saver && variant === "A" && purpose === "conversa" && await economyOn(c.scope);
  const userContent = [
    { type: "input_text", text: message },
    ...images.map((image) => ({ type: "input_image", image_url: image.dataUrl })),
  ];
  let streamedText = "";
  let pendingStreamText = "";
  const linkStripper = webSearchOn ? createLuaLinkStripper() : null;
  const streamCallbacks = {
    onText: (raw: string) => {
      const text = linkStripper ? linkStripper.push(raw) : raw;
      if (!text) return;
      streamedText += text;
      pendingStreamText += text;
      let output = "";
      let markerIndex = pendingStreamText.indexOf(marker);
      while (markerIndex >= 0) {
        output += pendingStreamText.slice(0, markerIndex) + serverName;
        pendingStreamText = pendingStreamText.slice(markerIndex + marker.length);
        markerIndex = pendingStreamText.indexOf(marker);
      }
      let held = 0;
      for (let length = Math.min(marker.length - 1, pendingStreamText.length); length > 0; length -= 1) {
        if (pendingStreamText.endsWith(marker.slice(0, length))) { held = length; break; }
      }
      output += pendingStreamText.slice(0, pendingStreamText.length - held);
      pendingStreamText = pendingStreamText.slice(pendingStreamText.length - held);
      if (output) {
        if (!firstDeltaRecorded) {
          firstDeltaRecorded = true;
          recordStage("text_first_delta", performance.now() - requestStartedAt);
        }
        recordFirstText();
        onEvent?.({ type: "delta", text: output });
      }
    },
    onStatus: (status: string) => onEvent?.({ type: "status", message: status }),
  };
  let careInterruption = false;
  const call = async (body: Record<string, unknown>, storedInput?: unknown[]) => {
    try {
      const webExtras = webSearchesLeft > 0
        ? { tools: [...functionTools, LUA_WEB_SEARCH_TOOL], max_tool_calls: webSearchesLeft }
        : {};
      const fullBody = { ...body, ...webExtras, ...callExtras };
      const { instructions: _manual, ...withoutManual } = fullBody as Record<string, unknown>;
      // On the next rounds the stored manual is already part of the conversation being continued.
      const sentBody = stored && !storedInput ? withoutManual : fullBody;
      const options: AiCallOptions = stored
        ? { ...callOptions, economy: storedInput ? { body: { ...withoutManual, input: storedInput }, onRefused: () => { stored = false; } } : {} }
        : callOptions;
      const response = onEvent
        ? await callResponsesAPIStream(purpose, apiKey, sentBody, streamCallbacks, responseSignal, options)
        : await callResponsesAPI(purpose, apiKey, sentBody, responseSignal, options);
      if (webSearchOn) {
        const searches = nativeToolCallsFrom(response.output).web_search ?? 0;
        webSearchesLeft = Math.max(0, webSearchesLeft - searches);
        webSearched ||= searches > 0;
        sources = collectLuaSources(response.output, sources);
      }
      return response;
    } catch (error) {
      if (classifierPromise && await classifierPromise === true) {
        careInterruption = true;
        return { output_text: "", output: [] };
      }
      throw error;
    }
  };
  const baseInput = [
    luaContextMessage(authorizedContext),
    ...recentHistory,
    { role: "user", content: userContent },
  ];
  recordStage("text_context_total", performance.now() - contextAssemblyStartedAt);
  let result = await call({
    instructions,
    input: baseInput,
    tools: functionTools,
    tool_choice: "auto",
  }, stored ? luaStoredInput({
    manual: baseInstructions, extra: webInstruction, context: authorizedContext,
    conversation: [...recentHistory, { role: "user", content: userContent }],
  }) : undefined);
  if (careInterruption) return careReply();
  let proposal: Proposal | null = null;
  const currentProposal = (): Proposal | null => proposal;
  const actions: Array<NonNullable<LuaEvent["action"]>> = [];
  const documents: LuaDocument[] = [];
  const plans: LuaPlan[] = [];
  let choices: string[] = [];
  let actionCount = 0;

  type LuaFunctionOutput = { type: "function_call_output"; call_id: string; output: string };
  for (let round = 0; round < mechanics.toolRounds; round++) {
    const output = Array.isArray(result.output) ? result.output as OpenAIOutputItem[] : [];
    const calls = output.filter((item) => item.type === "function_call");
    if (!calls.length) break;
    const functionOutputs: LuaFunctionOutput[] = [];
    const roundOutputs = await runLuaCallsInReadBatches(
      calls,
      (toolCall) => isLuaParallelReadTool(toolCall.name ?? ""),
      async (toolCall) => {
      if (careInterruption || !toolCall.name || !toolCall.call_id || typeof toolCall.arguments !== "string") return null;
      const toolStartedAt = performance.now();
      runOptions.trace?.tools.push(toolCall.name);
      let outputValue: unknown;
      let optimisticAction: { tempId: string; taskId?: string; actionKind: "create" | "complete" | "move" } | null = null;
      try {
        if (actionCount >= 8) throw new HttpError(429, "A Lua chegou ao limite de oito ações nesta mensagem.");
        actionCount += 1;
        // Reading and preparing a document change nothing in the Central; the care check still runs before the reply.
        const isRead = ["buscar_tarefas", "ver_quadro", "ver_agenda", "ver_sessoes", "ver_piso_e_semana", "preparar_documento", "mostrar_passos", "oferecer_opcoes"].includes(toolCall.name);
        if (toolCall.name === "mostrar_passos" && plans.length >= LUA_PLANS_PER_MESSAGE) {
          throw new HttpError(429, "Já mostrei passos suficientes nesta mensagem.");
        }
        if (toolCall.name === "preparar_documento" && documents.length >= LUA_DOCUMENTS_PER_MESSAGE) {
          throw new HttpError(429, "Já preparei documentos suficientes nesta mensagem.");
        }
        if (webSearched && LUA_SILENT_WRITES.includes(toolCall.name)) {
          throw new HttpError(409, LUA_SILENT_WRITE_REFUSAL);
        }
        if (!isRead && classifierPromise) {
          const careWaitStartedAt = performance.now();
          const careCheck = await classifierPromise;
          recordStage("text_care_write_wait", performance.now() - careWaitStartedAt);
          if (careCheck === true) {
            careInterruption = true;
            return null;
          }
          if (careCheck === null) {
            outputValue = { error: "Não consegui verificar sua mensagem com cuidado agora. A alteração não foi feita. Tente novamente." };
            return {
              type: "function_call_output",
              call_id: toolCall.call_id,
              output: JSON.stringify(outputValue),
            };
          }
        }
        const proposalTools = ["arquivar_tarefa", "organizar_dia"].includes(toolCall.name) ||
          (toolCall.name === "atualizar_tarefa" && !luaActionExplicitlyRequested(order, "reschedule")) ||
          (toolCall.name === "mover_tarefa" && !luaActionExplicitlyRequested(message, "move")) ||
          (toolCall.name === "criar_tarefa" && !explicitCreate) ||
          (toolCall.name === "criar_lembrete" && !luaActionExplicitlyRequested(message, "reminder")) ||
          (toolCall.name === "criar_compromisso" && !luaActionExplicitlyRequested(message, "commitment")) ||
          (toolCall.name === "concluir_tarefa" && !luaActionExplicitlyRequested(message, "complete"));
        if (proposal && proposalTools) throw new HttpError(409, "Prepare uma alteração por vez.");
        const args = JSON.parse(toolCall.arguments) as unknown;
        if (!LUA_TOOL_REGISTRY.some((tool) => tool.name === toolCall.name)) throw new HttpError(400, "Ferramenta não disponível.");
        if ((toolCall.name === "criar_tarefa" && explicitCreate) ||
          (toolCall.name === "criar_lembrete" && luaActionExplicitlyRequested(message, "reminder"))) {
          if (!args || typeof args !== "object") throw new HttpError(400, "Não consegui validar os dados desta ação.");
          const title = String((args as Record<string, unknown>).titulo ?? "").trim();
          if (title) {
            optimisticAction = { tempId: `lua-pending-${toolCall.call_id}`, actionKind: "create" };
            onEvent?.({ type: "action_started", tempId: optimisticAction.tempId, actionKind: "create", title });
          }
        } else if (toolCall.name === "concluir_tarefa" && luaActionExplicitlyRequested(message, "complete") && args && typeof args === "object") {
          const taskId = String((args as Record<string, unknown>).tarefaId ?? "");
          if (taskId) {
            optimisticAction = { tempId: `lua-pending-${toolCall.call_id}`, taskId, actionKind: "complete" };
            onEvent?.({ type: "action_started", tempId: optimisticAction.tempId, actionKind: "complete", taskId });
          }
        } else if (toolCall.name === "mover_tarefa" && luaActionExplicitlyRequested(message, "move") && args && typeof args === "object") {
          const taskId = String((args as Record<string, unknown>).tarefaId ?? "");
          if (taskId) {
            optimisticAction = { tempId: `lua-pending-${toolCall.call_id}`, taskId, actionKind: "move" };
            onEvent?.({ type: "action_started", tempId: optimisticAction.tempId, actionKind: "move", taskId });
          }
        }
        const actionStartedAt = performance.now();
        const resultForTool = await dispatchLuaTool(c, toolCall.name as LuaToolName, args, {
          toolCallId: toolCall.call_id,
          message: LUA_EDIT_TOOLS.includes(toolCall.name) ? order : message,
          contextBoardId,
          contextTaskId: input.contextTaskId ?? null,
          explicitCreate,
        });
        if (resultForTool.document) {
          // The name never goes to the AI: the marker it wrote is filled in here, on the server.
          documents.push(JSON.parse(JSON.stringify(resultForTool.document).replaceAll(marker, serverName)) as LuaDocument);
        }
        if (resultForTool.plan) {
          plans.push(JSON.parse(JSON.stringify(resultForTool.plan).replaceAll(marker, serverName)) as LuaPlan);
        }
        if (resultForTool.choices) choices = resultForTool.choices.map((choice) => choice.replaceAll(marker, serverName));
        if (resultForTool.proposal) {
          // Two repeating tasks in one message: only one card fits, so the Lua hears that the other one waits.
          if (proposal) throw new HttpError(409, "Só cabe uma confirmação por mensagem. Diga à pessoa que a outra mudança fica para a próxima mensagem.");
          proposal = resultForTool.proposal;
        }
        if (resultForTool.action) {
          actions.push(resultForTool.action);
          invalidateLuaTodayContext(c.scope, c.userId);
          const durationMs = performance.now() - actionStartedAt;
          void recordLuaLatency(c, "action_completed", durationMs, runOptions.traceId);
          const resultOutput = resultForTool.output && typeof resultForTool.output === "object"
            ? resultForTool.output as Record<string, unknown>
            : {};
          const taskId = typeof resultOutput.taskId === "string" ? resultOutput.taskId : optimisticAction?.taskId;
          const task = taskId ? (await listTasksFor(c, { taskId, ownerOnly: true }))[0] : undefined;
          onEvent?.({
            type: "action_completed",
            action: resultForTool.action,
            ...(optimisticAction ? { tempId: optimisticAction.tempId } : {}),
            ...(taskId ? { taskId } : {}),
            ...(task ? { task } : {}),
          });
        } else if (optimisticAction) {
          onEvent?.({ type: "action_failed", tempId: optimisticAction.tempId, taskId: optimisticAction.taskId });
        }
        outputValue = resultForTool.output;
      } catch (error) {
        if (optimisticAction) onEvent?.({ type: "action_failed", tempId: optimisticAction.tempId, taskId: optimisticAction.taskId });
        if (!(error instanceof HttpError)) {
          logger.warn({
            toolName: toolCall.name,
            errorName: error instanceof Error ? error.name : "unknown",
            stack: safeStackFrames(error),
          }, "Lua tool execution failed");
        }
        outputValue = { error: error instanceof HttpError ? error.message : "Não foi possível validar essa ação." };
      } finally {
        const safeToolName = LUA_TOOL_REGISTRY.some((tool) => tool.name === toolCall.name) ? toolCall.name : "unknown";
        recordStage(`text_tool_${safeToolName}_round_${round + 1}`, performance.now() - toolStartedAt);
      }
      return {
        type: "function_call_output",
        call_id: toolCall.call_id,
        output: JSON.stringify(outputValue),
      };
    });
    functionOutputs.push(...roundOutputs.filter((item): item is LuaFunctionOutput => item !== null));
    if (careInterruption) return careReply();
    if (!functionOutputs.length || !result.id) break;
    // On the last allowed round the new mechanics ask for the answer in text, so a broad request
    // ("look at my board and my day and get something ahead") never ends without a reply.
    const lastRound = mechanics.forceFinalText && round === mechanics.toolRounds - 1;
    if (runOptions.trace) {
      runOptions.trace.rounds = round + 1;
      if (lastRound) runOptions.trace.forcedFinalText = true;
    }
    result = await call({
        instructions,
      previous_response_id: result.id,
      input: functionOutputs,
      tools: functionTools,
      tool_choice: lastRound ? "none" : "auto",
      });
    if (careInterruption) return careReply();
  }

  if (classifierPromise && await classifierPromise === true) return careReply();
  const finalText = webSearchOn ? stripLuaLinks(responseText(result)) : responseText(result);
  const heldText = linkStripper?.flush();
  if (heldText) {
    streamedText += heldText;
    pendingStreamText += heldText;
  }
  if (pendingStreamText && onEvent) {
    recordFirstText();
    onEvent({ type: "delta", text: pendingStreamText.replaceAll(marker, serverName) });
    pendingStreamText = "";
  }
  const action = actions.at(-1) ?? null;
  const fullReply = (finalText || (currentProposal()
    ? "Preparei a proposta para você confirmar quando fizer sentido."
    : documents.length
    ? "Preparei pra você. Tá aqui embaixo, é só baixar."
    : plans.length
    ? "Deixei os passos aqui embaixo. Toque em cada um quando fizer."
    : "Não consegui identificar um próximo passo. Você pode perguntar sobre uma tarefa visível ou escolher um dos atalhos."))
    .replaceAll(marker, serverName);
  const reply = fullReply.length > LUA_REPLY_MAX ? `${fullReply.slice(0, LUA_REPLY_MAX - 1).trimEnd()}…` : fullReply;
  if (onEvent && !streamedText) {
    recordFirstText();
    onEvent({ type: "delta", text: reply });
  }
  await deleteLuaImageUploads(c, imageIds);
  V.SendLuaMessageResponse.parse({ message: reply, proposal: currentProposal(), careUrgent: false, action, actions, documents, plans, choices, sources });
  return { message: reply, proposal: currentProposal(), careUrgent: false, action, actions, documents, plans, choices, sources };
}

async function recordLuaProposal(c: ReturnType<typeof context>, proposal: Proposal) {
  try {
    await db.insert(lumeBetaLuaUsage).values({
      id: id(),
      scope: c.scope,
      eventDate: todayInSaoPaulo(),
      kind: "task_proposal",
      referenceId: proposal.id,
      actorHash: betaActorHash(c.scope, c.userId),
      participantHash: c.participantId ? betaParticipantHash(c.scope, c.participantId) : null,
      proposalKind: proposal.kind,
      outcome: "pending",
    }).onConflictDoNothing();
  } catch {
    logger.warn("Lua beta usage could not record a task proposal");
  }
}

async function prepareAndRecord(c: ReturnType<typeof context>, proposal: Proposal) {
  await recordLuaProposal(c, proposal);
  return proposal;
}

/** Everything about a card that is not only its day and time, and a task that repeats, waits for a tap. */
async function prepareTaskUpdate(c: ReturnType<typeof context>, args: Record<string, unknown>) {
  const proposal = await prepareAndRecord(c, await prepareProposal(c, {
    kind: "update",
    taskId: args.tarefaId,
    boardId: null,
    sectionId: null,
    title: args.titulo,
    description: args.descricao,
    dueDate: args.data,
    dueTime: args.horario,
    priority: args.prioridade,
    status: null,
  }));
  return { output: { prepared: true, summary: proposal.summary }, proposal };
}

async function dispatchLuaTool(
  c: ReturnType<typeof context>,
  name: LuaToolName,
  raw: unknown,
  input: { toolCallId: string; message: string; contextBoardId?: string | null; contextTaskId?: string | null; explicitCreate?: boolean; source?: "chat" | "voz" },
): Promise<{ output: unknown; proposal?: Proposal; action?: LuaEvent["action"]; document?: LuaDocument; plan?: LuaPlan; choices?: string[] }> {
  requireRole(c, "admin", "mentor", "participant");
  await requireBetaConsent(c);
  const args = normalizeToolDates(name, raw, input.message);
  // "Passa a academia para amanhã" is a new day, never a trip to the caixa de entrada.
  if (name === "mover_tarefa" && !args.quadroId && !args.colunaId && !/\b(caixa|entrada|quadro)\b/i.test(input.message) &&
    (hasDate(input.message) || mentionedTimes(input.message).length)) {
    throw new HttpError(400, "Para mudar o dia ou o horário, use atualizar_tarefa com a nova data ou horário.");
  }
  if (["buscar_tarefas", "ver_quadro", "ver_agenda", "ver_sessoes", "ver_piso_e_semana"].includes(name)) {
    return { output: await executeLuaReadTool(c, name, args) };
  }
  if (name === "preparar_documento") {
    // Only the chat has a screen to show the document on.
    if (input.source === "voz") throw new HttpError(400, "Essa ferramenta não está disponível.");
    const parsed = parseLuaToolArguments("preparar_documento", args) as LuaDocumentInput;
    const document: LuaDocument = { ...parsed, id: id(), createdAt: new Date().toISOString() };
    return {
      output: { pronto: true, titulo: parsed.titulo, aviso: "O cartão com o PDF já aparece na conversa. Responda em uma ou duas frases, sem repetir o conteúdo." },
      document,
    };
  }
  if (name === "mostrar_passos" || name === "oferecer_opcoes") {
    if (input.source === "voz") throw new HttpError(400, "Essa ferramenta não está disponível.");
    if (name === "oferecer_opcoes") {
      const parsed = parseLuaToolArguments("oferecer_opcoes", args) as LuaChoicesInput;
      return { output: { mostrado: true }, choices: [...new Set(parsed.opcoes)] };
    }
    const parsed = parseLuaToolArguments("mostrar_passos", args) as LuaStepsInput;
    // When the steps belong to an open task of the person's, the card can offer to finish it too (one tap, never automatic).
    const tarefa = await planTaskFor(c, { episodeId: parsed.episodioId, contextTaskId: input.contextTaskId });
    const plan: LuaPlan = { ...parsed, id: id(), tarefa };
    return {
      output: { mostrado: true, aviso: "Os passos já aparecem na conversa como lista tocável. Responda em uma ou duas frases, sem repetir os passos." },
      plan,
    };
  }
  if (name === "registrar_intencao") {
    const parsed = parseLuaToolArguments("registrar_intencao", args) as RegisterEpisodeInput;
    const result = await registerEpisode(c, parsed, input.source ?? "chat");
    if (!result.registered) {
      return { output: result.reason === "desligado"
        ? { registrado: false, motivo: "A pessoa desligou o registro do jeito que funciona. Siga a conversa normalmente, sem registrar." }
        : { registrado: false, motivo: "Isso não fica registrado (saúde, crise, contato ou documento). Siga a conversa." } };
    }
    return { output: { registrado: true, episodioId: result.id, checkin: result.checkinAt?.toISOString() ?? null } };
  }
  if (name === "atualizar_episodio") {
    const parsed = parseLuaToolArguments("atualizar_episodio", args) as UpdateEpisodeInput & { episodioId: string };
    const { episodioId, ...changes } = parsed;
    const updated = await updateEpisode(c, episodioId, changes, "pessoa", input.source ?? "chat");
    return { output: { atualizado: true, estado: updated.state, conquistaGuardada: updated.achievementSaved } };
  }
  if (name === "lembrar") {
    const parsed = parseLuaToolArguments("lembrar", args) as { texto: string; tipo: "fato" | "resumo" | "conquista" };
    const kept = await saveLuaMemory(c, { kind: parsed.tipo, source: input.source ?? "chat", text: parsed.texto });
    return { output: kept ? { guardado: true } : { guardado: false, motivo: "Isso não fica no caderno (saúde, crise, contato ou documento)." } };
  }

  const immediateMove = name === "mover_tarefa" && luaActionExplicitlyRequested(input.message, "move");
  if (["criar_tarefa", "criar_lembrete", "criar_compromisso", "concluir_tarefa", "atualizar_tarefa", "remarcar_compromisso"].includes(name) || immediateMove) {
    if (name === "criar_lembrete" &&
      (!hasDate(input.message) || !mentionedTimes(input.message).length)) {
      return { output: { needsClarification: true, question: "Pergunte qual é o dia e o horário do lembrete antes de gravar." } };
    }
    if (name === "criar_compromisso" &&
      (!hasDate(input.message) || !(mentionedRange(input.message) || mentionedTimes(input.message).length >= 2))) {
      return { output: { needsClarification: true, question: "Pergunte o dia e o horário de início e fim antes de criar o compromisso." } };
    }
    const result = await executeLuaImmediateTool(c, name, args, input);
    if (result && "confirmationRequired" in result && name === "atualizar_tarefa") {
      return prepareTaskUpdate(c, args);
    }
    if (result && "confirmationRequired" in result) {
      if (name === "criar_tarefa" || name === "criar_lembrete") {
        const placement = await ownDefaultPlacement(c).catch(() => null);
        if (!placement) {
          return { output: { needsClarification: true, question: "Pergunte em uma frase curta se pode criar na caixa de entrada (por exemplo: “Posso criar ‘…’ na sua caixa de entrada?”). Com um sim, crie." } };
        }
        const proposal = await prepareAndRecord(c, await prepareProposal(c, {
          kind: "create",
          taskId: null,
          boardId: placement.boardId,
          sectionId: placement.sectionId,
          title: args.titulo,
          description: args.descricao,
          dueDate: args.data,
          dueTime: args.horario,
          priority: "medium",
          status: placement.status,
        }));
        return { output: { prepared: true, summary: proposal.summary }, proposal };
      }
      if (name === "concluir_tarefa") {
        const taskId = String(args.tarefaId);
        const proposal = await prepareProposal(c, {
          kind: "update",
          taskId,
          boardId: null,
          sectionId: null,
          title: null,
          description: null,
          dueDate: null,
          dueTime: null,
          priority: null,
          status: "done",
        });
        proposal.completed = true;
        proposal.summary = `Concluir “${proposal.title ?? "esta tarefa"}”.`;
        await recordLuaProposal(c, proposal);
        return { output: { prepared: true, summary: proposal.summary }, proposal };
      }
      return { output: result };
    }
    if (result && typeof result === "object" && "actionId" in result && typeof result.actionId === "string") {
      const action = (await listLuaUndoActions(c)).find((item) => item.id === result.actionId);
      return {
        output: { ...result, desfazerDisponivel: Boolean(action) },
        action: action ? {
          id: action.id,
          action: action.action,
          title: action.title,
          createdAt: action.createdAt,
          expiresAt: action.expiresAt,
          undone: action.undone,
        } : undefined,
      };
    }
    return { output: result };
  }

  if (name === "mover_tarefa") {
    const proposal = await prepareProposal(c, {
      kind: "move",
      taskId: args.tarefaId,
      boardId: args.quadroId,
      sectionId: args.colunaId,
      title: null,
      description: null,
      dueDate: null,
      dueTime: null,
      priority: null,
      status: null,
    });
    await recordLuaProposal(c, proposal);
    return { output: { prepared: true, summary: proposal.summary }, proposal };
  }

  if (name === "arquivar_tarefa") {
    const proposal = await prepareProposal(c, {
      kind: "archive",
      taskId: args.tarefaId,
      boardId: null,
      sectionId: null,
      title: null,
      description: null,
      dueDate: null,
      dueTime: null,
      priority: null,
      status: null,
    });
    await recordLuaProposal(c, proposal);
    return { output: { prepared: true, summary: proposal.summary }, proposal };
  }

  if (name === "organizar_dia") {
    const placement = await ownDefaultPlacement(c);
    const requested = args.tarefas as Array<{ titulo: string; descricao: string; data: string | null; horario: string | null }>;
    const proposal = await prepareDayPlan(c, {
      tasks: requested.map((task) => ({
        title: task.titulo,
        description: task.descricao,
        boardId: placement.boardId,
        sectionId: placement.sectionId,
        dueDate: task.data,
        dueTime: task.horario,
        priority: "medium",
        status: placement.status,
      })),
    });
    await recordLuaProposal(c, proposal);
    return { output: { prepared: true, summary: proposal.summary, taskCount: proposal.tasks.length }, proposal };
  }
  throw new HttpError(400, "Essa ferramenta não está disponível.");
}

export async function executeLuaToolForContext(
  c: ReturnType<typeof context>,
  name: string,
  args: Record<string, unknown>,
  toolCallId: string,
  message: string,
) {
  if (!LUA_TOOL_REGISTRY.some((tool) => tool.name === name)) {
    throw new HttpError(400, "Essa ferramenta não está disponível.");
  }
  // Only the voice call reaches the Lua's tools through here.
  return dispatchLuaTool(c, name as LuaToolName, args, { toolCallId, message, source: "voz" });
}

/** Dictation: the recorded speech comes back as punctuated text. The audio is never stored. */
router.post(
  "/lua/transcribe",
  express.raw({ type: ["audio/*"], limit: LUA_DICTATION_MAX_BYTES }),
  async (req, res): Promise<void> => {
    const c = context(res);
    requireRole(c, ...roles);
    if (c.demo) throw new HttpError(403, "O ditado não está disponível na demonstração.");
    await requireBetaConsent(c);
    const apiKey = openAIKey();
    if (!apiKey) throw new HttpError(503, "A transcrição não está disponível agora.");
    const audio = req.body as unknown;
    if (!Buffer.isBuffer(audio) || audio.length < 800) throw new HttpError(400, "Não ouvi nada para transcrever.");
    const traceId = id();
    const transcriptionStartedAt = performance.now();
    try {
      const text = await transcribeLuaAudio(apiKey, audio, String(req.headers["content-type"] ?? ""), transcribeFetch);
      res.json({ text });
    } catch (error) {
      if (error instanceof LuaTranscribeError) {
        if (error.kind === "format") throw new HttpError(415, "Formato de áudio não aceito.");
        if (error.kind === "empty") throw new HttpError(422, "Não consegui entender o áudio.");
        logger.warn({ stack: safeStackFrames(error) }, "Lua dictation could not be transcribed by the provider");
        throw new HttpError(503, "A transcrição não respondeu agora.");
      }
      throw error;
    } finally {
      void recordLuaLatency(c, "dictation_transcription", performance.now() - transcriptionStartedAt, traceId);
    }
  },
);

/** "O que a Lua lembra": each account sees and erases only its own notebook. */
router.get("/lua/memories", async (_req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, ...roles);
  const items = await listLuaMemories(c);
  res.json(V.ListLuaMemoriesResponse.parse({
    items: items.map((item) => ({ ...item, createdAt: item.createdAt.toISOString() })),
  }));
});

router.delete("/lua/memories/:id", async (req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, ...roles);
  await deleteLuaMemory(c, String(req.params.id).slice(0, 120));
  res.status(204).end();
});

router.delete("/lua/memories", async (_req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, ...roles);
  await clearLuaMemories(c);
  res.status(204).end();
});

/** "Seu jeito que funciona": each account sees, corrects and erases only its own episodes. */
router.get("/lua/episodes", async (_req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, ...roles);
  const [enabled, items] = await Promise.all([episodesEnabledFor(c), listEpisodes(c)]);
  res.json(V.ListLuaEpisodesResponse.parse({ enabled, items }));
});

router.put("/lua/episodes/settings", async (req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, ...roles);
  const { enabled } = V.SetLuaEpisodeSettingsBody.parse(req.body);
  res.json(V.SetLuaEpisodeSettingsResponse.parse({ enabled: await setEpisodesEnabled(c, enabled) }));
});

router.patch("/lua/episodes/:id", async (req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, ...roles);
  if (c.demo) throw new HttpError(403, "Não disponível na demonstração.");
  const episodeId = String(req.params.id).slice(0, 120);
  const body = V.UpdateLuaEpisodeBody.parse(req.body);
  await updateEpisode(c, episodeId, { estado: body.state, ...(body.outcome !== undefined ? { resultado: body.outcome } : {}) }, "pessoa", "chat");
  const item = (await listEpisodes(c)).find((entry) => entry.id === episodeId);
  if (!item) throw new HttpError(404, "Esse episódio não está no seu histórico.");
  res.json(V.UpdateLuaEpisodeResponse.parse(item));
});

router.delete("/lua/episodes/:id", async (req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, ...roles);
  await deleteEpisode(c, String(req.params.id).slice(0, 120));
  res.status(204).end();
});

router.delete("/lua/episodes", async (_req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, ...roles);
  await clearEpisodes(c);
  res.status(204).end();
});

router.get("/lua/status", (_req, res) => {
  const c = context(res);
  requireRole(c, ...roles);
  res.json(V.GetLuaStatusResponse.parse({ enabled: enabledFor(c), ...(canChooseLuaVariant(c) ? { experiment: true } : {}) }));
});

router.get("/lua/context/today", async (_req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, ...roles);
  if (c.demo) throw new HttpError(403, "O contexto da Lua não está disponível na demonstração.");
  await requireBetaConsent(c);
  let cached = getCachedLuaTodayContext(c.scope, c.userId);
  if (!cached) cached = cacheLuaTodayContext(c.scope, c.userId, await loadLuaTodayContext(c));
  res.json(V.GetLuaTodayContextResponse.parse({
    contextId: cached.contextId,
    ...cached.value,
  }));
});

router.post("/lua/chat", async (req, res) => {
  const c = context(res);
  const input = V.SendLuaMessageBody.parse(req.body);
  res.json(await processLuaChat(c, input, undefined, undefined, { variant: chosenLuaVariant(c, input.variant) }));
});

router.post("/lua/chat/stream", async (req, res) => {
  const c = context(res);
  const input = V.StreamLuaMessageBody.parse(req.body);
  const controller = new AbortController();
  let started = false;
  const startStream = () => {
    if (started) return;
    started = true;
    res.status(200);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();
  };
  const emit = (event: LuaEvent) => {
    if (controller.signal.aborted || res.writableEnded) return;
    startStream();
    res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  };
  res.on("close", () => {
    if (!res.writableEnded) controller.abort();
  });
  try {
    const result = await processLuaChat(c, input, emit, controller.signal, { variant: chosenLuaVariant(c, input.variant) });
    emit({ type: "result", message: result.message, proposal: result.proposal, careUrgent: result.careUrgent, action: result.action, actions: result.actions, documents: result.documents, plans: result.plans, choices: result.choices, sources: result.sources });
    if (!res.writableEnded) res.end();
  } catch (error) {
    if (!started) throw error;
    (req.log ?? logger).error({
      errorName: error instanceof Error ? error.name : "UnknownError",
      stack: safeStackFrames(error),
    }, "Lua streaming response failed");
    if (!controller.signal.aborted && !res.writableEnded) {
      emit({ type: "error", message: error instanceof HttpError ? error.message : "A Lua não conseguiu concluir agora." });
      res.end();
    }
  }
});

router.get("/lua/actions", async (_req, res): Promise<void> => {
  const c = context(res);
  res.json(V.ListLuaActionsResponse.parse(await listLuaUndoActions(c)));
});

router.post("/lua/actions/:actionId/undo", async (req, res): Promise<void> => {
  const c = context(res);
  const { actionId } = V.UndoLuaActionParams.parse(req.params);
  const result = await undoLuaAction(c, actionId);
  if (result.undone) invalidateLuaTodayContext(c.scope, c.userId);
  res.json(V.UndoLuaActionResponse.parse(result));
});

router.post("/lua/proposals/:proposalId/decision", async (req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, ...roles);
  await requireBetaConsent(c);
  const { proposalId } = V.DecideLuaProposalParams.parse(req.params);
  const { decision } = V.DecideLuaProposalBody.parse(req.body);
  const actorHash = betaActorHash(c.scope, c.userId);
  const [proposal] = await db.select().from(lumeBetaLuaUsage).where(and(
    eq(lumeBetaLuaUsage.scope, c.scope),
    eq(lumeBetaLuaUsage.kind, "task_proposal"),
    eq(lumeBetaLuaUsage.referenceId, proposalId),
    eq(lumeBetaLuaUsage.actorHash, actorHash),
  )).limit(1);
  if (!proposal) {
    res.status(404).json({ error: "Esta proposta não está disponível." });
    return;
  }
  if (proposal.outcome === decision) {
    res.json(V.DecideLuaProposalResponse.parse({ recorded: true }));
    return;
  }
  if (proposal.outcome !== "pending") {
    res.status(409).json({ error: "Esta proposta já recebeu outra decisão." });
    return;
  }
  const [updated] = await db.update(lumeBetaLuaUsage).set({ outcome: decision }).where(and(
    eq(lumeBetaLuaUsage.scope, c.scope),
    eq(lumeBetaLuaUsage.id, proposal.id),
    eq(lumeBetaLuaUsage.outcome, "pending"),
  )).returning({ id: lumeBetaLuaUsage.id });
  if (!updated) {
    const [current] = await db.select({ outcome: lumeBetaLuaUsage.outcome }).from(lumeBetaLuaUsage).where(and(
      eq(lumeBetaLuaUsage.scope, c.scope),
      eq(lumeBetaLuaUsage.id, proposal.id),
      eq(lumeBetaLuaUsage.actorHash, actorHash),
    )).limit(1);
    if (current?.outcome !== decision) {
      res.status(409).json({ error: "Esta proposta já recebeu outra decisão." });
      return;
    }
  }
  if (decision === "confirmed") invalidateLuaTodayContext(c.scope, c.userId);
  res.json(V.DecideLuaProposalResponse.parse({ recorded: true }));
});

export default router;
