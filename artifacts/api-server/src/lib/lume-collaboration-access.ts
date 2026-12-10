import { and, eq, inArray, or } from "drizzle-orm";
import { db, lumeBoardMemberships as memberships, lumeBoardRooms as rooms, lumeBoards as boards, lumeUsers as users } from "@workspace/db";
import type { Tx } from "./lume-data";
import { HttpError, type Context } from "./lume-context";
import { canCollaborateOnBoard, canViewBoard } from "./lume-board-access";

export async function getBoardCollaboration(c: Context, boardId: string, query: typeof db | Tx = db) {
  const [found] = await query.select({ board: boards, room: rooms }).from(boards)
    .innerJoin(rooms, and(eq(rooms.scope, c.scope), eq(rooms.id, boards.roomId)))
    .where(and(eq(boards.scope, c.scope), eq(boards.id, boardId)));
  if (!found || !canViewBoard(c, found.room, found.board.id)) {
    throw new HttpError(404, "Quadro não encontrado ou sem acesso.");
  }
  const members = await query.select().from(memberships).where(and(
    eq(memberships.scope, c.scope),
    or(eq(memberships.roomId, found.board.roomId), eq(memberships.boardId, found.board.id)),
  ));
  const userIds = new Set(members.map((member) => member.userId));
  const roomUserIds = new Set(members.filter((member) => member.roomId === found.board.roomId).map((member) => member.userId));
  userIds.add(found.room.ownerId);
  roomUserIds.add(found.room.ownerId);
  if (c.role === "admin" || c.role === "operational") userIds.add(c.userId);
  return {
    ...found,
    members,
    userIds,
    roomUserIds,
    canContribute: canCollaborateOnBoard(c, found.room, found.board.id) || found.room.ownerId === c.userId,
  };
}

export async function validateBoardPeople(c: Context, boardId: string, userIds: string[], query: typeof db | Tx = db) {
  const uniqueIds = [...new Set(userIds)];
  if (uniqueIds.length > 20 || uniqueIds.length !== userIds.length) {
    throw new HttpError(400, "Escolha até 20 responsáveis, sem repetir pessoas.");
  }
  const board = await getBoardCollaboration(c, boardId, query);
  const registeredUsers = uniqueIds.length
    ? await query.select({ id: users.id }).from(users).where(inArray(users.id, uniqueIds))
    : [];
  const registeredUserIds = new Set(registeredUsers.map((user) => user.id));
  const invalid = uniqueIds.filter((userId) =>
    !board.roomUserIds.has(userId) ||
    !registeredUserIds.has(userId) ||
    (board.room.isPersonal && userId !== board.room.ownerId),
  );
  if (invalid.length) {
    throw new HttpError(400, board.room.isPersonal
      ? "Na sala pessoal, só o Iluminado responsável pode ser responsável por uma tarefa."
      : "Só é possível atribuir tarefas a contas cadastradas nesta sala.");
  }
  return uniqueIds;
}
