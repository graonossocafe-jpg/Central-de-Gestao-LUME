import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Captions,
  HeartHandshake,
  LoaderCircle,
  MessageSquare,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  ShieldAlert,
  X,
} from 'lucide-react';
import {
  getGetLuaVoiceStatusQueryKey,
  useAcceptLuaVoiceConsent,
  useCreateLuaVoiceSocketTicket,
  useEndLuaVoiceCall,
  useStartLuaVoiceCall,
  type LuaVoiceStatus,
} from '@workspace/api-client-react';

type VoiceEventPayload = {
  sequence: number;
  type: 'ready' | 'input_caption' | 'output_caption' | 'warning' | 'care_alert' | 'ended' | 'error';
  text?: string;
  secondsRemaining?: number;
  careUrgent?: boolean;
  summary?: string | null;
  suggestOrganizeDay?: boolean;
  durationSeconds?: number;
};

type CaptionLine = {
  id: string;
  speaker: 'Você' | 'Lua';
  text: string;
};

export type LuaVoiceCallSummary = {
  summary: string | null;
  suggestOrganizeDay: boolean;
  durationSeconds: number;
};

const TARGET_SAMPLE_RATE = 24_000;
const SPEECH_RMS_THRESHOLD = 0.018;
const SILENCE_COMMIT_MS = 550;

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
            Cada ligação dura até 10 minutos, com limite de {dailyLimitMinutes} minutos por dia.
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

export function LuaVoiceCallModal({
  voiceStatus,
  onClose,
  onCallEnded,
}: {
  voiceStatus: LuaVoiceStatus;
  onClose: () => void;
  onCallEnded: (result: LuaVoiceCallSummary) => void;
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
  const [showCaptions, setShowCaptions] = useState(false);
  const [captions, setCaptions] = useState<CaptionLine[]>([]);
  const [secondsRemaining, setSecondsRemaining] = useState<number>(Math.min(600, voiceStatus.remainingSeconds || 600));
  const [amplitude, setAmplitude] = useState(0);
  const [reducedMotion, setReducedMotion] = useState(false);

  const mutedRef = useRef(false);
  const callIdRef = useRef<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const playbackCursorRef = useRef(0);
  const speakingRef = useRef(false);
  const silenceSinceRef = useRef<number | null>(null);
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

  const stopPlayback = useCallback(() => {
    for (const source of activeSourcesRef.current) {
      try { source.stop(); } catch { /* already stopped */ }
    }
    activeSourcesRef.current.clear();
    if (audioCtxRef.current) {
      playbackCursorRef.current = audioCtxRef.current.currentTime;
    }
  }, []);

  const cleanupMedia = useCallback(() => {
    stopPlayback();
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
  }, [stopPlayback]);

  const appendCaption = useCallback((speaker: 'Você' | 'Lua', delta: string) => {
    if (!delta) return;
    setCaptions((current) => {
      const last = current[current.length - 1];
      if (last && last.speaker === speaker) {
        return [...current.slice(0, -1), { ...last, text: (last.text + delta).slice(-600) }];
      }
      return [...current.slice(-11), { id: `${Date.now()}-${Math.random()}`, speaker, text: delta }];
    });
  }, []);

  const playAssistantAudio = useCallback((base64: string, sampleRate: number) => {
    const ctx = audioCtxRef.current;
    if (!ctx || ctx.state === 'closed') return;
    if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
    try {
      const samples = base64Pcm16ToFloat32(base64);
      if (!samples.length) return;
      let sum = 0;
      for (let i = 0; i < samples.length; i += 4) sum += (samples[i] ?? 0) * (samples[i] ?? 0);
      const rms = Math.sqrt(sum / Math.max(1, samples.length / 4));
      setAmplitude(Math.min(1, rms * 4.5));

      const buffer = ctx.createBuffer(1, samples.length, sampleRate || TARGET_SAMPLE_RATE);
      buffer.copyToChannel(samples, 0);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      const startAt = Math.max(ctx.currentTime + 0.01, playbackCursorRef.current);
      playbackCursorRef.current = startAt + buffer.duration;
      activeSourcesRef.current.add(source);
      source.onended = () => {
        activeSourcesRef.current.delete(source);
        if (activeSourcesRef.current.size === 0 && mountedRef.current) setAmplitude(0);
      };
      source.start(startAt);
    } catch {
      // Ignore malformed audio chunk without crashing the call screen.
    }
  }, []);

  const finishCall = useCallback(async (fromServer?: { summary: string | null; suggestOrganizeDay: boolean; durationSeconds: number }) => {
    if (finalizedRef.current) return;
    finalizedRef.current = true;
    setPhase('ending');
    const id = callIdRef.current;
    if (wsRef.current?.readyState === WebSocket.OPEN && !fromServer) {
      try { wsRef.current.send(JSON.stringify({ type: 'end' })); } catch { /* noop */ }
    }
    cleanupMedia();
    let result: LuaVoiceCallSummary = fromServer ?? { summary: null, suggestOrganizeDay: false, durationSeconds: 0 };
    if (id && !fromServer) {
      try {
        const ended = await endCall.mutateAsync({ callId: id });
        result = {
          summary: ended.summary,
          suggestOrganizeDay: ended.suggestOrganizeDay,
          durationSeconds: ended.durationSeconds,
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

        const ctx = new AudioCtx();
        audioCtxRef.current = ctx;
        if (ctx.state === 'suspended') await ctx.resume().catch(() => undefined);
        playbackCursorRef.current = ctx.currentTime;

        const call = await startCall.mutateAsync();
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
          setStatusText('Pode falar — a Lua está ouvindo.');

          const source = ctx.createMediaStreamSource(stream);
          const processor = ctx.createScriptProcessor(4096, 1, 1);
          processorRef.current = processor;

          // Connect through a silent gain node so iOS Safari keeps processing without mic echo.
          const silentGain = ctx.createGain();
          silentGain.gain.value = 0;

          processor.onaudioprocess = (audioEvent) => {
            if (mutedRef.current || ws.readyState !== WebSocket.OPEN || finalizedRef.current) return;
            const channel = audioEvent.inputBuffer.getChannelData(0);
            let sum = 0;
            for (let i = 0; i < channel.length; i += 2) sum += (channel[i] ?? 0) * (channel[i] ?? 0);
            const rms = Math.sqrt(sum / Math.max(1, channel.length / 2));

            const now = Date.now();
            if (rms >= SPEECH_RMS_THRESHOLD) {
              if (!speakingRef.current && activeSourcesRef.current.size > 0) {
                stopPlayback();
              }
              speakingRef.current = true;
              silenceSinceRef.current = null;
              setAmplitude((prev) => Math.max(prev * 0.6, Math.min(1, rms * 6)));
              const pcm = resampleFloat32ToInt16(channel, ctx.sampleRate, TARGET_SAMPLE_RATE);
              try {
                ws.send(JSON.stringify({ type: 'audio', audio: int16ToBase64(pcm) }));
              } catch { /* socket closed */ }
            } else if (speakingRef.current) {
              const pcm = resampleFloat32ToInt16(channel, ctx.sampleRate, TARGET_SAMPLE_RATE);
              try {
                ws.send(JSON.stringify({ type: 'audio', audio: int16ToBase64(pcm) }));
              } catch { /* socket closed */ }
              if (silenceSinceRef.current === null) {
                silenceSinceRef.current = now;
              } else if (now - silenceSinceRef.current >= SILENCE_COMMIT_MS) {
                speakingRef.current = false;
                silenceSinceRef.current = null;
                setAmplitude(0);
                try {
                  ws.send(JSON.stringify({ type: 'commit' }));
                } catch { /* socket closed */ }
              }
            }
          };

          source.connect(processor);
          processor.connect(silentGain);
          silentGain.connect(ctx.destination);
        };

        ws.onmessage = (messageEvent) => {
          if (cancelled || !mountedRef.current) return;
          let payload: { type?: string; audio?: string; sampleRate?: number; event?: VoiceEventPayload };
          try {
            payload = JSON.parse(String(messageEvent.data)) as typeof payload;
          } catch {
            return;
          }
          if (payload.type === 'audio' && typeof payload.audio === 'string') {
            playAssistantAudio(payload.audio, payload.sampleRate ?? TARGET_SAMPLE_RATE);
            return;
          }
          if (payload.type === 'event' && payload.event) {
            const ev = payload.event;
            if (ev.type === 'ready' && ev.text) {
              setStatusText(ev.text);
            } else if (ev.type === 'input_caption' && ev.text) {
              appendCaption('Você', ev.text);
            } else if (ev.type === 'output_caption' && ev.text) {
              appendCaption('Lua', ev.text);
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
            } else if (ev.type === 'error') {
              finalizedRef.current = true;
              cleanupMedia();
              setErrorText(ev.text ?? 'A conexão caiu. Você pode continuar pelo chat de texto.');
              setPhase('error');
              void qc.invalidateQueries({ queryKey: getGetLuaVoiceStatusQueryKey() });
            } else if (ev.type === 'ended') {
              void finishCall({
                summary: ev.summary ?? null,
                suggestOrganizeDay: Boolean(ev.suggestOrganizeDay),
                durationSeconds: ev.durationSeconds ?? 0,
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
          setErrorText('Você chegou ao limite de minutos de voz de hoje. A Lua continua disponível pelo chat de texto.');
        } else if (status === 409) {
          setErrorText('A ligação anterior ainda está encerrando. Tente novamente em alguns segundos ou use o chat de texto.');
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

  return (
    <div
      className="fixed inset-0 z-[120] flex flex-col items-center justify-between bg-[radial-gradient(circle_at_50%_32%,hsl(32_45%_16%/.55),hsl(24_14%_7%)_68%)] px-6 py-8 text-foreground backdrop-blur-xl"
      role="dialog"
      aria-modal="true"
      aria-label="Ligação ao vivo com a Lua"
      data-testid="overlay-lua-voice-call"
    >
      <header className="flex w-full max-w-lg items-center justify-between">
        <div>
          <p className="eyebrow">Lua · voz ao vivo</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {phase === 'live' ? (muted ? 'Microfone silenciado' : 'Pode interromper falando por cima') : statusText}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {phase === 'live' && (
            <span
              data-testid="text-lua-voice-timer"
              className="rounded-full border border-border/80 bg-background/50 px-3 py-1 font-mono text-xs tabular-nums text-muted-foreground"
              aria-label={`Tempo restante: ${formatCountdown(secondsRemaining)}`}
            >
              {formatCountdown(secondsRemaining)}
            </span>
          )}
          {phase === 'live' && (
            <button
              type="button"
              onClick={() => setShowCaptions((value) => !value)}
              aria-pressed={showCaptions}
              data-testid="button-lua-voice-captions"
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors ${
                showCaptions
                  ? 'border-[hsl(var(--amber)/.45)] bg-[hsl(var(--amber)/.14)] text-amber'
                  : 'border-border/80 bg-background/40 text-muted-foreground hover:text-foreground'
              }`}
            >
              <Captions className="h-3.5 w-3.5" />
              Legendas
            </button>
          )}
        </div>
      </header>

      <div className="flex w-full max-w-lg flex-1 flex-col items-center justify-center gap-6 py-6">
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
            <div className="relative flex items-center justify-center">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute h-52 w-52 rounded-full bg-[radial-gradient(circle,hsl(var(--amber)/.26),transparent_68%)]"
                style={{
                  transform: `scale(${orbScale})`,
                  transition: reducedMotion ? 'none' : 'transform 120ms ease-out',
                }}
              />
              <div
                className="relative h-36 w-36 overflow-hidden rounded-full border border-[hsl(var(--amber)/.45)] bg-card shadow-[0_0_48px_-12px_hsl(var(--amber)/.45)]"
                style={{
                  transform: `scale(${reducedMotion ? 1 : 1 + amplitude * 0.08})`,
                  transition: reducedMotion ? 'none' : 'transform 120ms ease-out',
                }}
              >
                <img
                  src={`${import.meta.env.BASE_URL}images/moon-mosaic.webp`}
                  alt=""
                  className="h-full w-full object-cover"
                />
              </div>
            </div>

            <div className="text-center">
              <p className="font-display text-2xl">{phase === 'connecting' ? 'Chamando a Lua…' : phase === 'ending' ? 'Preparando resumo…' : 'Lua'}</p>
              <p className="mt-1 text-sm text-muted-foreground">{statusText}</p>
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

            {showCaptions && (
              <div
                className="max-h-40 w-full overflow-y-auto rounded-2xl border border-border/80 bg-background/55 p-3.5 text-left"
                aria-live="polite"
                data-testid="panel-lua-voice-captions"
              >
                {captions.length === 0 ? (
                  <p className="text-xs text-muted-foreground">As legendas ao vivo aparecem aqui conforme vocês conversam.</p>
                ) : (
                  <div className="space-y-2">
                    {captions.map((line) => (
                      <p key={line.id} className="text-xs leading-relaxed">
                        <span className="font-semibold text-amber">{line.speaker}: </span>
                        <span className="text-foreground/90">{line.text}</span>
                      </p>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {(phase === 'connecting' || phase === 'live' || phase === 'ending') && (
        <footer className="flex w-full max-w-sm items-center justify-center gap-4 pb-[env(safe-area-inset-bottom)]">
          <button
            type="button"
            disabled={phase !== 'live'}
            onClick={() => setMuted((value) => !value)}
            aria-pressed={muted}
            data-testid="button-lua-voice-mute"
            className={`flex min-h-14 flex-1 items-center justify-center gap-2 rounded-2xl border px-4 text-sm font-semibold transition-colors disabled:opacity-50 ${
              muted
                ? 'border-[hsl(var(--amber)/.5)] bg-[hsl(var(--amber)/.16)] text-amber'
                : 'border-border bg-card/85 text-foreground hover:bg-secondary'
            }`}
          >
            {muted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
            {muted ? 'Ativar som' : 'Silenciar'}
          </button>
          <button
            type="button"
            disabled={phase === 'ending'}
            onClick={() => void finishCall()}
            data-testid="button-lua-voice-end"
            className="flex min-h-14 flex-1 items-center justify-center gap-2 rounded-2xl bg-destructive px-4 text-sm font-semibold text-destructive-foreground hover:brightness-110 disabled:opacity-60"
          >
            {phase === 'ending' ? <LoaderCircle className="h-5 w-5 animate-spin" /> : <PhoneOff className="h-5 w-5" />}
            Encerrar
          </button>
        </footer>
      )}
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
