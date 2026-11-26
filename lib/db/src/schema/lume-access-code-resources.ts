import { check, index, pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { lumeBoardRooms, lumeBoards } from "./lume-work";
import { lumeAccessCodes } from "./lume-access-codes";

export const lumeAccessCodeResources = pgTable("lume_access_code_resources", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  accessCodeId: text("access_code_id").notNull().references(() => lumeAccessCodes.id, { onDelete: "cascade" }),
  roomId: text("room_id").references(() => lumeBoardRooms.id, { onDelete: "cascade" }),
  boardId: text("board_id").references(() => lumeBoards.id, { onDelete: "cascade" }),
}, (t) => [
  check("lume_access_code_resource_check", sql`(${t.roomId} is null) <> (${t.boardId} is null)`),
  uniqueIndex("lume_access_code_room_unique").on(t.scope, t.accessCodeId, t.roomId).where(sql`${t.roomId} is not null`),
  uniqueIndex("lume_access_code_board_unique").on(t.scope, t.accessCodeId, t.boardId).where(sql`${t.boardId} is not null`),
  index("lume_access_code_resource_code_idx").on(t.scope, t.accessCodeId),
]);
