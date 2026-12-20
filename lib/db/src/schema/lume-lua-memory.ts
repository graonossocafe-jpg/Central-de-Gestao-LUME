import { index, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/**
 * The Lua's notebook: short memories of one account's own conversations (a one-sentence summary of a
 * call or chat, or a fact the person shared or asked her to remember). The person sees every entry and
 * can delete any of them. Never holds audio, transcripts, contacts, medication or diagnoses.
 */
export const lumeLuaMemories = pgTable("lume_lua_memories", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  ownerId: text("owner_id").notNull(),
  /** "fato" (something durable about the person) or "resumo" (what a conversation was about). */
  kind: text("kind").notNull(),
  /** "chat" or "voz". */
  source: text("source").notNull(),
  text: text("text").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("lume_lua_memories_owner_recent").on(t.scope, t.ownerId, t.createdAt),
]);
