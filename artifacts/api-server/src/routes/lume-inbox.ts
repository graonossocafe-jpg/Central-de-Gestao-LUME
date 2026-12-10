import { Router } from "express";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, lumeInboxItems as inboxItems, lumeTasks as tasks, lumeTaskDeliveries as taskDeliveries, lumeBoardRooms as rooms, lumeBoards as boards, lumeBoardSections as sections } from "@workspace/db";
import * as V from "@workspace/api-zod";
import { context, HttpError, requireRole } from "../lib/lume-context";
import { audit, id, listTasksFor, mustTask, type Tx } from "../lib/lume-data";
import { getBoardCollaboration } from "../lib/lume-collaboration-access";
import { canCollaborateOnBoard, canViewBoard } from "../lib/lume-board-access";
import { resolveTaskPlacement } from "./lume-boards";

const router = Router();

async function mustInboxItem(scope: string, ownerId: string, itemId: string, query: typeof db | Tx = db) {
  const [item] = await query.select().from(inboxItems).where(and(
    eq(inboxItems.scope, scope),
    eq(inboxItems.ownerId, ownerId),
    eq(inboxItems.id, itemId),
  ));
  if (!item) throw new HttpError(404, "Cartão não encontrado na sua caixa de entrada.");
  return item;
}

function inboxItemDto(item: typeof inboxItems.$inferSelect) {
  return {
    id: item.id,
    title: item.title,
    completed: item.completed,
    version: item.version,
    createdAt: item.createdAt.toISOString(),
  };
}

router.get("/inbox/deliveries", async (_req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, "participant");
  if (!c.participantId) {
    res.json(V.ListInboxDeliveriesResponse.parse([]));
    return;
  }
  const pending = await db.select({ taskId: taskDeliveries.taskId }).from(taskDeliveries).where(and(
    eq(taskDeliveries.scope, c.scope),
    eq(taskDeliveries.recipientId, c.participantId),
    eq(taskDeliveries.state, "inbox"),
  ));
  const taskIds = new Set(pending.map((row) => row.taskId));
  const rows = (await listTasksFor(c)).filter((task) => taskIds.has(task.id));
  res.json(V.ListInboxDeliveriesResponse.parse(rows));
});

router.get("/inbox/destinations", async (_req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, "participant");
  const allRooms = await db.select().from(rooms).where(eq(rooms.scope, c.scope));
  const allBoards = allRooms.length
    ? await db.select().from(boards).where(and(eq(boards.scope, c.scope), inArray(boards.roomId, allRooms.map((room) => room.id))))
    : [];
  const availableBoards = allBoards.filter((board) => {
    const room = allRooms.find((candidate) => candidate.id === board.roomId);
    return Boolean(room && canViewBoard(c, room, board.id) && canCollaborateOnBoard(c, room, board.id));
  });
  const boardIds = availableBoards.map((board) => board.id);
  const allSections = boardIds.length
    ? await db.select().from(sections).where(and(eq(sections.scope, c.scope), inArray(sections.boardId, boardIds)))
      .orderBy(asc(sections.position), asc(sections.createdAt))
    : [];
  const destinations = availableBoards.flatMap((board) => {
    const room = allRooms.find((candidate) => candidate.id === board.roomId);
    return allSections.filter((section) => section.boardId === board.id).map((section) => ({
      roomId: board.roomId,
      roomName: room?.name ?? "",
      boardId: board.id,
      boardName: board.name,
      sectionId: section.id,
      sectionName: section.name,
    }));
  });
  res.json(V.ListInboxDestinationsResponse.parse(destinations));
});

router.get("/inbox", async (_req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, "admin", "mentor", "professional", "operational", "participant");
  const rows = await db.select().from(inboxItems)
    .where(and(eq(inboxItems.scope, c.scope), eq(inboxItems.ownerId, c.userId)))
    .orderBy(desc(inboxItems.createdAt), desc(inboxItems.id));
  res.json(V.ListInboxItemsResponse.parse(rows.map(inboxItemDto)));
});

router.post("/inbox", async (req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, "admin", "mentor", "professional", "operational", "participant");
  const data = V.CreateInboxItemBody.parse(req.body);
  const title = data.title.trim();
  if (!title) throw new HttpError(400, "Informe um título para o cartão.");
  const [created] = await db.insert(inboxItems).values({
    id: id(),
    scope: c.scope,
    ownerId: c.userId,
    title,
  }).returning();
  res.status(201).json(V.CreateInboxItemResponse.parse(inboxItemDto(created!)));
});

router.patch("/inbox/:id", async (req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, "admin", "mentor", "professional", "operational", "participant");
  const { id: itemId } = V.UpdateInboxItemParams.parse(req.params);
  const { version, title: rawTitle, completed } = V.UpdateInboxItemBody.parse(req.body);
  if (rawTitle === undefined && completed === undefined) throw new HttpError(400, "Informe a alteração do cartão.");
  const title = rawTitle?.trim();
  if (title !== undefined && !title) throw new HttpError(400, "Informe um título para o cartão.");
  const [updated] = await db.update(inboxItems).set({
    ...(title !== undefined ? { title } : {}),
    ...(completed !== undefined ? { completed } : {}),
    version: sql`${inboxItems.version} + 1`,
  }).where(and(
    eq(inboxItems.scope, c.scope),
    eq(inboxItems.ownerId, c.userId),
    eq(inboxItems.id, itemId),
    eq(inboxItems.version, version),
  )).returning();
  if (!updated) {
    await mustInboxItem(c.scope, c.userId, itemId);
    throw new HttpError(409, "Este cartão mudou. Atualize a caixa de entrada antes de salvar.");
  }
  res.json(V.UpdateInboxItemResponse.parse(inboxItemDto(updated)));
});

router.delete("/inbox/:id", async (req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, "admin", "mentor", "professional", "operational", "participant");
  const { id: itemId } = V.DeleteInboxItemParams.parse(req.params);
  const [deleted] = await db.delete(inboxItems).where(and(
    eq(inboxItems.scope, c.scope),
    eq(inboxItems.ownerId, c.userId),
    eq(inboxItems.id, itemId),
  )).returning({ id: inboxItems.id });
  if (!deleted) throw new HttpError(404, "Cartão não encontrado na sua caixa de entrada.");
  res.status(204).end();
});

router.post("/inbox/:id/move", async (req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, "admin", "mentor", "professional", "operational", "participant");
  const { id: itemId } = V.MoveInboxItemToBoardParams.parse(req.params);
  const { version, boardId, sectionId } = V.MoveInboxItemToBoardBody.parse(req.body);

  const taskId = await db.transaction(async (tx) => {
    const item = await mustInboxItem(c.scope, c.userId, itemId, tx);
    if (item.version !== version) throw new HttpError(409, "Este cartão mudou. Atualize a caixa de entrada antes de movê-lo.");
    const placement = await resolveTaskPlacement(c, boardId, sectionId, item.completed ? "done" : null, tx);
    const collaboration = await getBoardCollaboration(c, placement.boardId, tx);
    if (!collaboration.canContribute) {
      throw new HttpError(403, "Você precisa ter permissão para colaborar no quadro antes de transferir este cartão.");
    }

    const [removed] = await tx.delete(inboxItems).where(and(
      eq(inboxItems.scope, c.scope),
      eq(inboxItems.ownerId, c.userId),
      eq(inboxItems.id, itemId),
      eq(inboxItems.version, version),
    )).returning({ id: inboxItems.id });
    if (!removed) throw new HttpError(409, "Este cartão já foi alterado. Atualize a caixa de entrada.");

    const createdTaskId = id();
    const [lastTask] = await tx.select({ position: sql<number>`coalesce(max(${tasks.position}), -1)::int` }).from(tasks)
      .where(and(
        eq(tasks.scope, c.scope),
        eq(tasks.boardId, placement.boardId),
        placement.sectionId ? eq(tasks.sectionId, placement.sectionId) : isNull(tasks.sectionId),
        eq(tasks.archived, false),
      ));
    await tx.insert(tasks).values({
      id: createdTaskId,
      scope: c.scope,
      ownerId: c.userId,
      boardId: placement.boardId,
      sectionId: placement.sectionId,
      title: item.title,
      description: "",
      position: lastTask.position + 1,
      status: placement.status,
      priority: "medium",
      visibility: "team",
      origin: "inbox",
    });
    await audit(tx, c, {
      title: "Cartão transferido da caixa de entrada",
      kind: "task",
      description: item.title,
      visibility: "team",
    });
    return createdTaskId;
  });

  const createdTask = (await listTasksFor(c)).find((task) => task.id === taskId);
  if (!createdTask) throw new HttpError(404, "O cartão foi movido, mas não foi possível carregá-lo no quadro.");
  res.status(201).json(V.MoveInboxItemToBoardResponse.parse(createdTask));
});

router.post("/tasks/:id/organize", async (req, res): Promise<void> => {
  const c = context(res);
  requireRole(c, "participant");
  if (!c.participantId) throw new HttpError(403, "Esta conta não tem uma Entrada vinculada.");
  const { id: taskId } = V.OrganizeInboxDeliveryParams.parse(req.params);
  const data = V.OrganizeInboxDeliveryBody.parse(req.body);
  const before = await mustTask(c, taskId);
  const [delivery] = await db.select().from(taskDeliveries).where(and(
    eq(taskDeliveries.scope, c.scope),
    eq(taskDeliveries.taskId, taskId),
    eq(taskDeliveries.recipientId, c.participantId),
  ));
  if (!delivery) throw new HttpError(404, "Tarefa não encontrada na sua Entrada.");
  const placement = await resolveTaskPlacement(c, data.boardId, data.sectionId, null);
  if (placement.boardId !== data.boardId || placement.sectionId !== data.sectionId) {
    throw new HttpError(400, "Escolha uma sessão deste quadro.");
  }
  const collaboration = await getBoardCollaboration(c, placement.boardId);
  if (!collaboration.canContribute) throw new HttpError(403, "Você não tem permissão para editar esse quadro.");
  if (delivery.state === "organized" && before.boardId === placement.boardId && before.sectionId === placement.sectionId) {
    const sameTask = (await listTasksFor(c)).find((task) => task.id === taskId);
    if (!sameTask) throw new HttpError(404, "Tarefa não encontrada ou sem acesso.");
    res.json(V.OrganizeInboxDeliveryResponse.parse(sameTask));
    return;
  }
  if (delivery.state !== "inbox") throw new HttpError(409, "Esta tarefa já saiu da Entrada. Mova-a pelo quadro.");
  if (before.version !== data.version) throw new HttpError(409, "Esta tarefa mudou. Atualize a Entrada antes de movê-la.");
  const row = await db.transaction(async (tx) => {
    await tx.execute(sql`select id from lume_tasks where scope=${c.scope} and id=${taskId} for update`);
    const [current] = await tx.select().from(tasks).where(and(
      eq(tasks.scope, c.scope), eq(tasks.id, taskId), eq(tasks.archived, false),
    ));
    if (!current) throw new HttpError(404, "Tarefa não encontrada ou sem acesso.");
    if (current.version !== data.version) throw new HttpError(409, "Esta tarefa mudou. Atualize a Entrada antes de movê-la.");
    const [lastTask] = await tx.select({ position: sql<number>`coalesce(max(${tasks.position}), -1)::int` }).from(tasks)
      .where(and(eq(tasks.scope, c.scope), eq(tasks.sectionId, placement.sectionId), eq(tasks.archived, false)));
    const [updated] = await tx.update(tasks).set({
      boardId: placement.boardId,
      sectionId: placement.sectionId,
      status: placement.status,
      position: lastTask.position + 1,
      version: sql`${tasks.version} + 1`,
    }).where(and(eq(tasks.scope, c.scope), eq(tasks.id, taskId), eq(tasks.version, data.version))).returning();
    if (!updated) throw new HttpError(409, "Esta tarefa mudou. Atualize a Entrada antes de movê-la.");
    await tx.update(taskDeliveries).set({ state: "organized" }).where(and(
      eq(taskDeliveries.scope, c.scope),
      eq(taskDeliveries.taskId, taskId),
      eq(taskDeliveries.recipientId, c.participantId!),
      eq(taskDeliveries.state, "inbox"),
    ));
    await audit(tx, c, {
      title: "Tarefa organizada em um quadro",
      kind: "task",
      description: updated.title,
      participantId: updated.participantId,
      visibility: updated.visibility,
    });
    return updated;
  });
  const updated = (await listTasksFor(c)).find((task) => task.id === row.id);
  if (!updated) throw new HttpError(404, "Tarefa não encontrada ou sem acesso.");
  res.json(V.OrganizeInboxDeliveryResponse.parse(updated));
});

export default router;
