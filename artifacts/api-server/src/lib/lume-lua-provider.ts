import { aiConfigFor } from "./ai/purposes";

// Compatibilidade: o modelo de cada uso agora vem de lib/ai/purposes.ts.
export const LUME_LUA_MODEL = aiConfigFor("conversa").model;
export const LUME_LUA_FAST_MODEL = aiConfigFor("rapido").model;

export class LuaProviderError extends Error {
  constructor(public readonly kind: "connection" | "response" | "invalid_json" | "stream_incomplete") {
    super("Lua provider unavailable");
  }
}

type LuaProviderStreamCallbacks = {
  onText: (text: string) => void;
  onStatus: (message: string) => void;
};

export function getLuaApiKey(): string | null {
  if (process.env.LUME_AI_ENABLED !== "true") return null;
  return process.env.LUME_OPENAI_API_KEY?.trim() || null;
}

/** Default limit for one call to the provider. An experiment can raise it per call (timeoutMs). */
export const LUA_PROVIDER_TIMEOUT_MS = 20_000;

export async function callLuaResponsesAPI(
  apiKey: string,
  body: Record<string, unknown>,
  signal?: AbortSignal,
  timeoutMs = LUA_PROVIDER_TIMEOUT_MS,
) {
  let response: Response;
  try {
    response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new LuaProviderError("connection");
  }
  if (!response.ok) throw new LuaProviderError("response");
  try {
    return await response.json() as { id?: string; output_text?: unknown; output?: unknown; usage?: unknown };
  } catch {
    throw new LuaProviderError("invalid_json");
  }
}

export async function callLuaResponsesAPIStream(
  apiKey: string,
  body: Record<string, unknown>,
  callbacks: LuaProviderStreamCallbacks,
  signal?: AbortSignal,
  timeoutMs = LUA_PROVIDER_TIMEOUT_MS,
) {
  let response: Response;
  try {
    const timeout = AbortSignal.timeout(timeoutMs);
    const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
    response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", Accept: "text/event-stream" },
      body: JSON.stringify({ ...body, stream: true }),
      signal: requestSignal,
    });
  } catch {
    throw new LuaProviderError("connection");
  }
  if (!response.ok) throw new LuaProviderError("response");
  if (!response.body) throw new LuaProviderError("stream_incomplete");

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const state: { completed: { id?: string; output_text?: unknown; output?: unknown } | null } = { completed: null };

  const processBlock = (block: string) => {
    const data = block.split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n");
    if (!data || data === "[DONE]") return;
    let event: Record<string, unknown>;
    try {
      event = JSON.parse(data) as Record<string, unknown>;
    } catch {
      throw new LuaProviderError("invalid_json");
    }
    if (event.type === "response.output_text.delta" && typeof event.delta === "string") {
      callbacks.onText(event.delta);
      return;
    }
    if (event.type === "response.output_item.added" && event.item && typeof event.item === "object") {
      const item = event.item as { type?: unknown; name?: unknown };
      if (item.type === "function_call") {
        callbacks.onStatus(item.name === "search_visible_tasks"
          ? "Estou olhando as tarefas que você pode ver…"
          : item.name === "prepare_day_plan" ? "Estou organizando esses passos para você…" : "Estou preparando uma proposta segura…");
      }
      if (item.type === "web_search_call") callbacks.onStatus("Estou pesquisando na internet…");
      return;
    }
    if (event.type === "response.completed" && event.response && typeof event.response === "object") {
      state.completed = event.response as { id?: string; output_text?: unknown; output?: unknown };
      return;
    }
    if (event.type === "response.failed" || event.type === "error") throw new LuaProviderError("response");
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() ?? "";
      for (const block of blocks) processBlock(block);
      if (done) break;
    }
    if (buffer.trim()) processBlock(buffer);
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    if (error instanceof LuaProviderError) throw error;
    throw new LuaProviderError("connection");
  }
  if (!state.completed) throw new LuaProviderError("stream_incomplete");
  return state.completed;
}
