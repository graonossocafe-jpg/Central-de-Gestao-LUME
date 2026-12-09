import { and, asc, eq, isNull, or, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { lumeBoardRooms, lumeBoards, lumeBoardSections, lumeBoardLabels, lumeTasks } from "@workspace/db";
import type { Tx } from "./lume-data";

export const BOARD_STATUSES = [
  { key: "later", name: "Depois" },
  { key: "week", name: "Esta semana" },
  { key: "progress", name: "Em andamento" },
  { key: "done", name: "Feito" },
  { key: "not_done", name: "Não feito" },
] as const;

export const DEFAULT_BOARD_LABELS = [
  { name: "Urgente", color: "#D1495B" },
  { name: "Importante", color: "#F2C14E" },
  { name: "Não importante", color: "#6B7280" },
] as const;

export async function ensureDefaultBoardLabels(tx: Tx, scope: string, boardId: string) {
  const existing = await tx.select({ name: lumeBoardLabels.name }).from(lumeBoardLabels)
    .where(and(eq(lumeBoardLabels.scope, scope), eq(lumeBoardLabels.boardId, boardId)));
  const existingNames = new Set(existing.map((label) => label.name));
  const missing = DEFAULT_BOARD_LABELS.filter((label) => !existingNames.has(label.name));
  if (missing.length) {
    await tx.insert(lumeBoardLabels).values(missing.map((label) => ({
      id: randomUUID(),
      scope,
      boardId,
      name: label.name,
      color: label.color,
      createdBy: "system",
    }))).onConflictDoNothing();
  }
}

export async function ensureDefaultBoard(tx: Tx, scope: string) {
  let [room] = await tx.select().from(lumeBoardRooms).where(and(eq(lumeBoardRooms.scope, scope), eq(lumeBoardRooms.isDefault, true)));
  if (!room) {
    const [created] = await tx.insert(lumeBoardRooms).values({
      id: randomUUID(),
      scope,
      ownerId: "system",
      name: "Geral",
      visibility: "team",
      position: 0,
      isDefault: true,
    }).onConflictDoNothing().returning();
    room = created ?? (await tx.select().from(lumeBoardRooms).where(and(eq(lumeBoardRooms.scope, scope), eq(lumeBoardRooms.isDefault, true))))[0];
  }
  if (!room) throw new Error("Não foi possível preparar a sala inicial de quadros.");

  let [board] = await tx.select().from(lumeBoards).where(and(eq(lumeBoards.scope, scope), eq(lumeBoards.roomId, room.id), eq(lumeBoards.isDefault, true)));
  if (!board) {
    const [created] = await tx.insert(lumeBoards).values({
      id: randomUUID(),
      scope,
      roomId: room.id,
      name: "Quadro atual",
      fireColor: "#E8641E",
      position: 0,
      isDefault: true,
    }).onConflictDoNothing().returning();
    board = created ?? (await tx.select().from(lumeBoards).where(and(eq(lumeBoards.scope, scope), eq(lumeBoards.roomId, room.id), eq(lumeBoards.isDefault, true))))[0];
  }
  if (!board) throw new Error("Não foi possível preparar o quadro inicial.");

  for (const [position, item] of BOARD_STATUSES.entries()) {
    const [existing] = await tx.select().from(lumeBoardSections).where(and(
      eq(lumeBoardSections.scope, scope),
      eq(lumeBoardSections.boardId, board.id),
      eq(lumeBoardSections.status, item.key),
      eq(lumeBoardSections.isDefault, true),
    ));
    if (!existing) {
      await tx.insert(lumeBoardSections).values({
        id: randomUUID(),
        scope,
        boardId: board.id,
        name: item.name,
        status: item.key,
        position,
        isDefault: true,
      }).onConflictDoNothing();
    }
  }

  const sections = await tx.select().from(lumeBoardSections)
    .where(and(eq(lumeBoardSections.scope, scope), eq(lumeBoardSections.boardId, board.id)))
    .orderBy(asc(lumeBoardSections.position));
  await ensureDefaultBoardLabels(tx, scope, board.id);
  return { room, board, sections };
}

export async function ensureParticipantStarterBoard(tx: Tx, scope: string, ownerId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${scope}:participant-starter-board:${ownerId}`}))`);
  const [existingRoom] = await tx.select().from(lumeBoardRooms)
    .where(and(eq(lumeBoardRooms.scope, scope), eq(lumeBoardRooms.ownerId, ownerId), eq(lumeBoardRooms.isPersonal, true)))
    .limit(1);
  if (existingRoom) {
    const [existingBoard] = await tx.select().from(lumeBoards)
      .where(and(eq(lumeBoards.scope, scope), eq(lumeBoards.roomId, existingRoom.id), eq(lumeBoards.isDefault, true)))
      .limit(1);
    return { room: existingRoom, board: existingBoard ?? null };
  }
  const [otherOwnedRoom] = await tx.select({ id: lumeBoardRooms.id }).from(lumeBoardRooms)
    .where(and(eq(lumeBoardRooms.scope, scope), eq(lumeBoardRooms.ownerId, ownerId)))
    .limit(1);
  if (otherOwnedRoom) return null;

  const [room] = await tx.insert(lumeBoardRooms).values({
    id: randomUUID(),
    scope,
    ownerId,
    name: "Pessoal",
    visibility: "private",
    position: 0,
    isPersonal: true,
  }).returning();
  if (!room) throw new Error("Não foi possível criar o espaço pessoal do Iluminado.");

  const [board] = await tx.insert(lumeBoards).values({
    id: randomUUID(),
    scope,
    roomId: room.id,
    name: "Quadro atual",
    fireColor: "#E8641E",
    position: 0,
    isDefault: true,
  }).returning();
  if (!board) throw new Error("Não foi possível criar o quadro pessoal do Iluminado.");
  await ensureDefaultBoardLabels(tx, scope, board.id);
  return { room, board };
}

export async function backfillTasksIntoDefaultBoard(tx: Tx, scope: string, boardId: string, defaultSections: typeof lumeBoardSections.$inferSelect[]) {
  const unplaced = await tx.select({
    id: lumeTasks.id,
    status: lumeTasks.status,
    boardId: lumeTasks.boardId,
    sectionId: lumeTasks.sectionId,
  }).from(lumeTasks).where(and(eq(lumeTasks.scope, scope), or(isNull(lumeTasks.boardId), isNull(lumeTasks.sectionId))));

  for (const task of unplaced) {
    const targetBoardId = task.boardId ?? boardId;
    let targetSection = defaultSections.find((section) => section.boardId === targetBoardId && section.status === task.status);
    if (!targetSection) {
      const [matching] = await tx.select().from(lumeBoardSections)
        .where(and(eq(lumeBoardSections.scope, scope), eq(lumeBoardSections.boardId, targetBoardId), eq(lumeBoardSections.status, task.status)))
        .orderBy(asc(lumeBoardSections.position));
      targetSection = matching;
    }
    if (!targetSection && targetBoardId !== boardId) {
      targetSection = defaultSections.find((section) => section.boardId === boardId && section.status === task.status);
    }
    if (!targetSection) {
      targetSection = defaultSections.find((section) => section.boardId === boardId) ?? defaultSections[0];
    }
    if (!targetSection) continue;
    await tx.update(lumeTasks).set({ boardId: targetSection.boardId, sectionId: targetSection.id })
      .where(and(eq(lumeTasks.scope, scope), eq(lumeTasks.id, task.id)));
  }
}

