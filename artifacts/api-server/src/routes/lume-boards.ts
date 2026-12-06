import { Router } from "express";
import { and, asc, count, eq, inArray, sql } from "drizzle-orm";
import {
  db,
  lumeBoardRooms as rooms,
  lumeBoards as boards,
  lumeBoardSections as sections,
  lumeTasks as tasks,
  lumeSettings,
} from "@workspace/db";
import * as V from "@workspace/api-zod";
import { context, HttpError, requireRole, type Context } from "../lib/lume-context";
import { id, type Tx } from "../lib/lume-data";
import { ensureDefaultBoardLabels } from "../lib/lume-board-data";
import { canManageRoom, canViewBoard, canViewRoom } from "../lib/lume-board-access";

const router = Router();
const managers = ["admin", "operational"] as const;

async function visibleRoom(c: Context, roomId: string, query: typeof db | Tx = db) {
  const [room] = await query.select().from(rooms).where(and(eq(rooms.scope, c.scope), eq(rooms.id, roomId)));
  if (!room || !canViewRoom(c, room)) throw new HttpError(404, "Sala não encontrada ou sem acesso.");
  return room;
}

async function managedRoom(c: Context, roomId: string, query: typeof db | Tx = db) {
  const room = await visibleRoom(c, roomId, query);
  if (!canManageRoom(c, room)) throw new HttpError(403, "Você não pode alterar esta sala.");
  return room;
}

async function boardWithRoom(c: Context, boardId: string, query: typeof db | Tx = db) {
  const [board] = await query.select().from(boards).where(and(eq(boards.scope, c.scope), eq(boards.id, boardId)));
  if (!board) throw new HttpError(404, "Quadro não encontrado ou sem acesso.");
  const [room] = await query.select().from(rooms).where(and(eq(rooms.scope, c.scope), eq(rooms.id, board.roomId)));
  if (!room || !canViewBoard(c, room, board.id)) throw new HttpError(404, "Quadro não encontrado ou sem acesso.");
  return { board, room };
}

async function managedBoard(c: Context, boardId: string, query: typeof db | Tx = db) {
  const found = await boardWithRoom(c, boardId, query);
  if (!canManageRoom(c, found.room)) throw new HttpError(403, "Você não pode alterar este quadro.");
  return found;
}

async function boardDto(query: typeof db | Tx, scope: string, boardId: string) {
  const [board] = await query.select().from(boards).where(and(eq(boards.scope, scope), eq(boards.id, boardId)));
  if (!board) throw new HttpError(404, "Quadro não encontrado.");
  const boardSections = await query.select().from(sections)
    .where(and(eq(sections.scope, scope), eq(sections.boardId, boardId)))
    .orderBy(asc(sections.position), asc(sections.createdAt));
  return {
    id: board.id,
    roomId: board.roomId,
    name: board.name,
    fireColor: board.fireColor,
    customFields: board.customFields ?? [],
    position: board.position,
    isDefault: board.isDefault,
    version: board.version,
    sections: boardSections.map(({ id, boardId, name, color, status, position, isDefault, version }) => ({ id, boardId, name, color, status, position, isDefault, version })),
  };
}

export async function resolveTaskPlacement(
  c: Context,
  boardId: string | null | undefined,
  sectionId: string | null | undefined,
  status: string | null,
  query: typeof db | Tx = db,
  allowHiddenBoard = false,
) {
  let targetBoardId = boardId ?? null;
  if (!targetBoardId) {
    const [defaultBoard] = await query.select().from(boards)
      .where(and(eq(boards.scope, c.scope), eq(boards.isDefault, true)))
      .orderBy(asc(boards.position));
    if (!defaultBoard) throw new HttpError(503, "O quadro inicial ainda não está disponível.");
    targetBoardId = defaultBoard.id;
  }
  const [board] = await query.select().from(boards).where(and(eq(boards.scope, c.scope), eq(boards.id, targetBoardId)));
  if (!board) throw new HttpError(404, "Quadro não encontrado ou sem acesso.");
  if (!allowHiddenBoard) {
    const [room] = await query.select().from(rooms).where(and(eq(rooms.scope, c.scope), eq(rooms.id, board.roomId)));
    if (!room || !canViewBoard(c, room, board.id)) throw new HttpError(404, "Quadro não encontrado ou sem acesso.");
  }
  if (sectionId) {
    const [targetSection] = await query.select().from(sections)
      .where(and(eq(sections.scope, c.scope), eq(sections.id, sectionId), eq(sections.boardId, board.id)));
    if (!targetSection) throw new HttpError(400, "A sessão selecionada não pertence a este quadro.");
    if (status && status !== targetSection.status) throw new HttpError(400, "A sessão selecionada usa outra etapa da tarefa.");
    return { boardId: board.id, sectionId: targetSection.id, status: targetSection.status };
  }
  if (status) {
    const [targetSection] = await query.select().from(sections)
      .where(and(
        eq(sections.scope, c.scope),
        eq(sections.boardId, board.id),
        eq(sections.status, status),
        eq(sections.isDefault, true),
      ))
      .orderBy(asc(sections.position));
    if (targetSection) return { boardId: board.id, sectionId: targetSection.id, status: targetSection.status };
  }
  const [fallback] = await query.select().from(sections)
    .where(and(eq(sections.scope, c.scope), eq(sections.boardId, board.id)))
    .orderBy(asc(sections.position));
  if (!fallback) throw new HttpError(409, "Este quadro ainda não tem sessões.");
  return { boardId: board.id, sectionId: fallback.id, status: fallback.status };
}

router.get("/board-rooms", async (_req, res) => {
  const c = context(res);
  const allRooms = await db.select().from(rooms).where(eq(rooms.scope, c.scope)).orderBy(asc(rooms.position), asc(rooms.createdAt));
  const allRoomIds = allRooms.map((room) => room.id);
  const allBoards = allRoomIds.length
    ? await db.select().from(boards).where(and(eq(boards.scope, c.scope), inArray(boards.roomId, allRoomIds))).orderBy(asc(boards.position), asc(boards.createdAt))
    : [];
  const accessibleBoards = allBoards.filter((board) => {
    const room = allRooms.find((candidate) => candidate.id === board.roomId);
    return Boolean(room && canViewBoard(c, room, board.id));
  });
  const visible = allRooms.filter((room) => canViewRoom(c, room) || accessibleBoards.some((board) => board.roomId === room.id));
  const boardIds = accessibleBoards.map((board) => board.id);
  const allSections = boardIds.length
    ? await db.select().from(sections).where(and(eq(sections.scope, c.scope), inArray(sections.boardId, boardIds))).orderBy(asc(sections.position), asc(sections.createdAt))
    : [];
  const workspace = {
    roomCount: visible.length,
    rooms: visible.map((room) => ({
      id: room.id,
      name: room.name,
      visibility: room.visibility,
      position: room.position,
      isDefault: room.isDefault,
      version: room.version,
      canManage: canManageRoom(c, room),
      boards: accessibleBoards.filter((board) => board.roomId === room.id).map((board) => ({
        id: board.id,
        roomId: board.roomId,
        name: board.name,
        fireColor: board.fireColor,
        customFields: board.customFields ?? [],
        position: board.position,
        isDefault: board.isDefault,
        version: board.version,
        sections: allSections.filter((section) => section.boardId === board.id).map(({ id, boardId, name, color, status, position, isDefault, version }) => ({ id, boardId, name, color, status, position, isDefault, version })),
      })),
    })),
  };
  res.json(V.ListBoardRoomsResponse.parse(workspace));
});

router.post("/board-rooms", async (req, res) => {
  const c = context(res);
  requireRole(c, "admin", "mentor", "professional", "operational", "participant");
  const data = V.CreateBoardRoomBody.parse(req.body);
  if (data.visibility === "team") requireRole(c, ...managers);
  const room = await db.transaction(async (tx) => {
    await tx.execute(sql`select scope from lume_settings where scope=${c.scope} for update`);
    const [{ total }] = await tx.select({ total: count() }).from(rooms).where(eq(rooms.scope, c.scope));
    if (total >= 4) throw new HttpError(409, "O limite de 4 salas deste espaço foi atingido.");
    const [created] = await tx.insert(rooms).values({
      id: id(),
      scope: c.scope,
      ownerId: c.userId,
      name: data.name.trim(),
      visibility: data.visibility,
      position: data.position ?? total,
    }).returning();
    return created!;
  });
  res.status(201).json(V.CreateBoardRoomResponse.parse({
    id: room.id, name: room.name, visibility: room.visibility, position: room.position,
    isDefault: room.isDefault, version: room.version, canManage: canManageRoom(c, room), boards: [],
  }));
});

router.patch("/board-rooms/:id", async (req, res) => {
  const c = context(res);
  const { id: roomId } = V.UpdateBoardRoomParams.parse(req.params);
  const { version, ...data } = V.UpdateBoardRoomBody.parse(req.body);
  const before = await managedRoom(c, roomId);
  if (data.visibility === "team") requireRole(c, ...managers);
  if (before.isDefault && data.visibility && data.visibility !== "team") throw new HttpError(400, "A sala Geral permanece visível conforme as permissões do LUME.");
  if (Object.keys(data).length === 0) throw new HttpError(400, "Informe o que deseja alterar.");
  await db.transaction(async (tx) => {
    await tx.execute(sql`select id from lume_board_rooms where scope=${c.scope} and id=${roomId} for update`);
    const [updated] = await tx.update(rooms).set({ ...data, ...(data.name ? { name: data.name.trim() } : {}), version: sql`${rooms.version} + 1` })
      .where(and(eq(rooms.scope, c.scope), eq(rooms.id, roomId), eq(rooms.version, version))).returning();
    if (!updated) throw new HttpError(409, "Esta sala mudou. Recarregue antes de salvar.");
  });
  const updated = await visibleRoom(c, roomId);
  const list = await db.select().from(boards).where(and(eq(boards.scope, c.scope), eq(boards.roomId, roomId))).orderBy(asc(boards.position));
  res.json(V.UpdateBoardRoomResponse.parse({
    id: updated.id, name: updated.name, visibility: updated.visibility, position: updated.position,
    isDefault: updated.isDefault, version: updated.version, canManage: canManageRoom(c, updated), boards: await Promise.all(list.map((board) => boardDto(db, c.scope, board.id))),
  }));
});

router.post("/board-rooms/:roomId/boards", async (req, res) => {
  const c = context(res);
  const { roomId } = V.CreateBoardParams.parse(req.params);
  const data = V.CreateBoardBody.parse(req.body);
  await managedRoom(c, roomId);
  const boardId = await db.transaction(async (tx) => {
    await tx.execute(sql`select id from lume_board_rooms where scope=${c.scope} and id=${roomId} for update`);
    const [room] = await tx.select().from(rooms).where(and(eq(rooms.scope, c.scope), eq(rooms.id, roomId)));
    if (!room || !canManageRoom(c, room)) throw new HttpError(404, "Sala não encontrada ou sem acesso.");
    const [{ total }] = await tx.select({ total: count() }).from(boards).where(and(eq(boards.scope, c.scope), eq(boards.roomId, roomId)));
    if (total >= 10) throw new HttpError(409, "Cada sala pode ter até 10 quadros.");
    const newId = id();
    await tx.insert(boards).values({
      id: newId, scope: c.scope, roomId, name: data.name.trim(), fireColor: data.fireColor.toUpperCase(),
      customFields: data.customFields ?? [],
      position: data.position ?? total,
    });
    await ensureDefaultBoardLabels(tx, c.scope, newId);
    return newId;
  });
  res.status(201).json(V.CreateBoardResponse.parse(await boardDto(db, c.scope, boardId)));
});

router.patch("/boards/:id", async (req, res) => {
  const c = context(res);
  const { id: boardId } = V.UpdateBoardParams.parse(req.params);
  const { version, ...data } = V.UpdateBoardBody.parse(req.body);
  if (data.customFields) {
    const ids = data.customFields.map((field) => field.id);
    const names = data.customFields.map((field) => field.name.trim().toLocaleLowerCase("pt-BR"));
    if (new Set(ids).size !== ids.length || new Set(names).size !== names.length || names.some((name) => !name)) {
      throw new HttpError(400, "Os campos personalizados precisam ter identificadores e nomes únicos.");
    }
  }
  const before = await managedBoard(c, boardId);
  if (data.roomId) await managedRoom(c, data.roomId);
  if (Object.keys(data).length === 0) throw new HttpError(400, "Informe o que deseja alterar.");
  await db.transaction(async (tx) => {
    const lockRooms = [...new Set([before.board.roomId, data.roomId ?? before.board.roomId])].sort();
    for (const roomId of lockRooms) await tx.execute(sql`select id from lume_board_rooms where scope=${c.scope} and id=${roomId} for update`);
    const [current] = await tx.select().from(boards).where(and(eq(boards.scope, c.scope), eq(boards.id, boardId)));
    if (!current || current.version !== version) throw new HttpError(409, "Este quadro mudou. Recarregue antes de salvar.");
    let destinationPosition = data.position;
    if (data.roomId && data.roomId !== current.roomId) {
      const [destination] = await tx.select().from(rooms).where(and(eq(rooms.scope, c.scope), eq(rooms.id, data.roomId)));
      if (!destination || !canManageRoom(c, destination)) throw new HttpError(404, "Sala não encontrada ou sem acesso.");
      const [{ total }] = await tx.select({ total: count() }).from(boards)
        .where(and(eq(boards.scope, c.scope), eq(boards.roomId, data.roomId)));
      if (total >= 10) throw new HttpError(409, "A sala de destino já tem 10 quadros.");
      destinationPosition ??= total;
    }
    const removedFieldIds = data.customFields
      ? (current.customFields ?? [])
        .filter((field) => !data.customFields!.some((nextField) => nextField.id === field.id))
        .map((field) => field.id)
      : [];
    if (removedFieldIds.length) {
      const customFieldValues = removedFieldIds.reduce(
        (values, fieldId) => sql`(${values} - ${fieldId})`,
        sql`${tasks.customFieldValues}`,
      );
      const hasRemovedField = sql.join(
        removedFieldIds.map((fieldId) => sql`${tasks.customFieldValues} ? ${fieldId}`),
        sql` OR `,
      );
      await tx.update(tasks).set({
        customFieldValues,
        version: sql`${tasks.version} + 1`,
      }).where(and(
        eq(tasks.scope, c.scope),
        eq(tasks.boardId, boardId),
        sql`(${hasRemovedField})`,
      ));
    }
    const [updated] = await tx.update(boards).set({
      ...data,
      ...(destinationPosition !== undefined ? { position: destinationPosition } : {}),
      ...(data.name ? { name: data.name.trim() } : {}),
      ...(data.fireColor ? { fireColor: data.fireColor.toUpperCase() } : {}),
      version: sql`${boards.version} + 1`,
    }).where(and(eq(boards.scope, c.scope), eq(boards.id, boardId), eq(boards.version, version))).returning();
    if (!updated) throw new HttpError(409, "Este quadro mudou. Recarregue antes de salvar.");
  });
  res.json(V.UpdateBoardResponse.parse(await boardDto(db, c.scope, boardId)));
});

router.post("/boards/:boardId/sections", async (req, res) => {
  const c = context(res);
  const { boardId } = V.CreateBoardSectionParams.parse(req.params);
  const data = V.CreateBoardSectionBody.parse(req.body);
  await managedBoard(c, boardId);
  const section = await db.transaction(async (tx) => {
    await tx.execute(sql`select id from lume_boards where scope=${c.scope} and id=${boardId} for update`);
    const [{ total }] = await tx.select({ total: count() }).from(sections).where(and(eq(sections.scope, c.scope), eq(sections.boardId, boardId)));
    if (total >= 10) throw new HttpError(409, "Cada quadro pode ter até 10 sessões.");
    const [created] = await tx.insert(sections).values({
      id: id(), scope: c.scope, boardId, name: data.name.trim(), color: (data.color ?? "#E8641E").toUpperCase(), status: data.status, position: data.position ?? total,
    }).returning();
    return created!;
  });
  res.status(201).json(V.CreateBoardSectionResponse.parse({
    id: section.id, boardId: section.boardId, name: section.name, color: section.color, status: section.status,
    position: section.position, isDefault: section.isDefault, version: section.version,
  }));
});

router.patch("/board-sections/:id", async (req, res) => {
  const c = context(res);
  const { id: sectionId } = V.UpdateBoardSectionParams.parse(req.params);
  const { version, ...data } = V.UpdateBoardSectionBody.parse(req.body);
  const [before] = await db.select().from(sections).where(and(eq(sections.scope, c.scope), eq(sections.id, sectionId)));
  if (!before) throw new HttpError(404, "Sessão não encontrada ou sem acesso.");
  await managedBoard(c, before.boardId);
  if (Object.keys(data).length === 0) throw new HttpError(400, "Informe o que deseja alterar.");
  await db.transaction(async (tx) => {
    await tx.execute(sql`select id from lume_boards where scope=${c.scope} and id=${before.boardId} for update`);
    const [updated] = await tx.update(sections).set({
      ...data,
      ...(data.name ? { name: data.name.trim() } : {}),
      ...(data.color ? { color: data.color.toUpperCase() } : {}),
      version: sql`${sections.version} + 1`,
    }).where(and(eq(sections.scope, c.scope), eq(sections.id, sectionId), eq(sections.version, version))).returning();
    if (!updated) throw new HttpError(409, "Esta sessão mudou. Recarregue antes de salvar.");
  });
  const [updated] = await db.select().from(sections).where(and(eq(sections.scope, c.scope), eq(sections.id, sectionId)));
  res.json(V.UpdateBoardSectionResponse.parse({
    id: updated!.id, boardId: updated!.boardId, name: updated!.name, color: updated!.color, status: updated!.status,
    position: updated!.position, isDefault: updated!.isDefault, version: updated!.version,
  }));
});

export default router;
