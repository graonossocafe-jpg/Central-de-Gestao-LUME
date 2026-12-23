import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';
import { LiveOrb } from '@/components/live-orb';
import { LuaSources } from '@/components/lua-plan';
import { LuaVoiceQueue, VoiceEar } from '@/lib/lua-voice-audio';
import { useQueryClient } from '@tanstack/react-query';
import {
  HeartHandshake,
  LoaderCircle,
  MessageSquare,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  ShieldAlert,
  X,
  Check,
  Copy,
} from 'lucide-react';
import {
  getListLuaActionsQueryKey,
  getGetLuaVoiceStatusQueryKey,
  useAcceptLuaVoiceConsent,
  useCreateLuaVoiceSocketTicket,
  useEndLuaVoiceCall,
  useStartLuaVoiceCall,
  useUndoLuaAction,
  type LuaAction,
  type LuaActionProposal,
  type LuaSource,
  type LuaVoiceStatus,
} from '@workspace/api-client-react';

type VoiceEventPayload = {
  sequence: number;
  type: 'ready' | 'input_caption' | 'output_caption' | 'warning' | 'care_alert' | 'tool_result' | 'ended' | 'error' | 'resume' | 'interrupted' | 'searching' | 'sources';
  text?: string;
  itemId?: string;
  secondsRemaining?: number;
  careUrgent?: boolean;
  summary?: string | null;
  suggestOrganizeDay?: boolean;
  durationSeconds?: number;
  action?: LuaAction | null;
  proposal?: LuaActionProposal | null;
  sources?: LuaSource[];
};

type CaptionLine = {
  id: string;
  speaker: 'Você' | 'Lua';
  text: string;
  /** The last speech added to this line, and where it starts, so noise can leave the screen. */
  itemId?: string;
  before?: string;
};

export type LuaVoiceCallSummary = {
  summary: string | null;
  suggestOrganizeDay: boolean;
  durationSeconds: number;
  pendingProposal?: LuaActionProposal | null;
};

const TARGET_SAMPLE_RATE = 24_000;
/** Sound kept from just before the speech was noticed, so the first word is not cut. */
const PRE_ROLL_FRAMES = 5;
/** Largest piece of sound per message (the server refuses bigger ones). */
const MAX_SAMPLES_PER_MESSAGE = 4_096;
/** If no answer comes about what was heard, the Lua does not stay on hold. */
const VERDICT_TIMEOUT_MS = 8_000;

function resampleFloat32ToInt16(input: Float32Array, inputRate: number, outputRate: number): Int16Array {
  if (inputRate === outputRate) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i += 1) {
      const sample = Math.max(-1, Math.min(1, input[i] ?? 0));
      out[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
    }
    return out;
  }
  const ratio = inputRate / outputRate;
  const outputLength = Math.max(1, Math.round(input.length / ratio));
  const out = new Int16Array(outputLength);
  for (let i = 0; i < outputLength; i += 1) {
    const sourceIndex = i * ratio;
    const index0 = Math.floor(sourceIndex);
    const index1 = Math.min(input.length - 1, index0 + 1);
    const weight = sourceIndex - index0;
    const sample = (input[index0] ?? 0) * (1 - weight) + (input[index1] ?? 0) * weight;
    const clamped = Math.max(-1, Math.min(1, sample));
    out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }
  return out;
}

function int16ToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let binary = '';
  const chunkSize = 0x4000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64Pcm16ToFloat32(base64: string): Float32Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  const view = new DataView(bytes.buffer);
  const samples = Math.floor(bytes.byteLength / 2);
  const out = new Float32Array(new ArrayBuffer(samples * 4));
  for (let i = 0; i < samples; i += 1) {
    out[i] = view.getInt16(i * 2, true) / 0x8000;
  }
  return out;
}

function formatCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function buildVoiceSocketUrl(callId: string): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/api/lume/lua/voice/calls/${encodeURIComponent(callId)}/stream`;
}


/** A few embers rising slowly behind the Lua during a call: alive, never busy. */
const VOICE_EMBERS = [
  { x: '30%', size: 3, delay: '0s', duration: '6.5s', drift: '-14px' },
  { x: '44%', size: 4, delay: '1.4s', duration: '7.5s', drift: '8px' },
  { x: '58%', size: 3, delay: '2.9s', duration: '6s', drift: '16px' },
  { x: '68%', size: 2, delay: '4.1s', duration: '8s', drift: '-6px' },
  { x: '38%', size: 2, delay: '5.3s', duration: '7s', drift: '12px' },
];

export function LuaVoiceConsentModal({
  dailyLimitMinutes,
  pending,
  error,
  onAccept,
  onCancel,
}: {
  dailyLimitMinutes: number;
  pending: boolean;
  error: string | null;
  onAccept: () => void;
  onCancel: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="lua-voice-consent-title"
      data-testid="modal-lua-voice-consent"
    >
      <div className="w-full max-w-md rounded-3xl border border-border/90 bg-[hsl(24_12%_10%)] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl border border-[hsl(var(--amber)/.35)] bg-[hsl(var(--amber)/.12)] text-amber">
              <Phone className="h-5 w-5" />
            </span>
            <div>
              <p className="eyebrow">Lua por voz · beta</p>
              <h2 id="lua-voice-consent-title" className="font-display text-xl leading-snug">
                Antes da primeira ligação
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Fechar consentimento de voz"
            className="grid h-9 w-9 place-items-center rounded-xl text-muted-foreground hover:bg-secondary/70 hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <ul className="mt-4 space-y-2.5 text-sm leading-relaxed text-muted-foreground">
          <li className="rounded-xl border border-border/70 bg-background/40 px-3.5 py-2.5">
            Sua voz é processada em tempo real pela OpenAI para gerar as respostas da Lua.
          </li>
          <li className="rounded-xl border border-border/70 bg-background/40 px-3.5 py-2.5">
            A LUME não grava o áudio. A transcrição fica só durante a ligação para cuidado e resumo privado, e é apagada ao encerrar.
          </li>
          <li className="rounded-xl border border-border/70 bg-background/40 px-3.5 py-2.5">
            {dailyLimitMinutes > 10 ? `Cada ligação dura até 10 minutos, com limite de ${dailyLimitMinutes} minutos por dia.` : `Você tem até ${dailyLimitMinutes} ${dailyLimitMinutes === 1 ? 'minuto' : 'minutos'} de ligação por dia.`} Perto do limite de uso do mês, a ligação pausa até o dia 1º e o chat continua.
          </li>
          <li className="rounded-xl border border-border/70 bg-background/40 px-3.5 py-2.5">
            A Lua é um apoio prático para destravar e organizar o dia. Ela não substitui acompanhamento médico ou psicológico.
          </li>
        </ul>

        {error && (
          <p role="alert" className="mt-3 rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive-foreground">
            {error}
          </p>
        )}

        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onCancel}
            disabled={pending}
            className="min-h-11 rounded-xl border border-border px-4 text-sm font-medium text-muted-foreground hover:bg-secondary/60 hover:text-foreground"
          >
            Agora não
          </button>
          <button
            type="button"
            onClick={onAccept}
            disabled={pending}
            data-testid="button-accept-lua-voice-consent"
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground hover:brightness-110 disabled:opacity-60"
          >
            {pending ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Phone className="h-4 w-4" />}
            {pending ? 'Confirmando…' : 'Entendi, ligar agora'}
          </button>
        </div>
      </div>
    </div>
  );
}

function VoiceUndoAction({ action }: { action: LuaAction }) {
  const undo = useUndoLuaAction();
  const qc = useQueryClient();
  const [undone, setUndone] = useState(action.undone);
  return <button
    type="button"
    disabled={undone || undo.isPending}
    onClick={() => undo.mutate({ actionId: action.id }, {
      onSuccess: () => {
        setUndone(true);
        void qc.invalidateQueries({ queryKey: getListLuaActionsQueryKey() });
      },
    })}
    className="min-h-11 rounded-xl border border-[hsl(var(--amber)/.45)] px-4 text-sm font-semibold text-amber disabled:opacity-55"
  >{undone ? 'Desfeito' : undo.isPending ? 'Desfazendo…' : 'Desfazer'}</button>;
}

export function LuaVoiceCallModal({
  voiceStatus,
  onClose,
  onCallEnded,
  onConfirmProposal,
  onCancelProposal,
  history = [],
}: {
  voiceStatus: LuaVoiceStatus;
  /** The text chat so far, so the call picks up the same conversation. */
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  onClose: () => void;
  onCallEnded: (result: LuaVoiceCallSummary) => void;
  onConfirmProposal: (proposal: LuaActionProposal) => Promise<boolean>;
  onCancelProposal: (proposal: LuaActionProposal) => void;
}) {
  const qc = useQueryClient();
  const startCall = useStartLuaVoiceCall();
  const createTicket = useCreateLuaVoiceSocketTicket();
  const endCall = useEndLuaVoiceCall();

  const [phase, setPhase] = useState<'connecting' | 'live' | 'care' | 'error' | 'ending'>('connecting');
  const [statusText, setStatusText] = useState('Conectando com a Lua…');
  const [warningText, setWarningText] = useState<string | null>(null);
  const [careMessage, setCareMessage] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [captions, setCaptions] = useState<CaptionLine[]>([]);
  const [activeProposal, setActiveProposal] = useState<LuaActionProposal | null>(null);
  const [proposalPending, setProposalPending] = useState(false);
  const [proposalError, setProposalError] = useState('');
  const [actions, setActions] = useState<LuaAction[]>([]);
  const [sources, setSources] = useState<LuaSource[]>([]);
  const [secondsRemaining, setSecondsRemaining] = useState<number>(Math.min(600, voiceStatus.remainingSeconds || 600));
  const callDurationLimit = Math.min(600, voiceStatus.remainingSeconds || 600);
  const elapsedSeconds = Math.max(0, callDurationLimit - secondsRemaining);
  const dailyMinutesRemaining = Math.max(0, Math.ceil((voiceStatus.remainingSeconds - elapsedSeconds) / 60));
  const [amplitude, setAmplitude] = useState(0);
  const [reducedMotion, setReducedMotion] = useState(false);

  const mutedRef = useRef(false);
  const callIdRef = useRef<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const queueRef = useRef<LuaVoiceQueue | null>(null);
  const finalizedRef = useRef(false);
  const mountedRef = useRef(true);
  const expiresAtRef = useRef<number | null>(null);

  mutedRef.current = muted;

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(media.matches);
    const onChange = (event: MediaQueryListEvent) => setReducedMotion(event.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  const cleanupMedia = useCallback(() => {
    queueRef.current?.drop();
    queueRef.current = null;
    try { processorRef.current?.disconnect(); } catch { /* noop */ }
    processorRef.current = null;
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) track.stop();
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
    }
    if (wsRef.current) {
      try {
        if (wsRef.current.readyState === WebSocket.OPEN || wsRef.current.readyState === WebSocket.CONNECTING) {
          wsRef.current.close();
        }
      } catch { /* noop */ }
      wsRef.current = null;
    }
  }, []);

  const appendCaption = useCallback((speaker: 'Você' | 'Lua', delta: string, itemId?: string) => {
    if (!delta) return;
    setCaptions((current) => {
      const last = current[current.length - 1];
      if (last && last.speaker === speaker) {
        const continued = last.itemId === itemId;
        const text = continued ? last.text + delta : `${last.text.trimEnd()} ${delta.trimStart()}`;
        return [...current.slice(0, -1), { ...last, text: text.slice(-4000), itemId, before: continued ? last.before : last.text }];
      }
      return [...current.slice(-59), { id: `${Date.now()}-${Math.random()}`, speaker, text: delta, itemId, before: '' }];
    });
  }, []);

  /** What turned out to be noise does not stay on screen as something the person said. */
  const removeCaption = useCallback((itemId: string | undefined) => {
    if (!itemId) return;
    setCaptions((current) => current.flatMap((line) => line.speaker !== 'Você' || line.itemId !== itemId ? [line]
      : line.before ? [{ ...line, text: line.before, itemId: undefined }] : []));
  }, []);

  const playAssistantAudio = useCallback((base64: string, sampleRate: number, itemId: string) => {
    const ctx = audioCtxRef.current;
    if (!ctx || ctx.state === 'closed') return;
    if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
    try {
      queueRef.current?.add(itemId, base64Pcm16ToFloat32(base64), sampleRate || TARGET_SAMPLE_RATE);
    } catch {
      // Ignore malformed audio chunk without crashing the call screen.
    }
  }, []);

  const finishCall = useCallback(async (fromServer?: { summary: string | null; suggestOrganizeDay: boolean; durationSeconds: number; pendingProposal?: LuaActionProposal | null }) => {
    if (finalizedRef.current) return;
    finalizedRef.current = true;
    setPhase('ending');
    const id = callIdRef.current;
    if (wsRef.current?.readyState === WebSocket.OPEN && !fromServer) {
      try { wsRef.current.send(JSON.stringify({ type: 'end' })); } catch { /* noop */ }
    }
    cleanupMedia();
    let result: LuaVoiceCallSummary = fromServer ?? { summary: null, suggestOrganizeDay: false, durationSeconds: 0, pendingProposal: null };
    if (id && !fromServer) {
      try {
        const ended = await endCall.mutateAsync({ callId: id });
        result = {
          summary: ended.summary,
          suggestOrganizeDay: ended.suggestOrganizeDay,
          durationSeconds: ended.durationSeconds,
          pendingProposal: ended.pendingProposal ?? null,
        };
      } catch {
        // Fallback silently; chat remains available.
      }
    }
    void qc.invalidateQueries({ queryKey: getGetLuaVoiceStatusQueryKey() });
    if (mountedRef.current) {
      onCallEnded(result);
      onClose();
    }
  }, [cleanupMedia, endCall, onCallEnded, onClose, qc]);

  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;

    const boot = async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          setErrorText('Este navegador não liberou o microfone para a ligação. Você pode continuar pelo chat de texto.');
          setPhase('error');
          return;
        }
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) {
          setErrorText('Este navegador não suporta áudio ao vivo. Você pode continuar pelo chat de texto.');
          setPhase('error');
          return;
        }

        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
        if (cancelled) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }
        streamRef.current = stream;

        let searching = false;
        const quietStatus = () => searching ? 'Pesquisando na internet…' : 'Ouvindo você…';
        const ctx = new AudioCtx();
        audioCtxRef.current = ctx;
        if (ctx.state === 'suspended') await ctx.resume().catch(() => undefined);
        const queue = new LuaVoiceQueue({
          now: () => ctx.currentTime,
          play: (samples, rate, at, onEnded) => {
            let sum = 0;
            for (let i = 0; i < samples.length; i += 4) sum += (samples[i] ?? 0) * (samples[i] ?? 0);
            setAmplitude(Math.min(1, Math.sqrt(sum / Math.max(1, samples.length / 4)) * 4.5));
            const buffer = ctx.createBuffer(1, samples.length, rate);
            buffer.copyToChannel(samples, 0);
            const source = ctx.createBufferSource();
            source.buffer = buffer;
            source.connect(ctx.destination);
            source.onended = onEnded;
            source.start(at);
            return () => { try { source.stop(); } catch { /* already stopped */ } };
          },
          onIdle: () => {
            if (!mountedRef.current) return;
            setAmplitude(0);
            setStatusText(quietStatus());
          },
        });
        queueRef.current = queue;
        const ear = new VoiceEar();
        // Speeches sent and still being understood; the Lua waits for all of them.
        let awaiting = 0;
        let verdictTimer: number | undefined;
        const goOnIfFree = () => {
          if (awaiting || ear.speaking || finalizedRef.current) return;
          queue.goOn();
          setStatusText(queue.talking ? 'Falando…' : quietStatus());
        };

        const recent = history
          .filter((line) => line.content.trim())
          .slice(-10)
          .map((line) => ({ role: line.role, content: line.content.trim().slice(0, 1200) }));
        const call = await startCall.mutateAsync({ data: { history: recent } });
        if (cancelled) return;
        callIdRef.current = call.callId;
        const expiresMs = new Date(call.expiresAt).getTime();
        expiresAtRef.current = expiresMs;
        setSecondsRemaining(call.allowedSeconds);

        const ticketRes = await createTicket.mutateAsync({ callId: call.callId });
        if (cancelled) return;

        const ws = new WebSocket(buildVoiceSocketUrl(call.callId), ['lume-voice', ticketRes.ticket]);
        wsRef.current = ws;

        ws.onopen = () => {
          if (cancelled || !mountedRef.current) return;
          setPhase('live');
          setStatusText('Ouvindo você…');

          const source = ctx.createMediaStreamSource(stream);
          const processor = ctx.createScriptProcessor(4096, 1, 1);
          processorRef.current = processor;

          // Connect through a silent gain node so iOS Safari keeps processing without mic echo.
          const silentGain = ctx.createGain();
          silentGain.gain.value = 0;

          const send = (message: object) => {
            try { ws.send(JSON.stringify(message)); } catch { /* socket closed */ }
          };
          const sendSound = (pcm: Int16Array) => {
            for (let from = 0; from < pcm.length; from += MAX_SAMPLES_PER_MESSAGE) {
              send({ type: 'audio', audio: int16ToBase64(pcm.subarray(from, from + MAX_SAMPLES_PER_MESSAGE)) });
            }
          };
          const endOfSpeech = () => {
            awaiting += 1;
            window.clearTimeout(verdictTimer);
            verdictTimer = window.setTimeout(() => { awaiting = 0; goOnIfFree(); }, VERDICT_TIMEOUT_MS);
            setAmplitude(0);
            setStatusText('Pensando…');
            const heard = queue.heard();
            send(heard ? { type: 'commit', heard } : { type: 'commit' });
          };
          let preRoll: Int16Array[] = [];

          processor.onaudioprocess = (audioEvent) => {
            if (ws.readyState !== WebSocket.OPEN || finalizedRef.current) return;
            if (mutedRef.current) {
              // Muting in the middle of a sentence closes it; otherwise the Lua would wait forever.
              preRoll = [];
              if (ear.speaking) endOfSpeech();
              ear.reset();
              return;
            }
            const channel = audioEvent.inputBuffer.getChannelData(0);
            let sum = 0;
            for (let i = 0; i < channel.length; i += 2) sum += (channel[i] ?? 0) * (channel[i] ?? 0);
            const rms = Math.sqrt(sum / Math.max(1, channel.length / 2));
            const pcm = resampleFloat32ToInt16(channel, ctx.sampleRate, TARGET_SAMPLE_RATE);
            const state = ear.hear(rms, channel.length / ctx.sampleRate * 1_000, queue.talking);
            if (state === 'quiet') {
              preRoll = [...preRoll.slice(1 - PRE_ROLL_FRAMES), pcm];
              return;
            }
            if (state === 'start') {
              // She only waits here. The server says whether it was speech or noise.
              queue.hold();
              setStatusText('Ouvindo você…');
              for (const earlier of preRoll) sendSound(earlier);
              preRoll = [];
            }
            sendSound(pcm);
            if (state === 'end') endOfSpeech();
            else setAmplitude((prev) => Math.max(prev * 0.6, Math.min(1, rms * 6)));
          };

          source.connect(processor);
          processor.connect(silentGain);
          silentGain.connect(ctx.destination);
        };

        ws.onmessage = (messageEvent) => {
          if (cancelled || !mountedRef.current) return;
          let payload: { type?: string; audio?: string; sampleRate?: number; itemId?: string; event?: VoiceEventPayload };
          try {
            payload = JSON.parse(String(messageEvent.data)) as typeof payload;
          } catch {
            return;
          }
          if (payload.type === 'audio' && typeof payload.audio === 'string') {
            playAssistantAudio(payload.audio, payload.sampleRate ?? TARGET_SAMPLE_RATE, payload.itemId ?? 'current');
            if (queue.talking) setStatusText('Falando…');
            return;
          }
          if (payload.type === 'event' && payload.event) {
            const ev = payload.event;
            if (ev.type === 'ready' && ev.text) {
              setStatusText(ev.text);
            } else if (ev.type === 'input_caption' && ev.text) {
              appendCaption('Você', ev.text, ev.itemId);
            } else if (ev.type === 'output_caption' && ev.text) {
              appendCaption('Lua', ev.text, ev.itemId);
            } else if (ev.type === 'resume' || ev.type === 'interrupted') {
              awaiting = Math.max(0, awaiting - 1);
              if (ev.type === 'interrupted') queue.drop();
              else removeCaption(ev.itemId);
              goOnIfFree();
              if (ev.type === 'interrupted' && !awaiting && !ear.speaking) setStatusText('Pensando…');
              else if (ev.text && !queue.talking) setStatusText(ev.text);
            } else if (ev.type === 'searching') {
              searching = true;
              setSources([]);
              if (!queue.talking && !ear.speaking) setStatusText(quietStatus());
            } else if (ev.type === 'sources') {
              searching = false;
              setSources(ev.sources ?? []);
              if (!queue.talking && !ear.speaking) setStatusText('Pensando…');
            } else if (ev.type === 'warning') {
              setWarningText(ev.text ?? 'Falta cerca de um minuto para encerrar.');
            } else if (ev.type === 'care_alert') {
              finalizedRef.current = true;
              cleanupMedia();
              setCareMessage(
                ev.text ?? 'Você não está só. O CVV atende gratuitamente pelo 188, 24 horas, e pelo chat em cvv.org.br. Em uma emergência, ligue para o SAMU no 192.',
              );
              setPhase('care');
              void qc.invalidateQueries({ queryKey: getGetLuaVoiceStatusQueryKey() });
            } else if (ev.type === 'tool_result') {
              if (ev.action) setActions((previous) => [
                ...previous.filter((item) => item.id !== ev.action!.id),
                ev.action!,
              ]);
              if (ev.proposal) {
                setActiveProposal(ev.proposal);
                setProposalError('');
              }
            } else if (ev.type === 'error') {
              finalizedRef.current = true;
              cleanupMedia();
              setErrorText(ev.text ?? 'A conexão caiu. Você pode continuar pelo chat de texto.');
              setPhase('error');
              // The subject of a dropped call also goes to the chat, so it can be picked up from there.
              void endCall.mutateAsync({ callId: call.callId }).then((ended) => {
                if (ended.summary) onCallEnded({ ...ended, pendingProposal: ended.pendingProposal ?? null });
              }).catch(() => undefined);
              void qc.invalidateQueries({ queryKey: getGetLuaVoiceStatusQueryKey() });
            } else if (ev.type === 'ended') {
              void finishCall({
                summary: ev.summary ?? null,
                suggestOrganizeDay: Boolean(ev.suggestOrganizeDay),
                durationSeconds: ev.durationSeconds ?? 0,
                pendingProposal: ev.proposal ?? null,
              });
            }
          }
        };

        ws.onerror = () => {
          if (cancelled || finalizedRef.current || !mountedRef.current) return;
          finalizedRef.current = true;
          cleanupMedia();
          setErrorText('A conexão com a Lua caiu. Você pode continuar pelo chat de texto.');
          setPhase('error');
        };

        ws.onclose = () => {
          if (cancelled || finalizedRef.current || !mountedRef.current) return;
          void finishCall();
        };
      } catch (err: unknown) {
        if (cancelled || !mountedRef.current) return;
        cleanupMedia();
        const status = (err as { status?: number })?.status;
        const name = err instanceof Error ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setErrorText('O microfone não foi liberado. Você pode liberar nas configurações do navegador ou continuar pelo chat de texto.');
        } else if (status === 429) {
          const reason = (err as { data?: { error?: unknown } }).data?.error;
          setErrorText(typeof reason === 'string' ? reason : 'Você chegou ao limite de minutos de voz de hoje. A Lua continua disponível pelo chat de texto.');
        } else if (status === 409) {
          setErrorText('A ligação anterior ainda está encerrando. Tente novamente em alguns segundos ou use o chat de texto.');
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'NotReadableError') {
          setErrorText('Não encontrei um microfone livre neste computador. Confira se ele está conectado e não está em uso por outro programa.');
        } else if (status === 503 && typeof (err as { data?: { error?: unknown } })?.data?.error === 'string') {
          setErrorText(`${(err as { data: { error: string } }).data.error} Você pode continuar pelo chat de texto.`);
        } else {
          setErrorText('Não consegui iniciar a ligação agora. Você pode continuar pelo chat de texto.');
        }
        setPhase('error');
      }
    };

    void boot();

    const timer = window.setInterval(() => {
      if (!expiresAtRef.current || finalizedRef.current) return;
      const left = Math.max(0, Math.ceil((expiresAtRef.current - Date.now()) / 1000));
      setSecondsRemaining(left);
      if (left <= 60 && left > 0) {
        setWarningText((prev) => prev ?? 'Falta menos de um minuto para encerrar esta ligação.');
      }
    }, 1000);

    return () => {
      cancelled = true;
      mountedRef.current = false;
      window.clearInterval(timer);
      cleanupMedia();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const orbScale = reducedMotion ? 1 : 1 + amplitude * 0.16;
  // Once the conversation starts, the Lua rises and the words get the room.
  const talking = captions.length > 0 && phase !== 'care' && phase !== 'error';
  const transcriptRef = useRef<HTMLDivElement | null>(null);
  const followRef = useRef(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  useEffect(() => {
    const box = transcriptRef.current;
    if (box && followRef.current) box.scrollTop = box.scrollHeight;
  }, [captions]);

  return (
    <div
      className="lua-voice-surface fixed inset-0 z-[120] flex flex-col items-center justify-between px-6 py-8 text-foreground backdrop-blur-xl"
      role="dialog"
      aria-modal="true"
      aria-label="Ligação ao vivo com a Lua"
      data-testid="overlay-lua-voice-call"
    >
      <header className="flex w-full max-w-lg items-center justify-between">
        <div>
          <p
            className="eyebrow"
            data-testid={phase === 'live' ? 'text-lua-voice-timer' : undefined}
            aria-label={phase === 'live' ? `Tempo de chamada ${formatCountdown(elapsedSeconds)}; restam ${dailyMinutesRemaining} minutos hoje` : undefined}
          >
            {phase === 'live' ? `${formatCountdown(elapsedSeconds)} · RESTAM ${dailyMinutesRemaining} MIN HOJE` : 'LIGAÇÃO COM A LUA'}
          </p>
          <p className="font-display text-[26px] leading-tight">Lua</p>
        </div>
      </header>

      <div className={`flex min-h-0 w-full max-w-2xl flex-1 flex-col items-center gap-6 py-6 ${talking ? 'justify-start' : 'justify-center'}`}>
        {phase === 'care' ? (
          <div
            className="w-full rounded-3xl border border-[hsl(var(--amber)/.45)] bg-[hsl(24_14%_10%/.95)] p-6 text-left shadow-2xl"
            role="alert"
            data-testid="panel-lua-voice-care"
          >
            <div className="flex items-center gap-3 text-amber">
              <HeartHandshake className="h-6 w-6 shrink-0" />
              <h2 className="font-display text-xl text-foreground">Você não está só</h2>
            </div>
            <p className="mt-3 text-sm leading-relaxed text-foreground/95">{careMessage}</p>
            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              <a
                href="tel:188"
                className="flex min-h-12 flex-col justify-center rounded-2xl border border-[hsl(var(--amber)/.4)] bg-[hsl(var(--amber)/.12)] px-4 py-2.5 text-center"
              >
                <span className="text-sm font-semibold text-amber">CVV · Ligue 188</span>
                <span className="text-[11px] text-muted-foreground">Gratuito, 24 horas · cvv.org.br</span>
              </a>
              <a
                href="tel:192"
                className="flex min-h-12 flex-col justify-center rounded-2xl border border-border bg-background/60 px-4 py-2.5 text-center"
              >
                <span className="text-sm font-semibold text-foreground">SAMU · 192</span>
                <span className="text-[11px] text-muted-foreground">Em caso de emergência</span>
              </a>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="mt-5 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-border bg-secondary/60 px-4 text-sm font-medium text-foreground hover:bg-secondary"
            >
              <MessageSquare className="h-4 w-4" />
              Voltar para a Central
            </button>
          </div>
        ) : phase === 'error' ? (
          <div
            className="w-full rounded-3xl border border-border/90 bg-[hsl(24_14%_10%/.95)] p-6 text-center shadow-2xl"
            role="alert"
            data-testid="panel-lua-voice-error"
          >
            <ShieldAlert className="mx-auto h-7 w-7 text-amber" />
            <h2 className="font-display mt-3 text-xl">Vamos continuar pelo texto</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{errorText}</p>
            <button
              type="button"
              onClick={onClose}
              data-testid="button-lua-voice-back-to-chat"
              className="mt-5 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-primary px-5 text-sm font-semibold text-primary-foreground hover:brightness-110"
            >
              <MessageSquare className="h-4 w-4" />
              Continuar no chat de texto
            </button>
          </div>
        ) : (
          <>
            <div className={`lua-voice-orb-wrap ${talking ? 'is-compact' : ''}`}>
              <div
                aria-hidden="true"
                className={`lua-voice-orb-ring pointer-events-none ${statusText === 'Falando…' ? 'is-speaking' : ''}`}
                style={{
                  transform: `scale(${orbScale})`,
                  transition: reducedMotion ? 'none' : 'transform 120ms ease-out',
                }}
              />
              <div aria-hidden="true" className={`lua-voice-orb-ring lua-voice-orb-ring-inner pointer-events-none ${statusText === 'Falando…' ? 'is-speaking' : ''}`} />
              <div
                className="relative grid place-items-center"
                style={{
                  transform: `scale(${reducedMotion ? 1 : 1 + amplitude * 0.08})`,
                  transition: reducedMotion ? 'none' : 'transform 120ms ease-out',
                }}
              >
                <LiveOrb size={talking ? 92 : 150} energy={statusText === 'Falando…' ? 3 : phase === 'live' ? 2 : 1} listening={phase === 'live' && statusText === 'Ouvindo você…'} />
              </div>
              {!reducedMotion && <span className="lua-voice-embers" aria-hidden="true">
                {VOICE_EMBERS.map((ember, index) => <span key={index} style={{ left: ember.x, width: ember.size, height: ember.size, animationDelay: ember.delay, animationDuration: ember.duration, '--drift': ember.drift } as React.CSSProperties} />)}
              </span>}
            </div>

            <div className="text-center">
              <p className="text-sm font-semibold text-amber">{muted && phase === 'live' ? 'Microfone silenciado' : statusText}</p>
            </div>

            {warningText && (
              <p
                role="status"
                data-testid="text-lua-voice-warning"
                className="rounded-full border border-[hsl(var(--amber)/.4)] bg-[hsl(var(--amber)/.12)] px-4 py-1.5 text-xs font-medium text-amber"
              >
                {warningText}
              </p>
            )}

            {actions.map((action) => (
              <div key={action.id} className="w-full max-w-sm rounded-2xl border border-[hsl(var(--amber)/.4)] bg-[hsl(var(--amber)/.08)] p-4" role="status" data-testid="panel-lua-voice-action">
                <p className="text-xs font-semibold uppercase tracking-wider text-amber">Feito pela Lua a seu pedido</p>
                <p className="mt-1 text-sm text-foreground">{action.title}</p>
                <div className="mt-3"><VoiceUndoAction action={action} /></div>
              </div>
            ))}

            {activeProposal && (
              <section className="w-full max-w-sm rounded-2xl border border-[hsl(var(--amber)/.5)] bg-card p-4 shadow-lg" aria-label="Proposta da Lua" data-testid="panel-lua-voice-proposal">
                <p className="text-[10px] font-mono uppercase tracking-[.16em] text-amber">Proposta da Lua · {activeProposal.kind === 'archive' ? 'arquivar' : activeProposal.kind === 'move' ? 'mover' : activeProposal.kind === 'organize_day' ? 'organizar dia' : activeProposal.kind === 'update' ? 'ajustar' : 'criar tarefa'}</p>
                <p className="mt-2 text-base font-semibold text-foreground">{activeProposal.title ?? activeProposal.summary}</p>
                {activeProposal.description && <p className="mt-1 text-sm text-muted-foreground">{activeProposal.description}</p>}
                {proposalError && <p role="alert" className="mt-2 text-xs text-destructive">{proposalError}</p>}
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <button type="button" disabled={proposalPending} onClick={() => {
                    setProposalPending(true);
                    setProposalError('');
                    void onConfirmProposal(activeProposal).then((ok) => {
                      if (ok) setActiveProposal(null);
                      else setProposalError('Não consegui salvar. A proposta continua aqui para você tentar novamente.');
                    }).finally(() => setProposalPending(false));
                  }} className="min-h-12 rounded-2xl bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-60" data-testid="button-lua-voice-proposal-confirm">
                    {proposalPending ? 'Salvando…' : activeProposal.kind === 'archive' ? 'Arquivar' : 'Confirmar'}
                  </button>
                  <button type="button" disabled={proposalPending} onClick={() => {
                    onCancelProposal(activeProposal);
                    setActiveProposal(null);
                  }} className="min-h-12 rounded-2xl border border-border px-4 text-sm font-semibold text-foreground disabled:opacity-60" data-testid="button-lua-voice-proposal-cancel">Agora não</button>
                </div>
              </section>
            )}

            {sources.length > 0 && <div className="w-full"><LuaSources sources={sources} /></div>}

            {captions.length > 0 && (
              <div
                ref={transcriptRef}
                onScroll={(event) => {
                  const box = event.currentTarget;
                  followRef.current = box.scrollHeight - box.scrollTop - box.clientHeight < 48;
                }}
                className="lua-voice-transcript w-full"
                aria-live="polite"
                data-testid="panel-lua-voice-captions"
              >
                {captions.map((line) => line.speaker === 'Você' ? (
                  <p key={line.id} className="lua-voice-line is-you">
                    <span className="sr-only">Você: </span>{line.text}
                  </p>
                ) : (
                  <div key={line.id} className="lua-voice-line is-lua group">
                    <p><span className="sr-only">Lua: </span>{line.text}</p>
                    <button
                      type="button"
                      className="lua-voice-copy"
                      aria-label="Copiar o que a Lua disse"
                      onClick={() => {
                        void navigator.clipboard?.writeText(line.text).then(() => {
                          setCopiedId(line.id);
                          window.setTimeout(() => setCopiedId((current) => current === line.id ? null : current), 1600);
                        }).catch(() => undefined);
                      }}
                    >
                      {copiedId === line.id ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedId === line.id ? 'Copiado' : 'Copiar'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>

      {(phase === 'connecting' || phase === 'live' || phase === 'ending') && (
        <footer className="lua-voice-controls w-full max-w-sm">
          <div className="lua-voice-control">
            <button
              type="button"
              disabled={phase !== 'live'}
              onClick={() => setMuted((value) => !value)}
              aria-pressed={muted}
              data-testid="button-lua-voice-mute"
              className={muted ? 'border-[hsl(var(--amber)/.5)] bg-[hsl(var(--amber)/.16)] text-amber' : ''}
            >
              {muted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
            </button>
            <span>{muted ? 'Ativar som' : 'Silenciar'}</span>
          </div>
          <div className="lua-voice-control is-end">
            <button
              type="button"
              disabled={phase === 'ending'}
              onClick={() => void finishCall()}
              data-testid="button-lua-voice-end"
            >
              {phase === 'ending' ? <LoaderCircle className="h-5 w-5 animate-spin" /> : <PhoneOff className="h-5 w-5" />}
            </button>
            <span>Encerrar</span>
          </div>
          <div className="lua-voice-control">
            <button
              type="button"
              disabled={phase !== 'live'}
              onClick={() => void finishCall()}
              data-testid="button-lua-voice-back-to-chat"
            >
              <MessageSquare className="h-5 w-5" />
            </button>
            <span>Escrever</span>
          </div>
        </footer>
      )}
      {phase === 'live' && <p className="pb-2 text-center text-xs text-muted-foreground">A ligação não é gravada.</p>}
    </div>
  );
}

export function useLuaVoiceLauncher(voiceStatus: LuaVoiceStatus | undefined) {
  const qc = useQueryClient();
  const acceptConsent = useAcceptLuaVoiceConsent();
  const [consentOpen, setConsentOpen] = useState(false);
  const [callOpen, setCallOpen] = useState(false);
  const [consentError, setConsentError] = useState<string | null>(null);

  const openVoice = () => {
    if (!voiceStatus?.available) return;
    setConsentError(null);
    if (voiceStatus.consentAccepted) {
      setCallOpen(true);
    } else {
      setConsentOpen(true);
    }
  };

  const confirmConsent = async () => {
    setConsentError(null);
    try {
      await acceptConsent.mutateAsync({ data: { accepted: true } });
      await qc.invalidateQueries({ queryKey: getGetLuaVoiceStatusQueryKey() });
      setConsentOpen(false);
      setCallOpen(true);
    } catch {
      setConsentError('Não foi possível registrar seu consentimento agora. Tente novamente.');
    }
  };

  return {
    consentOpen,
    setConsentOpen,
    callOpen,
    setCallOpen,
    consentError,
    acceptingConsent: acceptConsent.isPending,
    openVoice,
    confirmConsent,
  };
}
