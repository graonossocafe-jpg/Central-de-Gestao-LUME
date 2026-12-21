import type { LumeProactiveKind } from "@workspace/db";
import { agendar, cancelar, cancelarDaPessoa } from "../scheduler";
import { cancelDeliveriesForTarget } from "../scheduler/deliveries";
import { logger } from "../logger";

/**
 * The episode side of the proactivity: marking and unmarking the agreed check-in.
 * A failure here never breaks the conversation; at worst the check-in shows up when the person opens the app.
 */
export async function scheduleCheckin(scope: string, userId: string, episodeId: string, at: Date | null) {
  try {
    // Rescheduled: the old wait is cancelled by its own key before the new one is made.
    await cancelar(scope, episodeId);
    if (!at) return null;
    const result = await agendar({ scope, kind: "checkin", userId, targetId: episodeId, when: at });
    return result.key;
  } catch {
    logger.warn("O check-in não pôde ser agendado");
    await cancelDeliveriesForTarget(scope, episodeId).catch(() => undefined);
    return null;
  }
}

export async function cancelApproachesFor(scope: string, targetIds: string[]) {
  for (const targetId of targetIds) {
    try {
      await cancelar(scope, targetId);
    } catch {
      logger.warn("Uma abordagem agendada não pôde ser cancelada no agendador");
    }
  }
}

export async function cancelPersonApproaches(scope: string, userId: string, kind?: LumeProactiveKind) {
  try {
    return await cancelarDaPessoa(scope, userId, kind);
  } catch {
    logger.warn("As abordagens da pessoa não puderam ser canceladas no agendador");
    return [];
  }
}
