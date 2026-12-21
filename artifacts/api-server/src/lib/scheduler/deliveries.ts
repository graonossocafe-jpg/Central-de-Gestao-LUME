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
export async function runDelivery(scope: string, key: string, attempt: number, now = new Date()) {
  const [delivered] = await db.update(lumeLuaProactiveDeliveries)
    .set({ status: "entregue", deliveredAt: now })
    .where(and(
      eq(lumeLuaProactiveDeliveries.scope, scope),
      eq(lumeLuaProactiveDeliveries.dedupeKey, key),
      eq(lumeLuaProactiveDeliveries.status, "agendado"),
    ))
    .returning();
  if (delivered) {
    await recordSchedulerRun({ scope, kind: "entrega", runKey: key, scheduledFor: delivered.scheduledFor, executedAt: now, attempt, outcome: "ok" });
    return "entregue" as const;
  }
  const [existing] = await db.select().from(lumeLuaProactiveDeliveries).where(and(
    eq(lumeLuaProactiveDeliveries.scope, scope),
    eq(lumeLuaProactiveDeliveries.dedupeKey, key),
  ));
  if (!existing) return "inexistente" as const;
  if (existing.status === "entregue") {
    // Mesma chave rodando outra vez: nada é reenviado, a prova registra o duplicado.
    await recordSchedulerRun({ scope, kind: "entrega", runKey: key, scheduledFor: existing.scheduledFor, executedAt: now, attempt, outcome: "ok" });
    return "ja_entregue" as const;
  }
  await recordSchedulerRun({ scope, kind: "entrega", runKey: key, scheduledFor: existing.scheduledFor, executedAt: now, attempt, outcome: existing.status === "cancelado" ? "cancelado" : "ignorado" });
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
