import { db, lumeBetaLuaUsage } from "@workspace/db";
import { betaActorHash, betaParticipantHash } from "./lume-beta-metrics";
import { logger } from "./logger";
import { id } from "./lume-data";
import type { Context } from "./lume-context";

export type LuaLatencyMetric =
  | "chat_first_text"
  | "voice_first_speech"
  | "action_completed"
  | "text_context_total"
  | "text_context_tasks"
  | "text_context_board"
  | "text_context_selected_task"
  | "text_context_images"
  | "text_context_person"
  | "text_context_memories"
  | "text_context_method"
  | "text_context_checklist"
  | "text_context_today"
  | "text_context_episodes"
  | "text_care_classifier"
  | "text_care_write_wait"
  | "text_first_delta"
  | "text_total_response"
  | `text_tool_${string}_round_${number}`
  | "voice_transcription"
  | "voice_first_audio"
  | "voice_turn_total"
  | "voice_care_write_wait"
  | `voice_tool_${string}`
  | "dictation_transcription";

export type LuaLatencySample = { metricName: LuaLatencyMetric; durationMs: number };

function saoPauloToday() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date()).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/**
 * Writes timing samples into the existing beta-usage table. `referenceId` starts with a
 * random response/turn ID, so all stages for one response can be correlated without storing
 * a person, message, task, or transcript.
 */
export async function recordLuaLatencySamples(
  c: Context,
  samples: LuaLatencySample[],
  traceId: string = id(),
): Promise<void> {
  const valid = samples.filter((sample) => Number.isFinite(sample.durationMs) && sample.durationMs >= 0);
  const participantId = c.participantId;
  if (!participantId || !valid.length) return;
  try {
    await db.insert(lumeBetaLuaUsage).values(valid.map(({ metricName, durationMs }) => ({
      id: id(),
      scope: c.scope,
      eventDate: saoPauloToday(),
      kind: "latency" as const,
      referenceId: `lua-latency:${traceId}:${id()}`,
      actorHash: betaActorHash(c.scope, c.userId),
      participantHash: betaParticipantHash(c.scope, participantId),
      proposalKind: null,
      outcome: "started" as const,
      metricName,
      durationMs: Math.round(durationMs),
    }))).onConflictDoNothing();
  } catch {
    logger.warn("Lua beta latency samples could not be recorded");
  }
}

export async function recordLuaLatency(
  c: Context,
  metricName: LuaLatencyMetric,
  durationMs: number,
  traceId?: string,
): Promise<void> {
  await recordLuaLatencySamples(c, [{ metricName, durationMs }], traceId ?? id());
}
