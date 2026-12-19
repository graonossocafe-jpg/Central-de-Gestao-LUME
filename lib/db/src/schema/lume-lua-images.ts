import { boolean, index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const lumeLuaImages = pgTable("lume_lua_images", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  ownerId: text("owner_id").notNull(),
  name: text("name").notNull(),
  size: integer("size").notNull(),
  contentType: text("content_type").notNull(),
  objectPath: text("object_path").notNull(),
  ready: boolean("ready").notNull().default(false),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("lume_lua_images_scope_owner_expiry_idx").on(table.scope, table.ownerId, table.expiresAt),
]);

export type LuaImageRow = typeof lumeLuaImages.$inferSelect;
