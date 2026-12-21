import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import { db, lumeAiUsage } from "@workspace/db";
import { logger } from "../logger";
import type { AiProvider, AiPurpose } from "./purposes";
import type { AiUsageCounters } from "./pricing";

export type AiActor = { scope: string; userId: string };

const actorStore = new AsyncLocalStorage<AiActor>();
const pending = new Set<Promise<void>>();

/** The request middleware runs the rest of the request inside this actor. */
export function runWithAiActor<T>(actor: AiActor, fn: () => T): T {
  return actorStore.run(actor, fn);
}

export function currentAiActor(): AiActor | null {
  return actorStore.getStore() ?? null;
}

export function aiActorHash(scope: string, userId: string): string {
  return createHash("sha256").update(`ai:${scope}:${userId}`).digest("hex");
}

function saoPauloToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
}

const counter = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value > 0
  ? Math.min(Math.round(value), 2_000_000_000)
  : 0;

/**
 * Reads token counters from an OpenAI usage object (Responses, Realtime or
 * transcription). Unknown shapes become zeros, never an error.
 */
export function usageFromOpenAI(raw: unknown): AiUsageCounters {
  const usage = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const inputDetails = (usage.input_tokens_details ?? usage.input_token_details) as Record<string, unknown> | undefined;
  const outputDetails = (usage.output_tokens_details ?? usage.output_token_details) as Record<string, unknown> | undefined;
  return {
    inputTokens: counter(usage.input_tokens),
    cachedInputTokens: counter(inputDetails?.cached_tokens),
    outputTokens: counter(usage.output_tokens),
    audioInputTokens: counter(inputDetails?.audio_tokens),
    audioOutputTokens: counter(outputDetails?.audio_tokens),
    audioSeconds: usage.type === "duration" ? counter(usage.seconds) : 0,
  };
}

export type AiUsageRecord = {
  purpose: AiPurpose;
  provider: AiProvider;
  model: string;
  usage: AiUsageCounters;
  latencyMs: number | null;
  ok: boolean;
  errorKind?: string | null;
  actor?: AiActor | null;
};

/**
 * Fire-and-forget: the Lua never waits for, nor fails because of, this write.
 */
export function recordAiUsage(record: AiUsageRecord): Promise<void> {
  const actor = record.actor ?? currentAiActor();
  if (actor?.scope.startsWith("demo:")) return Promise.resolve();
  const task = db.insert(lumeAiUsage).values({
    id: randomUUID(),
    scope: actor?.scope ?? "live",
    eventDate: saoPauloToday(),
    purpose: record.purpose,
    provider: record.provider,
    model: record.model.slice(0, 80),
    actorHash: actor ? aiActorHash(actor.scope, actor.userId) : null,
    ...record.usage,
    latencyMs: record.latencyMs == null ? null : Math.max(0, Math.round(record.latencyMs)),
    ok: record.ok,
    errorKind: record.errorKind ?? null,
  }).then(() => undefined, () => {
    logger.warn("AI usage could not be recorded");
  });
  pending.add(task);
  void task.finally(() => pending.delete(task));
  return task;
}

/** Tests and graceful shutdown wait for in-flight usage writes. */
export async function flushAiUsage() {
  await Promise.all([...pending]);
}
