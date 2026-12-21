import {
  callLuaResponsesAPI,
  callLuaResponsesAPIStream,
  LuaProviderError,
} from "../lume-lua-provider";
import { aiConfigFor, type AiTextPurpose } from "./purposes";
import { nativeToolCallsFrom, recordAiUsage, usageFromOpenAI } from "./usage";

export * from "./purposes";
export * from "./pricing";
export * from "./usage";

type ResponsesResult = { id?: string; output_text?: unknown; output?: unknown; usage?: unknown };
type StreamCallbacks = { onText: (text: string) => void; onStatus: (message: string) => void };
export type AiCallOptions = { timeoutMs?: number };

/**
 * Optional budget guard. Only an operator script (the conversation experiment) installs one; in the
 * running Central it stays empty. `before` runs ahead of every call with the exact body and may throw to
 * stop the call before anything is sent; `after` sees the real usage.
 */
export type AiBudgetGuard = {
  before: (call: { purpose: AiTextPurpose; model: string; body: Record<string, unknown> }) => void;
  after: (call: { purpose: AiTextPurpose; model: string; usage: ReturnType<typeof usageFromOpenAI>; ok: boolean }) => void;
};
let budgetGuard: AiBudgetGuard | null = null;
export function setAiBudgetGuard(guard: AiBudgetGuard | null) {
  budgetGuard = guard;
}

const ZERO = usageFromOpenAI(null);

function errorKind(error: unknown) {
  return error instanceof LuaProviderError ? error.kind : "unknown";
}

/**
 * Chamada de texto da Lua por finalidade. O modelo vem da configuração
 * (purposes.ts); o corpo traz só o que é nosso: instruções, entrada e ferramentas.
 * `model` e `max_output_tokens` no corpo valem como exceção explícita.
 */
export async function aiGenerate(
  purpose: AiTextPurpose,
  apiKey: string,
  body: Record<string, unknown>,
  signal?: AbortSignal,
  options: AiCallOptions = {},
): Promise<ResponsesResult> {
  const config = aiConfigFor(purpose);
  const model = typeof body.model === "string" ? body.model : config.model;
  const fullBody = { max_output_tokens: config.maxOutputTokens, ...body, model };
  budgetGuard?.before({ purpose, model, body: fullBody });
  const started = performance.now();
  try {
    const result = await callLuaResponsesAPI(apiKey, fullBody, signal, options.timeoutMs) as ResponsesResult;
    const usage = { ...usageFromOpenAI(result.usage), toolCalls: nativeToolCallsFrom(result.output) };
    budgetGuard?.after({ purpose, model, usage, ok: true });
    void recordAiUsage({
      purpose, provider: config.provider, model,
      usage, latencyMs: performance.now() - started, ok: true,
    });
    return result;
  } catch (error) {
    budgetGuard?.after({ purpose, model, usage: ZERO, ok: false });
    void recordAiUsage({
      purpose, provider: config.provider, model, usage: ZERO,
      latencyMs: performance.now() - started, ok: false, errorKind: errorKind(error),
    });
    throw error;
  }
}

export async function aiGenerateStream(
  purpose: AiTextPurpose,
  apiKey: string,
  body: Record<string, unknown>,
  callbacks: StreamCallbacks,
  signal?: AbortSignal,
  options: AiCallOptions = {},
): Promise<ResponsesResult> {
  const config = aiConfigFor(purpose);
  const model = typeof body.model === "string" ? body.model : config.model;
  const fullBody = { max_output_tokens: config.maxOutputTokens, ...body, model };
  budgetGuard?.before({ purpose, model, body: fullBody });
  const started = performance.now();
  try {
    const result = await callLuaResponsesAPIStream(apiKey, fullBody, callbacks, signal, options.timeoutMs) as ResponsesResult;
    const usage = { ...usageFromOpenAI(result.usage), toolCalls: nativeToolCallsFrom(result.output) };
    budgetGuard?.after({ purpose, model, usage, ok: true });
    void recordAiUsage({
      purpose, provider: config.provider, model,
      usage, latencyMs: performance.now() - started, ok: true,
    });
    return result;
  } catch (error) {
    budgetGuard?.after({ purpose, model, usage: ZERO, ok: false });
    void recordAiUsage({
      purpose, provider: config.provider, model, usage: ZERO,
      latencyMs: performance.now() - started, ok: false, errorKind: errorKind(error),
    });
    throw error;
  }
}
export * from "./costs";
