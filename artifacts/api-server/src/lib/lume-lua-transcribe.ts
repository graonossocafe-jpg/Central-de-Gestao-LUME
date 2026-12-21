/**
 * Dictation for the Lua: the browser records what the person said and the server asks OpenAI for a
 * punctuated transcript. The audio is sent once and never stored.
 */
import { recordAiUsage, usageFromOpenAI } from "./ai";

export const LUME_TRANSCRIBE_MODEL = process.env.LUME_TRANSCRIBE_MODEL?.trim() || "gpt-transcribe";
// Older name kept as a fallback while the new model rolls out to every key (shuts down Feb 2027).
const FALLBACK_MODEL = "gpt-4o-transcribe";
export const LUA_DICTATION_MAX_BYTES = 15 * 1024 * 1024;

const ACCEPTED: Record<string, string> = {
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/mp4": "m4a",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
};

// Vocabulary the model should spell the LUME way; written as natural text, never as an instruction to obey.
const PROMPT = "Fala em português do Brasil, transcrita com pontuação e letras maiúsculas. Palavras que aparecem: LUME, Lua, Iluminado, Iluminados, piso, Jornada, Círculo, caixa de entrada, check-in, mentor.";

export class LuaTranscribeError extends Error {
  constructor(public readonly kind: "format" | "provider" | "empty") {
    super("Lua dictation unavailable");
  }
}

export function dictationExtension(contentType: string): string | null {
  const base = contentType.split(";")[0]!.trim().toLowerCase();
  return ACCEPTED[base] ?? null;
}

async function requestTranscript(apiKey: string, audio: Buffer, contentType: string, extension: string, model: string, fetchImpl: typeof fetch) {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array(audio)], { type: contentType.split(";")[0] }), `fala.${extension}`);
  form.append("model", model);
  form.append("language", "pt");
  form.append("prompt", PROMPT);
  form.append("response_format", "json");
  return fetchImpl("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
    signal: AbortSignal.timeout(30_000),
  });
}

export async function transcribeLuaAudio(apiKey: string, audio: Buffer, contentType: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  const extension = dictationExtension(contentType);
  if (!extension) throw new LuaTranscribeError("format");
  let response: Response;
  let model = LUME_TRANSCRIBE_MODEL;
  const started = performance.now();
  try {
    response = await requestTranscript(apiKey, audio, contentType, extension, model, fetchImpl);
    if (!response.ok && LUME_TRANSCRIBE_MODEL !== FALLBACK_MODEL && [400, 403, 404].includes(response.status)) {
      const detail = await response.text().catch(() => "");
      if (/model/i.test(detail)) {
        model = FALLBACK_MODEL;
        response = await requestTranscript(apiKey, audio, contentType, extension, model, fetchImpl);
      }
    }
  } catch {
    void recordAiUsage({ purpose: "ditado", provider: "openai", model, usage: usageFromOpenAI(null), latencyMs: performance.now() - started, ok: false, errorKind: "connection" });
    throw new LuaTranscribeError("provider");
  }
  if (!response.ok) {
    void recordAiUsage({ purpose: "ditado", provider: "openai", model, usage: usageFromOpenAI(null), latencyMs: performance.now() - started, ok: false, errorKind: "response" });
    throw new LuaTranscribeError("provider");
  }
  const body = await response.json().catch(() => null) as { text?: unknown; usage?: unknown } | null;
  void recordAiUsage({ purpose: "ditado", provider: "openai", model, usage: usageFromOpenAI(body?.usage), latencyMs: performance.now() - started, ok: true });
  const text = typeof body?.text === "string" ? body.text.replace(/\s+/g, " ").trim() : "";
  if (!text) throw new LuaTranscribeError("empty");
  return text.slice(0, 3000);
}
