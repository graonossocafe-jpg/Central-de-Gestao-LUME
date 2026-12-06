import { Router } from "express";
import { and, desc, eq, sql } from "drizzle-orm";
import { db, lumeInboxItems as inboxItems, lumeTasks as tasks } from "@workspace/db";
import * as V from "@workspace/api-zod";
import { context, HttpError, requireRole } from "../lib/lume-context";
import { audit, id, listTasksFor, type Tx } from "../lib/lume-data";
import { getBoardCollaboration } from "../lib/lume-collaboration-access";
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
      .where(and(eq(tasks.scope, c.scope), eq(tasks.sectionId, placement.sectionId), eq(tasks.archived, false)));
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

export default router;
