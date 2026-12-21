import type { LumeProactiveKind } from "@workspace/db";
import { inngest, EVENT_DELIVERY_CANCELLED, EVENT_DELIVERY_SCHEDULED, schedulerConfigured, type DeliveryEventData } from "./client";
import { cancelDeliveriesForTarget, cancelDeliveriesForUser, createDelivery } from "./deliveries";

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
  // Camada 3: a chave única no banco. Sem o agendador (ambiente de trabalho ou sem chaves), o pedido fica
  // guardado e a Central entrega quando a pessoa abre o app (plano C da decisão 001).
  const { key, created } = await createDelivery({ ...input, scheduledFor: input.when });
  if (!schedulerConfigured().enabled) return { key, scheduled: false as const, reason: "nao_configurado" as const };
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

export async function cancelarDaPessoa(scope: string, userId: string, kind?: LumeProactiveKind) {
  const keys = await cancelDeliveriesForUser(scope, userId, kind);
  if (keys.length && schedulerConfigured().enabled) {
    await inngest.send(keys.map((key) => ({ name: EVENT_DELIVERY_CANCELLED, data: { key } })));
  }
  return keys;
}
