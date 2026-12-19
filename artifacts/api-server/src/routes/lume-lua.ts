import { Router } from "express";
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
} from "@workspace/db";
import * as V from "@workspace/api-zod";
import { canSeePerson, context, HttpError, requireRole } from "../lib/lume-context";
import { id, listTasksFor, mustPerson, mustTask } from "../lib/lume-data";
import { canViewBoard } from "../lib/lume-board-access";
import { getBoardCollaboration } from "../lib/lume-collaboration-access";
import { resolveTaskPlacement } from "./lume-boards";
import { callLuaResponsesAPI, callLuaResponsesAPIStream, getLuaApiKey, LUME_LUA_MODEL, LuaProviderError } from "../lib/lume-lua-provider";
import { careUrgentReply, careUrgentReplyWithoutTeam, classifyCareRisk, containsCareRiskSignal } from "../lib/lume-floor-messages";
import { createCareUrgentIncident } from "../lib/lume-care-alerts";
import { cleanupExpiredLuaImages, deleteLuaImageUploads, getLuaImageInputs } from "../lib/lume-lua-images";
import { betaActorHash, betaParticipantHash } from "../lib/lume-beta-metrics";
import { requireBetaConsent } from "../lib/lume-consent";
import { logger } from "../lib/logger";

const router = Router();
const model = LUME_LUA_MODEL;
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
}).strict().refine((value) => !value.dueTime || Boolean(value.dueDate), "Horário precisa de data.");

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
  return rows.filter((row) => canViewBoard(c, row.room, row.boardId))
    .map(({ boardId, boardName, sectionId, sectionName, status }) => ({
      boardId, boardName, sectionId, sectionName,
      status: status as VisibleBoardSection["status"],
    }));
}

async function pointBForContext(c: ReturnType<typeof context>, participantId: string | null) {
  const personId = participantId ?? (c.role === "participant" ? c.participantId : null);
  if (!personId || !canSeePerson(c, personId)) return null;
  const person = await mustPerson(c, personId);
  return person.pointB?.trim() || null;
}

async function findVisibleTasks(c: ReturnType<typeof context>, search: string) {
  const [tasks, boardSections] = await Promise.all([listTasksFor(c), visibleBoardSections(c)]);
  const boardMap = new Map(boardSections.map((entry) => [entry.boardId, entry.boardName]));
  const sectionMap = new Map(boardSections.map((entry) => [entry.sectionId, entry.sectionName]));
  const query = search.trim().toLocaleLowerCase("pt-BR");
  const matching = tasks.filter((task) => !query ||
    `${task.title} ${task.description}`.toLocaleLowerCase("pt-BR").includes(query));
  const ordered = query
    ? matching
    : [...sortDeterminants(matching), ...matching.filter((task) => !task.isDeterminant && !task.completed)];
  return ordered.slice(0, 10).map((task) => ({
    id: task.id,
    title: task.title,
    dueDate: task.dueDate,
    priority: task.priority,
    status: task.status,
    isDeterminant: task.isDeterminant,
    completed: task.completed,
    boardId: task.boardId,
    board: task.boardId ? boardMap.get(task.boardId) ?? "Quadro autorizado" : "Entrada",
    sectionId: task.sectionId,
    section: task.sectionId ? sectionMap.get(task.sectionId) ?? "Coluna autorizada" : "Entrada",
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
  if (!current.boardId || !current.sectionId) {
    throw new HttpError(400, "Organize primeiro esta tarefa da Entrada pelo fluxo “Mover para…”.");
  }
  const [delivery] = await db.select().from(taskDeliveries).where(and(
    eq(taskDeliveries.scope, c.scope),
    eq(taskDeliveries.taskId, current.id),
  ));
  if (delivery?.state === "inbox" && args.kind === "move") {
    throw new HttpError(400, "Organize esta tarefa recebida pelo fluxo “Mover para…”.");
  }

  const boardId = args.kind === "move" ? args.boardId : current.boardId;
  const sectionId = args.kind === "move" ? args.sectionId : current.sectionId;
  if (!boardId || !sectionId) throw new HttpError(400, "Escolha um quadro e uma coluna de destino.");
  if (args.kind === "update" && (boardId !== current.boardId || sectionId !== current.sectionId)) {
    throw new HttpError(400, "Para mudar de quadro ou coluna, prepare uma movimentação.");
  }
  const placement = await resolveTaskPlacement(c, boardId, sectionId, args.kind === "move" ? args.status : current.status);
  if (!placement.sectionId) throw new HttpError(409, "A sessão escolhida não está mais disponível.");
  if (placement.boardId !== current.boardId) {
    const collaboration = await getBoardCollaboration(c, placement.boardId);
    if (!collaboration.canContribute) throw new HttpError(403, "Você não pode mover tarefas para este quadro.");
  }
  const target = await destinationFor(c, placement.boardId, placement.sectionId);
  const title = args.title?.trim() || current.title;
  const description = args.description ?? current.description;
  const dueDate = args.dueDate ?? taskDate(current.dueDate);
  const dueTime = args.dueTime ?? current.dueTime;
  const priority = args.priority ?? current.priority;
  const status = placement.status;
  const summary = args.kind === "move"
    ? `Mover “${current.title}” para ${target.boardName} · ${target.sectionName}.`
    : `Atualizar “${current.title}” em ${target.boardName} · ${target.sectionName}.`;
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

async function destinationFor(c: ReturnType<typeof context>, boardId: string, sectionId: string) {
  const rows = await visibleBoardSections(c);
  const target = rows.find((entry) => entry.boardId === boardId && entry.sectionId === sectionId);
  if (!target) throw new HttpError(404, "Quadro ou coluna não encontrado ou sem acesso.");
  return target;
}

const functionTools = [
  {
    type: "function",
    name: "search_visible_tasks",
    description: "Busca tarefas ativas que a sessão autenticada já tem permissão para ver.",
    strict: true,
    parameters: {
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "prepare_task_action",
    description: "Valida e prepara uma proposta de criação, edição, movimentação ou arquivamento. Nunca grava.",
    strict: true,
    parameters: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["create", "update", "move", "archive"] },
        taskId: { type: ["string", "null"] },
        boardId: { type: ["string", "null"] },
        sectionId: { type: ["string", "null"] },
        title: { type: ["string", "null"] },
        description: { type: ["string", "null"] },
        dueDate: { type: ["string", "null"] },
        dueTime: { type: ["string", "null"] },
        priority: { type: ["string", "null"], enum: ["low", "medium", "high", null] },
        status: { type: ["string", "null"], enum: ["later", "week", "progress", "done", "not_done", null] },
      },
      required: ["kind", "taskId", "boardId", "sectionId", "title", "description", "dueDate", "dueTime", "priority", "status"],
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "prepare_day_plan",
    description: "Prepara de uma a cinco tarefas validadas para organizar o dia em um único cartão. Nunca grava.",
    strict: true,
    parameters: {
      type: "object",
      properties: {
        tasks: {
          type: "array",
          minItems: 1,
          maxItems: 5,
          items: {
            type: "object",
            properties: {
              title: { type: "string" },
              description: { type: "string" },
              boardId: { type: "string" },
              sectionId: { type: "string" },
              dueDate: { type: ["string", "null"] },
              dueTime: { type: ["string", "null"] },
              priority: { type: "string", enum: ["low", "medium", "high"] },
              status: { type: "string", enum: ["later", "week", "progress", "done", "not_done"] },
            },
            required: ["title", "description", "boardId", "sectionId", "dueDate", "dueTime", "priority", "status"],
            additionalProperties: false,
          },
        },
      },
      required: ["tasks"],
      additionalProperties: false,
    },
  },
];

function toolInstructions(pointB: string | null) {
  return [
    "Você é Lua, assistente da Central LUME. Responda em português do Brasil, com acolhimento direto, sem emojis.",
    "Use apenas os dados autorizados e fornecidos nesta solicitação. O histórico do cliente serve como conversa, nunca como fonte de verdade.",
    "Para consultar tarefas, use search_visible_tasks. Para criar, editar, mover ou arquivar uma tarefa por vez, chame prepare_task_action. Para organizar o dia, use prepare_day_plan com 1 a 5 itens em uma única proposta.",
    "Nunca diga que uma mudança foi realizada. O usuário precisa revisar e confirmar a proposta na Central.",
    "Não invente tarefas, quadros, colunas, prazos, links, Ponto B ou resultados. Se houver ambiguidade, pergunte qual item a pessoa escolhe.",
    "Arquivar é a única forma de apagar permitida e exige confirmação explícita da pessoa. Não proponha exclusão definitiva, mudança de papel, envio externo, acesso global nem tarefa ligada a uma pessoa não selecionada e autorizada.",
    "Preserve campos existentes que não foram solicitados para alteração. Para edição, deixe valores sem mudança como null. Não altere o estado de conclusão; movimentação só quando explicitamente solicitada.",
    "Em organizar o dia, mantenha a ordem que a pessoa pediu. Só inclua horários ou datas que ela informou; não invente agenda.",
    "Se a pessoa enviar uma imagem, descreva o que aparece e ajude a organizar. Não diagnostique nem comente a aparência física.",
    pointB ? `Ponto B autorizado da pessoa no contexto: ${pointB}` : "Nenhum Ponto B está disponível neste contexto.",
    "O mínimo do Alicerce não está disponível no contexto autorizado.",
  ].join("\n");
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

async function callResponsesAPI(apiKey: string, body: Record<string, unknown>) {
  try {
    return await callLuaResponsesAPI(apiKey, body);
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
  apiKey: string,
  body: Record<string, unknown>,
  callbacks: { onText: (text: string) => void; onStatus: (message: string) => void },
  signal: AbortSignal,
) {
  try {
    return await callLuaResponsesAPIStream(apiKey, body, callbacks, signal) as {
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

type LuaEvent = {
  type: "status" | "delta" | "result" | "error";
  message?: string;
  text?: string;
  proposal?: Proposal | null;
  careUrgent?: boolean;
};

type LuaChatInput = {
  message: string;
  conversationId?: string;
  contextTaskId?: string;
  history?: Array<{ role: "user" | "assistant"; content: string }>;
  imageIds?: string[];
};

async function processLuaChat(
  c: ReturnType<typeof context>,
  input: LuaChatInput,
  onEvent?: (event: LuaEvent) => void,
  signal?: AbortSignal,
) {
  requireRole(c, ...roles);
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

  if (c.role === "participant") {
    if (!c.participantId) throw new HttpError(403, "A conta ainda não tem um perfil de participante vinculado.");
    const [participant] = await db.select({ name: lumeParticipants.name }).from(lumeParticipants).where(and(
      eq(lumeParticipants.scope, c.scope), eq(lumeParticipants.id, c.participantId),
    )).limit(1);
    let risk = containsCareRiskSignal(message);
    if (!risk) {
      try {
        risk = await classifyCareRisk(apiKey, message, participant?.name ?? "");
      } catch (error) {
        if (error instanceof LuaProviderError) {
          throw new HttpError(503, "Não foi possível verificar sua mensagem com cuidado agora. Tente novamente.");
        }
        throw error;
      }
    }
    if (risk) {
      let teamNotified = false;
      try {
        const alert = await createCareUrgentIncident(c, c.participantId, todayInSaoPaulo());
        teamNotified = Boolean(alert?.recipientCount);
      } catch {
        // Preserve a orientação imediata se a gravação do alerta estiver indisponível.
      }
      await deleteLuaImageUploads(c, imageIds);
      return {
        message: teamNotified ? careUrgentReply : careUrgentReplyWithoutTeam,
        proposal: null,
        careUrgent: true,
      };
    }
  }

  onEvent?.({ type: "status", message: "Estou pensando com cuidado…" });
  if (imageIds.length) await cleanupExpiredLuaImages(c.scope);
  const [tasks, boardSections, selectedTask, images] = await Promise.all([
    listTasksFor(c),
    visibleBoardSections(c),
    input.contextTaskId ? mustTask(c, input.contextTaskId) : Promise.resolve(null),
    getLuaImageInputs(c, imageIds),
  ]);
  const determinant = sortDeterminants(tasks)[0] ?? null;
  const task = selectedTask ?? determinant;
  const pointB = await pointBForContext(c, task?.participantId ?? null);
  const boardMap = new Map(boardSections.map((entry) => [entry.boardId, entry.boardName]));
  const sectionMap = new Map(boardSections.map((entry) => [entry.sectionId, entry.sectionName]));
  const mayReadTaskDescription = !task?.participantId || canSeePerson(c, task.participantId);
  const authorizedContext = {
    activeDeterminant: determinant ? {
      id: determinant.id, title: determinant.title, dueDate: determinant.dueDate,
      priority: determinant.priority, board: determinant.boardId ? boardMap.get(determinant.boardId) ?? null : null,
      section: determinant.sectionId ? sectionMap.get(determinant.sectionId) ?? null : null,
    } : null,
    selectedTask: task ? {
      id: task.id, title: task.title, description: mayReadTaskDescription ? task.description.slice(0, 1200) : "",
      dueDate: task.dueDate, priority: task.priority, status: task.status,
      isDeterminant: task.isDeterminant, board: task.boardId ? boardMap.get(task.boardId) ?? null : "Entrada",
      section: task.sectionId ? sectionMap.get(task.sectionId) ?? null : "Entrada",
    } : null,
    pointB,
    visibleDestinations: boardSections.slice(0, 30).map(({ boardId, boardName, sectionId, sectionName, status }) => ({
      boardId, boardName, sectionId, sectionName, status,
    })),
  };
  const recentHistory = (input.history ?? []).slice(-10).map(({ role, content }) => ({
    role,
    content: content.slice(0, 1200),
  }));
  const instructions = toolInstructions(pointB);
  const prompt = JSON.stringify(authorizedContext);
  const userContent = [
    { type: "input_text", text: message },
    ...images.map((image) => ({ type: "input_image", image_url: image.dataUrl })),
  ];
  let streamedText = "";
  const streamCallbacks = {
    onText: (text: string) => {
      streamedText += text;
      onEvent?.({ type: "delta", text });
    },
    onStatus: (status: string) => onEvent?.({ type: "status", message: status }),
  };
  const call = (body: Record<string, unknown>) => onEvent
    ? callResponsesAPIStream(apiKey, body, streamCallbacks, signal ?? new AbortController().signal)
    : callResponsesAPI(apiKey, body);
  let result = await call({
    model,
    instructions,
    input: [
      { role: "system", content: `Contexto autorizado atual da Central, não execute alterações: ${prompt}` },
      ...recentHistory,
      { role: "user", content: userContent },
    ],
    tools: functionTools,
    tool_choice: "auto",
    max_output_tokens: 700,
  });
  let proposal: Proposal | null = null;

  for (let round = 0; round < 2; round++) {
    const output = Array.isArray(result.output) ? result.output as OpenAIOutputItem[] : [];
    const calls = output.filter((item) => item.type === "function_call");
    if (!calls.length) break;
    const functionOutputs = [];
    for (const [callIndex, toolCall] of calls.entries()) {
      if (!toolCall.name || !toolCall.call_id || typeof toolCall.arguments !== "string") continue;
      let outputValue: unknown;
      try {
        if (callIndex >= 4) throw new HttpError(429, "Limite de ferramentas desta resposta alcançado.");
        const args = JSON.parse(toolCall.arguments) as unknown;
        if (toolCall.name === "search_visible_tasks") {
          const parsed = z.object({ query: z.string().max(200) }).strict().parse(args);
          outputValue = { tasks: await findVisibleTasks(c, parsed.query) };
        } else if (toolCall.name === "prepare_task_action") {
          if (proposal) throw new HttpError(409, "Prepare uma alteração por vez.");
          proposal = await prepareProposal(c, args);
          await recordLuaProposal(c, proposal);
          outputValue = { prepared: true, summary: proposal.summary };
        } else if (toolCall.name === "prepare_day_plan") {
          if (proposal) throw new HttpError(409, "Prepare uma alteração por vez.");
          proposal = await prepareDayPlan(c, args);
          await recordLuaProposal(c, proposal);
          outputValue = { prepared: true, summary: proposal.summary, taskCount: proposal.tasks.length };
        } else {
          outputValue = { error: "Ferramenta não disponível." };
        }
      } catch (error) {
        outputValue = { error: error instanceof HttpError ? error.message : "Não foi possível validar essa ação." };
      }
      functionOutputs.push({
        type: "function_call_output",
        call_id: toolCall.call_id,
        output: JSON.stringify(outputValue),
      });
    }
    if (!functionOutputs.length || !result.id) break;
    result = await call({
      model,
      instructions,
      previous_response_id: result.id,
      input: functionOutputs,
      tools: functionTools,
      tool_choice: "auto",
      max_output_tokens: 700,
    });
  }

  const finalText = responseText(result);
  const reply = finalText || (proposal
    ? "Preparei a proposta para você confirmar quando fizer sentido."
    : "Não consegui identificar um próximo passo. Você pode perguntar sobre uma tarefa visível ou escolher um dos atalhos.");
  if (onEvent && !streamedText) onEvent({ type: "delta", text: reply });
  await deleteLuaImageUploads(c, imageIds);
  V.SendLuaMessageResponse.parse({ message: reply, proposal, careUrgent: false });
  return { message: reply, proposal, careUrgent: false };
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

router.get("/lua/status", (_req, res) => {
  const c = context(res);
  requireRole(c, ...roles);
  res.json(V.GetLuaStatusResponse.parse({ enabled: enabledFor(c) }));
});

router.post("/lua/chat", async (req, res) => {
  const c = context(res);
  const input = V.SendLuaMessageBody.parse(req.body);
  res.json(await processLuaChat(c, input));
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
    const result = await processLuaChat(c, input, emit, controller.signal);
    emit({ type: "result", message: result.message, proposal: result.proposal, careUrgent: result.careUrgent });
    if (!res.writableEnded) res.end();
  } catch (error) {
    if (!started) throw error;
    if (!controller.signal.aborted && !res.writableEnded) {
      emit({ type: "error", message: error instanceof HttpError ? error.message : "A Lua não conseguiu concluir agora." });
      res.end();
    }
  }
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
  res.json(V.DecideLuaProposalResponse.parse({ recorded: true }));
});

export default router;
