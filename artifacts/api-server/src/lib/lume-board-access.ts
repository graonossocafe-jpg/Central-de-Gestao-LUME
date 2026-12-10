import type { lumeBoardRooms } from "@workspace/db";
import type { Context } from "./lume-context";

type BoardRoom = typeof lumeBoardRooms.$inferSelect;
type BoardRoomContext = Pick<Context, "role" | "userId"> & Partial<Pick<Context, "boardRoomIds" | "boardIds" | "boardGuest">>;

export function canViewRoom(c: BoardRoomContext, room: BoardRoom) {
  if (c.role === "admin") return true;
  if (c.boardGuest && c.role === "participant") return c.boardRoomIds?.includes(room.id) ?? false;
  if (room.ownerId === c.userId || c.boardRoomIds?.includes(room.id)) return true;
  if (room.isDefault) return c.role === "operational";
  if (room.visibility === "private") return false;
  return c.role === "operational";
}

export function canViewBoard(c: BoardRoomContext, room: BoardRoom, boardId: string) {
  if (c.boardGuest && c.role === "participant") {
    return Boolean(c.boardRoomIds?.includes(room.id) || c.boardIds?.includes(boardId));
  }
  return canViewRoom(c, room) || Boolean(c.boardIds?.includes(boardId));
}

export function canCollaborateOnBoard(c: BoardRoomContext, room: BoardRoom, boardId: string) {
  return c.role === "admin" || c.role === "operational" ||
    room.ownerId === c.userId ||
    Boolean(c.boardRoomIds?.includes(room.id) || c.boardIds?.includes(boardId));
}

export function canManageRoom(c: BoardRoomContext, room: BoardRoom) {
  if (c.role === "admin") return true;
  if (room.isDefault) return c.role === "operational";
  if (room.ownerId === c.userId) return true;
  if (c.boardGuest && c.role === "participant") return false;
  return room.visibility === "team" && c.role === "operational";
}
