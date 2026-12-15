import { Router } from "express";
import { and, asc, count, eq, inArray, isNull, or, sql } from "drizzle-orm";
import {
  db,
  lumeBoardRooms as rooms,
  lumeBoards as boards,
  lumeBoardSections as sections,
  lumeBoardLabels as labels,
  lumeTasks as tasks,
  lumeTaskComments as comments,
  lumeTaskChecklistItems as checklistItems,
  lumeTaskAttachments as attachments,
  lumeAccessCodeResources as accessCodeResources,
  lumeAccessCodes as accessCodes,
  lumeSettings,
} from "@workspace/db";
import * as V from "@workspace/api-zod";
import { context, HttpError, requireRole, type Context } from "../lib/lume-context";
import { id, type Tx } from "../lib/lume-data";
import { ensureDefaultBoardLabels } from "../lib/lume-board-data";
import { canManageRoom, canViewBoard, canViewRoom } from "../lib/lume-board-access";
import { ObjectNotFoundError, ObjectStorageService } from "../lib/objectStorage";

const router = Router();
const managers = ["admin", "operational"] as const;
const storage = new ObjectStorageService();
type StructureKind = "room" | "board" | "section";
type StructureTarget = {
  kind: StructureKind;
  id: string;
  name: string;
  version: number;
  isDefault: boolean;
  roomId: string;
  boardId: string | null;
};
type StructureCounts = {
  boards: number;
  sections: number;
  tasks: number;
  comments: number;
  checklistItems: number;
  attachments: number;
};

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

async function structureTarget(c: Context, kind: StructureKind, targetId: string, query: typeof db | Tx = db): Promise<StructureTarget> {
  if (kind === "room") {
    const room = await managedRoom(c, targetId, query);
    return { kind, id: room.id, name: room.name, version: room.version, isDefault: room.isDefault, roomId: room.id, boardId: null };
  }
  if (kind === "board") {
    const { board, room } = await managedBoard(c, targetId, query);
    return { kind, id: board.id, name: board.name, version: board.version, isDefault: board.isDefault, roomId: room.id, boardId: board.id };
  }
  const [section] = await query.select().from(sections).where(and(eq(sections.scope, c.scope), eq(sections.id, targetId)));
  if (!section) throw new HttpError(404, "Sessão não encontrada ou sem acesso.");
  const { board, room } = await managedBoard(c, section.boardId, query);
  return { kind, id: section.id, name: section.name, version: section.version, isDefault: section.isDefault, roomId: room.id, boardId: board.id };
}

function ensureStructureCanBeDeleted(target: StructureTarget) {
  if (target.isDefault) throw new HttpError(409, "A estrutura padrão do LUME não pode ser excluída.");
}

async function structureDescendants(
  query: typeof db | Tx,
  scope: string,
  target: StructureTarget,
  lockRows = false,
) {
  const roomBoardQuery = query.select({ id: boards.id }).from(boards)
    .where(and(eq(boards.scope, scope), eq(boards.roomId, target.roomId)))
    .orderBy(asc(boards.id));
  const boardRows = target.kind === "room"
    ? (lockRows ? await roomBoardQuery.for("update") : await roomBoardQuery)
    : target.kind === "board" ? [{ id: target.id }] : [];
  const boardIds = boardRows.map((row) => row.id);

  const sectionQuery = target.kind === "section"
    ? query.select({ id: sections.id }).from(sections).where(and(eq(sections.scope, scope), eq(sections.id, target.id)))
    : boardIds.length
      ? query.select({ id: sections.id }).from(sections).where(and(eq(sections.scope, scope), inArray(sections.boardId, boardIds))).orderBy(asc(sections.id))
      : null;
  const sectionRows = sectionQuery
    ? (lockRows ? await sectionQuery.for("update") : await sectionQuery)
    : [];
  const sectionIds = sectionRows.map((row) => row.id);

  const boardTaskFilter = boardIds.length ? inArray(tasks.boardId, boardIds) : sql`false`;
  const sectionTaskFilter = sectionIds.length ? inArray(tasks.sectionId, sectionIds) : sql`false`;
  const taskQuery = query.select({ id: tasks.id }).from(tasks)
    .where(and(eq(tasks.scope, scope), or(boardTaskFilter, sectionTaskFilter)))
    .orderBy(asc(tasks.id));
  const taskRows = lockRows ? await taskQuery.for("update") : await taskQuery;
  const taskIds = taskRows.map((row) => row.id);

  let commentTotal = 0;
  let checklistTotal = 0;
  let attachmentRows: { objectPath: string }[] = [];
  if (taskIds.length) {
    const commentFilter = and(eq(comments.scope, scope), inArray(comments.taskId, taskIds));
    const checklistFilter = and(eq(checklistItems.scope, scope), inArray(checklistItems.taskId, taskIds));
    const attachmentFilter = and(eq(attachments.scope, scope), inArray(attachments.taskId, taskIds));
    if (lockRows) {
      const [commentRows, checklistRows, lockedAttachments] = await Promise.all([
        query.select({ id: comments.id }).from(comments).where(commentFilter).for("update"),
        query.select({ id: checklistItems.id }).from(checklistItems).where(checklistFilter).for("update"),
        query.select({ objectPath: attachments.objectPath }).from(attachments).where(attachmentFilter).for("update"),
      ]);
      commentTotal = commentRows.length;
      checklistTotal = checklistRows.length;
      attachmentRows = lockedAttachments;
    } else {
      const [commentCount, checklistCount, paths] = await Promise.all([
        query.select({ total: count() }).from(comments).where(commentFilter),
        query.select({ total: count() }).from(checklistItems).where(checklistFilter),
        query.select({ objectPath: attachments.objectPath }).from(attachments).where(attachmentFilter),
      ]);
      commentTotal = Number(commentCount[0]?.total ?? 0);
      checklistTotal = Number(checklistCount[0]?.total ?? 0);
      attachmentRows = paths;
    }
  }

  const counts: StructureCounts = {
    boards: target.kind === "room" ? boardIds.length : 0,
    sections: target.kind === "section" ? 0 : sectionIds.length,
    tasks: taskIds.length,
    comments: commentTotal,
    checklistItems: checklistTotal,
    attachments: attachmentRows.length,
  };
  return { boardIds, sectionIds, taskIds, attachmentPaths: attachmentRows.map((row) => row.objectPath), counts };
}

function sameStructureCounts(left: StructureCounts, right: StructureCounts) {
  return (Object.keys(left) as (keyof StructureCounts)[]).every((key) => left[key] === right[key]);
}

async function deleteAttachmentObjects(paths: string[]) {
  await Promise.all([...new Set(paths)].map(async (path) => {
    try {
      const file = await storage.getObjectEntityFile(path);
      await file.delete({ ignoreNotFound: true });
    } catch (error) {
      if (!(error instanceof ObjectNotFoundError)) throw error;
    }
  }));
}

async function lockStructureHierarchy(tx: Tx, scope: string, target: StructureTarget) {
  const [room] = await tx.select().from(rooms)
    .where(and(eq(rooms.scope, scope), eq(rooms.id, target.roomId)))
    .for("update");
  if (!room) throw new HttpError(404, "Sala não encontrada ou sem acesso.");
  if (target.kind === "room") return;
  const boardId = target.boardId;
  if (!boardId) throw new HttpError(409, "O quadro desta estrutura mudou. Recarregue e tente novamente.");
  const [board] = await tx.select().from(boards)
    .where(and(eq(boards.scope, scope), eq(boards.id, boardId)))
    .for("update");
  if (!board || board.roomId !== room.id) throw new HttpError(409, "O quadro desta estrutura mudou. Recarregue e tente novamente.");
  if (target.kind === "section") {
    const [section] = await tx.select().from(sections)
      .where(and(eq(sections.scope, scope), eq(sections.id, target.id), eq(sections.boardId, board.id)))
      .for("update");
    if (!section) throw new HttpError(409, "Esta sessão mudou. Recarregue e tente novamente.");
  }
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
    iconKey: board.iconKey,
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
  if (!fallback) return { boardId: board.id, sectionId: null, status: status ?? "later" };
  return { boardId: board.id, sectionId: fallback.id, status: fallback.status };
}

router.get("/board-structure/:kind/:id/delete-preview", async (req, res): Promise<void> => {
  const c = context(res);
  const { kind, id: targetId } = V.GetBoardStructureDeletePreviewParams.parse(req.params);
  const target = await structureTarget(c, kind, targetId);
  ensureStructureCanBeDeleted(target);
  const descendants = await structureDescendants(db, c.scope, target);
  res.json(V.GetBoardStructureDeletePreviewResponse.parse({
    kind: target.kind,
    id: target.id,
    name: target.name,
    version: target.version,
    isDefault: target.isDefault,
    counts: descendants.counts,
  }));
});

router.delete("/board-structure/:kind/:id", async (req, res): Promise<void> => {
  const c = context(res);
  const { kind, id: targetId } = V.DeleteBoardStructureParams.parse(req.params);
  const { version, expectedCounts } = V.DeleteBoardStructureBody.parse(req.body);
  const before = await structureTarget(c, kind, targetId);
  ensureStructureCanBeDeleted(before);

  await db.transaction(async (tx) => {
    await lockStructureHierarchy(tx, c.scope, before);
    const current = await structureTarget(c, kind, targetId, tx);
    ensureStructureCanBeDeleted(current);
    if (current.roomId !== before.roomId || current.boardId !== before.boardId) {
      throw new HttpError(409, "A estrutura mudou de lugar. Atualize a prévia antes de excluir.");
    }
    if (current.version !== version) throw new HttpError(409, "A estrutura mudou. Atualize a prévia antes de excluir.");

    const descendants = await structureDescendants(tx, c.scope, current, true);
    if (!sameStructureCounts(descendants.counts, expectedCounts)) {
      throw new HttpError(409, "O conteúdo mudou desde a prévia. Confira novamente antes de excluir.");
    }
    const accessResourceFilter = current.kind === "room"
      ? (descendants.boardIds.length
        ? or(eq(accessCodeResources.roomId, current.id), inArray(accessCodeResources.boardId, descendants.boardIds))
        : eq(accessCodeResources.roomId, current.id))
      : current.kind === "board"
        ? eq(accessCodeResources.boardId, current.id)
        : null;
    const affectedCodeRows = accessResourceFilter
      ? await tx.select({ id: accessCodeResources.accessCodeId }).from(accessCodeResources)
        .where(and(eq(accessCodeResources.scope, c.scope), accessResourceFilter))
      : [];

    await deleteAttachmentObjects(descendants.attachmentPaths);
    if (descendants.taskIds.length) {
      await tx.delete(tasks).where(and(
        eq(tasks.scope, c.scope),
        inArray(tasks.id, descendants.taskIds),
      ));
    }
    if (current.kind === "section") {
      const [deleted] = await tx.delete(sections).where(and(
        eq(sections.scope, c.scope),
        eq(sections.id, current.id),
        eq(sections.boardId, current.boardId!),
        eq(sections.version, version),
      )).returning({ id: sections.id });
      if (!deleted) throw new HttpError(409, "Esta sessão mudou. Atualize a prévia antes de excluir.");
    } else if (current.kind === "board") {
      await tx.delete(sections).where(and(eq(sections.scope, c.scope), eq(sections.boardId, current.id)));
      const [deleted] = await tx.delete(boards).where(and(
        eq(boards.scope, c.scope),
        eq(boards.id, current.id),
        eq(boards.roomId, current.roomId),
        eq(boards.version, version),
      )).returning({ id: boards.id });
      if (!deleted) throw new HttpError(409, "Este quadro mudou. Atualize a prévia antes de excluir.");
    } else {
      if (descendants.boardIds.length) {
        await tx.delete(sections).where(and(
          eq(sections.scope, c.scope),
          inArray(sections.boardId, descendants.boardIds),
        ));
        await tx.delete(boards).where(and(
          eq(boards.scope, c.scope),
          eq(boards.roomId, current.id),
        ));
      }
      const [deleted] = await tx.delete(rooms).where(and(
        eq(rooms.scope, c.scope),
        eq(rooms.id, current.id),
        eq(rooms.version, version),
      )).returning({ id: rooms.id });
      if (!deleted) throw new HttpError(409, "Esta sala mudou. Atualize a prévia antes de excluir.");
    }
    const affectedCodeIds = [...new Set(affectedCodeRows.map((row) => row.id))];
    if (affectedCodeIds.length) {
      const remainingResourceRows = await tx.select({ id: accessCodeResources.accessCodeId }).from(accessCodeResources)
        .where(and(eq(accessCodeResources.scope, c.scope), inArray(accessCodeResources.accessCodeId, affectedCodeIds)));
      const remainingCodeIds = new Set(remainingResourceRows.map((row) => row.id));
      const codesWithoutResources = affectedCodeIds.filter((codeId) => !remainingCodeIds.has(codeId));
      if (codesWithoutResources.length) {
        await tx.update(accessCodes).set({ revokedAt: new Date() }).where(and(
          eq(accessCodes.scope, c.scope),
          inArray(accessCodes.id, codesWithoutResources),
          isNull(accessCodes.redeemedAt),
          isNull(accessCodes.revokedAt),
        ));
      }
    }
  });
  res.sendStatus(204);
});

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
  const boardIds = accessibleBoards.map((board) => board.id);
  let allSections: Array<typeof sections.$inferSelect> = [];
  let populatedBoardRows: Array<{ boardId: string | null }> = [];
  let allLabels: Array<Pick<typeof labels.$inferSelect, "boardId" | "name" | "color" | "createdBy" | "version">> = [];
  if (boardIds.length) {
    [allSections, populatedBoardRows, allLabels] = await Promise.all([
      db.select().from(sections).where(and(eq(sections.scope, c.scope), inArray(sections.boardId, boardIds))).orderBy(asc(sections.position), asc(sections.createdAt)),
      db.selectDistinct({ boardId: tasks.boardId }).from(tasks)
        .where(and(eq(tasks.scope, c.scope), inArray(tasks.boardId, boardIds))),
      db.select({ boardId: labels.boardId, name: labels.name, color: labels.color, createdBy: labels.createdBy, version: labels.version }).from(labels)
        .where(and(eq(labels.scope, c.scope), inArray(labels.boardId, boardIds))),
    ]);
  }
  const populatedBoardIds = new Set(populatedBoardRows
    .map(({ boardId }) => boardId)
    .filter((boardId): boardId is string => Boolean(boardId)));
  const defaultLabels = [
    ["Urgente", "#D1495B"], ["Importante", "#F2C14E"], ["Não importante", "#6B7280"],
  ] as const;
  const defaultStages = [
    ["Depois", "later"], ["Esta semana", "week"], ["Em andamento", "progress"], ["Feito", "done"], ["Não feito", "not_done"],
  ] as const;
  const untouchedDefaultBoardIds = new Set(accessibleBoards.filter((board) => {
    const room = allRooms.find((candidate) => candidate.id === board.roomId);
    if (c.role !== "participant" || !room || !room.isDefault || room.name !== "Geral" || room.version !== 1 ||
      !board.isDefault || board.name !== "Quadro atual" || board.version !== 1 || board.position !== 0 ||
      board.fireColor !== "#E8641E" || board.iconKey !== "flame" || (board.customFields?.length ?? 0) > 0 ||
      populatedBoardIds.has(board.id)) return false;
    const boardSections = allSections.filter((section) => section.boardId === board.id);
    const boardLabels = allLabels.filter((label) => label.boardId === board.id);
    return room.visibility === "team" && room.position === 0 &&
      boardSections.length === defaultStages.length && boardSections.every((section, index) =>
      section.isDefault && section.version === 1 && section.position === index &&
      section.name === defaultStages[index]?.[0] && section.status === defaultStages[index]?.[1],
    ) &&
      boardLabels.length === defaultLabels.length && boardLabels.every((label, index) =>
        label.createdBy === "system" && label.version === 1 && label.name === defaultLabels[index]?.[0] && label.color === defaultLabels[index]?.[1],
      );
  }).map((board) => board.id));
  const visibleBoards = accessibleBoards.filter((board) => !untouchedDefaultBoardIds.has(board.id));
  const hiddenDefaultRoomIds = new Set(allRooms.filter((room) => {
    if (c.role !== "participant" || !room.isDefault || room.name !== "Geral" || room.version !== 1) return false;
    const roomBoards = accessibleBoards.filter((board) => board.roomId === room.id);
    return roomBoards.length > 0 && roomBoards.every((board) => untouchedDefaultBoardIds.has(board.id));
  }).map((room) => room.id));
  const visible = allRooms.filter((room) =>
    !hiddenDefaultRoomIds.has(room.id) && (canViewRoom(c, room) || visibleBoards.some((board) => board.roomId === room.id)),
  );
  const workspace = {
    roomCount: visible.filter((room) => !room.isPersonal).length,
    rooms: visible.map((room) => ({
      id: room.id,
      name: room.name,
      visibility: room.visibility,
      position: room.position,
      isDefault: room.isDefault,
      version: room.version,
      canManage: canManageRoom(c, room),
      boards: visibleBoards.filter((board) => board.roomId === room.id).map((board) => ({
        id: board.id,
        roomId: board.roomId,
        name: board.name,
        fireColor: board.fireColor,
        iconKey: board.iconKey,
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
    const [{ total }] = await tx.select({ total: count() }).from(rooms)
      .where(and(eq(rooms.scope, c.scope), eq(rooms.isPersonal, false)));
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
      iconKey: data.iconKey ?? "flame",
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
