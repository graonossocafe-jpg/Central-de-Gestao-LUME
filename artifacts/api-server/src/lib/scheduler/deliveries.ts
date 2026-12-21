import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db, lumeLuaProactiveDeliveries, type LumeProactiveKind } from "@workspace/db";
import { recordSchedulerRun } from "./runs";

/** Chave única = tipo + alvo + horário previsto (decisão 001). */
export function deliveryKey(kind: LumeProactiveKind, targetId: string, scheduledFor: Date) {
  return `${kind}:${targetId}:${scheduledFor.toISOString()}`;
}

export async function createDelivery(input: {
  scope: string;
  kind: LumeProactiveKind;
  userId: string;
  targetId: string;
  scheduledFor: Date;
}) {
  const key = deliveryKey(input.kind, input.targetId, input.scheduledFor);
  const [row] = await db.insert(lumeLuaProactiveDeliveries).values({
    id: randomUUID(),
    scope: input.scope,
    dedupeKey: key,
    kind: input.kind,
    userId: input.userId,
    targetId: input.targetId,
    scheduledFor: input.scheduledFor,
  }).onConflictDoNothing().returning();
  return { key, created: Boolean(row) };
}

/**
 * Executado pelo agendador no horário. Confere de novo no banco: só entrega o
 * que ainda está agendado para aquele mesmo horário. Uma segunda execução da
 * mesma chave não entrega de novo; só é contada como duplicado na prova.
 */
export type DeliveryRow = typeof lumeLuaProactiveDeliveries.$inferSelect;
/** Rules checked at the delivery time (decision 2): `null` means go ahead, a string is why it was skipped. */
export type DeliveryGate = (row: DeliveryRow, now: Date) => Promise<string | null>;

export async function runDelivery(scope: string, key: string, attempt: number, now = new Date(), gate?: DeliveryGate, options: { record?: boolean } = {}) {
  const record = options.record ?? true;
  if (gate) {
    const [pending] = await db.select().from(lumeLuaProactiveDeliveries).where(and(
      eq(lumeLuaProactiveDeliveries.scope, scope),
      eq(lumeLuaProactiveDeliveries.dedupeKey, key),
      eq(lumeLuaProactiveDeliveries.status, "agendado"),
    ));
    const reason = pending ? await gate(pending, now) : null;
    if (pending && reason) {
      const [skipped] = await db.update(lumeLuaProactiveDeliveries).set({ status: "ignorado", reason }).where(and(
        eq(lumeLuaProactiveDeliveries.id, pending.id), eq(lumeLuaProactiveDeliveries.status, "agendado"),
      )).returning();
      if (skipped) {
        if (record) await recordSchedulerRun({ scope, kind: "entrega", runKey: key, scheduledFor: skipped.scheduledFor, executedAt: now, attempt, outcome: "ignorado" });
        return "ignorado" as const;
      }
    }
  }
  const [delivered] = await db.update(lumeLuaProactiveDeliveries)
    .set({ status: "entregue", deliveredAt: now })
    .where(and(
      eq(lumeLuaProactiveDeliveries.scope, scope),
      eq(lumeLuaProactiveDeliveries.dedupeKey, key),
      eq(lumeLuaProactiveDeliveries.status, "agendado"),
    ))
    .returning();
  if (delivered) {
    if (record) await recordSchedulerRun({ scope, kind: "entrega", runKey: key, scheduledFor: delivered.scheduledFor, executedAt: now, attempt, outcome: "ok" });
    return "entregue" as const;
  }
  const [existing] = await db.select().from(lumeLuaProactiveDeliveries).where(and(
    eq(lumeLuaProactiveDeliveries.scope, scope),
    eq(lumeLuaProactiveDeliveries.dedupeKey, key),
  ));
  if (!existing) return "inexistente" as const;
  if (existing.status === "entregue") {
    // Mesma chave rodando outra vez: nada é reenviado, a prova registra o duplicado.
    if (record) await recordSchedulerRun({ scope, kind: "entrega", runKey: key, scheduledFor: existing.scheduledFor, executedAt: now, attempt, outcome: "ok" });
    return "ja_entregue" as const;
  }
  if (record) await recordSchedulerRun({ scope, kind: "entrega", runKey: key, scheduledFor: existing.scheduledFor, executedAt: now, attempt, outcome: existing.status === "cancelado" ? "cancelado" : "ignorado" });
  return existing.status;
}

/** Cancela tudo que ainda está agendado para um alvo; devolve as chaves canceladas. */
export async function cancelDeliveriesForTarget(scope: string, targetId: string) {
  const rows = await db.update(lumeLuaProactiveDeliveries)
    .set({ status: "cancelado" })
    .where(and(
      eq(lumeLuaProactiveDeliveries.scope, scope),
      eq(lumeLuaProactiveDeliveries.targetId, targetId),
      eq(lumeLuaProactiveDeliveries.status, "agendado"),
    ))
    .returning({ key: lumeLuaProactiveDeliveries.dedupeKey });
  return rows.map((row) => row.key);
}

/** Cancels what is still scheduled for a person (optionally one kind); returns the cancelled keys. */
export async function cancelDeliveriesForUser(scope: string, userId: string, kind?: LumeProactiveKind) {
  const rows = await db.update(lumeLuaProactiveDeliveries)
    .set({ status: "cancelado" })
    .where(and(
      eq(lumeLuaProactiveDeliveries.scope, scope),
      eq(lumeLuaProactiveDeliveries.userId, userId),
      eq(lumeLuaProactiveDeliveries.status, "agendado"),
      kind ? eq(lumeLuaProactiveDeliveries.kind, kind) : undefined,
    ))
    .returning({ key: lumeLuaProactiveDeliveries.dedupeKey });
  return rows.map((row) => row.key);
}
