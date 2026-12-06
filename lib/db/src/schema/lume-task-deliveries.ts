import { pgTable, text, timestamp, index } from "drizzle-orm/pg-core";
import { lumeParticipants } from "./lume-people";
import { lumeTasks } from "./lume-work";

export const lumeTaskDeliveries = pgTable("lume_task_deliveries", {
  taskId: text("task_id").primaryKey().references(() => lumeTasks.id, { onDelete: "cascade" }),
  scope: text("scope").notNull(),
  recipientId: text("recipient_id").notNull().references(() => lumeParticipants.id, { onDelete: "cascade" }),
  senderId: text("sender_id").notNull(),
  senderName: text("sender_name").notNull(),
  state: text("state").notNull().default("inbox"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("lume_task_deliveries_recipient_state_idx").on(t.scope, t.recipientId, t.state),
  index("lume_task_deliveries_scope_sender_idx").on(t.scope, t.senderId),
]);
