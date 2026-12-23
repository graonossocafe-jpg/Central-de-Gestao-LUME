import { randomUUID } from "node:crypto";
import WebSocket from "ws";
import { AI_VOICE_MODEL_DEFAULT, AI_VOICE_MODELS } from "./ai/models";
import { LUA_VOICE_SEARCH_TOOL } from "./lua-web-search";
import { luaToolDefinitions } from "./lume-lua-tools";

export type RealtimeEvent = Record<string, unknown>;

export type VoiceSideband = {
  send(event: RealtimeEvent): void;
  onMessage(listener: (event: RealtimeEvent) => void): () => void;
  onClose(listener: () => void): () => void;
  close(): void;
};

export class VoiceProviderError extends Error {
  /** Why the provider refused, in OpenAI's own words (never contains the key). Used for logs and a plain reason on screen. */
  constructor(public readonly kind: "disabled" | "connect_failed", public readonly detail = "") {
    super("Voice provider unavailable");
  }
}

/** A plain-language reason for the person who set up the Central, from the provider's refusal. */
export function voiceFailureReason(detail: string): string {
  const text = detail.toLowerCase();
  if (/401|invalid_api_key|incorrect api key|unauthorized/.test(text)) return "a chave da OpenAI não foi aceita para voz";
  if (/insufficient_quota|quota|billing|429/.test(text)) return "a conta da OpenAI está sem créditos ou no limite de uso";
  if (/model_not_found|does not exist|not have access|403|model/.test(text)) return "o modelo de voz não está liberado para esta chave da OpenAI";
  if (/timeout/.test(text)) return "a OpenAI demorou demais para responder";
  if (/session/.test(text)) return `a OpenAI não aceitou a configuração da ligação (${detail.slice(0, 200)})`;
  return detail ? `resposta da OpenAI: ${detail.slice(0, 160)}` : "a OpenAI não respondeu";
}

/** Turns what the person says into text; billed by the minute, apart from the voice model. */
export const LUA_VOICE_TRANSCRIPTION_MODEL = "gpt-realtime-whisper";
const OPENAI_REALTIME_WS = "wss://api.openai.com/v1/realtime?model=";
const SESSION_READY_TIMEOUT_MS = 8_000;

/** `chosen` is the model the owner picked on screen (lib/ai/models.ts); it wins over the environment. */
export function luaVoiceModel(env: NodeJS.ProcessEnv = process.env, chosen: string | null = null): string {
  const configured = chosen ?? env.LUME_VOICE_MODEL?.trim();
  const model = configured || AI_VOICE_MODEL_DEFAULT;
  if (!AI_VOICE_MODELS.some((option) => option.model === model)) {
    throw new VoiceProviderError("disabled");
  }
  return model;
}

export function luaVoiceSessionConfig(input: {
  instructions: string;
  model: string;
  /** The search tool is only announced to who may search right now. */
  webSearch?: boolean;
}) {
  return {
    type: "realtime",
    model: input.model,
    instructions: input.instructions,
    output_modalities: ["audio"],
    // Audio counts as output tokens (about 20 per spoken second): 180 cut her off mid-sentence.
    max_output_tokens: 1200,
    tool_choice: "auto",
    // The Realtime API refuses `strict` (a Responses-only field). Arguments are
    // still validated by each tool's strict schema on this server before running.
    tools: [
      ...luaToolDefinitions("voice").map(({ strict: _strict, ...tool }) => tool),
      ...(input.webSearch ? [LUA_VOICE_SEARCH_TOOL] : []),
    ],
    tracing: null,
    audio: {
      input: {
        format: { type: "audio/pcm", rate: 24_000 },
        transcription: { model: LUA_VOICE_TRANSCRIPTION_MODEL, language: "pt" },
        // The selected transcription model requires manual turns. The browser
        // relays PCM to this server; only this server may commit and respond.
        turn_detection: null,
      },
      output: { format: { type: "audio/pcm", rate: 24_000 }, voice: "marin" },
    },
  };
}

export function createOpenAIRealtimeConnection(input: {
  apiKey: string;
  safetyIdentifier: string;
  session: Record<string, unknown>;
}): Promise<VoiceSideband> {
  return new Promise((resolve, reject) => {
    const session = input.session;
    const model = typeof session.model === "string" ? session.model : "";
    const socket = new WebSocket(`${OPENAI_REALTIME_WS}${encodeURIComponent(model)}`, {
      headers: {
        Authorization: `Bearer ${input.apiKey}`,
        "OpenAI-Safety-Identifier": input.safetyIdentifier,
      },
      handshakeTimeout: SESSION_READY_TIMEOUT_MS,
      maxPayload: 1024 * 1024,
    });
    let settled = false;
    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      socket.close();
      reject(new VoiceProviderError("connect_failed", "timeout"));
    }, SESSION_READY_TIMEOUT_MS);

    socket.once("open", () => {
      const onReady = (raw: WebSocket.RawData) => {
        let event: RealtimeEvent;
        try {
          event = JSON.parse(raw.toString()) as RealtimeEvent;
        } catch {
          return;
        }
        if (event.type === "error") {
          cleanup();
          const upstream = (event.error ?? {}) as { code?: unknown; type?: unknown; message?: unknown };
          reject(new VoiceProviderError("connect_failed", [upstream.code, upstream.type, upstream.message]
            .filter((part) => typeof part === "string" && part).join(": ").slice(0, 300)));
        } else if (event.type === "session.updated") {
          cleanup();
          const session = event.session as {
            audio?: {
              input?: {
                turn_detection?: object | null;
                transcription?: { model?: string } | null;
              };
            };
          } | undefined;
          if (session?.audio?.input?.turn_detection !== null ||
              session?.audio?.input?.transcription?.model !== LUA_VOICE_TRANSCRIPTION_MODEL) {
            socket.close();
            reject(new VoiceProviderError("connect_failed", `session not accepted (turn_detection=${JSON.stringify(session?.audio?.input?.turn_detection ?? "ausente")}, transcription=${session?.audio?.input?.transcription?.model ?? "ausente"})`));
            return;
          }
          const keepAlive = setInterval(() => {
            if (socket.readyState === WebSocket.OPEN) socket.ping();
          }, 20_000);
          socket.once("close", () => clearInterval(keepAlive));
          resolve({
            send(message) {
              if (socket.readyState !== WebSocket.OPEN) throw new VoiceProviderError("connect_failed");
              socket.send(JSON.stringify(message));
            },
            onMessage(listener) {
              const handler = (message: WebSocket.RawData) => {
                try { listener(JSON.parse(message.toString()) as RealtimeEvent); } catch { /* Ignore malformed upstream events. */ }
              };
              socket.on("message", handler);
              return () => socket.off("message", handler);
            },
            onClose(listener) {
              const handler = () => listener();
              socket.on("close", handler);
              socket.on("error", handler);
              return () => {
                socket.off("close", handler);
                socket.off("error", handler);
              };
            },
            close() {
              if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) socket.close();
            },
          });
        }
      };
      const cleanup = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        socket.off("message", onReady);
        socket.off("error", onError);
        socket.off("close", onClose);
      };
      const onError = (error: Error) => {
        cleanup();
        reject(new VoiceProviderError("connect_failed", error.message.slice(0, 300)));
      };
      const onClose = (code: number, reason: Buffer) => {
        if (settled) return;
        cleanup();
        reject(new VoiceProviderError("connect_failed", `closed ${code} ${reason.toString().slice(0, 200)}`.trim()));
      };
      socket.on("message", onReady);
      socket.once("error", onError);
      socket.once("close", onClose);
      socket.send(JSON.stringify({
        type: "session.update",
        session,
      }));
    });

    socket.once("error", (error: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      reject(new VoiceProviderError("connect_failed", error.message.slice(0, 300)));
    });
  });
}
