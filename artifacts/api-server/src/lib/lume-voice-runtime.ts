import { z } from "zod";
import { aiGenerate } from "./ai";
import { containsCareRiskSignal } from "./lume-floor-messages";
import { logger } from "./logger";
import type { RealtimeEvent, VoiceSideband } from "./lume-voice-provider";
import type { LuaToolName } from "./lume-lua-tools";

export const LUA_VOICE_MAX_CALL_SECONDS = 10 * 60;
export const LUA_VOICE_MAX_BETA_PARTICIPANTS = 10;
/** The call is the most expensive use of the Lua: 5 minutes a day keep each person under the monthly limit (decision 012). */
const LUA_VOICE_DAILY_MINUTES_DEFAULT = 5;

export function luaVoiceDailyLimitMinutes(env: NodeJS.ProcessEnv = process.env): number {
  const value = Number(env.LUME_VOICE_DAILY_LIMIT_MINUTES ?? LUA_VOICE_DAILY_MINUTES_DEFAULT);
  return Number.isInteger(value) && value >= 1 && value <= 60 ? value : LUA_VOICE_DAILY_MINUTES_DEFAULT;
}

export function luaVoiceFeatureEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.LUME_VOICE_ENABLED === "true" && env.LUME_AI_ENABLED === "true";
}

export type LuaVoiceEvent = {
  sequence: number;
  type: "ready" | "input_caption" | "output_caption" | "warning" | "care_alert" | "tool_result" | "ended" | "error";
  text?: string;
  secondsRemaining?: number;
  careUrgent?: boolean;
  summary?: string | null;
  suggestOrganizeDay?: boolean;
  durationSeconds?: number;
  action?: { id: string; action: string; title: string; createdAt: string; expiresAt: string; undone: boolean } | null;
  proposal?: unknown;
};

export type LuaVoiceTurn = { role: "user" | "assistant"; content: string };

const SHORT_YES = /^(sim|pode|pode sim|isso|isso mesmo|t[áa]|beleza|ok|okay|claro|manda|fechado|bora|faz|fa[çc]a|por favor|com certeza|perfeito|exato)(?![\p{L}\p{N}])/iu;

/**
 * The words that authorize a voice action. Usually the person's last turn. A short "sim"/"pode"
 * answering the Lua's own question ("Quer que eu crie…?") is the order itself, so that question
 * counts with it. A "não" never does.
 */
export function voiceActionMessage(turns: LuaVoiceTurn[]): string {
  let userIndex = -1;
  for (let index = turns.length - 1; index >= 0; index--) {
    if (turns[index]!.role === "user") { userIndex = index; break; }
  }
  if (userIndex < 0) return "";
  const latest = turns[userIndex]!.content.trim();
  const answer = latest.replace(/[.!,]+$/u, "");
  if (answer.length > 40 || !SHORT_YES.test(answer) || /(?<![\p{L}\p{N}])n[ãa]o(?![\p{L}\p{N}])/iu.test(answer)) return latest;
  const asked = turns[userIndex - 1];
  if (asked?.role !== "assistant" || !asked.content.includes("?")) return latest;
  return `${asked.content}\n${latest}`;
}

const summarySchema = z.object({
  summary: z.string().trim().min(1).max(400),
  suggestOrganizeDay: z.boolean(),
}).strict();

const unsafeSummary = /(diagn[oó]stic|tdah|medicamento|medica[cç][aã]o|dosagem|\bdose\b|tratamento|terapia|cura\b|promet|garantid|suic[ií]d|autoles|me matar|tirar minha vida)/i;

function redactSummary(value: string) {
  return value
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[contato removido]")
    .replace(/\b(?:\+?55\s*)?(?:\(?\d{2}\)?\s*)?(?:9?\d{4})[-.\s]?\d{4}\b/g, "[contato removido]")
    .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, "[dado removido]");
}

export async function summarizeLuaVoiceCall(apiKey: string, turns: LuaVoiceTurn[]) {
  const safeTurns = turns.slice(-24).map(({ role, content }) => ({
    role,
    content: redactSummary(content.slice(0, 1200)),
  })).filter(({ content }) => content.trim());
  if (!safeTurns.length) {
    return { summary: "A ligação terminou. Você pode continuar pelo chat quando fizer sentido.", suggestOrganizeDay: false };
  }
  const result = await aiGenerate("resumo_voz", apiKey, {
    instructions: [
      "Resuma em português do Brasil, em uma ou duas frases, o que a própria pessoa combinou e o próximo passo.",
      "Use somente a conversa recebida. Não inclua nomes, e-mails, telefones, diagnósticos, conteúdo clínico, remédios, doses ou promessas.",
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
    max_output_tokens: 150,
  });
  const outputs = Array.isArray(result.output) ? result.output as Array<Record<string, unknown>> : [];
  const tool = outputs.find((item) => item.type === "function_call" && item.name === "summarize_voice_call");
  if (typeof tool?.arguments !== "string") throw new Error("invalid_voice_summary");
  const parsed = summarySchema.safeParse(JSON.parse(tool.arguments) as unknown);
  if (!parsed.success || unsafeSummary.test(parsed.data.summary)) {
    return { summary: "Combinamos um próximo passo pequeno. Você pode continuar pelo chat quando fizer sentido.", suggestOrganizeDay: false };
  }
  return { summary: redactSummary(parsed.data.summary), suggestOrganizeDay: parsed.data.suggestOrganizeDay };
}

type CallCallbacks = {
  classifyRisk: (transcript: string) => Promise<boolean>;
  executeTool: (
    name: LuaToolName,
    args: Record<string, unknown>,
    toolCallId: string,
    message: string,
  ) => Promise<{ output: unknown; action?: LuaVoiceEvent["action"]; proposal?: unknown }>;
  onRisk: () => Promise<{ reply: string; notified: boolean }>;
  summarize: (turns: LuaVoiceTurn[]) => Promise<{ summary: string; suggestOrganizeDay: boolean }>;
  hangup: () => Promise<void>;
  persist: (callId: string, startedAt: Date, alertTriggered: boolean) => Promise<number>;
  onLatency?: (metric: "voice_first_speech" | "action_completed", durationMs: number) => void;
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
  /** Length of the turns already sent and not yet transcribed, oldest first. */
  turnsSeconds: number[];
  audioWindowAt: number;
  audioFramesInWindow: number;
  assistantSpeaking: boolean;
  turnToolCalls: number;
  processedToolCallIds: Set<string>;
  pendingProposal: unknown | null;
  turnStartedAt: number | null;
  firstSpeechRecorded: boolean;
  careResponsePending: boolean;
  riskGate: Promise<boolean | null> | null;
};

const MAX_AUDIO_CHUNK_BASE64 = 16_384;
const MAX_AUDIO_BYTES_PER_CALL = 32 * 1024 * 1024;
const MAX_AUDIO_FRAMES_PER_SECOND = 30;
/** 24 kHz, 16-bit, mono. */
const PCM_BYTES_PER_SECOND = 48_000;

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
      turnsSeconds: [],
      audioWindowAt: Date.now(),
      audioFramesInWindow: 0,
      assistantSpeaking: false,
      turnToolCalls: 0,
      processedToolCallIds: new Set(),
      pendingProposal: null,
      turnStartedAt: null,
      firstSpeechRecorded: false,
      careResponsePending: false,
      riskGate: null,
    };
    this.calls.set(state.callId, state);
    state.removeSidebandListener = state.sideband.onMessage((event) => { void this.handleEvent(state, event); });
    state.removeSidebandCloseListener = state.sideband.onClose(() => {
      if (state.ending) return;
      this.emit(state, { type: "error", text: "A conexão caiu. Você pode continuar pelo chat." });
      void this.end(state.callId, "error");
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
      if (!state.firstSpeechRecorded && state.turnStartedAt !== null) {
        state.firstSpeechRecorded = true;
        state.callbacks.onLatency?.("voice_first_speech", performance.now() - state.turnStartedAt);
      }
      try { client.send(JSON.stringify({ type: "audio", audio: event.delta, sampleRate: 24_000 })); } catch { /* closed client */ }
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
      void this.end(callId, "error");
      return;
    }
    let message: unknown;
    try { message = JSON.parse(data); } catch { void this.end(callId, "error"); return; }
    if (!message || typeof message !== "object" || Array.isArray(message)) {
      void this.end(callId, "error");
      return;
    }
    const record = message as Record<string, unknown>;
    if (record.type === "audio" && Object.keys(record).every((key) => ["type", "audio"].includes(key))) {
      const audio = record.audio;
      if (typeof audio !== "string" || !audio.length || audio.length > MAX_AUDIO_CHUNK_BASE64 ||
          audio.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(audio)) {
        void this.end(callId, "error");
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
      if (state.audioFramesInWindow > MAX_AUDIO_FRAMES_PER_SECOND || state.inputBytes > MAX_AUDIO_BYTES_PER_CALL) {
        void this.end(callId, "error");
        return;
      }
      try {
        if (state.assistantSpeaking) {
          state.sideband.send({ type: "response.cancel" });
          state.assistantSpeaking = false;
        }
        state.sideband.send({ type: "input_audio_buffer.append", audio });
        state.inputBufferHasAudio = true;
        state.turnBytes += byteLength;
      } catch {
        void this.end(callId, "error");
      }
      return;
    }
    if (record.type === "commit" && Object.keys(record).length === 1) {
      if (!state.inputBufferHasAudio) return;
      state.inputBufferHasAudio = false;
      state.turnsSeconds.push(state.turnBytes / PCM_BYTES_PER_SECOND);
      state.turnBytes = 0;
      try { state.sideband.send({ type: "input_audio_buffer.commit" }); }
      catch { void this.end(callId, "error"); }
      return;
    }
    if (record.type === "end" && Object.keys(record).length === 1) {
      void this.end(callId, "participant");
      return;
    }
    // The browser may relay PCM and request a turn boundary only. It cannot
    // submit transcripts, tools, response.create, or arbitrary events.
    void this.end(callId, "error");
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

  async end(callId: string, reason: "participant" | "timeout" | "care" | "error" = "participant") {
    const state = this.calls.get(callId);
    if (!state) return this.getFinished(callId) ?? null;
    if (state.ending) return state.ending;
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
      this.emit(state, { type: "input_caption", text: delta });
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
      const sentSeconds = state.turnsSeconds.shift() ?? 0;
      const billed = event.usage as { type?: unknown; seconds?: unknown } | null | undefined;
      const seconds = billed?.type === "duration" && typeof billed.seconds === "number" ? billed.seconds : sentSeconds;
      try { state.callbacks.onHeard?.(seconds); } catch { /* usage is telemetry only */ }
      if (!transcript || state.ending) return;
      state.turns.push({ role: "user", content: transcript });
      state.turnStartedAt = performance.now();
      state.turnToolCalls = 0;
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
        }, "Lua voice care classifier failed; write tools are blocked for this turn");
        return null;
      });
      try {
        state.sideband.send({ type: "response.create" });
      } catch {
        this.emit(state, { type: "error", text: "A conexão ficou instável. Você pode continuar pelo chat." });
        await this.end(state.callId, "error");
      }
      return;
    }
    if (event.type === "response.function_call_arguments.done") {
      const callId = typeof event.call_id === "string" ? event.call_id : "";
      const name = typeof event.name === "string" ? event.name : "";
      const rawArguments = typeof event.arguments === "string" ? event.arguments : "";
      if (!callId || !name || state.processedToolCallIds.has(callId)) return;
      state.processedToolCallIds.add(callId);
      let output: unknown;
      let action: LuaVoiceEvent["action"];
      let proposal: unknown;
      try {
        if (state.turnToolCalls >= 5) {
          throw new Error("A Lua chegou ao limite de cinco ações nesta fala. Continue em outra mensagem.");
        }
        state.turnToolCalls += 1;
        const parsed = JSON.parse(rawArguments) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          throw new Error("Não consegui validar os dados desta ação.");
        }
        const nameAsTool = name as LuaToolName;
        const readOnlyTool = ["buscar_tarefas", "ver_quadro", "ver_agenda", "ver_sessoes", "ver_piso_e_semana"].includes(nameAsTool);
        let writeBlocked: string | null = null;
        if (!readOnlyTool && state.riskGate) {
          const risk = await state.riskGate;
          if (risk === true || state.alertTriggered || state.ending) return;
          if (risk === null) writeBlocked = "Não consegui verificar sua fala com cuidado agora. A alteração não foi feita. Tente novamente.";
        }
        if (writeBlocked) {
          output = { error: writeBlocked };
        } else {
          const actionStartedAt = performance.now();
          const result = await state.callbacks.executeTool(
            nameAsTool,
            parsed as Record<string, unknown>,
            callId,
            voiceActionMessage(state.turns),
          );
          if (state.alertTriggered || state.ending) return;
          output = result.output;
          action = result.action;
          proposal = result.proposal;
          if (action) state.callbacks.onLatency?.("action_completed", performance.now() - actionStartedAt);
          if (proposal) state.pendingProposal = proposal;
        }
      } catch (error) {
        output = { error: error instanceof Error ? error.message : "Não consegui validar esta ação agora." };
      }
      if (state.ending) return;
      if (action || proposal) {
        this.emit(state, {
          type: "tool_result",
          text: action ? `Pronto. ${action.title}` : "A proposta está pronta para você revisar.",
          action: action ?? null,
          proposal,
        });
      }
      try {
        state.sideband.send({
          type: "conversation.item.create",
          item: {
            type: "function_call_output",
            call_id: callId,
            output: JSON.stringify(output),
          },
        });
        state.sideband.send({ type: "response.create" });
      } catch {
        this.emit(state, { type: "error", text: "A conexão ficou instável. Você pode continuar pelo chat." });
        await this.end(state.callId, "error");
      }
      return;
    }
    if (event.type === "conversation.item.input_audio_transcription.failed") {
      this.emit(state, { type: "error", text: "Não consegui entender essa fala com segurança. Você pode tentar pelo chat." });
      await this.end(state.callId, "error");
      return;
    }
    if (event.type === "response.output_audio_transcript.delta") {
      const itemId = typeof event.item_id === "string" ? event.item_id : "current";
      const delta = typeof event.delta === "string" ? event.delta : "";
      if (!delta) return;
      state.assistantOutputs.set(itemId, `${state.assistantOutputs.get(itemId) ?? ""}${delta}`.slice(-4000));
      this.emit(state, { type: "output_caption", text: delta });
      return;
    }
    if (event.type === "response.output_audio_transcript.done") {
      const itemId = typeof event.item_id === "string" ? event.item_id : "current";
      const transcript = typeof event.transcript === "string" ? event.transcript.trim() : state.assistantOutputs.get(itemId)?.trim();
      state.assistantOutputs.delete(itemId);
      if (transcript) state.turns.push({ role: "assistant", content: transcript });
      return;
    }
    if (event.type === "response.created") {
      state.assistantSpeaking = true;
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
      // A canceled normal reply also arrives as response.done; only the spoken care reply may end the call.
      if (state.careResponsePending && event.type === "response.done" && responseStatus !== "cancelled") {
        state.careResponsePending = false;
        await this.end(state.callId, "care");
      }
      return;
    }
    if (event.type === "error") {
      this.emit(state, { type: "error", text: "A conexão caiu. Você pode continuar pelo chat." });
      await this.end(state.callId, "error");
    }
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
    try {
      state.sideband.send({
        type: "response.create",
        response: {
          instructions: `Fale esta mensagem de acolhimento, sem acrescentar conteúdo operacional: ${result.reply}`,
          output_modalities: ["audio"],
          tools: [],
          tool_choice: "none",
        },
      });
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
    if (reason !== "care" && reason !== "error") {
      try {
        const result = await state.callbacks.summarize(state.turns);
        summary = result.summary;
        suggestOrganizeDay = result.suggestOrganizeDay;
      } catch {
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
