import { randomUUID } from "node:crypto";
import WebSocket from "ws";
import { luaToolDefinitions } from "./lume-lua-tools";

export type RealtimeEvent = Record<string, unknown>;

export type VoiceSideband = {
  send(event: RealtimeEvent): void;
  onMessage(listener: (event: RealtimeEvent) => void): () => void;
  onClose(listener: () => void): () => void;
  close(): void;
};

export class VoiceProviderError extends Error {
  constructor(public readonly kind: "disabled" | "connect_failed") {
    super("Voice provider unavailable");
  }
}

const OPENAI_REALTIME_WS = "wss://api.openai.com/v1/realtime?model=";
const SESSION_READY_TIMEOUT_MS = 8_000;

export function luaVoiceModel(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.LUME_VOICE_MODEL?.trim();
  const model = configured || "gpt-realtime-2.1";
  if (!["gpt-realtime-2.1", "gpt-realtime-2.1-mini"].includes(model)) {
    throw new VoiceProviderError("disabled");
  }
  return model;
}

export function luaVoiceSessionConfig(input: {
  instructions: string;
  model: string;
}) {
  return {
    type: "realtime",
    model: input.model,
    instructions: input.instructions,
    output_modalities: ["audio"],
    max_output_tokens: 180,
    tool_choice: "auto",
    tools: luaToolDefinitions(),
    tracing: null,
    audio: {
      input: {
        format: { type: "audio/pcm", rate: 24_000 },
        transcription: { model: "gpt-realtime-whisper", language: "pt" },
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
      reject(new VoiceProviderError("connect_failed"));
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
          reject(new VoiceProviderError("connect_failed"));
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
              session?.audio?.input?.transcription?.model !== "gpt-realtime-whisper") {
            socket.close();
            reject(new VoiceProviderError("connect_failed"));
            return;
          }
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
      const onError = () => {
        cleanup();
        reject(new VoiceProviderError("connect_failed"));
      };
      const onClose = () => {
        if (settled) return;
        cleanup();
        reject(new VoiceProviderError("connect_failed"));
      };
      socket.on("message", onReady);
      socket.once("error", onError);
      socket.once("close", onClose);
      socket.send(JSON.stringify({
        type: "session.update",
        session,
      }));
    });

    socket.once("error", () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      reject(new VoiceProviderError("connect_failed"));
    });
  });
}
