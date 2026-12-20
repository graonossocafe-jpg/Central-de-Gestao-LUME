import { db, lumeBetaLuaUsage } from "@workspace/db";
import { betaActorHash, betaParticipantHash } from "./lume-beta-metrics";
import { logger } from "./logger";
import { id } from "./lume-data";
import type { Context } from "./lume-context";

export type LuaLatencyMetric = "chat_first_text" | "voice_first_speech" | "action_completed";

function saoPauloToday() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date()).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export async function recordLuaLatency(c: Context, metricName: LuaLatencyMetric, durationMs: number) {
  if (!c.participantId || !Number.isFinite(durationMs) || durationMs < 0) return;
  const referenceId = id();
  try {
    await db.insert(lumeBetaLuaUsage).values({
      id: referenceId,
      scope: c.scope,
      eventDate: saoPauloToday(),
      kind: "latency",
      referenceId,
      actorHash: betaActorHash(c.scope, c.userId),
      participantHash: betaParticipantHash(c.scope, c.participantId),
      proposalKind: null,
      outcome: "started",
      metricName,
      durationMs: Math.round(durationMs),
    }).onConflictDoNothing();
  } catch {
    logger.warn("Lua beta latency could not be recorded");
  }
}
