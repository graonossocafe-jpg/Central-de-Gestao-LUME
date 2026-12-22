/**
 * Regras puras da prova do agendador (decisão 001). Sem banco, sem rede.
 * Batimento: das 7h às 23h (São Paulo), a cada 5 min durante a prova e a cada
 * 15 min depois dela. Critério: ≥99% no horário (até 5 min) e zero duplicados.
 */
export const SCHEDULER_TIME_ZONE = "America/Sao_Paulo";
export const PROOF_START = "2026-12-31";
export const PROOF_END = "2027-01-07";
export const HEARTBEAT_FIRST_HOUR = 7;
export const HEARTBEAT_LAST_HOUR = 22; // último batimento às 22h55
export const HEARTBEAT_CRON = `TZ=${SCHEDULER_TIME_ZONE} */5 ${HEARTBEAT_FIRST_HOUR}-${HEARTBEAT_LAST_HOUR} * * *`;
export const ON_TIME_LIMIT_MS = 5 * 60 * 1000;
export const ACCEPTANCE_ON_TIME_PERCENT = 99;
const SAO_PAULO_OFFSET_MS = 3 * 60 * 60 * 1000; // UTC-3, sem horário de verão

export function saoPauloDate(instant: Date): string {
  return new Date(instant.getTime() - SAO_PAULO_OFFSET_MS).toISOString().slice(0, 10);
}

function saoPauloMinutes(instant: Date): number {
  const local = new Date(instant.getTime() - SAO_PAULO_OFFSET_MS);
  return local.getUTCHours() * 60 + local.getUTCMinutes();
}

/** Intervalo do batimento no dia: 5 min na prova (e antes dela), 15 min depois. */
export function heartbeatEveryMinutes(day: string): 5 | 15 {
  return day > PROOF_END ? 15 : 5;
}

/** O horário planejado do batimento que acabou de rodar (arredonda para baixo). */
export function heartbeatSlot(instant: Date): Date {
  const every = heartbeatEveryMinutes(saoPauloDate(instant));
  const step = every * 60 * 1000;
  return new Date(Math.floor(instant.getTime() / step) * step);
}

/** Um batimento cron de 5 em 5 que não cai num horário válido é descartado. */
export function isHeartbeatSlot(slot: Date): boolean {
  const minutes = saoPauloMinutes(slot);
  const every = heartbeatEveryMinutes(saoPauloDate(slot));
  return minutes >= HEARTBEAT_FIRST_HOUR * 60
    && minutes < (HEARTBEAT_LAST_HOUR + 1) * 60
    && minutes % every === 0;
}

export function heartbeatKey(slot: Date): string {
  return `batimento:${slot.toISOString()}`;
}

/** Todos os horários de batimento esperados entre `from` e `to` (inclusive). */
export function expectedHeartbeatSlots(from: Date, to: Date): Date[] {
  const slots: Date[] = [];
  const step = 5 * 60 * 1000;
  for (let t = Math.ceil(from.getTime() / step) * step; t <= to.getTime(); t += step) {
    const slot = new Date(t);
    if (isHeartbeatSlot(slot)) slots.push(slot);
  }
  return slots;
}

export type SchedulerRunRow = {
  kind: "batimento" | "entrega";
  runKey: string;
  scheduledFor: Date;
  delayMs: number;
  executions: number;
  attempt: number;
  outcome: "ok" | "erro" | "cancelado" | "ignorado";
};

const pct = (part: number, total: number) => total > 0 ? Math.round((part / total) * 1000) / 10 : null;

export function summarizeSchedulerRuns(rows: SchedulerRunRow[], expectedSlots: number) {
  const summarize = (list: SchedulerRunRow[], expected: number | null) => {
    const executed = list.filter((row) => row.outcome === "ok");
    const onTime = executed.filter((row) => row.delayMs <= ON_TIME_LIMIT_MS);
    const delays = executed.map((row) => row.delayMs).sort((a, b) => a - b);
    const base = expected ?? executed.length;
    return {
      expected: expected ?? null,
      executed: executed.length,
      missing: expected == null ? null : Math.max(0, expected - executed.length),
      onTime: onTime.length,
      onTimePercent: pct(onTime.length, base),
      duplicates: list.reduce((total, row) => total + Math.max(0, row.executions - 1), 0),
      retried: list.filter((row) => row.attempt > 0).length,
      failed: list.filter((row) => row.outcome === "erro").length,
      cancelled: list.filter((row) => row.outcome === "cancelado").length,
      medianDelayMs: delays.length ? delays[Math.floor((delays.length - 1) / 2)]! : null,
      maxDelayMs: delays.length ? delays[delays.length - 1]! : null,
    };
  };
  const heartbeat = summarize(rows.filter((row) => row.kind === "batimento"), expectedSlots);
  const deliveries = summarize(rows.filter((row) => row.kind === "entrega"), null);
  const passing = heartbeat.onTimePercent != null
    && heartbeat.onTimePercent >= ACCEPTANCE_ON_TIME_PERCENT
    && (deliveries.onTimePercent == null || deliveries.onTimePercent >= ACCEPTANCE_ON_TIME_PERCENT)
    && heartbeat.duplicates === 0
    && deliveries.duplicates === 0;
  return { heartbeat, deliveries, passing };
}
