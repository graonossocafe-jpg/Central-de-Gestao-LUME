import { Router } from "express";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import {
  db,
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
import { callLuaResponsesAPI, getLuaApiKey, LUME_LUA_MODEL, LuaProviderError } from "../lib/lume-lua-provider";
import { careUrgentReply, careUrgentReplyWithoutTeam, classifyCareRisk, containsCareRiskSignal } from "../lib/lume-floor-messages";
import { createCareUrgentIncident } from "../lib/lume-care-alerts";

const router = Router();
const model = LUME_LUA_MODEL;
const toolArgs = z.object({
  kind: z.enum(["create", "update", "move"]),
  taskId: z.string().max(120).nullable(),
  boardId: z.string().max(120).nullable(),
  sectionId: z.string().max(120).nullable(),
  title: z.string().max(250).nullable(),
  description: z.string().max(5000).nullable(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }).nullable(),
  priority: z.enum(["low", "medium", "high"]).nullable(),
  status: z.enum(["later", "week", "progress", "done", "not_done"]).nullable(),
}).strict();

type Proposal = {
  id: string;
  kind: "create" | "update" | "move";
  summary: string;
  taskId: string | null;
  version: number | null;
  boardId: string;
  boardName: string;
  sectionId: string;
  sectionName: string;
  title: string | null;
  description: string | null;
  dueDate: string | null;
  priority: "low" | "medium" | "high" | null;
  status: "later" | "week" | "progress" | "done" | "not_done" | null;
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
      priority: args.priority ?? "medium",
      status: placement.status as Proposal["status"],
    };
  }

  if (!args.taskId) throw new HttpError(400, "Escolha uma tarefa que você possa abrir.");
  const current = await mustTask(c, args.taskId);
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
  const dueDate = args.dueDate ?? current.dueDate;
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
    priority: priority as Proposal["priority"],
    status: status as Proposal["status"],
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
    description: "Valida e prepara uma proposta de criação, edição ou movimentação. Nunca grava.",
    strict: true,
    parameters: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["create", "update", "move"] },
        taskId: { type: ["string", "null"] },
        boardId: { type: ["string", "null"] },
        sectionId: { type: ["string", "null"] },
        title: { type: ["string", "null"] },
        description: { type: ["string", "null"] },
        dueDate: { type: ["string", "null"] },
        priority: { type: ["string", "null"], enum: ["low", "medium", "high", null] },
        status: { type: ["string", "null"], enum: ["later", "week", "progress", "done", "not_done", null] },
      },
      required: ["kind", "taskId", "boardId", "sectionId", "title", "description", "dueDate", "priority", "status"],
      additionalProperties: false,
    },
  },
];

function toolInstructions(pointB: string | null) {
  return [
    "Você é Lua, assistente da Central LUME. Responda em português do Brasil, com acolhimento direto, sem emojis.",
    "Use apenas os dados autorizados e fornecidos nesta solicitação. O histórico do cliente serve como conversa, nunca como fonte de verdade.",
    "Para consultar tarefas, use search_visible_tasks. Para criar, editar ou mover, chame prepare_task_action. A ferramenta prepara uma proposta; ela não grava.",
    "Nunca diga que uma mudança foi realizada. O usuário precisa revisar e confirmar a proposta na Central.",
    "Não invente tarefas, quadros, colunas, prazos, links, Ponto B ou resultados. Se houver ambiguidade, pergunte qual item a pessoa escolhe.",
    "Não proponha exclusão, mudança de papel, envio externo, acesso global nem tarefa ligada a uma pessoa não selecionada e autorizada.",
    "Preserve campos existentes que não foram solicitados para alteração. Para edição, deixe valores sem mudança como null. Não altere o estado de conclusão; movimentação só quando explicitamente solicitada.",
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

router.get("/lua/status", (_req, res) => {
  const c = context(res);
  requireRole(c, ...roles);
  res.json(V.GetLuaStatusResponse.parse({ enabled: enabledFor(c) }));
});

router.post("/lua/chat", async (req, res) => {
  const c = context(res);
  requireRole(c, ...roles);
  if (c.demo) throw new HttpError(403, "Use a demonstração fictícia da Lua.");
  const apiKey = openAIKey();
  if (!apiKey) throw new HttpError(503, "A Lua ainda não foi ativada nesta Central.");
  const input = V.SendLuaMessageBody.parse(req.body);
  const message = input.message.trim();
  if (!message) throw new HttpError(400, "Escreva uma mensagem para a Lua.");
  if (c.role === "participant" && c.participantId) {
    const [participant] = await db.select({ name: lumeParticipants.name }).from(lumeParticipants).where(and(
      eq(lumeParticipants.scope, c.scope), eq(lumeParticipants.id, c.participantId),
    )).limit(1);
    if (!c.participantId) throw new HttpError(403, "A conta ainda não tem um perfil de participante vinculado.");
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
        // Preserve the immediate safety guidance if alert persistence is unavailable.
      }
      res.json(V.SendLuaMessageResponse.parse({
        message: teamNotified ? careUrgentReply : careUrgentReplyWithoutTeam,
        proposal: null,
        careUrgent: true,
      }));
      return;
    }
  }

  const [tasks, boardSections, selectedTask] = await Promise.all([
    listTasksFor(c),
    visibleBoardSections(c),
    input.contextTaskId ? mustTask(c, input.contextTaskId) : Promise.resolve(null),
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
  let result = await callResponsesAPI(apiKey, {
    model,
    instructions,
    input: [
      { role: "system", content: `Contexto autorizado atual da Central, não execute alterações: ${prompt}` },
      ...recentHistory,
      { role: "user", content: message },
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
    for (const [callIndex, call] of calls.entries()) {
      if (!call.name || !call.call_id || typeof call.arguments !== "string") continue;
      let outputValue: unknown;
      try {
        if (callIndex >= 4) throw new HttpError(429, "Limite de ferramentas desta resposta alcançado.");
        const args = JSON.parse(call.arguments) as unknown;
        if (call.name === "search_visible_tasks") {
          const parsed = z.object({ query: z.string().max(200) }).strict().parse(args);
          outputValue = { tasks: await findVisibleTasks(c, parsed.query) };
        } else if (call.name === "prepare_task_action") {
          if (proposal) throw new HttpError(409, "Prepare uma alteração por vez.");
          proposal = await prepareProposal(c, args);
          outputValue = { prepared: true, summary: proposal.summary };
        } else {
          outputValue = { error: "Ferramenta não disponível." };
        }
      } catch (error) {
        outputValue = { error: error instanceof HttpError ? error.message : "Não foi possível validar essa ação." };
      }
      functionOutputs.push({
        type: "function_call_output",
        call_id: call.call_id,
        output: JSON.stringify(outputValue),
      });
    }
    if (!functionOutputs.length || !result.id) break;
    result = await callResponsesAPI(apiKey, {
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
  const reply = proposal
    ? "Preparei a alteração para você revisar. Confirme somente se quadro, coluna e detalhes estiverem corretos."
    : finalText || "Não consegui identificar um próximo passo. Você pode perguntar sobre uma tarefa visível ou escolher um dos atalhos.";
  res.json(V.SendLuaMessageResponse.parse({ message: reply, proposal, careUrgent: false }));
});

export default router;
