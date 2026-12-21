import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { db, lumeSchedulerRuns, type LumeSchedulerRunKind, type LumeSchedulerRunOutcome } from "@workspace/db";

/**
 * Grava a execução de um horário planejado. A mesma chave rodando de novo
 * incrementa `executions` em vez de criar outra linha: é assim que a prova
 * enxerga duplicados.
 */
export async function recordSchedulerRun(input: {
  scope: string;
  kind: LumeSchedulerRunKind;
  runKey: string;
  scheduledFor: Date;
  executedAt?: Date;
  attempt: number;
  outcome: LumeSchedulerRunOutcome;
  errorKind?: string | null;
}) {
  const executedAt = input.executedAt ?? new Date();
  const delayMs = Math.max(0, Math.min(2_000_000_000, executedAt.getTime() - input.scheduledFor.getTime()));
  await db.insert(lumeSchedulerRuns).values({
    id: randomUUID(),
    scope: input.scope,
    kind: input.kind,
    runKey: input.runKey,
    scheduledFor: input.scheduledFor,
    firstExecutedAt: executedAt,
    lastExecutedAt: executedAt,
    executions: 1,
    delayMs,
    attempt: input.attempt,
    outcome: input.outcome,
    errorKind: input.errorKind ?? null,
  }).onConflictDoUpdate({
    target: [lumeSchedulerRuns.scope, lumeSchedulerRuns.runKey],
    set: {
      executions: sql`${lumeSchedulerRuns.executions} + 1`,
      lastExecutedAt: executedAt,
    },
  });
}
