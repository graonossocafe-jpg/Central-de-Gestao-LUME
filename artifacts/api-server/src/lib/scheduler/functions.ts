import { inngest, EVENT_DELIVERY_CANCELLED, EVENT_DELIVERY_SCHEDULED, type DeliveryEventData } from "./client";
import { deliverApproach, scanAgenda, scanRetomada } from "../proactive";
import { HEARTBEAT_CRON, heartbeatKey, heartbeatSlot, isHeartbeatSlot } from "./proof";
import { recordSchedulerRun } from "./runs";
import { mentoriaAutomaticEnabled } from "../lume-mentoria";
import { MENTORIA_WEEK_CRON, runMentoriaWeek, type WeekStep } from "../lume-mentoria-week";
import { HOTMART_WEEK_CRON, hotmartMentoriasEnabled, runHotmartWeek } from "../lume-hotmart-mentorias";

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

/** Combinados da mentoria: toda terça, tudo lido e um aviso às 8h. */
const mentoriaWeek = inngest.createFunction(
  { id: "lua-mentoria-transcricoes", name: "Lua · combinados da mentoria", triggers: [{ cron: MENTORIA_WEEK_CRON }], retries: 2 },
  async ({ step }) => runMentoriaWeek(step as unknown as WeekStep, HEARTBEAT_SCOPE),
);

/** Mentoria coletiva na Hotmart (decisão 011): terça às 8h, confere a gravação de segunda e prepara a aula. */
const hotmartWeek = inngest.createFunction(
  { id: "lua-mentoria-hotmart", name: "Lua · mentoria coletiva na Hotmart", triggers: [{ cron: HOTMART_WEEK_CRON }], retries: 2 },
  async ({ step }) => step.run("conferir-e-preparar", () => runHotmartWeek(HEARTBEAT_SCOPE, new Date())),
);

/**
 * The weekly mentoring search is registered only with LUME_MENTORIA_TRANSCRICOES=on, so the scheduler proof
 * (25/12–01/01) runs with exactly the functions it started with. Until then the "buscar agora" button works.
 */
export function buildSchedulerFunctions(env: NodeJS.ProcessEnv = process.env) {
  return [
    heartbeat, proactiveDelivery, agendaScan, retomadaScan,
    ...(mentoriaAutomaticEnabled(env) ? [mentoriaWeek] : []),
    // Também fica de fora da prova do agendador: só entra com LUME_HOTMART_MENTORIAS=on.
    ...(hotmartMentoriasEnabled(env) ? [hotmartWeek] : []),
  ];
}

export const schedulerFunctions = buildSchedulerFunctions();
