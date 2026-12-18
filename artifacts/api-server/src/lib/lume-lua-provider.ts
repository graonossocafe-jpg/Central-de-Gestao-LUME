export const LUME_LUA_MODEL = "gpt-6.2-astra";

export class LuaProviderError extends Error {
  constructor(public readonly kind: "connection" | "response" | "invalid_json") {
    super("Lua provider unavailable");
  }
}

export function getLuaApiKey(): string | null {
  if (process.env.LUME_AI_ENABLED !== "true") return null;
  return process.env.LUME_OPENAI_API_KEY?.trim() || null;
}

export async function callLuaResponsesAPI(apiKey: string, body: Record<string, unknown>) {
  let response: Response;
  try {
    response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw new LuaProviderError("connection");
  }
  if (!response.ok) throw new LuaProviderError("response");
  try {
    return await response.json() as { id?: string; output_text?: unknown; output?: unknown };
  } catch {
    throw new LuaProviderError("invalid_json");
  }
}
