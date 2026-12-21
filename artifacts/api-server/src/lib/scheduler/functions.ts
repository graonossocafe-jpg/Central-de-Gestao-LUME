import { inngest, EVENT_DELIVERY_CANCELLED, EVENT_DELIVERY_SCHEDULED, type DeliveryEventData } from "./client";
import { deliverApproach, scanAgenda, scanRetomada } from "../proactive";
import { HEARTBEAT_CRON, heartbeatKey, heartbeatSlot, isHeartbeatSlot } from "./proof";
import { recordSchedulerRun } from "./runs";
import { mentoriaAutomaticEnabled, scanMentoria } from "../lume-mentoria";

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
    // At the time the rules are checked again (still open? quiet hours? daily limit? turned off?) before speaking.
    return step.run("entregar", () => deliverApproach(data.scope, data.key, attempt));
  },
);

/** Gatilho 2: reuniões no Google Agenda começando em cerca de 2 horas. A cada 15 min, das 6h às 20h. */
export const AGENDA_SCAN_CRON = "TZ=America/Sao_Paulo 7,22,37,52 6-20 * * *";
/** Gatilho 3: retomada sem culpa, uma vez por dia no meio da manhã. */
export const RETOMADA_SCAN_CRON = "TZ=America/Sao_Paulo 13 10 * * *";

const agendaScan = inngest.createFunction(
  { id: "lua-varredura-agenda", name: "Lua · reuniões chegando", triggers: [{ cron: AGENDA_SCAN_CRON }], retries: 1 },
  async ({ step }) => step.run("varrer-agenda", () => scanAgenda(HEARTBEAT_SCOPE, new Date())),
);

const retomadaScan = inngest.createFunction(
  { id: "lua-varredura-retomada", name: "Lua · retomada sem culpa", triggers: [{ cron: RETOMADA_SCAN_CRON }], retries: 1 },
  async ({ step }) => step.run("varrer-retomada", () => scanRetomada(HEARTBEAT_SCOPE, new Date())),
);

/** Combinados da mentoria: transcrições prontas, a cada 30 min das 7h às 23h. */
export const MENTORIA_SCAN_CRON = "TZ=America/Sao_Paulo 4,34 7-23 * * *";

const mentoriaScan = inngest.createFunction(
  { id: "lua-mentoria-transcricoes", name: "Lua · combinados da mentoria", triggers: [{ cron: MENTORIA_SCAN_CRON }], retries: 1 },
  async ({ step }) => step.run("ler-transcricoes", () => scanMentoria(HEARTBEAT_SCOPE, new Date())),
);

/**
 * The mentoring scan is registered only with LUME_MENTORIA_TRANSCRICOES=on, so the scheduler proof
 * (25/12–01/01) runs with exactly the functions it started with. Until then the "buscar agora" button works.
 */
export function buildSchedulerFunctions(env: NodeJS.ProcessEnv = process.env) {
  return [heartbeat, proactiveDelivery, agendaScan, retomadaScan, ...(mentoriaAutomaticEnabled(env) ? [mentoriaScan] : [])];
}

export const schedulerFunctions = buildSchedulerFunctions();
