import {
  callLuaResponsesAPI,
  callLuaResponsesAPIStream,
  LuaProviderError,
} from "../lume-lua-provider";
import { aiConfigFor, type AiTextPurpose } from "./purposes";
import { recordAiUsage, usageFromOpenAI } from "./usage";

export * from "./purposes";
export * from "./pricing";
export * from "./usage";

type ResponsesResult = { id?: string; output_text?: unknown; output?: unknown; usage?: unknown };
type StreamCallbacks = { onText: (text: string) => void; onStatus: (message: string) => void };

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
): Promise<ResponsesResult> {
  const config = aiConfigFor(purpose);
  const model = typeof body.model === "string" ? body.model : config.model;
  const started = performance.now();
  try {
    const result = await callLuaResponsesAPI(apiKey, {
      max_output_tokens: config.maxOutputTokens, ...body, model,
    }, signal) as ResponsesResult;
    void recordAiUsage({
      purpose, provider: config.provider, model,
      usage: usageFromOpenAI(result.usage), latencyMs: performance.now() - started, ok: true,
    });
    return result;
  } catch (error) {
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
): Promise<ResponsesResult> {
  const config = aiConfigFor(purpose);
  const model = typeof body.model === "string" ? body.model : config.model;
  const started = performance.now();
  try {
    const result = await callLuaResponsesAPIStream(apiKey, {
      max_output_tokens: config.maxOutputTokens, ...body, model,
    }, callbacks, signal) as ResponsesResult;
    void recordAiUsage({
      purpose, provider: config.provider, model,
      usage: usageFromOpenAI(result.usage), latencyMs: performance.now() - started, ok: true,
    });
    return result;
  } catch (error) {
    void recordAiUsage({
      purpose, provider: config.provider, model, usage: ZERO,
      latencyMs: performance.now() - started, ok: false, errorKind: errorKind(error),
    });
    throw error;
  }
}
export * from "./costs";
