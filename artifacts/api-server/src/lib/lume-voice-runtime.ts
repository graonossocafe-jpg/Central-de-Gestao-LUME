import { orderAcrossTurns, voiceActionMessage, type LuaVoiceTurn } from "./lua-when";
import { z } from "zod";
import { aiGenerate } from "./ai";
import { containsCareRiskSignal } from "./lume-floor-messages";
import { logger } from "./logger";
import type { RealtimeEvent, VoiceSideband } from "./lume-voice-provider";
import { LUA_VOICE_SEARCH_NAME, type LuaSource } from "./lua-web-search";
import { isLuaParallelReadTool, LUA_EDIT_TOOLS, LUA_SILENT_WRITE_REFUSAL, LUA_SILENT_WRITES, type LuaToolName } from "./lume-lua-tools";
import { runLuaCallsInReadBatches } from "./lume-lua-tool-batches";
import { heardPart, isVoiceNoise } from "./lume-voice-turns";
import { safeStackFrames } from "./error-stack";
import type { LuaLatencyMetric } from "./lume-lua-latency";

export const LUA_VOICE_MAX_CALL_SECONDS = 10 * 60;
export const LUA_VOICE_MAX_BETA_PARTICIPANTS = 10;
/** The call is the most expensive use of the Lua: 5 minutes a day keep each person under the monthly limit (decision 012). */
const LUA_VOICE_DAILY_MINUTES_DEFAULT = 5;

export function luaVoiceDailyLimitMinutes(env: NodeJS.ProcessEnv = process.env): number {
  const value = Number(env.LUME_VOICE_DAILY_LIMIT_MINUTES ?? LUA_VOICE_DAILY_MINUTES_DEFAULT);
  return Number.isInteger(value) && value >= 1 && value <= LUA_VOICE_MAX_DAILY_MINUTES ? value : LUA_VOICE_DAILY_MINUTES_DEFAULT;
}

/** The day's limit of one person: the general one plus what the team released for her today. */
export const LUA_VOICE_MAX_DAILY_MINUTES = 60;
export const LUA_VOICE_EXTRA_STEP_MINUTES = 10;

export function luaVoicePersonLimitMinutes(access: { extraDate: string | null; extraMinutes: number | null } | null | undefined, day: string): number {
  const extra = access?.extraDate === day ? access.extraMinutes ?? 0 : 0;
  return Math.min(LUA_VOICE_MAX_DAILY_MINUTES, luaVoiceDailyLimitMinutes() + extra);
}

export function luaVoiceFeatureEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.LUME_VOICE_ENABLED === "true" && env.LUME_AI_ENABLED === "true";
}

export type LuaVoiceEvent = {
  sequence: number;
  type: "ready" | "input_caption" | "output_caption" | "warning" | "care_alert" | "tool_result" | "ended" | "error"
    /** What the microphone caught was not for her: she goes on from where she stopped. */
    | "resume"
    /** The person really spoke: what was left of her reply is dropped. */
    | "interrupted"
    /** She is looking on the internet; "sources" closes it, with the pages the answer came from (or none). */
    | "searching"
    | "sources";
  text?: string;
  /** Which speech a caption belongs to, so a noise line can leave the screen. */
  itemId?: string;
  secondsRemaining?: number;
  careUrgent?: boolean;
  summary?: string | null;
  suggestOrganizeDay?: boolean;
  durationSeconds?: number;
  action?: { id: string; action: string; title: string; createdAt: string; expiresAt: string; undone: boolean } | null;
  proposal?: unknown;
  sources?: LuaSource[];
};

export { voiceActionMessage, type LuaVoiceTurn };

const summarySchema = z.object({
  summary: z.string().trim().min(1).max(700),
  suggestOrganizeDay: z.boolean(),
}).strict();

/** Used when nothing of the call can be kept; it says nothing, so it never becomes a memory. */
export const LUA_VOICE_GENERIC_SUMMARY = "A ligação terminou. Você pode continuar pelo chat quando fizer sentido.";

const unsafeSummary = /(suic[ií]d|autoles|se matar|se machucar|se cortar|tirar a (?:pr[oó]pria )?vida|vontade de morrer|quer(?:ia|er)? morrer|\bsenhas?\b)/i;

function redactSummary(value: string) {
  return value
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[contato removido]")
    .replace(/\b(?:\+?55\s*)?(?:\(?\d{2}\)?\s*)?(?:9?\d{4})[-.\s]?\d{4}\b/g, "[contato removido]")
    .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, "[dado removido]");
}

function voiceSentences(value: string): string[] {
  return value.split(/(?<=[.!?…])\s+/).map((sentence) => sentence.trim()).filter(Boolean);
}

export async function summarizeLuaVoiceCall(apiKey: string, turns: LuaVoiceTurn[]) {
  const safeTurns = turns.slice(-24).map(({ role, content }) => ({
    role,
    content: redactSummary(content.slice(0, 1200)),
  })).filter(({ content }) => content.trim());
  if (!safeTurns.length) {
    return { summary: LUA_VOICE_GENERIC_SUMMARY, suggestOrganizeDay: false };
  }
  const result = await aiGenerate("resumo_voz", apiKey, {
    instructions: [
      "Resuma em português do Brasil, em duas a quatro frases curtas (até 600 caracteres), para que a conversa possa ser retomada depois.",
      "Comece pelo assunto principal, com os detalhes concretos que a pessoa contou; depois o que ela decidiu, o que ficou em aberto e o próximo passo, se houver.",
      "Use somente a conversa recebida. Uma fala da Lua que termina em reticências foi interrompida. Não inclua o nome da pessoa, e-mails, telefones, documentos, senhas, promessas nem falas sobre querer morrer ou se machucar.",
      "Se a pessoa contou algo da própria saúde que importa para o assunto, registre em uma frase neutra, como ela disse, sem interpretar nem aconselhar.",
      "Marque suggestOrganizeDay true apenas quando a conversa indicar que a pessoa falou de tarefas ou quer colocar passos em ordem.",
      "Não julgue nem cobre. O resumo será mostrado somente à própria pessoa e não será enviado à mentoria.",
    ].join(" "),
    input: JSON.stringify({ turns: safeTurns }),
    tools: [{
      type: "function",
      name: "summarize_voice_call",
      description: "Gera um resumo privado e curto da ligação.",
      strict: true,
      parameters: {
        type: "object",
        properties: { summary: { type: "string" }, suggestOrganizeDay: { type: "boolean" } },
        required: ["summary", "suggestOrganizeDay"],
        additionalProperties: false,
      },
    }],
    tool_choice: { type: "function", name: "summarize_voice_call" },
    max_output_tokens: 320,
  });
  const outputs = Array.isArray(result.output) ? result.output as Array<Record<string, unknown>> : [];
  const tool = outputs.find((item) => item.type === "function_call" && item.name === "summarize_voice_call");
  if (typeof tool?.arguments !== "string") throw new Error("invalid_voice_summary");
  const parsed = summarySchema.safeParse(JSON.parse(tool.arguments) as unknown);
  if (!parsed.success) return { summary: LUA_VOICE_GENERIC_SUMMARY, suggestOrganizeDay: false };
  // One sensitive sentence leaves alone; the rest of the subject is still remembered.
  const kept = voiceSentences(parsed.data.summary).filter((sentence) => !unsafeSummary.test(sentence) && !containsCareRiskSignal(sentence)).join(" ");
  return { summary: kept ? redactSummary(kept) : LUA_VOICE_GENERIC_SUMMARY, suggestOrganizeDay: parsed.data.suggestOrganizeDay };
}

type CallCallbacks = {
  classifyRisk: (transcript: string) => Promise<boolean>;
  executeTool: (
    name: LuaToolName | typeof LUA_VOICE_SEARCH_NAME,
    args: Record<string, unknown>,
    toolCallId: string,
    message: string,
  ) => Promise<{ output: unknown; action?: LuaVoiceEvent["action"]; proposal?: unknown; sources?: LuaSource[] }>;
  onRisk: () => Promise<{ reply: string; notified: boolean }>;
  summarize: (turns: LuaVoiceTurn[]) => Promise<{ summary: string; suggestOrganizeDay: boolean }>;
  hangup: () => Promise<void>;
  persist: (callId: string, startedAt: Date, alertTriggered: boolean) => Promise<number>;
  onLatency?: (metric: LuaLatencyMetric, durationMs: number, traceId?: string) => void;
  /** Token counters of each finished spoken reply (no content). */
  onUsage?: (usage: unknown) => void;
  /** How long the person spoke in each turn; turning it into text is billed by the minute. */
  onHeard?: (seconds: number) => void;
  onFinished?: (callId: string) => void;
};

export type ActiveLuaVoiceCall = {
  callId: string;
  scope: string;
  participantHash: string;
  startedAt: Date;
  expiresAt: Date;
  sideband: VoiceSideband;
  callbacks: CallCallbacks;
  privateName: string;
};

/** `heard` is where the person's own speaker stopped; `spokenMs`, what had been sent to her by then. */
type SentTurn = {
  seconds: number;
  heard: { itemId: string; ms: number } | null;
  spokenMs: Map<string, number>;
  traceId: string;
  startedAt: number;
};

type PendingVoiceToolCall = {
  /** The person's turn that asked for it: a call from a reply that was cut is never carried out later. */
  turn: number;
  callId: string;
  name: string;
  rawArguments: string;
};

type RuntimeState = ActiveLuaVoiceCall & {
  sequence: number;
  events: LuaVoiceEvent[];
  listeners: Set<(event: LuaVoiceEvent) => void>;
  partialInputs: Map<string, string>;
  assistantOutputs: Map<string, string>;
  turns: LuaVoiceTurn[];
  alertTriggered: boolean;
  ending: Promise<{ summary: string | null; suggestOrganizeDay: boolean; durationSeconds: number; pendingProposal?: unknown | null }> | null;
  timeoutTimers: ReturnType<typeof setTimeout>[];
  removeSidebandListener: (() => void) | null;
  removeSidebandCloseListener: (() => void) | null;
  removeClientListeners: (() => void) | null;
  client: { send(data: string): void; close(): void } | null;
  inputBufferHasAudio: boolean;
  inputBytes: number;
  turnBytes: number;
  /** Turns already sent and not yet transcribed, oldest first. */
  sentTurns: SentTurn[];
  /** Replies the person may still be listening to: how much audio of each one was sent to her. */
  spoken: Map<string, { ms: number; turn: LuaVoiceTurn | null }>;
  /** Replies cut by the person; whatever still arrives from them is ignored. */
  silenced: Set<string>;
  /** Someone spoke while a reply was still being made: the next one starts when it closes. */
  replyWaiting: boolean;
  careRetry: boolean;
  careRequest: RealtimeEvent | null;
  unheardInARow: number;
  audioWindowAt: number;
  audioFramesInWindow: number;
  assistantSpeaking: boolean;
  turnToolCalls: number;
  responseHasToolCall: boolean;
  pendingToolCalls: PendingVoiceToolCall[];
  /** Counts what the person really said (noise does not count), and which of those turns the open reply answers. */
  personTurn: number;
  replyTurn: number;
  /** Web pages were read in this turn: nothing is written down on her own account after that. */
  turnSearched: boolean;
  processedToolCallIds: Set<string>;
  pendingProposal: unknown | null;
  turnStartedAt: number | null;
  firstSpeechRecorded: boolean;
  firstAudioRecorded: boolean;
  turnSequence: number;
  activeTurnTraceId: string | null;
  turnTotalStartedAt: number | null;
  careResponsePending: boolean;
  riskGate: Promise<boolean | null> | null;
};

const MAX_AUDIO_CHUNK_BASE64 = 16_384;
const MAX_AUDIO_BYTES_PER_CALL = 32 * 1024 * 1024;
const MAX_AUDIO_FRAMES_PER_SECOND = 60;
/** 24 kHz, 16-bit, mono. */
const PCM_BYTES_PER_SECOND = 48_000;
/** If the provider never closes the cut reply, the person still gets an answer. */
const REPLY_WAIT_MS = 3_000;
const MAX_UNHEARD_IN_A_ROW = 3;
const LUA_VOICE_CUT_ACTION = "A pessoa interrompeu antes desta ação, então ela não foi feita. Só faça se ela ainda quiser.";

/** Where the browser says playback stopped. Only a position: it cannot name anything to say or do. */
function readHeard(value: unknown): SentTurn["heard"] | undefined {
  if (value === undefined || value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) return undefined;
  const { itemId, ms, ...rest } = value as Record<string, unknown>;
  if (Object.keys(rest).length || typeof itemId !== "string" || !/^[\w-]{1,100}$/.test(itemId)) return undefined;
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms < 0 || ms > 600_000) return undefined;
  return { itemId, ms: Math.floor(ms) };
}

export class LuaVoiceRuntime {
  private readonly calls = new Map<string, RuntimeState>();
  private readonly finished = new Map<string, {
    reply: { summary: string | null; suggestOrganizeDay: boolean; durationSeconds: number; pendingProposal?: unknown | null };
    expiresAt: number;
  }>();

  addCall(call: ActiveLuaVoiceCall): void {
    const state: RuntimeState = {
      ...call,
      sequence: 0,
      events: [],
      listeners: new Set(),
      partialInputs: new Map(),
      assistantOutputs: new Map(),
      turns: [],
      alertTriggered: false,
      ending: null,
      timeoutTimers: [],
      removeSidebandListener: null,
      removeSidebandCloseListener: null,
      removeClientListeners: null,
      client: null,
      inputBufferHasAudio: false,
      inputBytes: 0,
      turnBytes: 0,
      sentTurns: [],
      spoken: new Map(),
      silenced: new Set(),
      replyWaiting: false,
      careRetry: false,
      careRequest: null,
      unheardInARow: 0,
      audioWindowAt: Date.now(),
      audioFramesInWindow: 0,
      assistantSpeaking: false,
      turnToolCalls: 0,
      responseHasToolCall: false,
      pendingToolCalls: [],
      personTurn: 0,
      replyTurn: 0,
      turnSearched: false,
      processedToolCallIds: new Set(),
      pendingProposal: null,
      turnStartedAt: null,
      firstSpeechRecorded: false,
      firstAudioRecorded: false,
      turnSequence: 0,
      activeTurnTraceId: null,
      turnTotalStartedAt: null,
      careResponsePending: false,
      riskGate: null,
    };
    this.calls.set(state.callId, state);
    state.removeSidebandListener = state.sideband.onMessage((event) => { void this.handleEvent(state, event); });
    state.removeSidebandCloseListener = state.sideband.onClose(() => {
      if (state.ending) return;
      this.emit(state, { type: "error", text: "A conexão caiu. Você pode continuar pelo chat." });
      void this.end(state.callId, "error", "provider_closed");
    });
    const now = Date.now();
    const warningDelay = state.expiresAt.getTime() - now - 60_000;
    if (warningDelay >= 0) {
      state.timeoutTimers.push(setTimeout(() => {
        if (!state.ending) this.emit(state, { type: "warning", text: "Falta cerca de um minuto para encerrar.", secondsRemaining: 60 });
      }, warningDelay));
    }
    state.timeoutTimers.push(setTimeout(() => { void this.end(state.callId, "timeout"); },
      Math.max(0, state.expiresAt.getTime() - now)));
    this.emit(state, { type: "ready", text: "A Lua está aqui com você." });
  }

  getCall(callId: string): RuntimeState | undefined {
    return this.calls.get(callId);
  }

  isCallOwnedBy(callId: string, scope: string, participantHash: string): boolean {
    const state = this.calls.get(callId);
    return Boolean(state && state.scope === scope && state.participantHash === participantHash && !state.ending);
  }

  attachAudioClient(callId: string, client: { send(data: string): void; close(): void }): boolean {
    const state = this.calls.get(callId);
    if (!state || state.ending || state.client) return false;
    state.client = client;
    const removeEvents = this.subscribe(callId, (event) => {
      try { client.send(JSON.stringify({ type: "event", event })); } catch { /* closed client */ }
    });
    const removeAudio = state.sideband.onMessage((event) => {
      if (event.type !== "response.output_audio.delta" || typeof event.delta !== "string") return;
      if (event.delta.length > 48_000) return;
      const itemId = typeof event.item_id === "string" ? event.item_id : "current";
      if (state.silenced.has(itemId)) return;
      const spoken = state.spoken.get(itemId) ?? { ms: 0, turn: null };
      spoken.ms += Math.floor(event.delta.length * 3 / 4) / PCM_BYTES_PER_SECOND * 1_000;
      state.spoken.set(itemId, spoken);
      if (!state.firstSpeechRecorded && state.turnStartedAt !== null) {
        state.firstSpeechRecorded = true;
        state.callbacks.onLatency?.("voice_first_speech", performance.now() - state.turnStartedAt, state.activeTurnTraceId ?? undefined);
      }
      if (!state.firstAudioRecorded && state.turnTotalStartedAt !== null) {
        state.firstAudioRecorded = true;
        state.callbacks.onLatency?.("voice_first_audio", performance.now() - state.turnTotalStartedAt, state.activeTurnTraceId ?? undefined);
      }
      try { client.send(JSON.stringify({ type: "audio", audio: event.delta, sampleRate: 24_000, itemId })); } catch { /* closed client */ }
    });
    state.removeClientListeners = () => {
      removeEvents?.();
      removeAudio();
    };
    try {
      client.send(JSON.stringify({ type: "connected" }));
    } catch {
      state.removeClientListeners();
      state.removeClientListeners = null;
      state.client = null;
      return false;
    }
    return true;
  }

  handleAudioClientMessage(callId: string, data: string): void {
    const state = this.calls.get(callId);
    if (!state || state.ending || !state.client) return;
    if (data.length > MAX_AUDIO_CHUNK_BASE64 + 100) {
      void this.end(callId, "error", "invalid_message");
      return;
    }
    let message: unknown;
    try { message = JSON.parse(data); } catch { void this.end(callId, "error", "invalid_message"); return; }
    if (!message || typeof message !== "object" || Array.isArray(message)) {
      void this.end(callId, "error", "invalid_message");
      return;
    }
    const record = message as Record<string, unknown>;
    if (record.type === "audio" && Object.keys(record).every((key) => ["type", "audio"].includes(key))) {
      const audio = record.audio;
      if (typeof audio !== "string" || !audio.length || audio.length > MAX_AUDIO_CHUNK_BASE64 ||
          audio.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(audio)) {
        void this.end(callId, "error", "invalid_message");
        return;
      }
      const now = Date.now();
      if (now - state.audioWindowAt >= 1_000) {
        state.audioWindowAt = now;
        state.audioFramesInWindow = 0;
      }
      state.audioFramesInWindow += 1;
      const byteLength = Math.floor(audio.length * 3 / 4);
      state.inputBytes += byteLength;
      // A burst after a stalled tab only loses that sound; it does not drop the call.
      if (state.audioFramesInWindow > MAX_AUDIO_FRAMES_PER_SECOND) return;
      if (state.inputBytes > MAX_AUDIO_BYTES_PER_CALL) {
        void this.end(callId, "error", "audio_limit");
        return;
      }
      try {
        // Sound alone never cuts the Lua off: the browser pauses her and the transcription decides.
        state.sideband.send({ type: "input_audio_buffer.append", audio });
        state.inputBufferHasAudio = true;
        state.turnBytes += byteLength;
      } catch {
        void this.end(callId, "error", "provider_send");
      }
      return;
    }
    const heard = record.type === "commit" ? readHeard(record.heard) : undefined;
    if (heard !== undefined && Object.keys(record).every((key) => ["type", "heard"].includes(key))) {
      if (!state.inputBufferHasAudio) {
        this.emit(state, { type: "resume" });
        return;
      }
      state.inputBufferHasAudio = false;
      const turnSequence = ++state.turnSequence;
      state.sentTurns.push({
        seconds: state.turnBytes / PCM_BYTES_PER_SECOND,
        heard,
        spokenMs: new Map([...state.spoken].map(([itemId, { ms }]) => [itemId, ms])),
        traceId: `${state.callId}:turn:${turnSequence}`,
        startedAt: performance.now(),
      });
      state.turnBytes = 0;
      try { state.sideband.send({ type: "input_audio_buffer.commit" }); }
      catch { void this.end(callId, "error", "provider_send"); }
      return;
    }
    if (record.type === "end" && Object.keys(record).length === 1) {
      void this.end(callId, "participant");
      return;
    }
    // The browser may relay PCM and request a turn boundary only. It cannot
    // submit transcripts, tools, response.create, or arbitrary events.
    void this.end(callId, "error", "invalid_message");
  }

  getFinished(callId: string) {
    const result = this.finished.get(callId);
    if (!result || result.expiresAt <= Date.now()) {
      this.finished.delete(callId);
      return undefined;
    }
    return result.reply;
  }

  subscribe(callId: string, listener: (event: LuaVoiceEvent) => void, afterSequence = 0): (() => void) | null {
    const state = this.calls.get(callId);
    if (!state) return null;
    for (const event of state.events) if (event.sequence > afterSequence) listener(event);
    state.listeners.add(listener);
    return () => state.listeners.delete(listener);
  }

  async end(callId: string, reason: "participant" | "timeout" | "care" | "error" = "participant", cause = "unknown") {
    const state = this.calls.get(callId);
    if (!state) return this.getFinished(callId) ?? null;
    if (state.ending) return state.ending;
    // Why a call dropped, in one word: never what was said.
    if (reason === "error") {
      logger.warn({ cause, seconds: Math.round((Date.now() - state.startedAt.getTime()) / 1_000) }, "Lua voice call dropped");
    }
    state.ending = this.finish(state, reason);
    return state.ending;
  }

  private async handleEvent(state: RuntimeState, event: RealtimeEvent) {
    if (state.ending) return;
    if (event.type === "conversation.item.input_audio_transcription.delta") {
      const itemId = typeof event.item_id === "string" ? event.item_id : "current";
      const delta = typeof event.delta === "string" ? event.delta : "";
      if (!delta) return;
      const next = `${state.partialInputs.get(itemId) ?? ""}${delta}`.slice(-4000);
      state.partialInputs.set(itemId, next);
      this.emit(state, { type: "input_caption", text: delta, itemId });
      if (containsCareRiskSignal(next)) {
        try { state.sideband.send({ type: "response.cancel" }); } catch { /* no response is currently active */ }
        await this.triggerCare(state, next);
      }
      return;
    }
    if (event.type === "conversation.item.input_audio_transcription.completed") {
      const itemId = typeof event.item_id === "string" ? event.item_id : "current";
      const transcript = (typeof event.transcript === "string" ? event.transcript : state.partialInputs.get(itemId) ?? "").trim();
      state.partialInputs.delete(itemId);
      const sent = state.sentTurns.shift() ?? {
        seconds: 0,
        heard: null,
        spokenMs: new Map(),
        traceId: `${state.callId}:turn:unknown`,
        startedAt: performance.now(),
      };
      state.callbacks.onLatency?.("voice_transcription", performance.now() - sent.startedAt, sent.traceId);
      const billed = event.usage as { type?: unknown; seconds?: unknown } | null | undefined;
      const seconds = billed?.type === "duration" && typeof billed.seconds === "number" ? billed.seconds : sent.seconds;
      try { state.callbacks.onHeard?.(seconds); } catch { /* usage is telemetry only */ }
      if (state.ending || state.alertTriggered) return;
      state.unheardInARow = 0;
      if (isVoiceNoise(transcript, this.beingSaid(state, sent))) {
        this.ignoreNoise(state, itemId);
        return;
      }
      this.interrupt(state, sent);
      state.personTurn += 1;
      state.turns.push({ role: "user", content: transcript });
      state.turnStartedAt = performance.now();
      state.turnTotalStartedAt = sent.startedAt;
      state.activeTurnTraceId = sent.traceId;
      state.firstSpeechRecorded = false;
      state.firstAudioRecorded = false;
      state.turnToolCalls = 0;
      state.turnSearched = false;
      state.processedToolCallIds.clear();
      if (containsCareRiskSignal(transcript)) {
        try { state.sideband.send({ type: "response.cancel" }); } catch { /* no response is currently active */ }
        await this.triggerCare(state, transcript);
        return;
      }
      state.riskGate = state.callbacks.classifyRisk(transcript).then(async (risk) => {
        if (state.ending || !risk) return false;
        try { state.sideband.send({ type: "response.cancel" }); } catch { /* response may not have started yet */ }
        await this.triggerCare(state, transcript);
        return true;
      }).catch((error) => {
        logger.warn({
          errorName: error instanceof Error ? error.name : "unknown",
          stack: safeStackFrames(error),
        }, "Lua voice care classifier failed; write tools are blocked for this turn");
        return null;
      });
      await this.requestReply(state);
      return;
    }
    if (event.type === "response.function_call_arguments.done") {
      const callId = typeof event.call_id === "string" ? event.call_id : "";
      const name = typeof event.name === "string" ? event.name : "";
      const rawArguments = typeof event.arguments === "string" ? event.arguments : "";
      if (!callId || !name || state.processedToolCallIds.has(callId)) return;
      state.processedToolCallIds.add(callId);
      state.responseHasToolCall = true;
      state.pendingToolCalls.push({ turn: state.replyTurn, callId, name, rawArguments });
      return;
    }
    if (event.type === "conversation.item.input_audio_transcription.failed") {
      const itemId = typeof event.item_id === "string" ? event.item_id : "current";
      state.partialInputs.delete(itemId);
      state.sentTurns.shift();
      state.unheardInARow += 1;
      // What was not understood was not checked for care either, so it is never answered: she asks again.
      if (state.unheardInARow < MAX_UNHEARD_IN_A_ROW) {
        this.ignoreNoise(state, itemId, "Não entendi essa. Pode repetir?");
        return;
      }
      this.emit(state, { type: "error", text: "Não consegui entender essa fala com segurança. Você pode tentar pelo chat." });
      await this.end(state.callId, "error", "transcription_failed");
      return;
    }
    if (event.type === "response.output_audio_transcript.delta") {
      const itemId = typeof event.item_id === "string" ? event.item_id : "current";
      const delta = typeof event.delta === "string" ? event.delta : "";
      if (!delta || state.silenced.has(itemId)) return;
      state.assistantOutputs.set(itemId, `${state.assistantOutputs.get(itemId) ?? ""}${delta}`.slice(-4000));
      this.emit(state, { type: "output_caption", text: delta, itemId });
      return;
    }
    if (event.type === "response.output_audio_transcript.done") {
      const itemId = typeof event.item_id === "string" ? event.item_id : "current";
      const transcript = typeof event.transcript === "string" ? event.transcript.trim() : state.assistantOutputs.get(itemId)?.trim();
      state.assistantOutputs.delete(itemId);
      if (!transcript || state.silenced.has(itemId)) return;
      const turn: LuaVoiceTurn = { role: "assistant", content: transcript };
      state.turns.push(turn);
      const spoken = state.spoken.get(itemId);
      if (spoken) spoken.turn = turn;
      return;
    }
    if (event.type === "response.created") {
      state.assistantSpeaking = true;
      state.responseHasToolCall = false;
      return;
    }
    if (event.type === "response.done" || event.type === "response.cancelled") {
      state.assistantSpeaking = false;
      const responseStatus = event.response && typeof event.response === "object"
        ? (event.response as { status?: unknown }).status
        : undefined;
      if (event.type === "response.done" && event.response && typeof event.response === "object") {
        const usage = (event.response as { usage?: unknown }).usage;
        if (usage) {
          try { state.callbacks.onUsage?.(usage); } catch { /* usage is telemetry only */ }
        }
      }
      const responseOutput = event.response && typeof event.response === "object"
        ? (event.response as { output?: unknown }).output
        : undefined;
      const hasMoreTools = state.responseHasToolCall || (Array.isArray(responseOutput) && responseOutput.some((item) =>
        Boolean(item && typeof item === "object" && (item as { type?: unknown }).type === "function_call")));
      state.responseHasToolCall = false;
      if (event.type === "response.done" && responseStatus !== "cancelled" && !hasMoreTools &&
          state.activeTurnTraceId && state.turnTotalStartedAt !== null) {
        state.callbacks.onLatency?.("voice_turn_total", performance.now() - state.turnTotalStartedAt, state.activeTurnTraceId);
        state.activeTurnTraceId = null;
        state.turnTotalStartedAt = null;
      }
      // A canceled normal reply also arrives as response.done; only the spoken care reply may end the call.
      if (state.careResponsePending && event.type === "response.done" && responseStatus !== "cancelled") {
        state.careResponsePending = false;
        await this.end(state.callId, "care");
        return;
      }
      if (state.careRetry && state.careRequest) {
        state.careRetry = false;
        try { state.sideband.send(state.careRequest); } catch { await this.end(state.callId, "care"); }
        return;
      }
      if (state.pendingToolCalls.length) {
        if (state.alertTriggered || state.ending) {
          state.pendingToolCalls = [];
          return;
        }
        await this.executePendingToolCalls(state);
        return;
      }
      if (state.replyWaiting) await this.requestReply(state);
      return;
    }
    if (event.type === "error") {
      // A refused request (such as canceling a reply that had just finished) leaves the session open;
      // a lost session also closes the connection, which ends the call by itself.
      const upstream = (event.error ?? {}) as { type?: unknown; code?: unknown };
      if (upstream.type === "invalid_request_error") {
        logger.warn({ code: typeof upstream.code === "string" ? upstream.code : "unknown" }, "Lua voice request refused; the call goes on");
        if (upstream.code === "conversation_already_has_active_response") {
          state.assistantSpeaking = true;
          // The reply still open is an older one, so what it asks for is not done in this turn.
          state.replyTurn = -1;
          if (state.careResponsePending) state.careRetry = true;
          else this.waitToReply(state);
        }
        return;
      }
      this.emit(state, { type: "error", text: "A conexão caiu. Você pode continuar pelo chat." });
      await this.end(state.callId, "error", `provider_${typeof upstream.type === "string" ? upstream.type : "error"}`.slice(0, 80));
    }
  }

  private async executePendingToolCalls(state: RuntimeState): Promise<void> {
    const calls = state.pendingToolCalls.splice(0);
    let carriedOut = false;
    const results = await runLuaCallsInReadBatches(calls, (call) => isLuaParallelReadTool(call.name), async (call) => {
      const { callId, name, rawArguments } = call;
      const cutOff = () => call.turn !== state.personTurn;
      const notDone = { callId, output: { error: LUA_VOICE_CUT_ACTION } };
      if (cutOff()) return notDone;
      carriedOut = true;
      const toolStartedAt = performance.now();
      let output: unknown;
      let action: LuaVoiceEvent["action"];
      let proposal: unknown;
      let searching = false;
      let sources: LuaSource[] = [];
      try {
        if (state.alertTriggered || state.ending) return null;
        if (state.turnToolCalls >= 5) {
          throw new Error("A Lua chegou ao limite de cinco ações nesta fala. Continue em outra mensagem.");
        }
        state.turnToolCalls += 1;
        const parsed = JSON.parse(rawArguments) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          throw new Error("Não consegui validar os dados desta ação.");
        }
        const nameAsTool = name as LuaToolName;
        const isSearch = name === LUA_VOICE_SEARCH_NAME;
        if (state.turnSearched && LUA_SILENT_WRITES.includes(name)) throw new Error(LUA_SILENT_WRITE_REFUSAL);
        const isRead = isLuaParallelReadTool(name);
        let writeBlocked: string | null = null;
        if (!isRead && state.riskGate) {
          const riskWaitStartedAt = performance.now();
          const risk = await state.riskGate;
          state.callbacks.onLatency?.("voice_care_write_wait", performance.now() - riskWaitStartedAt, state.activeTurnTraceId ?? undefined);
          if (risk === true || state.alertTriggered || state.ending) return null;
          if (cutOff()) return notDone;
          if (risk === null) writeBlocked = isSearch
            ? "Não consegui verificar sua fala com cuidado agora, então não pesquisei. Peça para a pessoa repetir."
            : "Não consegui verificar sua fala com cuidado agora. A alteração não foi feita. Tente novamente.";
        }
        if (writeBlocked) {
          output = { error: writeBlocked };
        } else {
          const actionStartedAt = performance.now();
          if (isSearch) {
            state.turnSearched = true;
            searching = true;
            this.emit(state, { type: "searching", text: "Pesquisando na internet…" });
          }
          const result = await state.callbacks.executeTool(
            nameAsTool,
            parsed as Record<string, unknown>,
            callId,
            LUA_EDIT_TOOLS.includes(nameAsTool) ? orderAcrossTurns(state.turns) : voiceActionMessage(state.turns),
          );
          if (state.alertTriggered || state.ending) return null;
          output = result.output;
          sources = result.sources ?? [];
          action = result.action;
          proposal = result.proposal;
          if (action) state.callbacks.onLatency?.("action_completed", performance.now() - actionStartedAt, state.activeTurnTraceId ?? undefined);
          if (proposal) state.pendingProposal = proposal;
        }
      } catch (error) {
        logger.warn({
          toolName: name,
          errorName: error instanceof Error ? error.name : "unknown",
          stack: safeStackFrames(error),
        }, "Lua voice tool execution failed");
        output = { error: error instanceof Error ? error.message : "Não consegui validar esta ação agora." };
      } finally {
        const safeToolName = /^[a-zA-Z0-9_]{1,64}$/u.test(name) ? name : "unknown";
        state.callbacks.onLatency?.(`voice_tool_${safeToolName}`, performance.now() - toolStartedAt, state.activeTurnTraceId ?? undefined);
      }
      if (searching) this.emit(state, { type: "sources", sources });
      if (action || proposal) {
        this.emit(state, {
          type: "tool_result",
          text: action ? `Pronto. ${action.title}` : "A proposta está pronta para você revisar.",
          action: action ?? null,
          proposal,
        });
      }
      return { callId, output };
    });

    if (state.ending || state.alertTriggered) return;
    for (const result of results) {
      if (!result) continue;
      try {
        state.sideband.send({
          type: "conversation.item.create",
          item: {
            type: "function_call_output",
            call_id: result.callId,
            output: JSON.stringify(result.output),
          },
        });
      } catch {
        this.emit(state, { type: "error", text: "A conexão ficou instável. Você pode continuar pelo chat." });
        await this.end(state.callId, "error", "provider_send");
        return;
      }
    }
    // The new turn already asked for its own reply; what was cut does not ask for another.
    if (!state.ending && (carriedOut || state.replyWaiting)) await this.requestReply(state);
  }

  /** What the Lua was in the middle of saying when this turn was caught, or null when she was quiet. */
  private beingSaid(state: RuntimeState, sent: SentTurn): string | null {
    if (!sent.heard) return null;
    const spoken = state.spoken.get(sent.heard.itemId);
    return spoken?.turn?.content ?? state.assistantOutputs.get(sent.heard.itemId) ?? "";
  }

  private ignoreNoise(state: RuntimeState, itemId: string, text?: string) {
    if (itemId !== "current") {
      try { state.sideband.send({ type: "conversation.item.delete", item_id: itemId }); } catch { /* the close handler ends the call */ }
    }
    this.emit(state, { type: "resume", itemId, text });
  }

  /**
   * The person spoke over the Lua: the conversation keeps only what she really heard, so both of them
   * continue from the same point. Without this the model believes its whole reply was listened to.
   */
  private interrupt(state: RuntimeState, sent: SentTurn) {
    const replies = [...state.spoken];
    const stoppedAt = sent.heard ? replies.findIndex(([itemId]) => itemId === sent.heard!.itemId) : -1;
    const stillMaking = state.assistantSpeaking;
    try {
      if (stillMaking) state.sideband.send({ type: "response.cancel" });
      replies.forEach(([itemId, spoken], index) => {
        const heardMs = stoppedAt < 0 ? sent.spokenMs.get(itemId) ?? 0
          : index < stoppedAt ? spoken.ms : index > stoppedAt ? 0 : sent.heard!.ms;
        const unfinished = state.assistantOutputs.get(itemId);
        if (heardMs >= spoken.ms && unfinished === undefined) return;
        const playedMs = Math.min(Math.floor(heardMs), Math.floor(spoken.ms));
        if (itemId !== "current") {
          state.sideband.send(playedMs > 0
            ? { type: "conversation.item.truncate", item_id: itemId, content_index: 0, audio_end_ms: playedMs }
            : { type: "conversation.item.delete", item_id: itemId });
        }
        const heard = heardPart(spoken.turn?.content ?? unfinished ?? "", spoken.ms ? playedMs / spoken.ms : 0);
        if (spoken.turn && heard) spoken.turn.content = heard;
        else if (spoken.turn) state.turns.splice(state.turns.indexOf(spoken.turn), 1);
        else if (heard) state.turns.push({ role: "assistant", content: heard });
        state.assistantOutputs.delete(itemId);
        state.silenced.add(itemId);
      });
    } catch { /* the close handler ends the call */ }
    state.spoken.clear();
    this.emit(state, { type: "interrupted" });
  }

  /** One reply at a time: the provider refuses a second one while the first is open. */
  private async requestReply(state: RuntimeState) {
    if (state.ending || state.alertTriggered) return;
    if (state.assistantSpeaking) {
      this.waitToReply(state);
      return;
    }
    state.replyWaiting = false;
    state.replyTurn = state.personTurn;
    try {
      state.sideband.send({ type: "response.create" });
    } catch {
      this.emit(state, { type: "error", text: "A conexão ficou instável. Você pode continuar pelo chat." });
      await this.end(state.callId, "error", "provider_send");
    }
  }

  private waitToReply(state: RuntimeState) {
    if (state.replyWaiting) return;
    state.replyWaiting = true;
    state.timeoutTimers.push(setTimeout(() => {
      if (!state.replyWaiting || state.ending) return;
      state.assistantSpeaking = false;
      void this.requestReply(state);
    }, REPLY_WAIT_MS));
  }

  private async triggerCare(state: RuntimeState, transcript: string) {
    if (state.ending || state.alertTriggered) return;
    state.alertTriggered = true;
    let result: { reply: string; notified: boolean };
    try {
      result = await state.callbacks.onRisk();
    } catch {
      result = { reply: "Você não está só. O CVV atende gratuitamente pelo 188, 24 horas, e pelo chat em cvv.org.br. Em uma emergência, ligue para o SAMU no 192. Não consegui avisar a equipe por aqui agora.", notified: false };
    }
    if (state.ending) return;
    this.emit(state, { type: "care_alert", text: result.reply, careUrgent: true });
    state.alertTriggered = true;
    state.careResponsePending = true;
    state.careRequest = {
      type: "response.create",
      response: {
        instructions: `Fale esta mensagem de acolhimento, sem acrescentar conteúdo operacional: ${result.reply}`,
        output_modalities: ["audio"],
        tools: [],
        tool_choice: "none",
      },
    };
    try {
      state.sideband.send(state.careRequest);
    } catch {
      state.careResponsePending = false;
      await this.end(state.callId, "care");
    }
    state.timeoutTimers.push(setTimeout(() => {
      if (state.careResponsePending) void this.end(state.callId, "care");
    }, 30_000));
    void transcript;
  }

  private async finish(state: RuntimeState, reason: "participant" | "timeout" | "care" | "error"): Promise<{ summary: string | null; suggestOrganizeDay: boolean; durationSeconds: number; pendingProposal?: unknown | null }> {
    for (const timer of state.timeoutTimers) clearTimeout(timer);
    state.timeoutTimers = [];
    let summary: string | null = null;
    let suggestOrganizeDay = false;
    state.removeSidebandCloseListener?.();
    state.removeSidebandCloseListener = null;
    try { await state.callbacks.hangup(); } catch { /* The local call still closes and its usage is recorded. */ }
    // A dropped call is remembered too, or the next one would start from nothing. Care calls never are.
    if (reason !== "care" && !state.alertTriggered && (reason !== "error" || state.turns.some((turn) => turn.role === "user"))) {
      try {
        const result = await state.callbacks.summarize(state.turns);
        summary = result.summary;
        suggestOrganizeDay = result.suggestOrganizeDay;
      } catch (error) {
        // Without the summary the next call starts from nothing, so the reason shows in the log (never what was said).
        logger.warn({
          reason: error instanceof Error ? error.message.slice(0, 80) : "unknown",
          stack: safeStackFrames(error),
        }, "Lua voice call could not be summarized");
        summary = state.turns.length
          ? "A ligação terminou. Você pode continuar pelo chat com o próximo passo."
          : null;
      }
    }
    let durationSeconds = Math.max(0, Math.min(600, Math.floor((Date.now() - state.startedAt.getTime()) / 1000)));
    try {
      durationSeconds = await state.callbacks.persist(state.callId, state.startedAt, state.alertTriggered);
    } catch {
      // No transcription is persisted even if telemetry cannot be written.
    }
    const reply = { summary, suggestOrganizeDay, durationSeconds };
    const resultWithProposal = { ...reply, pendingProposal: state.pendingProposal };
    this.emit(state, {
      type: "ended",
      summary,
      suggestOrganizeDay,
      durationSeconds,
      proposal: state.pendingProposal,
      text: reason === "timeout" ? "A ligação chegou ao limite e foi encerrada." : undefined,
    });
    state.removeSidebandListener?.();
    state.removeClientListeners?.();
    state.removeClientListeners = null;
    state.sideband.close();
    try { state.client?.close(); } catch { /* closed client */ }
    state.client = null;
    state.partialInputs.clear();
    state.assistantOutputs.clear();
    state.turns.length = 0;
    state.events.length = 0;
    state.listeners.clear();
    this.calls.delete(state.callId);
    this.finished.set(state.callId, { reply: resultWithProposal, expiresAt: Date.now() + 60_000 });
    state.callbacks.onFinished?.(state.callId);
    return resultWithProposal;
  }

  private emit(state: RuntimeState, partial: Omit<LuaVoiceEvent, "sequence">) {
    const event: LuaVoiceEvent = { sequence: ++state.sequence, ...partial };
    state.events.push(event);
    if (state.events.length > 200) state.events.splice(0, state.events.length - 200);
    for (const listener of state.listeners) listener(event);
  }
}
