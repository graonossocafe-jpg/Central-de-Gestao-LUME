import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import { db, lumeAiUsage } from "@workspace/db";
import { logger } from "../logger";
import type { AiProvider, AiPurpose } from "./purposes";
import type { AiUsageCounters } from "./pricing";

export type AiActor = { scope: string; userId: string };

const actorStore = new AsyncLocalStorage<AiActor>();
const pending = new Set<Promise<void>>();

/**
 * One chat message can take several calls (care check, answer, tool rounds). They share an id, so the panel
 * knows what a whole message costs, and the model picked for the first call serves the message to the end.
 */
export type AiMessage = { id: string; conversationHash: string | null; models: Map<AiPurpose, string> };
const messageStore = new AsyncLocalStorage<AiMessage>();

export function runWithAiMessage<T>(scope: string, conversationId: string | null | undefined, fn: () => T): T {
  return messageStore.run({
    id: randomUUID(),
    conversationHash: conversationId
      ? createHash("sha256").update(`ai-conversa:${scope}:${conversationId}`).digest("hex")
      : null,
    models: new Map(),
  }, fn);
}

export function currentAiMessage(): AiMessage | null {
  return messageStore.getStore() ?? null;
}

function textSize(content: unknown): number {
  if (typeof content === "string") return content.length;
  if (!Array.isArray(content)) return 0;
  return content.reduce((sum: number, part) => sum + (typeof part?.text === "string" ? part.text.length : 0), 0);
}

/**
 * How big each part of a chat request is, in characters. Images are left out (they are not text), and so are
 * follow-up rounds, whose earlier context stays at the provider and cannot be measured here.
 */
export function promptPartsOf(body: Record<string, unknown>): Record<string, number> | null {
  if (body.previous_response_id || !Array.isArray(body.input) || !body.input.length) return null;
  const items = body.input as Array<{ role?: unknown; content?: unknown }>;
  const parts = { instrucoes: textSize(body.instructions), ferramentas: body.tools ? JSON.stringify(body.tools).length : 0, contexto: 0, historico: 0, mensagem: 0 };
  items.forEach((item, index) => {
    const part = item.role === "developer" ? "instrucoes" : item.role === "system" ? "contexto" : index === items.length - 1 ? "mensagem" : "historico";
    parts[part] += textSize(item.content);
  });
  return parts;
}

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

export function saoPauloToday() {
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
  const writeDetails = inputDetails?.cache_write_tokens_details as Record<string, unknown> | undefined;
  const write30m = counter(writeDetails?.ttl_30m_tokens);
  const write12h = counter(writeDetails?.ttl_12h_tokens);
  // Without the breakdown, a bare total is priced as the cheaper 30-minute write.
  const writeTotal = counter(inputDetails?.cache_write_tokens);
  return {
    inputTokens: counter(usage.input_tokens),
    cachedInputTokens: counter(inputDetails?.cached_tokens),
    outputTokens: counter(usage.output_tokens),
    audioInputTokens: counter(inputDetails?.audio_tokens),
    audioOutputTokens: counter(outputDetails?.audio_tokens),
    audioSeconds: usage.type === "duration" ? counter(usage.seconds) : 0,
    cacheWrite30mTokens: write30m || write12h ? write30m : writeTotal,
    cacheWrite12hTokens: write12h,
  };
}

/** Native tools are billed per call: count their items in a Responses output (web_search_call, ...). */
export function nativeToolCallsFrom(output: unknown): Record<string, number> {
  const counts: Record<string, number> = {};
  if (!Array.isArray(output)) return counts;
  for (const item of output) {
    const type = item && typeof item === "object" ? (item as { type?: unknown }).type : null;
    if (typeof type !== "string" || !type.endsWith("_call") || type === "function_call") continue;
    const tool = type.slice(0, -"_call".length);
    if (!/^[a-z_]{2,40}$/.test(tool)) continue;
    counts[tool] = (counts[tool] ?? 0) + 1;
  }
  return counts;
}

export type AiUsageRecord = {
  purpose: AiPurpose;
  provider: AiProvider;
  model: string;
  usage: AiUsageCounters;
  latencyMs: number | null;
  ok: boolean;
  errorKind?: string | null;
  promptParts?: Record<string, number> | null;
  economy?: boolean | null;
  actor?: AiActor | null;
};

/**
 * Fire-and-forget: the Lua never waits for, nor fails because of, this write.
 */
export function recordAiUsage(record: AiUsageRecord): Promise<void> {
  const actor = record.actor ?? currentAiActor();
  if (actor?.scope.startsWith("demo:")) return Promise.resolve();
  const message = currentAiMessage();
  const task = db.insert(lumeAiUsage).values({
    id: randomUUID(),
    scope: actor?.scope ?? "live",
    eventDate: saoPauloToday(),
    purpose: record.purpose,
    provider: record.provider,
    model: record.model.slice(0, 80),
    actorHash: actor ? aiActorHash(actor.scope, actor.userId) : null,
    inputTokens: record.usage.inputTokens,
    cachedInputTokens: record.usage.cachedInputTokens,
    outputTokens: record.usage.outputTokens,
    audioInputTokens: record.usage.audioInputTokens,
    audioOutputTokens: record.usage.audioOutputTokens,
    audioSeconds: record.usage.audioSeconds,
    cacheWrite30mTokens: record.usage.cacheWrite30mTokens ?? 0,
    cacheWrite12hTokens: record.usage.cacheWrite12hTokens ?? 0,
    toolCalls: record.usage.toolCalls && Object.keys(record.usage.toolCalls).length ? record.usage.toolCalls : null,
    messageId: message?.id ?? null,
    conversationHash: message?.conversationHash ?? null,
    promptParts: record.promptParts ?? null,
    economy: record.economy ?? null,
    latencyMs: record.latencyMs == null ? null : Math.max(0, Math.round(record.latencyMs)),
    ok: record.ok,
    errorKind: record.errorKind ?? null,
  }).then(() => undefined, () => {
    logger.warn("AI usage could not be recorded");
  });
  return track(task);
}

function track(task: Promise<void>) {
  pending.add(task);
  void task.finally(() => pending.delete(task));
  return task;
}

/** Work that follows a usage write without holding the answer; flushAiUsage waits for it too. */
export function afterAiUsage(write: Promise<void>, next: () => Promise<void>) {
  void track(write.then(next).catch(() => { logger.warn("AI usage follow-up failed"); }));
}

/** Tests and graceful shutdown wait for in-flight usage writes. */
export async function flushAiUsage() {
  await Promise.all([...pending]);
}
