import {
  callLuaResponsesAPI,
  callLuaResponsesAPIStream,
  LuaProviderError,
} from "../lume-lua-provider";
import { aiConfigFor, type AiTextPurpose } from "./purposes";
import { ECONOMY_REFUSED, reviewEconomy } from "./economy";
import { chosenAiModel } from "./models";
import {
  afterAiUsage, currentAiActor, currentAiMessage, nativeToolCallsFrom, promptPartsOf, recordAiUsage, usageFromOpenAI,
} from "./usage";

export * from "./purposes";
export * from "./pricing";
export * from "./economy";
export * from "./models";
export * from "./usage";

type ResponsesResult = { id?: string; output_text?: unknown; output?: unknown; usage?: unknown };
type StreamCallbacks = { onText: (text: string) => void; onStatus: (message: string) => void };
/**
 * `economy` marks a call made with the stored manual (decision 011). With a `body`, that body goes first and the
 * usual one is kept in hand: if OpenAI refuses it, the same message is answered the usual way.
 */
export type AiCallOptions = { timeoutMs?: number; economy?: { body?: Record<string, unknown>; onRefused?: () => void } };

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

/** Which model answers: explicit in the body → already serving this message → chosen on screen → configuration. */
async function modelFor(purpose: AiTextPurpose, body: Record<string, unknown>) {
  if (typeof body.model === "string") return { model: body.model, fallback: null };
  const standard = aiConfigFor(purpose).model;
  const message = currentAiMessage();
  const model = message?.models.get(purpose) ?? await chosenAiModel(purpose, currentAiActor()) ?? standard;
  message?.models.set(purpose, model);
  // A follow-up round continues what one model started, so it is never moved to another one.
  return { model, fallback: model !== standard && !body.previous_response_id ? standard : null };
}

async function measured(
  purpose: AiTextPurpose,
  body: Record<string, unknown>,
  signal: AbortSignal | undefined,
  send: (fullBody: Record<string, unknown>) => Promise<unknown>,
  alreadyAnswering: () => boolean,
  economy: AiCallOptions["economy"],
): Promise<ResponsesResult> {
  const config = aiConfigFor(purpose);
  const { model: first, fallback } = await modelFor(purpose, body);
  const refused = (error: unknown) => error instanceof LuaProviderError && error.kind === "response" && !signal?.aborted && !alreadyAnswering();
  const attempt = async (
    model: string, content: Record<string, unknown>, saving = false,
    record: (row: Parameters<typeof recordAiUsage>[0]) => void = (row) => { void recordAiUsage(row); },
  ): Promise<ResponsesResult> => {
    const fullBody = { max_output_tokens: config.maxOutputTokens, ...content, model };
    const promptParts = purpose === "conversa" || purpose === "rapido" ? promptPartsOf(content) : null;
    budgetGuard?.before({ purpose, model, body: fullBody });
    const started = performance.now();
    try {
      const result = await send(fullBody) as ResponsesResult;
      const usage = { ...usageFromOpenAI(result.usage), toolCalls: nativeToolCallsFrom(result.output) };
      budgetGuard?.after({ purpose, model, usage, ok: true });
      record({
        purpose, provider: config.provider, model, economy: saving || null,
        usage, latencyMs: performance.now() - started, ok: true, promptParts,
      });
      return result;
    } catch (error) {
      budgetGuard?.after({ purpose, model, usage: ZERO, ok: false });
      record({
        purpose, provider: config.provider, model, economy: saving || null, usage: ZERO,
        latencyMs: performance.now() - started, ok: false, errorKind: errorKind(error),
      });
      throw error;
    }
  };
  const usual = async () => {
    try {
      return await attempt(first, body);
    } catch (error) {
      // A model chosen on screen that OpenAI refuses must not leave anyone without an answer.
      if (!fallback || !refused(error)) throw error;
      currentAiMessage()?.models.set(purpose, fallback);
      return attempt(fallback, body);
    }
  };
  if (!economy) return usual();

  // Without an account behind it (a script, a test) the call is not everyday use, so it never moves the switch.
  const scope = currentAiActor()?.scope;
  let failure: Parameters<typeof recordAiUsage>[0] | null = null;
  const close = (row: Parameters<typeof recordAiUsage>[0]) => afterAiUsage(recordAiUsage(row), async () => { if (scope) await reviewEconomy(scope); });
  try {
    return await attempt(first, economy.body ?? body, true, (row) => { if (row.ok) close(row); else failure = row; });
  } catch (error) {
    // Only a refusal that the usual way survives is the economy's fault; anything else is OpenAI being down.
    let blame: string | null = null;
    try {
      if (!economy.body || !refused(error)) throw error;
      economy.onRefused?.();
      const answer = await usual();
      blame = ECONOMY_REFUSED;
      return answer;
    } finally {
      if (failure) close({ ...failure as Parameters<typeof recordAiUsage>[0], ...(blame ? { errorKind: blame } : {}) });
    }
  }
}

/**
 * Chamada de texto da Lua por finalidade. O modelo vem da escolha na tela ou da
 * configuração (models.ts, purposes.ts); o corpo traz só o que é nosso:
 * instruções, entrada e ferramentas. `model` e `max_output_tokens` no corpo
 * valem como exceção explícita.
 */
export async function aiGenerate(
  purpose: AiTextPurpose,
  apiKey: string,
  body: Record<string, unknown>,
  signal?: AbortSignal,
  options: AiCallOptions = {},
): Promise<ResponsesResult> {
  return measured(purpose, body, signal,
    (fullBody) => callLuaResponsesAPI(apiKey, fullBody, signal, options.timeoutMs), () => false, options.economy);
}

export async function aiGenerateStream(
  purpose: AiTextPurpose,
  apiKey: string,
  body: Record<string, unknown>,
  callbacks: StreamCallbacks,
  signal?: AbortSignal,
  options: AiCallOptions = {},
): Promise<ResponsesResult> {
  let answering = false;
  const watched = { ...callbacks, onText: (text: string) => { answering = true; callbacks.onText(text); } };
  return measured(purpose, body, signal,
    (fullBody) => callLuaResponsesAPIStream(apiKey, fullBody, watched, signal, options.timeoutMs), () => answering, options.economy);
}
export * from "./costs";
export * from "./cap";
