import { Router, type Request, type Response } from "express";
import { and, asc, desc, eq, gt, inArray } from "drizzle-orm";
import { z } from "zod/v4";
import { sql } from "drizzle-orm";
import {
  db,
  lumeBoardRooms,
  lumeBoards,
  lumeBoardSections,
  lumeMeetings,
  lumeMcpCredentials,
  lumeParticipants,
  lumeParticipantAttention,
} from "@workspace/db";
import { canViewBoard } from "../lib/lume-board-access";
import { businessDate } from "../lib/lume-catalog";
import { HttpError, type Context } from "../lib/lume-context";
import { listTasksFor, mustPerson, personFilter } from "../lib/lume-data";
import { dispatchMcpTaskMutation } from "../lib/lume-mcp-work-dispatch";
import { authenticateMcpToken, type McpCredentialContext } from "../lib/lume-mcp-auth";
import { authenticateMcpOAuthAccessToken } from "../lib/lume-mcp-oauth-auth";
import { getMcpOrigin, getMcpResource } from "../lib/lume-mcp-oauth";

const router = Router();
const supportedVersions = new Set(["2025-11-25", "2025-06-18", "2025-03-26"]);
const JsonRpcRequest = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string(), z.number()]).optional(),
  method: z.string().min(1).max(120),
  params: z.record(z.string(), z.unknown()).optional(),
}).passthrough();

const boardSearchArgs = z.object({}).strict();
const taskSearchArgs = z.object({
  boardId: z.string().min(1).optional(),
  assigneeId: z.string().min(1).optional(),
  status: z.enum(["later", "week", "progress", "done", "not_done"]).optional(),
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  query: z.string().max(200).optional(),
  limit: z.number().int().min(1).max(50).default(25),
}).strict();
const illuminadoSearchArgs = z.object({
  query: z.string().max(120).optional(),
  limit: z.number().int().min(1).max(25).default(15),
}).strict();
const illuminadoContextArgs = z.object({ participantId: z.string().min(1) }).strict();
const createTaskArgs = z.object({
  boardId: z.string().min(1),
  sectionId: z.string().min(1).optional(),
  title: z.string().trim().min(1).max(250),
  description: z.string().max(5000).optional(),
  status: z.enum(["later", "week", "progress", "done", "not_done"]).default("week"),
  priority: z.enum(["low", "medium", "high"]).default("medium"),
  agendaDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  agendaTime: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/).nullable().optional(),
  agendaFrequency: z.enum(["none", "daily", "weekly", "fortnightly", "monthly", "custom"]).default("none"),
  agendaInterval: z.number().int().min(1).max(999).default(1),
  agendaUnit: z.enum(["days", "weeks", "months"]).default("days"),
  agendaWeekdays: z.array(z.number().int().min(0).max(6)).max(7).default([]),
  idempotencyKey: z.string().min(8).max(100),
}).strict();
const editTaskArgs = z.object({
  taskId: z.string().min(1),
  version: z.number().int().min(1),
  title: z.string().trim().min(1).max(250).optional(),
  description: z.string().max(5000).optional(),
  priority: z.enum(["low", "medium", "high"]).optional(),
  agendaDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  agendaTime: z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/).nullable().optional(),
  agendaFrequency: z.enum(["none", "daily", "weekly", "fortnightly", "monthly", "custom"]).optional(),
  agendaInterval: z.number().int().min(1).max(999).optional(),
  agendaUnit: z.enum(["days", "weeks", "months"]).optional(),
  agendaWeekdays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
}).strict().refine((args) => Object.keys(args).some((key) => key !== "taskId" && key !== "version"), {
  message: "Informe ao menos uma alteração.",
});
const moveTaskArgs = z.object({
  taskId: z.string().min(1),
  version: z.number().int().min(1),
  sectionId: z.string().min(1).optional(),
  status: z.enum(["later", "week", "progress", "done", "not_done"]).optional(),
}).strict().refine((args) => Boolean(args.sectionId || args.status), {
  message: "Informe a coluna ou sessão de destino.",
});
const completeTaskArgs = z.object({
  taskId: z.string().min(1),
  version: z.number().int().min(1),
}).strict();

type ToolDefinition = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  write?: boolean;
};

const readTools: ToolDefinition[] = [
  {
    name: "contexto_lume",
    description: "Retorna o fuso da Central e a data de trabalho atual, sem dados pessoais.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "listar_quadros",
    description: "Lista apenas os quadros que a conta administradora vinculada consegue acessar, com suas sessões.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "buscar_tarefas",
    description: "Busca cartões autorizados por quadro, responsável, etapa, texto do título ou intervalo da Agenda. Não retorna comentários, anexos nem descrições.",
    inputSchema: {
      type: "object",
      properties: {
        boardId: { type: "string", description: "ID de um quadro acessível; recomendado para limitar o resultado." },
        assigneeId: { type: "string" },
        status: { type: "string", enum: ["later", "week", "progress", "done", "not_done"] },
        dateFrom: { type: "string", format: "date" },
        dateTo: { type: "string", format: "date" },
        query: { type: "string", maxLength: 200 },
        limit: { type: "integer", minimum: 1, maximum: 50, default: 25 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "buscar_iluminados",
    description: "Localiza Iluminados que a identidade atual pode consultar. Retorna nome, ID e sinal de atenção; não retorna contatos ou dados financeiros.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", maxLength: 120 },
        limit: { type: "integer", minimum: 1, maximum: 25, default: 15 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "consultar_iluminado",
    description: "Retorna objetivo, Ponto A/B, tarefas pendentes visíveis, o último encontro marcado como realizado e até cinco horários futuros. Omite contatos, documentos, valores, comentários e resumos confidenciais.",
    inputSchema: {
      type: "object",
      properties: { participantId: { type: "string" } },
      required: ["participantId"],
      additionalProperties: false,
    },
  },
];

const writeTools: ToolDefinition[] = [
  {
    name: "criar_tarefa",
    description: "Cria um cartão em quadro acessível. Informe uma chave idempotente estável para que reenvios não criem duplicatas. Não altera permissões, responsáveis ou visibilidade.",
    write: true,
    inputSchema: {
      type: "object",
      properties: {
        boardId: { type: "string" },
        sectionId: { type: "string" },
        title: { type: "string", minLength: 1, maxLength: 250 },
        description: { type: "string", maxLength: 5000 },
        status: { type: "string", enum: ["later", "week", "progress", "done", "not_done"], default: "week" },
        priority: { type: "string", enum: ["low", "medium", "high"], default: "medium" },
        agendaDate: { type: ["string", "null"], format: "date" },
        agendaTime: { type: ["string", "null"], pattern: "^([01][0-9]|2[0-3]):[0-5][0-9]$" },
        agendaFrequency: { type: "string", enum: ["none", "daily", "weekly", "fortnightly", "monthly", "custom"], default: "none" },
        agendaInterval: { type: "integer", minimum: 1, maximum: 999, default: 1 },
        agendaUnit: { type: "string", enum: ["days", "weeks", "months"], default: "days" },
        agendaWeekdays: { type: "array", maxItems: 7, uniqueItems: true, items: { type: "integer", minimum: 0, maximum: 6 } },
        idempotencyKey: { type: "string", minLength: 8, maxLength: 100 },
      },
      required: ["boardId", "title", "idempotencyKey"],
      additionalProperties: false,
    },
  },
  {
    name: "editar_tarefa",
    description: "Edita título, descrição, prioridade ou Agenda de um cartão autorizado usando sua versão atual. Não altera acesso ou responsáveis.",
    write: true,
    inputSchema: {
      type: "object",
      properties: {
        taskId: { type: "string" },
        version: { type: "integer", minimum: 1 },
        title: { type: "string", minLength: 1, maxLength: 250 },
        description: { type: "string", maxLength: 5000 },
        priority: { type: "string", enum: ["low", "medium", "high"] },
        agendaDate: { type: ["string", "null"], format: "date" },
        agendaTime: { type: ["string", "null"], pattern: "^([01][0-9]|2[0-3]):[0-5][0-9]$" },
        agendaFrequency: { type: "string", enum: ["none", "daily", "weekly", "fortnightly", "monthly", "custom"] },
        agendaInterval: { type: "integer", minimum: 1, maximum: 999 },
        agendaUnit: { type: "string", enum: ["days", "weeks", "months"] },
        agendaWeekdays: { type: "array", maxItems: 7, uniqueItems: true, items: { type: "integer", minimum: 0, maximum: 6 } },
      },
      required: ["taskId", "version"],
      additionalProperties: false,
    },
  },
  {
    name: "mover_tarefa",
    description: "Move um cartão autorizado para outra sessão ou etapa no mesmo quadro. A API valida versão e permissão.",
    write: true,
    inputSchema: {
      type: "object",
      properties: {
        taskId: { type: "string" },
        version: { type: "integer", minimum: 1 },
        sectionId: { type: "string" },
        status: { type: "string", enum: ["later", "week", "progress", "done", "not_done"] },
      },
      required: ["taskId", "version"],
      additionalProperties: false,
    },
  },
  {
    name: "concluir_tarefa",
    description: "Conclui o cartão autorizado. Reenvios não criam outra ocorrência; a Agenda recorrente usa o cálculo e o histórico atuais da Central.",
    write: true,
    inputSchema: {
      type: "object",
      properties: { taskId: { type: "string" }, version: { type: "integer", minimum: 1 } },
      required: ["taskId", "version"],
      additionalProperties: false,
    },
  },
];

function availableTools(auth: McpCredentialContext) {
  return auth.allowTaskWrites ? [...readTools, ...writeTools] : readTools;
}

function toolTask(task: Awaited<ReturnType<typeof listTasksFor>>[number], boardNames: Map<string, string>) {
  const agendaDate = task.agendaConfigured
    ? task.agendaDate
    : task.plannedDate ?? task.dueDate;
  const agendaTime = task.agendaConfigured
    ? task.agendaTime
    : task.plannedDate ? task.plannedTime : task.dueTime;
  return {
    id: task.id,
    title: task.title,
    boardId: task.boardId,
    board: task.boardId ? boardNames.get(task.boardId) ?? null : null,
    sectionId: task.sectionId,
    status: task.status,
    completed: task.completed,
    priority: task.priority,
    isDeterminant: task.isDeterminant,
    version: task.version,
    date: agendaDate,
    time: agendaTime,
    dateSource: task.agendaConfigured ? "agenda" : task.plannedDate ? "planned" : task.dueDate ? "due" : "none",
    frequency: task.agendaConfigured ? task.agendaFrequency : "none",
    assignees: task.assignees.map(({ id, name }) => ({ id, name })),
  };
}

async function visibleBoards(c: Context) {
  const [rooms, boards] = await Promise.all([
    db.select().from(lumeBoardRooms).where(eq(lumeBoardRooms.scope, c.scope)).orderBy(asc(lumeBoardRooms.position)),
    db.select().from(lumeBoards).where(eq(lumeBoards.scope, c.scope)).orderBy(asc(lumeBoards.position)),
  ]);
  const roomById = new Map(rooms.map((room) => [room.id, room]));
  return boards.flatMap((board) => {
    const room = roomById.get(board.roomId);
    return room && canViewBoard(c, room, board.id) ? [{ board, room }] : [];
  });
}

async function executeTaskMutation(
  req: Request,
  res: Response,
  c: Context,
  method: "POST" | "PATCH",
  path: string,
  body: unknown,
) {
  const result = await dispatchMcpTaskMutation(req, res, c, method, path, body);
  if (result.status < 200 || result.status >= 300) throw new HttpError(result.status, "A Central não confirmou a alteração.");
  const task = result.body as Awaited<ReturnType<typeof listTasksFor>>[number];
  const boards = await visibleBoards(c);
  return toolTask(task, new Map(boards.map(({ board }) => [board.id, board.name])));
}

function taskRoutePath(taskId: string) {
  return `/tasks/${encodeURIComponent(taskId)}`;
}

async function executeTool(
  req: Request,
  res: Response,
  auth: McpCredentialContext,
  name: string,
  rawArguments: unknown,
) {
  const c = auth.context;
  if (name === "contexto_lume") {
    boardSearchArgs.parse(rawArguments ?? {});
    return { timezone: "America/Sao_Paulo", date: businessDate(), role: "admin" };
  }

  if (name === "listar_quadros") {
    boardSearchArgs.parse(rawArguments ?? {});
    const visible = await visibleBoards(c);
    const boardIds = visible.map(({ board }) => board.id);
    const sections = boardIds.length ? await db.select().from(lumeBoardSections).where(and(
      eq(lumeBoardSections.scope, c.scope),
      inArray(lumeBoardSections.boardId, boardIds),
    )).orderBy(asc(lumeBoardSections.position)) : [];
    return {
      boards: visible.map(({ board, room }) => ({
        id: board.id,
        name: board.name,
        roomId: room.id,
        room: room.name,
        sections: sections.filter((section) => section.boardId === board.id).map((section) => ({
          id: section.id, name: section.name, status: section.status,
        })),
      })),
    };
  }

  if (name === "buscar_tarefas") {
    const args = taskSearchArgs.parse(rawArguments ?? {});
    const visible = await visibleBoards(c);
    if (args.boardId && !visible.some(({ board }) => board.id === args.boardId)) {
      throw new HttpError(404, "Quadro não encontrado ou sem acesso.");
    }
    if (args.dateFrom && args.dateTo && args.dateFrom > args.dateTo) throw new HttpError(400, "A data inicial deve ser anterior à final.");
    const tasks = await listTasksFor(c, args.boardId ? { boardId: args.boardId } : {});
    const boardNames = new Map(visible.map(({ board }) => [board.id, board.name]));
    const query = args.query?.trim().toLocaleLowerCase("pt-BR");
    const filtered = tasks.filter((task) => {
      const date = task.agendaConfigured ? task.agendaDate : task.plannedDate ?? task.dueDate;
      return (!args.assigneeId || task.assigneeIds.includes(args.assigneeId)) &&
        (!args.status || task.status === args.status) &&
        (!query || task.title.toLocaleLowerCase("pt-BR").includes(query)) &&
        (!args.dateFrom || Boolean(date && date >= args.dateFrom)) &&
        (!args.dateTo || Boolean(date && date <= args.dateTo));
    }).slice(0, args.limit);
    return { tasks: filtered.map((task) => toolTask(task, boardNames)) };
  }

  if (name === "buscar_iluminados") {
    const args = illuminadoSearchArgs.parse(rawArguments ?? {});
    const query = args.query?.trim();
    const rows = await db.select({
      id: lumeParticipants.id,
      name: lumeParticipants.name,
      status: lumeParticipants.status,
    }).from(lumeParticipants).where(and(
      personFilter(c),
      query ? sql`lower(${lumeParticipants.name}) like ${`%${query.toLocaleLowerCase("pt-BR")}%`}` : undefined,
    )).orderBy(asc(lumeParticipants.name)).limit(args.limit);
    const attentionRows = rows.length ? await db.select().from(lumeParticipantAttention).where(and(
      eq(lumeParticipantAttention.scope, c.scope),
      inArray(lumeParticipantAttention.participantId, rows.map((row) => row.id)),
    )) : [];
    return {
      illuminados: rows.map((row) => ({
        participantId: row.id,
        name: row.name,
        status: row.status,
        needsAttention: attentionRows.find((attention) => attention.participantId === row.id)?.needsAttention ?? false,
      })),
    };
  }

  if (name === "consultar_iluminado") {
    const { participantId } = illuminadoContextArgs.parse(rawArguments ?? {});
    const person = await mustPerson(c, participantId);
    const now = new Date();
    const [tasks, completedMeetings, upcomingMeetings] = await Promise.all([
      listTasksFor(c, { participantId }),
      db.select({
        type: lumeMeetings.type,
        startsAt: lumeMeetings.startsAt,
        duration: lumeMeetings.duration,
      }).from(lumeMeetings).where(and(
        eq(lumeMeetings.scope, c.scope),
        eq(lumeMeetings.participantId, participantId),
        eq(lumeMeetings.status, "completed"),
      )).orderBy(desc(lumeMeetings.startsAt)).limit(1),
      db.select({
        type: lumeMeetings.type,
        startsAt: lumeMeetings.startsAt,
        duration: lumeMeetings.duration,
      }).from(lumeMeetings).where(and(
        eq(lumeMeetings.scope, c.scope),
        eq(lumeMeetings.participantId, participantId),
        inArray(lumeMeetings.status, ["scheduled", "rescheduled"]),
        gt(lumeMeetings.startsAt, now),
      )).orderBy(asc(lumeMeetings.startsAt)).limit(5),
    ]);
    const visible = await visibleBoards(c);
    const boardNames = new Map(visible.map(({ board }) => [board.id, board.name]));
    const pendingTasks = tasks.filter((task) => !task.completed && task.status !== "not_done" && task.status !== "done")
      .slice(0, 25).map((task) => toolTask(task, boardNames));
    const safeMeeting = (meeting: typeof completedMeetings[number]) => ({
      startsAt: meeting.startsAt.toISOString(),
      durationMinutes: meeting.duration,
      type: meeting.type,
    });
    return {
      participantId: person.id,
      name: person.name,
      objective: person.goal,
      pointA: person.pointA,
      pointB: person.pointB,
      needsAttention: (await db.select({ needsAttention: lumeParticipantAttention.needsAttention }).from(lumeParticipantAttention)
        .where(and(eq(lumeParticipantAttention.scope, c.scope), eq(lumeParticipantAttention.participantId, person.id))).limit(1))[0]?.needsAttention ?? false,
      pendingTasks,
      lastCompletedMeeting: completedMeetings[0] ? safeMeeting(completedMeetings[0]) : null,
      upcomingMeetings: upcomingMeetings.map((meeting) => ({
        startsAt: meeting.startsAt.toISOString(),
        durationMinutes: meeting.duration,
        type: meeting.type,
      })),
    };
  }

  if (!auth.allowTaskWrites) throw new HttpError(403, "Esta chave permite somente leitura.");

  if (name === "criar_tarefa") {
    const args = createTaskArgs.parse(rawArguments ?? {});
    const visible = await visibleBoards(c);
    const selected = visible.find(({ board }) => board.id === args.boardId);
    if (!selected) throw new HttpError(404, "Quadro não encontrado ou sem acesso.");
    if (args.sectionId) {
      const [section] = await db.select({ id: lumeBoardSections.id, boardId: lumeBoardSections.boardId }).from(lumeBoardSections).where(and(
        eq(lumeBoardSections.scope, c.scope),
        eq(lumeBoardSections.id, args.sectionId),
        eq(lumeBoardSections.boardId, args.boardId),
      )).limit(1);
      if (!section) throw new HttpError(404, "Sessão não encontrada ou sem acesso.");
    }
    return executeTaskMutation(req, res, c, "POST", "/tasks", {
      boardId: args.boardId,
      sectionId: args.sectionId ?? null,
      title: args.title,
      description: args.description ?? "",
      status: args.status,
      priority: args.priority,
      visibility: "team",
      agendaDate: args.agendaDate,
      agendaTime: args.agendaTime,
      agendaFrequency: args.agendaFrequency,
      agendaInterval: args.agendaInterval,
      agendaUnit: args.agendaUnit,
      agendaWeekdays: args.agendaWeekdays,
      idempotencyKey: args.idempotencyKey,
    });
  }

  if (name === "editar_tarefa") {
    const { taskId, ...data } = editTaskArgs.parse(rawArguments ?? {});
    const { version, ...changes } = data;
    return executeTaskMutation(req, res, c, "PATCH", taskRoutePath(taskId), { version, ...changes });
  }

  if (name === "mover_tarefa") {
    const args = moveTaskArgs.parse(rawArguments ?? {});
    const [task] = await listTasksFor(c, { taskId: args.taskId });
    if (!task?.boardId) throw new HttpError(404, "Tarefa não encontrada ou sem acesso.");
    if (args.sectionId) {
      const [section] = await db.select({ id: lumeBoardSections.id }).from(lumeBoardSections).where(and(
        eq(lumeBoardSections.scope, c.scope),
        eq(lumeBoardSections.id, args.sectionId),
        eq(lumeBoardSections.boardId, task.boardId),
      )).limit(1);
      if (!section) throw new HttpError(404, "Sessão de destino não encontrada ou sem acesso.");
    }
    return executeTaskMutation(req, res, c, "PATCH", taskRoutePath(args.taskId), {
      version: args.version,
      ...(args.sectionId ? { sectionId: args.sectionId } : {}),
      ...(args.status ? { status: args.status } : {}),
    });
  }

  if (name === "concluir_tarefa") {
    const args = completeTaskArgs.parse(rawArguments ?? {});
    const [task] = await listTasksFor(c, { taskId: args.taskId });
    if (!task) throw new HttpError(404, "Tarefa não encontrada ou sem acesso.");
    if (task.completed) {
      const visible = await visibleBoards(c);
      return toolTask(task, new Map(visible.map(({ board }) => [board.id, board.name])));
    }
    return executeTaskMutation(req, res, c, "PATCH", taskRoutePath(args.taskId), {
      version: args.version,
      completed: true,
    });
  }

  throw new HttpError(404, "Ferramenta MCP não encontrada.");
}

function toolResult(id: string | number, value: unknown, isError = false) {
  const text = JSON.stringify(value);
  return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text }], structuredContent: value, ...(isError ? { isError: true } : {}) } };
}

function jsonRpcError(id: string | number | null, code: number, message: string) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

type McpAuthenticator = (token: string, resource?: string) => Promise<McpCredentialContext | null>;
type McpToolExecutor = typeof executeTool;

function authenticated(req: Request, res: Response, authenticate: McpAuthenticator): Promise<McpCredentialContext | null> | null {
  const header = req.get("authorization");
  const match = header?.match(/^Bearer ((?:lume_mcp|mcp_oauth_access)_[A-Za-z0-9_-]{43})$/);
  if (!match) {
    setMcpBearerChallenge(req, res);
    res.status(401).json({ error: "Apresente uma chave MCP válida no cabeçalho Authorization." });
    return null;
  }
  let resource: string | undefined;
  if (match[1]!.startsWith("mcp_oauth_access_")) {
    try { resource = getMcpResource(req); }
    catch { resource = undefined; }
  }
  return authenticate(match[1]!, resource);
}

function setMcpBearerChallenge(req: Request, res: Response, error?: "invalid_token" | "insufficient_scope") {
  try {
    const metadata = `${getMcpOrigin(req)}/.well-known/oauth-protected-resource/api/mcp`;
    res.setHeader(
      "WWW-Authenticate",
      `Bearer realm="Central LUME MCP", resource_metadata="${metadata}", scope="mcp:read"${error ? `, error="${error}"` : ""}`,
    );
  } catch {
    res.setHeader("WWW-Authenticate", 'Bearer realm="Central LUME MCP"');
  }
}

async function handlePost(req: Request, res: Response, authenticate: McpAuthenticator, runTool: McpToolExecutor): Promise<void> {
  res.setHeader("Cache-Control", "no-store");
  const accept = req.get("accept") ?? "";
  if (accept && !accept.includes("application/json") && !accept.includes("text/event-stream")) {
    res.status(406).json({ error: "Aceite application/json ou text/event-stream." });
    return;
  }
  const authPromise = authenticated(req, res, authenticate);
  if (!authPromise) return;
  const auth = await authPromise;
  if (!auth) {
    setMcpBearerChallenge(req, res, "invalid_token");
    res.status(401).json({ error: "Chave inválida, expirada ou revogada." });
    return;
  }

  const parsed = JsonRpcRequest.safeParse(req.body);
  if (!parsed.success) {
    res.status(200).json(jsonRpcError(null, -32600, "Solicitação JSON-RPC inválida."));
    return;
  }
  const message = parsed.data;
  if (message.id === undefined) {
    if (message.method === "notifications/initialized" || message.method === "notifications/cancelled") {
      res.status(202).end();
      return;
    }
    res.status(202).end();
    return;
  }

  if (message.method === "initialize") {
    const requestedVersion = message.params?.protocolVersion;
    if (typeof requestedVersion !== "string") {
      res.status(200).json(jsonRpcError(message.id, -32602, "Informe uma versão MCP suportada."));
      return;
    }
    if (!supportedVersions.has(requestedVersion)) {
      res.status(200).json(jsonRpcError(message.id, -32600, "Versão MCP não suportada."));
      return;
    }
    res.json({
      jsonrpc: "2.0",
      id: message.id,
      result: {
        protocolVersion: requestedVersion,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "central-lume", version: "1.0.0" },
        instructions: "A identidade é vinculada à chave Bearer. Consulte somente Iluminados e quadros autorizados. Não solicite nem retorne contatos, documentos, valores financeiros, comentários ou resumos de encontros.",
      },
    });
    return;
  }

  const sentVersion = req.get("mcp-protocol-version");
  if (sentVersion && !supportedVersions.has(sentVersion)) {
    res.status(200).json(jsonRpcError(message.id, -32600, "Versão MCP não suportada."));
    return;
  }
  if (message.method === "ping") {
    res.json({ jsonrpc: "2.0", id: message.id, result: {} });
    return;
  }
  if (message.method === "tools/list") {
    res.json({
      jsonrpc: "2.0",
      id: message.id,
        result: {
          tools: availableTools(auth).map(({ name, description, inputSchema, write }) => ({
            name,
            description,
            inputSchema,
            annotations: { readOnlyHint: !write, destructiveHint: false, openWorldHint: false },
          })),
        },
    });
    return;
  }
  if (message.method === "tools/call") {
    const name = message.params?.name;
    if (typeof name !== "string") {
      res.status(200).json(jsonRpcError(message.id, -32602, "Informe a ferramenta MCP."));
      return;
    }
    try {
      const result = await runTool(req, res, auth, name, message.params?.arguments ?? {});
      res.json(toolResult(message.id, result));
    } catch (error) {
      const messageText = error instanceof HttpError
        ? error.message
        : error instanceof z.ZodError ? "Confira os argumentos enviados à ferramenta."
          : "Não foi possível concluir a consulta MCP.";
      res.json(toolResult(message.id, { error: messageText }, true));
    }
    return;
  }
  res.status(200).json(jsonRpcError(message.id, -32601, "Método MCP não encontrado."));
}

export function createMcpRouter(dependencies: {
  authenticate?: McpAuthenticator;
  runTool?: McpToolExecutor;
} = {}) {
  const authenticate = dependencies.authenticate ?? (async (token, resource) => {
    const personal = await authenticateMcpToken(token);
    if (personal) return personal;
    return resource ? authenticateMcpOAuthAccessToken(token, resource) : null;
  });
  const runTool = dependencies.runTool ?? executeTool;
  const mcpRouter = Router();

  mcpRouter.post("/", (req, res, next) => { void handlePost(req, res, authenticate, runTool).catch(next); });
  mcpRouter.get("/", (req, res) => {
    const authPromise = authenticated(req, res, authenticate);
    if (!authPromise) return;
    void authPromise.then((auth) => {
      if (!auth) {
        setMcpBearerChallenge(req, res, "invalid_token");
        res.status(401).json({ error: "Chave inválida, expirada ou revogada." });
        return;
      }
      res.setHeader("Allow", "POST");
      res.sendStatus(405);
    }).catch(() => res.status(401).json({ error: "Chave inválida, expirada ou revogada." }));
  });
  return mcpRouter;
}

export default createMcpRouter();
