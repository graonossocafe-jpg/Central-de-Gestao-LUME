import { inngest, EVENT_DELIVERY_CANCELLED, EVENT_DELIVERY_SCHEDULED, type DeliveryEventData } from "./client";
import { runDelivery } from "./deliveries";
import { HEARTBEAT_CRON, heartbeatKey, heartbeatSlot, isHeartbeatSlot } from "./proof";
import { recordSchedulerRun } from "./runs";

export const HEARTBEAT_SCOPE = "live";

/** Executa um batimento: registra o horário planejado e o atraso. */
export async function runHeartbeat(now: Date, attempt: number) {
  const slot = heartbeatSlot(now);
  if (!isHeartbeatSlot(slot)) return { skipped: true as const };
  await recordSchedulerRun({
    scope: HEARTBEAT_SCOPE, kind: "batimento", runKey: heartbeatKey(slot),
    scheduledFor: slot, executedAt: now, attempt, outcome: "ok",
  });
  return { skipped: false as const, slot: slot.toISOString() };
}

const heartbeat = inngest.createFunction(
  {
    id: "lua-batimento",
    name: "Lua · batimento (prova do agendador)",
    triggers: [{ cron: HEARTBEAT_CRON }],
    retries: 3,
  },
  async ({ step, attempt }) => step.run("registrar-batimento", () => runHeartbeat(new Date(), attempt)),
);

const proactiveDelivery = inngest.createFunction(
  {
    id: "lua-entrega-proativa",
    name: "Lua · abordagem no horário combinado",
    triggers: [{ event: EVENT_DELIVERY_SCHEDULED }],
    // Camada 2 contra duplicidade: a mesma chave não abre outra execução.
    idempotency: "event.data.key",
    // Remarcou ou desistiu: a espera é cancelada pela chave antiga.
    cancelOn: [{ event: EVENT_DELIVERY_CANCELLED, match: "data.key" }],
    retries: 4,
  },
  async ({ event, step, attempt }) => {
    const data = event.data as DeliveryEventData;
    await step.sleepUntil("esperar-horario", new Date(data.scheduledFor));
    return step.run("entregar", () => runDelivery(data.scope, data.key, attempt));
  },
);

export const schedulerFunctions = [heartbeat, proactiveDelivery];
