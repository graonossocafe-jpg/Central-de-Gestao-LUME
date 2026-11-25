import type { lumeBoardRooms } from "@workspace/db";
import type { Context } from "./lume-context";

type BoardRoom = typeof lumeBoardRooms.$inferSelect;
type BoardRoomContext = Pick<Context, "role" | "userId">;

export function canViewRoom(c: BoardRoomContext, room: BoardRoom) {
  if (room.isDefault) return true;
  if (room.visibility === "private") return room.ownerId === c.userId;
  return c.role === "admin" || c.role === "operational";
}

export function canManageRoom(c: BoardRoomContext, room: BoardRoom) {
  if (room.isDefault) return c.role === "admin" || c.role === "operational";
  if (room.ownerId === c.userId) return true;
  return room.visibility === "team" && (c.role === "admin" || c.role === "operational");
}
