import type { LumeProactiveKind } from "@workspace/db";
import { inngest, EVENT_DELIVERY_CANCELLED, EVENT_DELIVERY_SCHEDULED, schedulerConfigured, type DeliveryEventData } from "./client";
import { cancelDeliveriesForTarget, createDelivery } from "./deliveries";

export * from "./client";
export * from "./proof";
export * from "./deliveries";
export { recordSchedulerRun } from "./runs";

/**
 * Interface do agendador da Lua (decisão 001). Hoje o Inngest é o adaptador;
 * trocar de fornecedor muda só este arquivo e functions.ts.
 */
export async function agendar(input: {
  scope: string;
  kind: LumeProactiveKind;
  userId: string;
  targetId: string;
  when: Date;
}) {
  if (!schedulerConfigured().enabled) return { key: null, scheduled: false as const, reason: "nao_configurado" as const };
  // Camada 3: a chave única no banco.
  const { key, created } = await createDelivery({ ...input, scheduledFor: input.when });
  if (!created) return { key, scheduled: false as const, reason: "ja_agendado" as const };
  const data: DeliveryEventData = { scope: input.scope, key, scheduledFor: input.when.toISOString() };
  // Camada 1: o id do evento é a própria chave, o Inngest descarta repetidos.
  await inngest.send({ id: key, name: EVENT_DELIVERY_SCHEDULED, data });
  return { key, scheduled: true as const, reason: null };
}

export async function cancelar(scope: string, targetId: string) {
  const keys = await cancelDeliveriesForTarget(scope, targetId);
  if (keys.length && schedulerConfigured().enabled) {
    await inngest.send(keys.map((key) => ({ name: EVENT_DELIVERY_CANCELLED, data: { key } })));
  }
  return keys;
}
