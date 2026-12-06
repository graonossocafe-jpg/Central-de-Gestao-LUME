import { boolean, index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const lumeInboxItems = pgTable("lume_inbox_items", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  ownerId: text("owner_id").notNull(),
  title: text("title").notNull(),
  completed: boolean("completed").notNull().default(false),
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("lume_inbox_items_owner_created_idx").on(table.scope, table.ownerId, table.createdAt),
]);

export type LumeInboxItem = typeof lumeInboxItems.$inferSelect;
