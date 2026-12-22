import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useAuth } from '@clerk/react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowDownLeft, ArrowUpRight, AudioLines, BookHeart, CalendarClock, Camera, Check, Footprints, HeartHandshake, ImagePlus, Inbox as InboxIcon, ListChecks, LoaderCircle, MessageCircle, Mic, Phone, RotateCcw, Send, Sunrise, X } from 'lucide-react';
import {
  customFetchStream,
  getGetDashboardQueryKey,
  getGetParticipantQueryKey,
  getGetLuaStatusQueryKey,
  getGetLuaVoiceStatusQueryKey,
  getListTasksQueryKey,
  getGetLuaTodayContextQueryKey,
  readLuaMessageStream,
  useGetLuaTodayContext,
  useCreateTask,
  useDecideLuaProposal,
  useCompleteLuaImageUpload,
  useDeleteLuaImageUpload,
  useGetLuaStatus,
  useGetLuaVoiceStatus,
  useGetMe,
  getListLuaActionsQueryKey,
  useListLuaActions,
  useUndoLuaAction,
  useListTasks,
  useRequestLuaImageUpload,
  useUpdateTask,
  type LuaActionTask,
  type LuaActionProposal,
  type LuaAction,
  type LuaDocument,
  type LuaPlan,
  type LuaSource,
  type LuaChatMessage,
  type LuaImageInputContentType,
  type LuaStreamEvent,
  type LuaVoiceStatus,
  type Task,
} from '@workspace/api-client-react';
import { Link, useLocation } from 'wouter';
import { useMode } from '@/lib/lume';
import { saoPauloToday, sortActiveDeterminants } from '@/lib/determinant-tasks';
import { openInbox, setLuaHomeConversation, useLuaBoardContext, useLuaHomeSlot, type LuaMode, type OpenLuaDetail } from '@/lib/lua-bus';
import { playLuaChime } from '@/lib/lua-sound';
import { LiveOrb } from '@/components/live-orb';
import { LuaMemoryDialog } from '@/components/lua-memory';
import { LuaDocumentCard } from '@/components/lua-document';
import { LuaChoices, LuaPlanCard, LuaSources, LuaText } from '@/components/lua-plan';
import { LuaVoiceCallModal, LuaVoiceConsentModal, useLuaVoiceLauncher, type LuaVoiceCallSummary } from '@/components/lua-voice';
import { luaExperimentVariant, luaMessageLabel, setLuaExperimentAllowed } from '@/lib/lua-variant';

type LuaStep = { id: string; label: string; state: 'running' | 'done' | 'failed' };
type ChatLine = { role: 'user' | 'assistant'; content: string; imageUrls?: string[]; suggestOrganizeDay?: boolean; action?: LuaAction; actions?: LuaAction[]; documents?: LuaDocument[]; plans?: LuaPlan[]; choices?: string[]; sources?: LuaSource[]; askReply?: boolean; steps?: LuaStep[]; care?: boolean };
type LuaRequest = OpenLuaDetail & { id: number };
type LuaScreen = 'inicio' | 'esvaziar' | 'dia' | 'quadro' | 'agenda' | 'outra';

/** Speech to text in the browser (pt-BR), so the person can just talk and see the words appear. */
type SpeechResultList = ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }>;
type SpeechRecognitionLike = {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((event: { results: SpeechResultList }) => void) | null;
  onend: (() => void) | null; onerror: (() => void) | null;
  start: () => void; stop: () => void; abort: () => void;
};
const QUESTION_START = /^(como|quando|onde|qual|quais|quanto|quantos|quantas|quem|por que|pra que|para que|o que|será que|sera que|você pode|voce pode|pode|tem como|é possível|e se|consegue|cadê|cade)\b/i;

/** The browser hears words but no punctuation: each pause becomes a sentence with a capital letter and an ending. */
export function punctuateSpoken(words: string) {
  const text = words.trim().replace(/\s+/g, ' ');
  if (!text) return '';
  const capital = text.charAt(0).toLocaleUpperCase('pt-BR') + text.slice(1);
  if (/[.!?…,;:]$/.test(capital)) return capital;
  return `${capital}${QUESTION_START.test(text) ? '?' : '.'}`;
}

const RECORDING_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
const MAX_DICTATION_MS = 10 * 60 * 1000;

/** Sends the recorded speech to the server, which returns it transcribed with real punctuation. */
async function transcribeSpeech(audio: Blob): Promise<string | null> {
  if (audio.size < 800) return null;
  try {
    const response = await customFetchStream('/api/lume/lua/transcribe', {
      method: 'POST',
      headers: { 'content-type': audio.type.split(';')[0] || 'audio/webm' },
      body: audio,
      signal: AbortSignal.timeout(35_000),
    });
    const body = await response.json() as { text?: unknown };
    return typeof body.text === 'string' && body.text.trim() ? body.text.trim() : null;
  } catch {
    return null;
  }
}

/**
 * Dictation in two layers: the browser shows the words live while the person talks, and the same speech is
 * recorded; on "Pronto" the recording is transcribed by OpenAI with punctuation and replaces the live text.
 * If the transcription fails, the live text stays. Browsers without live captions still record.
 */
function useDictation(onText: (text: string) => void) {
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const finishRef = useRef<(() => void) | null>(null);
  const recorderRef = useRef<{ recorder: MediaRecorder; stream: MediaStream; chunks: Blob[]; prefix: string; limit: number } | null>(null);
  const sessionRef = useRef(0);
  const onTextRef = useRef(onText);
  onTextRef.current = onText;
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [unsupported, setUnsupported] = useState(false);
  const releaseRecorder = () => {
    const current = recorderRef.current;
    recorderRef.current = null;
    if (!current) return;
    window.clearTimeout(current.limit);
    if (current.recorder.state !== 'inactive') {
      try { current.recorder.stop(); } catch { /* already stopped */ }
    }
    current.stream.getTracks().forEach((track) => track.stop());
  };
  useEffect(() => () => { recognitionRef.current?.abort(); releaseRecorder(); }, []);
  const startRecorder = async (session: number, prefix: string) => {
    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      // Listening may have been cancelled while the browser asked for the microphone.
      if (sessionRef.current !== session) { stream.getTracks().forEach((track) => track.stop()); return; }
      const mimeType = RECORDING_TYPES.find((type) => MediaRecorder.isTypeSupported?.(type));
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      recorder.start(1000);
      const limit = window.setTimeout(() => { void finish(); }, MAX_DICTATION_MS);
      recorderRef.current = { recorder, stream, chunks, prefix, limit };
      setListening(true);
    } catch {
      /* Without the recording, the live captions alone still work. */
    }
  };
  const stopRecorder = () => new Promise<Blob | null>((resolve) => {
    const current = recorderRef.current;
    if (!current) { resolve(null); return; }
    recorderRef.current = null;
    window.clearTimeout(current.limit);
    const done = () => {
      current.stream.getTracks().forEach((track) => track.stop());
      resolve(current.chunks.length ? new Blob(current.chunks, { type: current.recorder.mimeType || 'audio/webm' }) : null);
    };
    if (current.recorder.state === 'inactive') { done(); return; }
    current.recorder.onstop = done;
    try { current.recorder.stop(); } catch { done(); }
  });
  const start = (prefix = '') => {
    const speechWindow = window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike; webkitSpeechRecognition?: new () => SpeechRecognitionLike };
    const Recognition = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
    const canRecord = typeof MediaRecorder !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);
    if (!Recognition && !canRecord) { setUnsupported(true); return false; }
    recognitionRef.current?.abort();
    releaseRecorder();
    const session = sessionRef.current + 1;
    sessionRef.current = session;
    void startRecorder(session, prefix);
    if (!Recognition) { setListening(true); return true; }
    const recognition = new Recognition();
    recognition.lang = 'pt-BR';
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.onresult = (event) => {
      // Once the words were sent (or listening was cancelled), late results must not refill the composer.
      if (recognitionRef.current !== recognition) return;
      const parts: string[] = [];
      for (let index = 0; index < event.results.length; index++) {
        const result = event.results[index]!;
        const words = result[0]!.transcript.trim();
        if (words) parts.push(result.isFinal ? punctuateSpoken(words) : words);
      }
      onTextRef.current(`${prefix ? `${prefix} ` : ''}${parts.join(' ')}`);
    };
    recognition.onend = () => {
      if (recognitionRef.current === recognition) recognitionRef.current = null;
      // Live captions can end on their own after a silence; the recording keeps the person heard.
      if (!recorderRef.current) setListening(false);
      const done = finishRef.current;
      finishRef.current = null;
      done?.();
    };
    recognition.onerror = () => { if (!recorderRef.current) setListening(false); };
    try {
      recognition.start();
      recognitionRef.current = recognition;
      setListening(true);
      return true;
    } catch {
      if (canRecord) { setListening(true); return true; }
      setUnsupported(true);
      return false;
    }
  };
  const stopCaptions = () => new Promise<void>((resolve) => {
    const recognition = recognitionRef.current;
    if (!recognition) { resolve(); return; }
    const timer = window.setTimeout(() => { finishRef.current = null; recognitionRef.current = null; resolve(); }, 1500);
    finishRef.current = () => { window.clearTimeout(timer); resolve(); };
    recognition.stop();
  });
  /**
   * Stops listening and keeps what was said. Resolves with the punctuated transcript (prefix included),
   * or null when only the live captions are available.
   */
  const finish = async (): Promise<string | null> => {
    const session = sessionRef.current;
    const prefix = recorderRef.current?.prefix ?? '';
    const [, audio] = await Promise.all([stopCaptions(), stopRecorder()]);
    setListening(false);
    if (!audio || sessionRef.current !== session) return null;
    setTranscribing(true);
    const text = await transcribeSpeech(audio);
    setTranscribing(false);
    if (!text || sessionRef.current !== session) return null;
    const full = `${prefix ? `${prefix} ` : ''}${text}`;
    onTextRef.current(full);
    return full;
  };
  /** Stops listening and ignores anything still on the way (used when the person sends by hand). */
  const cancel = () => {
    sessionRef.current += 1;
    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    finishRef.current = null;
    recognition?.abort();
    releaseRecorder();
    setListening(false);
    setTranscribing(false);
  };
  const stop = cancel;
  return { listening, transcribing, unsupported, start, stop, finish, cancel };
}

function CareCard() {
  return <div className="lua-care-card" data-testid="lua-care-card">
    <a href="tel:188" className="lua-care-primary">Ligar pro CVV · 188</a>
    <a href="https://cvv.org.br" target="_blank" rel="noreferrer">Conversar por chat</a>
    <a href="tel:192">Emergência · SAMU 192</a>
  </div>;
}

function LuaStepList({ steps }: { steps: LuaStep[] }) {
  if (!steps.length) return null;
  return <ol className="lua-steps" aria-label="O que a Lua está fazendo">
    {steps.map((step) => <li key={step.id} className={`lua-step lua-step-${step.state}`}><span className="lua-step-dot" aria-hidden="true" />{step.label}</li>)}
  </ol>;
}
type DemoTask = { id: string; title: string; board: string; section: string; due: string | null; determinant: boolean };
type DemoBatch = { id: string; tasks: DemoTask[]; dueDate: string | null };

const fixtureTask: DemoTask = {
  id: 'demo-lua-task-ponto-b',
  title: 'Rascunhar a proposta para a primeira cliente',
  board: 'Jornada de Marina · fictícia',
  section: 'Esta semana',
  due: '2026-12-18',
  determinant: true,
};

function demoDateLabel(value: string | null) {
  if (!value) return 'Sem prazo';
  return new Date(`${value}T12:00:00.000Z`).toLocaleDateString('pt-BR', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
  });
}

function normalizeDemoText(value: string) {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('pt-BR').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function taskNamedInDemoRequest(text: string, tasks: DemoTask[]) {
  const normalized = normalizeDemoText(text);
  return tasks
    .map((task) => ({ task, title: normalizeDemoText(task.title) }))
    .filter(({ title }) => title.length > 0 && normalized.includes(title))
    .sort((a, b) => b.title.length - a.title.length)[0]?.task;
}

function requestedDemoDeadline(text: string) {
  const iso = text.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/)?.[0];
  const br = text.match(/\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/);
  const value = iso ?? (br ? `${br[3]}-${br[2].padStart(2, '0')}-${br[1].padStart(2, '0')}` : null);
  const parsed = value ? new Date(`${value}T00:00:00.000Z`) : null;
  if (value && parsed && Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value) return value;
  if (text.includes('amanhã')) {
    const tomorrow = new Date(`${saoPauloToday()}T12:00:00.000Z`);
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    return tomorrow.toISOString().slice(0, 10);
  }
  return null;
}

function Orb({ size = 'large' }: { size?: 'large' | 'small' }) {
  return (
    <span className={`lua-orb lua-orb-flame lua-orb-${size}`} aria-hidden="true">
      <LiveOrb size={size === 'large' ? 48 : 40} />
    </span>
  );
}

function DockFrame({ children, onClose, demo = false, hidden = false, style, voiceAction, voiceEnabled = false, subtitle, care = false, onMoveStart, onResizeStart, onResetPlace, onMemory }: {
  children: ReactNode; onClose: () => void; onMemory?: () => void; demo?: boolean; hidden?: boolean; style?: React.CSSProperties; voiceAction?: () => void; voiceEnabled?: boolean; subtitle?: ReactNode; care?: boolean;
  onMoveStart?: (event: React.PointerEvent<HTMLElement>) => void; onResizeStart?: (event: React.PointerEvent<HTMLElement>) => void; onResetPlace?: () => void;
}) {
  const dockRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (hidden) return;
    const frame = window.requestAnimationFrame(() => {
      dockRef.current?.querySelector<HTMLTextAreaElement>('#lua-input')?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [hidden]);

  return (
    <section ref={dockRef} id="lua-panel" className={care ? 'lua-dock lua-care' : 'lua-dock'} style={style} aria-label="Lua, apoio para tarefas" data-testid="panel-lua" hidden={hidden}>
      <header
        className={onMoveStart ? 'lua-head lua-head-movable' : 'lua-head'}
        onPointerDown={onMoveStart}
        onDoubleClick={(event) => { if (!(event.target as HTMLElement).closest('button')) onResetPlace?.(); }}
        title={onMoveStart ? 'Arraste para mover. Dois cliques voltam ao lugar.' : undefined}
      >
        <div className="flex min-w-0 items-center gap-3">
          <Orb size="small" />
          <div className="min-w-0">
            <p className="font-display text-xl leading-tight">Lua</p>
            <p className="truncate text-[11px] text-muted-foreground" data-testid="text-lua-context">{demo ? 'Demonstração' : subtitle ?? 'Sempre por aqui'}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {onMemory && <button type="button" aria-label="O que a Lua lembra" title="O que a Lua lembra" data-testid="button-lua-memory" onClick={onMemory} className="lua-icon-button"><BookHeart className="h-4 w-4" /></button>}
          {voiceAction && <button type="button" aria-label="Ligar para a Lua" data-testid="button-call-lua" onClick={voiceAction} disabled={!voiceEnabled} className="lua-icon-button lua-call-button disabled:opacity-45"><Phone className="h-4 w-4" /></button>}
          <button type="button" aria-label="Fechar Lua" data-testid="button-close-lua" onClick={onClose} className="lua-icon-button"><X className="h-4 w-4" /></button>
        </div>
      </header>
      {children}
      {onResizeStart && <span className="lua-resize-grip" onPointerDown={onResizeStart} title="Arraste para mudar o tamanho" aria-hidden="true" data-testid="lua-resize-grip" />}
    </section>
  );
}

function OrbLauncher({ open, onClick }: { open: boolean; onClick: () => void }) {
  return (
    <button type="button" className="lua-launcher" onClick={onClick} aria-label="Abrir Lua" aria-expanded={open} aria-controls="lua-panel" data-testid="button-open-lua">
      <Orb size="small" />
      <span className="sr-only">Abrir Lua</span>
    </button>
  );
}

type OrbPoint = { x: number; y: number };
const LUA_ORB_SIZE = 58;
function clampLuaOrbPoint(point: OrbPoint, width = window.innerWidth, height = window.innerHeight): OrbPoint {
  const margin = 12;
  const bottomClearance = width < 768 ? 92 : 54;
  return {
    x: Math.max(margin, Math.min(width - LUA_ORB_SIZE - margin, point.x)),
    y: Math.max(margin, Math.min(height - LUA_ORB_SIZE - bottomClearance, point.y)),
  };
}

function snapLuaOrbPoint(point: OrbPoint): OrbPoint {
  const width = window.innerWidth;
  const height = window.innerHeight;
  const safe = clampLuaOrbPoint(point, width, height);
  const edges = [
    { distance: safe.x, point: { ...safe, x: 12 } },
    { distance: width - LUA_ORB_SIZE - safe.x, point: { ...safe, x: width - LUA_ORB_SIZE - 12 } },
    { distance: safe.y, point: { ...safe, y: 12 } },
    { distance: height - LUA_ORB_SIZE - 92 - safe.y, point: { ...safe, y: height - LUA_ORB_SIZE - (width < 768 ? 92 : 54) } },
  ];
  const nearest = edges.reduce((best, edge) => edge.distance < best.distance ? edge : best);
  return clampLuaOrbPoint(nearest.point, width, height);
}

function DraggableOrbLauncher({ open, position, onPositionChange, onClick }: {
  open: boolean;
  position: OrbPoint | null;
  onPositionChange: (point: OrbPoint, persist: boolean) => void;
  onClick: () => void;
}) {
  const drag = useRef<{ pointerId: number; startX: number; startY: number; originX: number; originY: number; current: OrbPoint; moved: boolean } | null>(null);
  const suppressClickUntil = useRef(0);
  const [dragging, setDragging] = useState(false);
  return <button
    type="button"
    className={`lua-launcher lua-launcher-draggable${dragging ? ' is-dragging' : ''}`}
    style={position ? { left: position.x, top: position.y, right: 'auto', bottom: 'auto', touchAction: 'none' } : { touchAction: 'none' }}
    onPointerDown={(event) => {
      if (event.button !== 0) return;
      const rect = event.currentTarget.getBoundingClientRect();
      drag.current = {
        pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
        originX: rect.left, originY: rect.top, current: { x: rect.left, y: rect.top }, moved: false,
      };
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={(event) => {
      const current = drag.current;
      if (!current || current.pointerId !== event.pointerId) return;
      const dx = event.clientX - current.startX;
      const dy = event.clientY - current.startY;
      if (!current.moved && Math.hypot(dx, dy) < 8) return;
      current.moved = true;
      event.preventDefault();
      setDragging(true);
      current.current = clampLuaOrbPoint({ x: current.originX + dx, y: current.originY + dy });
      onPositionChange(current.current, false);
    }}
    onPointerUp={(event) => {
      const current = drag.current;
      if (!current || current.pointerId !== event.pointerId) return;
      if (current.moved) {
        suppressClickUntil.current = Date.now() + 350;
        onPositionChange(snapLuaOrbPoint(current.current), true);
      }
      drag.current = null;
      setDragging(false);
    }}
    onPointerCancel={() => { drag.current = null; setDragging(false); }}
    onClick={() => {
      if (Date.now() < suppressClickUntil.current) return;
      onClick();
    }}
    aria-label="Abrir Lua"
    aria-expanded={open}
    aria-controls="lua-panel"
    data-testid="button-open-lua"
  >
    <Orb size="small" />
    <span className="sr-only">Abrir Lua</span>
  </button>;
}

export function LuaExperience() {
  const { base } = useMode();
  const { isLoaded, isSignedIn, userId } = useAuth();
  const [open, setOpen] = useState(false);
  const [request, setRequest] = useState<LuaRequest | undefined>();
  const [position, setPosition] = useState<OrbPoint | null>(null);
  const storageKey = userId ? `lume-lua-orb:v1:${userId}` : null;
  useEffect(() => {
    if (!isLoaded || !isSignedIn || !storageKey) {
      setOpen(false);
      setPosition(null);
      setRequest(undefined);
      return;
    }
    try {
      const saved = localStorage.getItem(storageKey);
      if (!saved) { setPosition(null); return; }
      const parsed = JSON.parse(saved) as OrbPoint;
      if (Number.isFinite(parsed.x) && Number.isFinite(parsed.y)) setPosition(clampLuaOrbPoint(parsed));
    } catch {
      setPosition(null);
    }
  }, [isLoaded, isSignedIn, storageKey]);
  useEffect(() => {
    const onContext = (event: Event) => {
      const detail = ((event as CustomEvent<OpenLuaDetail>).detail ?? {}) as OpenLuaDetail;
      const prompt = typeof detail.prompt === 'string' && detail.prompt.trim() ? detail.prompt.trim().slice(0, 3000) : undefined;
      const taskId = typeof detail.taskId === 'string' && detail.taskId ? detail.taskId.slice(0, 120) : undefined;
      setRequest({ prompt, send: Boolean(detail.send && prompt), mode: detail.mode, listen: Boolean(detail.listen), taskId, id: Date.now() });
      setOpen(true);
    };
    window.addEventListener('lume:open-lua-context', onContext);
    return () => window.removeEventListener('lume:open-lua-context', onContext);
  }, []);
  if (base !== '/app' || !isLoaded || !isSignedIn || !userId) return null;
  const savePosition = (next: OrbPoint, persist: boolean) => {
    const clamped = clampLuaOrbPoint(next);
    setPosition(clamped);
    if (persist && storageKey) {
      try { localStorage.setItem(storageKey, JSON.stringify(clamped)); } catch { /* Local storage can be unavailable in private browsing. */ }
    }
  };
  return <RealLuaDock
    key={userId}
    userId={userId}
    open={open}
    setOpen={setOpen}
    request={request}
    position={position}
    onPositionChange={savePosition}
  />;
}

export function LuaDemoHome() {
  const [open, setOpen] = useState(false);
  const [hasDeterminant, setHasDeterminant] = useState(true);
  const [tasks, setTasks] = useState<DemoTask[]>([fixtureTask]);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(fixtureTask.id);
  const openBoards = () => {
    setOpen(false);
    requestAnimationFrame(() => document.getElementById('lua-demo-board')?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  };
  const openTask = (taskId: string) => {
    setSelectedTaskId(taskId);
    setOpen(true);
  };
  return (
    <main className="min-h-[72dvh] space-y-5 px-4 py-4 pb-28 sm:px-6 sm:pb-6" data-testid="lua-demo-home">
      <div className="lua-demo-hero">
        <div className="flex items-start gap-4"><Orb size="large" /><div>
          <p className="lua-kicker">Preview isolado · desenvolvimento</p>
          <h1 className="font-display mt-2 text-3xl">A rotina começa no próximo passo.</h1>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">Converse com a Lua usando uma rotina fictícia, sem acessar contas ou tarefas reais.</p>
        </div></div>
        <p className="lua-credit mt-4 px-0">Imagem: NASA / GSFC / SVS</p>
      </div>
      <div className="lua-demo-layout">
        <section id="lua-demo-board" className="lua-demo-board">
          <span className="lua-kicker">Quadro de exemplo · Marina</span>
          <h2 className="font-display mt-2 text-2xl">Jornada fictícia</h2>
          <p className="mt-1 text-sm text-muted-foreground">Ponto B: preparar uma proposta para a primeira cliente.</p>
          <div className="mt-5 grid gap-4 border-t border-border pt-4 sm:grid-cols-2">
            {['Esta semana', 'Em andamento'].map((section) => {
              const sectionTasks = tasks.filter((task) => task.section === section);
              return <div key={section} data-testid={`demo-column-${section === 'Esta semana' ? 'week' : 'progress'}`}>
                <h3 className="text-sm font-semibold">{section}</h3>
                {sectionTasks.length ? <div className="mt-2 space-y-2">{sectionTasks.map((task) => (
                  <button key={task.id} type="button" onClick={() => openTask(task.id)} className="lua-demo-task w-full text-left" data-testid={`demo-task-${task.id}`}>
                    <span className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                      {task.title}
                      {hasDeterminant && task.determinant && <span className="lua-kicker">Determinante</span>}
                    </span>
                    <small>{task.due ? `Prazo ${demoDateLabel(task.due)}` : 'Sem prazo'} · Abrir card</small>
                  </button>
                ))}</div> : <p className="mt-2 text-xs text-muted-foreground">Nenhum card nesta lista.</p>}
              </div>;
            })}
          </div>
          {!hasDeterminant && <p className="mt-4 border-t border-border pt-3 text-sm text-muted-foreground" data-testid="demo-no-determinant">Nenhuma Determinante ativa neste quadro fictício.</p>}
        </section>
        <section className="lua-demo-explainer hidden md:block">
          <span className="lua-kicker">Explorar o chat</span>
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">Use os atalhos ou peça para criar, editar e mover cards fictícios. Revise antes de confirmar.</p>
          <p className="mt-4 border-t border-border pt-3 text-xs leading-relaxed text-muted-foreground">As alterações ficam só nesta página e somem ao recarregar.</p>
        </section>
      </div>
      <div className="fixed bottom-[calc(env(safe-area-inset-bottom)+6.5rem)] right-4 z-40 sm:bottom-7 sm:right-7">
        <OrbLauncher open={open} onClick={() => setOpen((value) => !value)} />
        <DockFrame demo hidden={!open} onClose={() => setOpen(false)}>
          <DemoLua
            hasDeterminant={hasDeterminant}
            setHasDeterminant={setHasDeterminant}
            tasks={tasks}
            setTasks={setTasks}
            selectedTaskId={selectedTaskId}
            setSelectedTaskId={setSelectedTaskId}
            onOpenBoards={openBoards}
          />
        </DockFrame>
      </div>
    </main>
  );
}

type PanelPlace = { x: number; y: number; w: number; h: number };
function clampPanelPlace(place: PanelPlace): PanelPlace {
  const w = Math.round(Math.min(Math.max(place.w, 320), window.innerWidth - 16));
  const h = Math.round(Math.min(Math.max(place.h, 360), window.innerHeight - 16));
  return {
    w, h,
    x: Math.round(Math.min(Math.max(8, place.x), window.innerWidth - w - 8)),
    y: Math.round(Math.min(Math.max(8, place.y), window.innerHeight - h - 8)),
  };
}
function readPanelPlace(key: string): PanelPlace | null {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null') as PanelPlace | null;
    return saved && [saved.x, saved.y, saved.w, saved.h].every(Number.isFinite) ? saved : null;
  } catch {
    return null;
  }
}

function RealLuaDock({ userId, open, setOpen, request, position, onPositionChange }: {
  userId: string; open: boolean; setOpen: (v: boolean) => void; request?: LuaRequest;
  position: OrbPoint | null; onPositionChange: (point: OrbPoint, persist: boolean) => void;
}) {
  const abortRef = useRef<AbortController | null>(null);
  const status = useGetLuaStatus({ query: { queryKey: getGetLuaStatusQueryKey(), retry: false } });
  useEffect(() => { setLuaExperimentAllowed(status.data?.experiment === true); }, [status.data?.experiment]);
  const { data: me } = useGetMe();
  const voiceStatusQuery = useGetLuaVoiceStatus({
    query: { enabled: me?.role === 'participant', queryKey: getGetLuaVoiceStatusQueryKey(), retry: false },
  });
  const voiceStatus = voiceStatusQuery.data as LuaVoiceStatus | undefined;
  const voice = useLuaVoiceLauncher(voiceStatus);
  const [location] = useLocation();
  const board = useLuaBoardContext();
  const [mode, setMode] = useState<LuaMode>('conversa');
  const [care, setCare] = useState(false);
  useEffect(() => { if (request) setMode(request.mode ?? 'conversa'); }, [request?.id]);
  // On the home screen the Lua talks inline (in the page's slot); elsewhere she lives in the floating panel.
  // The chat is rendered once into a host element that is moved between the two places, so the conversation survives.
  const homeSlot = useLuaHomeSlot();
  const inline = Boolean(homeSlot) && (location === '/app' || location === '/app/');
  const [dockBody, setDockBody] = useState<HTMLDivElement | null>(null);
  const [host] = useState(() => {
    const element = document.createElement('div');
    element.style.display = 'contents';
    return element;
  });
  useLayoutEffect(() => {
    const target = inline ? homeSlot : dockBody;
    if (target && host.parentElement !== target) target.appendChild(host);
  }, [inline, homeSlot, dockBody, host]);
  useEffect(() => () => host.remove(), [host]);
  const wasInline = useRef(inline);
  useEffect(() => {
    // Leaving the home screen keeps the conversation, but the floating panel starts closed.
    if (wasInline.current && !inline) setOpen(false);
    wasInline.current = inline;
  }, [inline, setOpen]);
  useEffect(() => { if (!inline) setLuaHomeConversation({ active: false, care: false }); }, [inline]);
  // Panel place and size, chosen by dragging, are remembered per person on this device.
  const placeKey = `lume-lua-panel:v1:${userId}`;
  const [place, setPlace] = useState<PanelPlace | null>(() => readPanelPlace(placeKey));
  const startGesture = (kind: 'move' | 'resize', event: React.PointerEvent<HTMLElement>) => {
    if (window.innerWidth < 768 || event.button !== 0) return;
    if (kind === 'move' && (event.target as HTMLElement).closest('button, a, input, textarea')) return;
    const panel = (event.currentTarget as HTMLElement).closest('section');
    if (!panel) return;
    event.preventDefault();
    const rect = panel.getBoundingClientRect();
    const startX = event.clientX;
    const startY = event.clientY;
    let latest: PanelPlace = { x: rect.left, y: rect.top, w: rect.width, h: rect.height };
    const move = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      latest = clampPanelPlace(kind === 'move'
        ? { x: rect.left + dx, y: rect.top + dy, w: rect.width, h: rect.height }
        : { x: rect.left, y: rect.top, w: rect.width + dx, h: rect.height + dy });
      setPlace(latest);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      try { localStorage.setItem(placeKey, JSON.stringify(latest)); } catch { /* Private browsing can block storage. */ }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };
  const resetPlace = () => {
    setPlace(null);
    try { localStorage.removeItem(placeKey); } catch { /* Private browsing can block storage. */ }
  };
  // Status is deliberately fail-closed for Lua only; never for the authenticated home.
  if (!status.data?.enabled) return null;
  const onBoard = location.startsWith('/app/quadro') && Boolean(board);
  const screen: LuaScreen = mode === 'esvaziar' ? 'esvaziar'
    : mode === 'dia' ? 'dia'
      : onBoard ? 'quadro'
        : location.startsWith('/app/agenda') ? 'agenda'
          : location === '/app' || location === '/app/' ? 'inicio' : 'outra';
  const subtitle = care ? 'Estou aqui com você'
    : mode === 'esvaziar' ? <span className="lua-context-chip"><InboxIcon className="h-3 w-3" aria-hidden="true" />Esvaziar a cabeça · vai pra caixa de entrada</span>
      : mode === 'dia' ? 'Seu dia, sem pressa'
        : onBoard && board ? <span className="lua-context-chip">no quadro {board.boardName}</span>
          : 'Sempre por aqui';
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const mobile = viewportWidth < 768;
  const point = position ?? { x: viewportWidth - LUA_ORB_SIZE - 18, y: viewportHeight - LUA_ORB_SIZE - 100 };
  const panelWidth = Math.min(mode === 'esvaziar' ? 440 : 400, viewportWidth - 28);
  const panelHeight = Math.min(680, viewportHeight - 28);
  const panelLeft = point.x + LUA_ORB_SIZE / 2 > viewportWidth / 2
    ? point.x - panelWidth - 14
    : point.x + LUA_ORB_SIZE + 14;
  const fitted = place ? clampPanelPlace(place) : null;
  const panelStyle: React.CSSProperties | undefined = mobile ? undefined : fitted ? {
    left: fitted.x, top: fitted.y, width: fitted.w, height: fitted.h, maxHeight: 'none', right: 'auto', bottom: 'auto',
  } : {
    left: Math.max(14, Math.min(viewportWidth - panelWidth - 14, panelLeft)),
    top: Math.max(14, Math.min(viewportHeight - panelHeight - 14, point.y - panelHeight / 2 + LUA_ORB_SIZE / 2)),
    right: 'auto',
    bottom: 'auto',
  };
  const [memoryOpen, setMemoryOpen] = useState(false);
  const close = () => {
    abortRef.current?.abort();
    setOpen(false);
    setMode('conversa');
  };
  return <>
    {!inline && <DraggableOrbLauncher open={open} position={position} onPositionChange={onPositionChange} onClick={() => { if (!open) playLuaChime('open'); if (open) close(); else setOpen(true); }} />}
    {!inline && <DockFrame
      hidden={!open}
      style={panelStyle}
      onClose={close}
      subtitle={subtitle}
      care={care}
      voiceAction={me?.role === 'participant' ? voice.openVoice : undefined}
      voiceEnabled={Boolean(voiceStatus?.available && voiceStatus.remainingSeconds > 0)}
      onMoveStart={mobile ? undefined : (event) => startGesture('move', event)}
      onResizeStart={mobile ? undefined : (event) => startGesture('resize', event)}
      onResetPlace={resetPlace}
      onMemory={() => setMemoryOpen(true)}
    >
      <div ref={setDockBody} style={{ display: 'contents' }} />
    </DockFrame>}
    {memoryOpen && <LuaMemoryDialog onClose={() => setMemoryOpen(false)} />}
    {createPortal(
      <RealLua key={userId} open={open || inline} inline={inline} onReset={() => { setMode('conversa'); setCare(false); }} request={request} mode={mode} screen={screen} boardId={onBoard ? board?.boardId : undefined} onCareChange={setCare} abortRef={abortRef} voiceStatus={voiceStatus} voice={voice} />,
      host,
    )}
  </>;
}

function ProposalCard({ proposal, demo, base, savedTaskId, onOpenTask, onPrepare, prepared, directConfirm, onConfirm, onCancel, pending, success, error, onRetry }: {
  proposal: LuaActionProposal; demo?: boolean; base?: string; savedTaskId?: string; onOpenTask?: () => void; onPrepare?: () => void; prepared?: boolean; directConfirm?: boolean; onConfirm?: () => void; onCancel?: () => void;
  pending?: boolean; success?: boolean; error?: string; onRetry?: () => void;
}) {
  const kind = proposal.kind === 'create' ? 'Criar tarefa'
    : proposal.kind === 'move' ? 'Mover tarefa'
      : proposal.kind === 'archive' ? 'Arquivar tarefa'
        : proposal.kind === 'organize_day' ? 'Organizar meu dia' : 'Editar tarefa';
  const resultTaskId = savedTaskId ?? proposal.taskId;
  return (
    <div className="lua-proposal" data-testid="lua-proposal-card">
      <div className="flex items-center justify-between gap-3">
        <span className="lua-kicker">Proposta da Lua · {kind}</span>
      </div>
      <h3 className="mt-2 text-sm font-semibold leading-snug">{proposal.title || proposal.summary}</h3>
      {proposal.description && <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{proposal.description}</p>}
      {proposal.kind === 'organize_day' && <ol className="mt-3 space-y-2" data-testid="lua-day-plan-list">
        {proposal.tasks.map((task: LuaActionTask, index) => <li key={`${task.boardId}-${index}`} className="lua-batch-task">
          <p className="text-sm font-semibold">{index + 1}. {task.title}</p>
          <p className="mt-1 text-xs text-muted-foreground">{task.boardName} · {task.sectionName}{task.dueDate ? ` · ${task.dueDate}${task.dueTime ? ` às ${task.dueTime}` : ''}` : ''}</p>
        </li>)}
      </ol>}
      {proposal.kind === 'archive' && <p className="mt-2 rounded-lg border border-amber/20 px-3 py-2 text-xs text-muted-foreground">A tarefa será arquivada e sairá do quadro. Você pode cancelar agora.</p>}
      {proposal.kind !== 'organize_day' && <dl className="lua-proposal-meta">
        {proposal.boardName && <div><dt>Quadro</dt><dd>{proposal.boardName}</dd></div>}
        {proposal.sectionName && <div><dt>Coluna</dt><dd>{proposal.sectionName}</dd></div>}
        {proposal.dueDate && <div><dt>Prazo</dt><dd>{proposal.dueDate}{proposal.dueTime ? ` · ${proposal.dueTime}` : ''}</dd></div>}
      </dl>}
      {!demo && <p className="mt-2 text-xs text-muted-foreground">{proposal.summary}</p>}
      {success ? <div className="mt-3 space-y-2" role="status"><p className="flex items-center gap-2 text-xs text-emerald-300"><Check className="h-4 w-4" />{demo ? 'Alteração aplicada ao exemplo.' : 'Alteração salva no quadro.'}</p>
        {demo && onOpenTask ? <button type="button" onClick={onOpenTask} className="lua-text-button inline-flex items-center gap-1">Abrir tarefa <ArrowUpRight className="h-3.5 w-3.5" /></button>
          : !demo && base && resultTaskId && <Link href={`${base}/quadro?tarefa=${encodeURIComponent(resultTaskId)}`} className="lua-text-button inline-flex min-h-9 items-center gap-1">Abrir tarefa <ArrowUpRight className="h-3.5 w-3.5" /></Link>}
      </div>
        : error ? <div className="mt-3 rounded-lg border border-destructive/40 p-2 text-xs text-destructive-foreground" role="alert"><p>{error}</p><div className="mt-2 flex flex-wrap gap-3"><button type="button" data-testid="button-lua-retry" onClick={onRetry} className="inline-flex min-h-9 items-center gap-1 text-amber"><RotateCcw className="h-3.5 w-3.5" />Tentar novamente</button><button type="button" onClick={onCancel} className="min-h-9 text-muted-foreground">Cancelar proposta</button></div></div>
         : prepared || directConfirm ? <div className="mt-3 flex gap-2">
           <button type="button" data-testid="button-lua-confirm-proposal" onClick={onConfirm} disabled={pending} className="lua-primary-button">{pending ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}{pending ? 'Salvando…' : proposal.kind === 'archive' ? 'Apagar esta tarefa' : demo ? 'Confirmar no exemplo' : 'Confirmar'}</button>
          <button type="button" data-testid="button-lua-cancel-proposal" onClick={onCancel} disabled={pending} className="lua-secondary-button">Cancelar</button>
        </div>
        : <div className="mt-3 flex flex-wrap gap-2"><button type="button" data-testid="button-lua-review-proposal" onClick={onPrepare} className="lua-primary-button"><ArrowDownLeft className="h-4 w-4" />Revisar proposta</button><button type="button" data-testid="button-lua-cancel-proposal" onClick={onCancel} className="lua-secondary-button">Cancelar</button></div>}
    </div>
  );
}

function LuaUndoAction({ action }: { action: LuaAction }) {
  const undo = useUndoLuaAction();
  const qc = useQueryClient();
  const [done, setDone] = useState(action.undone);
  const [error, setError] = useState('');
  if (action.undone || done) return <p className="mt-2 text-xs text-muted-foreground">Desfeito: {action.title}</p>;
  const inInbox = /caixa de entrada/i.test(action.title);
  return <div className="lua-action-card">
    <span className="min-w-0 text-xs leading-snug text-foreground">{action.title}{inInbox && <button type="button" onClick={openInbox} className="ml-1.5 text-amber underline-offset-2 hover:underline" data-testid={`button-lua-open-inbox-${action.id}`}>Ver</button>}</span>
    <button type="button" disabled={undo.isPending} onClick={() => {
      setError('');
      undo.mutate({ actionId: action.id }, {
        onSuccess: () => {
          setDone(true);
          void qc.invalidateQueries({ queryKey: getListLuaActionsQueryKey() });
          void qc.invalidateQueries({ queryKey: getListTasksQueryKey() });
        },
        onError: () => setError('Não consegui desfazer agora. A tarefa pode ter mudado.'),
      });
    }} className="min-h-10 shrink-0 rounded-xl border border-[hsl(var(--amber)/.35)] px-3 text-xs font-semibold text-amber disabled:opacity-50" data-testid={`button-lua-undo-${action.id}`}>
      {undo.isPending ? 'Desfazendo…' : 'Desfazer'}
    </button>
    {error && <span role="alert" className="sr-only">{error}</span>}
  </div>;
}

function ChatTranscript({ lines, waiting, statusMessage, card, onOrganizeDay, onChoice, onCardReport, replyActions, recentActions = [], steps = [], welcome }: { lines: ChatLine[]; waiting?: boolean; statusMessage?: string; card?: ReactNode; onOpenCard?: () => void; onOrganizeDay?: () => void; onChoice?: (value: string) => void; onCardReport?: (value: string) => void; replyActions?: ReactNode; recentActions?: LuaAction[]; steps?: LuaStep[]; welcome?: ReactNode }) {
  const shownActionIds = new Set(lines.flatMap((line) => [...(line.action ? [line.action.id] : []), ...(line.actions ?? []).map((action) => action.id)]));
  return (
    <div className="lua-transcript" aria-live="polite" data-testid="lua-conversation">
      {!lines.length && (welcome ?? <div className="lua-welcome"><p className="text-sm font-medium">Oi, estou por aqui.</p><p className="mt-1 text-xs leading-relaxed text-muted-foreground">O que você gostaria de organizar hoje?</p></div>)}
      {recentActions.filter((action) => !shownActionIds.has(action.id)).map((action) => <div key={action.id} className="lua-message lua-message-assistant"><span className="lua-message-by">Lua · ação recente</span><p>{action.title}</p><LuaUndoAction action={action} /></div>)}
      {lines.map((line, index) => <div key={`${index}-${line.role}`} className={`lua-message lua-message-${line.role}`} data-testid={`lua-message-${index}`}><span className="lua-message-by">{line.role === 'user' ? 'Você' : luaMessageLabel()}</span>{line.role === 'assistant' && !line.care ? <LuaText text={line.content} /> : <p>{line.content}</p>}{!!line.imageUrls?.length && <div className="lua-message-images">{line.imageUrls.map((url, imageIndex) => <img key={`${index}-${imageIndex}`} src={url} alt={`Imagem anexada ${imageIndex + 1}`} />)}</div>}{!line.care && !!line.sources?.length && <LuaSources sources={line.sources} />}{line.steps && <LuaStepList steps={line.steps} />}{line.care && <CareCard />}{line.action && <LuaUndoAction action={line.action} />}{line.actions?.map((action) => <LuaUndoAction key={action.id} action={action} />)}{line.documents?.map((doc) => <LuaDocumentCard key={doc.id} document={doc} />)}{line.plans?.map((plan) => <LuaPlanCard key={plan.id} plan={plan} onReport={onCardReport ?? onChoice} />)}{onChoice && !waiting && index === lines.length - 1 && line.role === 'assistant' && !!line.choices?.length && <LuaChoices choices={line.choices} onPick={onChoice} />}{replyActions && !waiting && index === lines.length - 1 && line.role === 'assistant' && line.askReply && replyActions}{line.suggestOrganizeDay && onOrganizeDay && <button type="button" onClick={onOrganizeDay} data-testid="button-lua-voice-organize-day" className="lua-primary-button mt-2.5">Organizar meu dia</button>}</div>)}
      {waiting && <div className="lua-message lua-message-assistant" role="status"><span className="lua-message-by">Lua</span><div className="flex items-center gap-2 text-xs text-muted-foreground"><span className="lua-wait-pip" />{statusMessage || 'Estou aqui, acompanhando…'}</div><LuaStepList steps={steps} /></div>}
      {card && <div className="lua-demo-related">{card}</div>}
    </div>
  );
}

type LuaTodayGlance = {
  date: string;
  tasks: Array<{ title: string; date: string; time: string | null }>;
  tomorrowTasks: Array<{ title: string; time: string | null }>;
  appointments: Array<{ title: string; startsAt: string; endsAt: string }>;
  nextSession: { title: string; startsAt: string; mentor: string | null } | null;
};
type LuaSuggestion = { key: string; icon: ReactNode; title: string; text: string; prompt: string };

const saoPauloClock = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
const saoPauloDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });
const saoPauloHour = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', hour: 'numeric', hourCycle: 'h23' });

/**
 * What the Lua offers when the conversation opens: built only from the person's own day, no AI call,
 * so it shows up instantly. Two offers at most, plus a soft door for when they are stuck.
 */
export function luaSuggestions(today: LuaTodayGlance | undefined, determinantTitle: string | undefined, now = new Date()): LuaSuggestion[] {
  const offers: LuaSuggestion[] = [];
  if (today) {
    const upcoming = [
      ...(today.nextSession ? [{ title: today.nextSession.title, startsAt: today.nextSession.startsAt }] : []),
      ...today.appointments.map(({ title, startsAt }) => ({ title, startsAt })),
    ].filter((item) => {
      const at = new Date(item.startsAt);
      return at.getTime() > now.getTime() && saoPauloDay.format(at) === today.date;
    }).sort((a, b) => a.startsAt.localeCompare(b.startsAt))[0];
    if (upcoming) {
      const time = saoPauloClock.format(new Date(upcoming.startsAt));
      offers.push({
        key: 'preparar', icon: <CalendarClock className="h-4 w-4" aria-hidden="true" />,
        title: `${upcoming.title} às ${time}`,
        text: 'Quer que eu prepare uma pauta em PDF pra você levar?',
        prompt: `Tenho ${upcoming.title} às ${time}. Prepara pra mim uma pauta curta em PDF, com o que eu preciso levar.`,
      });
    }
    const hour = Number(saoPauloHour.format(now));
    const earlyTomorrow = today.tomorrowTasks.find((task) => task.time && task.time < '10:00');
    if (earlyTomorrow && hour >= 15) {
      offers.push({
        key: 'amanha', icon: <Sunrise className="h-4 w-4" aria-hidden="true" />,
        title: `Amanhã cedo: ${earlyTomorrow.title}`,
        text: 'Que tal deixar tudo separado hoje?',
        prompt: `Amanhã às ${earlyTomorrow.time} tenho ${earlyTomorrow.title}. Me ajuda a deixar separado hoje o que eu vou precisar?`,
      });
    }
    const startHere = determinantTitle ?? (today.tasks.find((task) => task.date === today.date) ?? today.tasks[0])?.title;
    if (startHere && offers.length < 2) {
      offers.push({
        key: 'comecar', icon: <Footprints className="h-4 w-4" aria-hidden="true" />,
        title: startHere,
        text: 'Quer começar comigo? A gente quebra em passos pequenos.',
        prompt: `Quero começar ${startHere}. Me ajuda a quebrar em passos pequenos?`,
      });
    }
    if (offers.length < 2 && today.tasks.length >= 3) {
      offers.push({
        key: 'organizar', icon: <ListChecks className="h-4 w-4" aria-hidden="true" />,
        title: `Seu dia tem ${today.tasks.length} coisas`,
        text: 'Quer organizar comigo?',
        prompt: 'Organizar meu dia',
      });
    }
  }
  return [...offers.slice(0, 2), {
    key: 'travei', icon: <HeartHandshake className="h-4 w-4" aria-hidden="true" />,
    title: 'Travou em alguma coisa?',
    text: 'A gente destrava junto, no seu ritmo.',
    prompt: 'Travei',
  }];
}

function LuaPartnerWelcome({ firstName, suggestions, onPick }: { firstName?: string; suggestions: LuaSuggestion[]; onPick: (prompt: string) => void }) {
  return <div className="lua-partner" data-testid="lua-partner-welcome">
    <p className="lua-partner-hello">Oi{firstName ? `, ${firstName}` : ''}.</p>
    <p className="lua-partner-ask">E aí, como você tá?</p>
    <p className="lua-partner-offer">Se ajudar, eu posso…</p>
    <LuaSuggestionCards suggestions={suggestions} onPick={onPick} />
  </div>;
}

export function LuaSuggestionCards({ suggestions, onPick, className }: { suggestions: LuaSuggestion[]; onPick: (prompt: string) => void; className?: string }) {
  return <div className={className ? `lua-suggestions ${className}` : 'lua-suggestions'}>
    {suggestions.map((item) => <button key={item.key} type="button" className="lua-suggestion" onClick={() => onPick(item.prompt)} data-testid={`button-lua-suggestion-${item.key}`}>
      <span className="lua-suggestion-icon">{item.icon}</span>
      <span className="min-w-0"><span className="lua-suggestion-title">{item.title}</span><span className="lua-suggestion-text">{item.text}</span></span>
    </button>)}
  </div>;
}

function Shortcuts({ onPrompt }: { onPrompt: (value: string) => void }) {
  return <div className="lua-shortcuts">
    <button type="button" onClick={() => onPrompt('Organizar meu dia')} data-testid="button-lua-organize-day">Organizar meu dia</button>
    <button type="button" onClick={() => onPrompt('Travei')} data-testid="button-lua-stuck">Tô travado</button>
    <button type="button" onClick={() => onPrompt('Me lembra de algo')} data-testid="button-lua-reminder">Me lembra de algo</button>
  </div>;
}

type ComposerImage = { key: string; previewUrl: string; name: string };
function Composer({ onSend, disabled, value, setValue, placeholder = 'Escreva para a Lua…', images = [], onPickImages, onTakePhoto, onRemoveImage, onMic, talkLabel }: {
  onSend: (event: FormEvent) => void; disabled?: boolean; value: string; setValue: (v: string) => void; placeholder?: string;
  images?: ComposerImage[]; onPickImages?: () => void; onTakePhoto?: () => void; onRemoveImage?: (key: string) => void; onMic?: () => void; talkLabel?: string;
}) {
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  // The field grows with the words (typed or spoken) up to its limit, and keeps the newest words in view.
  useLayoutEffect(() => {
    const field = fieldRef.current;
    if (!field) return;
    field.style.height = 'auto';
    field.style.height = `${field.scrollHeight}px`;
    if (document.activeElement !== field || field.selectionEnd === field.value.length) field.scrollTop = field.scrollHeight;
  }, [value]);
  return <>
  {images.length > 0 && <div className="lua-attachment-strip" aria-label="Imagens anexadas">
    {images.map((image) => <div key={image.key} className="lua-attachment-preview">
      <img src={image.previewUrl} alt={`Prévia de ${image.name}`} />
      <button type="button" onClick={() => onRemoveImage?.(image.key)} aria-label={`Remover ${image.name}`} disabled={disabled}><X className="h-3 w-3" /></button>
    </div>)}
  </div>}
  <form onSubmit={onSend} className="lua-composer">
    {onPickImages && <button type="button" className="lua-attach-button" aria-label="Escolher fotos" title="Escolher fotos" onClick={onPickImages} disabled={disabled}><ImagePlus className="h-4 w-4" /></button>}
    {onTakePhoto && <button type="button" className="lua-attach-button lua-camera-button" aria-label="Tirar foto" title="Tirar foto" onClick={onTakePhoto} disabled={disabled}><Camera className="h-4 w-4" /></button>}
    <label className="sr-only" htmlFor="lua-input">Mensagem para Lua</label>
    <textarea
      ref={fieldRef}
      id="lua-input"
      data-testid="input-lua-message"
      rows={1}
      maxLength={3000}
      value={value}
      onChange={(event) => setValue(event.target.value)}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.currentTarget.form?.requestSubmit();
      }}
      aria-keyshortcuts="Enter"
      aria-description="Enter envia a mensagem. Shift+Enter cria uma nova linha."
      placeholder={placeholder}
      disabled={disabled}
    />
    {onMic && !value.trim() && images.length === 0
      ? <button type="button" aria-label="Falar em vez de escrever" title="Falar" onClick={onMic} disabled={disabled} data-testid="button-lua-mic" className={talkLabel ? 'lua-talk-pill' : undefined}>{talkLabel ? <><AudioLines className="h-5 w-5" aria-hidden="true" />{talkLabel}</> : <Mic className="h-4 w-4" />}</button>
      : <button type="submit" aria-label="Enviar mensagem" disabled={disabled || (!value.trim() && images.length === 0)} data-testid="button-send-lua"><Send className="h-4 w-4" /></button>}
  </form>
  </>;
}

function DemoLua({
  hasDeterminant,
  setHasDeterminant,
  tasks,
  setTasks,
  selectedTaskId,
  setSelectedTaskId,
  onOpenBoards,
}: {
  hasDeterminant: boolean;
  setHasDeterminant: (visible: boolean) => void;
  tasks: DemoTask[];
  setTasks: (tasks: DemoTask[] | ((current: DemoTask[]) => DemoTask[])) => void;
  selectedTaskId: string | null;
  setSelectedTaskId: (id: string | null) => void;
  onOpenBoards: () => void;
}) {
  const [lines, setLines] = useState<ChatLine[]>([]);
  const [input, setInput] = useState('');
  const [proposal, setProposal] = useState<LuaActionProposal | null>(null);
  const [batch, setBatch] = useState<DemoBatch | null>(null);
  const [prepared, setPrepared] = useState(false);
  const [done, setDone] = useState(false);
  const [batchPrepared, setBatchPrepared] = useState(false);
  const [batchDone, setBatchDone] = useState(false);
  const [cardOpen, setCardOpen] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const activeTask = tasks.find((task) => task.id === selectedTaskId)
    ?? (hasDeterminant ? tasks.find((task) => task.determinant) : undefined)
    ?? tasks[0]
    ?? null;
  const detailTask = tasks.find((task) => task.id === selectedTaskId) ?? activeTask;

  useEffect(() => {
    const body = bodyRef.current;
    if (body) body.scrollTo({ top: body.scrollHeight, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }, [lines.length, proposal, batch, batchDone, cardOpen]);

  const ask = (raw: string) => {
    const message = raw.trim();
    if (!message) return;
    setLines((old) => [...old, { role: 'user', content: message }]);
    const text = message.toLocaleLowerCase('pt-BR');
    const normalizedText = normalizeDemoText(message);
    const twoSteps = text.includes('duas etapas') || text.includes('dois passos');
    const createsTwoCards = twoSteps && /(cria|criar|cards?|tarefas?)/.test(text);
    const move = /\b(?:mover|mova|move)\b/.test(normalizedText);
    const namedTask = taskNamedInDemoRequest(normalizedText, tasks);
    const determinantTask = hasDeterminant ? tasks.find((task) => task.determinant) : undefined;
    const asksForDeterminant = move && /\bdeterminante\b/.test(normalizedText);
    const target = namedTask ?? (asksForDeterminant ? determinantTask : undefined) ?? activeTask ?? determinantTask ?? tasks[0] ?? fixtureTask;
    const dueDate = requestedDemoDeadline(text);
    let reply: string;
    if (createsTwoCards) reply = 'Separei a Determinante em dois cards independentes para “Esta semana”. Revise ambos e confirme uma única vez.';
    else if (twoSteps) reply = 'O próximo passo é escrever três tópicos sobre o problema da cliente; depois, revisar e transformar em um rascunho.';
    else if (text.includes('ponto b') || text.includes('destino') || text.includes('agora')) reply = hasDeterminant && activeTask
      ? `Sua Determinante é “${activeTask.title}”, em ${activeTask.section}. Abra o card e comece por um primeiro rascunho curto.`
      : 'Não há Determinante ativa neste cenário. Você pode abrir Quadros ou escolher um card fictício.';
    else if (text.includes('travei') || text.includes('bloque')) reply = `Vamos reduzir o passo de “${target.title}”: escreva três tópicos imperfeitos, sem tentar resolver tudo agora.`;
    else if (move) reply = `Posso mover “${target.title}” para ${target.section === 'Esta semana' ? 'Em andamento' : 'Esta semana'}. Revise antes de confirmar.`;
    else if (text.includes('editar')) reply = `Preparei uma edição de “${target.title}”. Confira os detalhes antes de aplicar.`;
    else if (text.includes('criar') || text.includes('tarefa') || text.includes('prazo')) reply = 'Preparei um card fictício. Nada muda até você revisar e confirmar.';
    else reply = 'Estou com você. Pela rotina fictícia de Marina, podemos começar pelo Ponto B, destravar um passo ou organizar uma tarefa. O que faria diferença hoje?';
    const hasAction = /criar|crie|tarefa|prazo|mover|mova|move|editar/.test(normalizedText) || createsTwoCards;
    setLines((old) => [...old, { role: 'assistant', content: reply }]);
    if (hasAction) {
      const edit = text.includes('editar');
      const proposalId = `demo-proposal-${lines.length}-${move ? 'move' : edit ? 'edit' : 'create'}`;
      if (createsTwoCards) {
        const pair: DemoTask[] = [
          { id: `${proposalId}-1`, title: 'Escrever três tópicos sobre o problema da cliente', board: fixtureTask.board, section: 'Esta semana', due: dueDate, determinant: false },
          { id: `${proposalId}-2`, title: 'Revisar os tópicos e criar o primeiro rascunho', board: fixtureTask.board, section: 'Esta semana', due: dueDate, determinant: false },
        ];
        setBatch({ id: proposalId, tasks: pair, dueDate });
        setProposal(null);
        setPrepared(false);
        setDone(false);
        setBatchPrepared(false);
        setBatchDone(false);
        return;
      }
      const destination = move
        ? target.section === 'Esta semana' ? 'Em andamento' : 'Esta semana'
        : text.includes('esta semana') ? 'Esta semana' : target.section;
      setProposal({
        id: proposalId,
        kind: move ? 'move' : edit ? 'update' : 'create',
        summary: move ? `Mover o card para ${destination}.` : edit ? 'Atualizar os detalhes do card sem alterar o histórico.' : dueDate ? 'Criar um próximo passo com o prazo solicitado.' : 'Criar um próximo passo sem prazo.',
        taskId: move || edit ? target.id : null,
        version: move || edit ? 4 : null,
        boardId: 'demo-board-marina',
        boardName: fixtureTask.board,
        sectionId: destination === 'Em andamento' ? 'demo-section-progress' : 'demo-section-week',
        sectionName: destination,
        title: move ? target.title : edit ? 'Escrever 3 tópicos para a proposta' : 'Escrever três tópicos sobre a cliente',
        description: 'Rascunho breve para avançar em direção ao Ponto B.',
        dueDate: move || edit ? target.due : dueDate,
        dueTime: null,
        priority: 'medium',
        status: destination === 'Em andamento' ? 'progress' : 'week',
        tasks: [],
      });
      setBatch(null);
      setPrepared(false);
      setDone(false);
    }
  };
  const submit = (event: FormEvent) => { event.preventDefault(); ask(input); setInput(''); };
  return <>
    <div className="lua-content" ref={bodyRef} data-testid="lua-scroll-body">
      <Shortcuts onPrompt={ask} />
      <button type="button" className="lua-text-button self-start" onClick={() => { setHasDeterminant(!hasDeterminant); setCardOpen(false); }}>
        {hasDeterminant ? 'Testar sem Determinante' : 'Restaurar Determinante'}
      </button>
      <ChatTranscript
        lines={lines}
        card={activeTask && !batch ? <button type="button" className="lua-task-card" onClick={() => { setSelectedTaskId(activeTask.id); setCardOpen(true); }}><span>{activeTask.title}</span><small>{activeTask.board} · {activeTask.section}</small></button> : undefined}
        onOpenCard={() => { if (activeTask) { setSelectedTaskId(activeTask.id); setCardOpen(true); } }}
      />
      {!hasDeterminant && <div className="lua-empty-determinant" data-testid="lua-no-determinant"><p>Nenhuma Determinante ativa neste cenário.</p><button type="button" onClick={onOpenBoards} className="lua-text-button mt-2">Abrir Quadros</button></div>}
      {cardOpen && detailTask && <div className="lua-card-detail" role="dialog" aria-label="Tarefa fictícia" data-testid="lua-demo-card-detail">
        <div className="flex items-start justify-between gap-3"><div><span className="lua-kicker">Card fictício</span><h3 className="mt-1 text-sm font-semibold">{detailTask.title}</h3></div><button type="button" aria-label="Fechar tarefa" onClick={() => setCardOpen(false)} className="lua-icon-button"><X className="h-4 w-4" /></button></div>
        <p className="mt-2 text-xs text-muted-foreground">{detailTask.board} · {detailTask.section} · {demoDateLabel(detailTask.due)}</p>
        <button type="button" data-testid="button-demo-move-card" className="lua-text-button mt-2" onClick={() => setTasks((current) => current.map((task) => task.id === detailTask.id ? { ...task, section: task.section === 'Esta semana' ? 'Em andamento' : 'Esta semana' } : task))}>
          Mover para {detailTask.section === 'Esta semana' ? 'Em andamento' : 'Esta semana'}
        </button>
      </div>}
      {proposal && <ProposalCard
        proposal={proposal}
        demo
        prepared={prepared}
        onPrepare={() => setPrepared(true)}
        onCancel={() => { setProposal(null); setPrepared(false); }}
        onOpenTask={() => { const id = proposal.kind === 'create' ? `demo-created-${proposal.id}` : proposal.taskId; if (id) { setSelectedTaskId(id); setCardOpen(true); } }}
        onConfirm={() => {
          if (proposal.kind === 'create') {
            const created: DemoTask = { id: `demo-created-${proposal.id}`, title: proposal.title ?? proposal.summary, board: proposal.boardName, section: proposal.sectionName, due: proposal.dueDate, determinant: false };
            setTasks((current) => current.some((task) => task.id === created.id) ? current : [...current, created]);
            setSelectedTaskId(created.id);
          } else if (proposal.taskId) {
            setTasks((current) => current.map((task) => task.id === proposal.taskId ? {
              ...task,
              title: proposal.title ?? task.title,
              section: proposal.sectionName,
              due: proposal.dueDate ?? task.due,
            } : task));
            setSelectedTaskId(proposal.taskId);
          }
          setDone(true);
        }}
        success={done}
      />}
      {batch && <div className="lua-proposal" data-testid="lua-proposal-batch">
        <span className="lua-kicker">Dois cards · Esta semana</span>
        <div className="mt-2 space-y-2">{batch.tasks.map((task, index) => <div key={task.id} className="lua-batch-task" data-testid={`lua-batch-task-${index + 1}`}>
          <p className="text-sm font-semibold">{task.title}</p><p className="mt-1 text-xs text-muted-foreground">{batch.dueDate ? `Prazo ${demoDateLabel(batch.dueDate)}` : 'Sem prazo'}</p>
        </div>)}</div>
        {batchDone
          ? <div className="mt-3 space-y-2" role="status"><p className="flex items-center gap-2 text-xs text-emerald-300"><Check className="h-4 w-4" />Dois cards adicionados ao quadro fictício.</p><button type="button" data-testid="button-demo-view-batch" onClick={onOpenBoards} className="lua-text-button block">Ver no quadro</button><button type="button" onClick={() => { if (batch.tasks[0]) { setSelectedTaskId(batch.tasks[0].id); setCardOpen(true); } }} className="lua-text-button block">Abrir primeiro card</button></div>
          : batchPrepared
            ? <div className="mt-3 flex flex-wrap gap-2"><button type="button" data-testid="button-lua-confirm-batch" onClick={() => {
                setTasks((current) => {
                  const existing = new Set(current.map((task) => task.id));
                  return [...current, ...batch.tasks.filter((task) => !existing.has(task.id))];
                });
                if (batch.tasks[0]) setSelectedTaskId(batch.tasks[0].id);
                setBatchDone(true);
              }} className="lua-primary-button"><Check className="h-4 w-4" />Confirmar os dois cards</button><button type="button" data-testid="button-lua-cancel-batch" onClick={() => { setBatch(null); setBatchPrepared(false); }} className="lua-secondary-button">Cancelar</button></div>
            : <div className="mt-3 flex flex-wrap gap-2"><button type="button" data-testid="button-lua-review-batch" onClick={() => setBatchPrepared(true)} className="lua-primary-button">Revisar os dois cards</button><button type="button" data-testid="button-lua-cancel-batch" onClick={() => { setBatch(null); setBatchPrepared(false); }} className="lua-secondary-button">Cancelar</button></div>}
      </div>}
    </div>
    <div className="lua-footer"><Composer value={input} setValue={setInput} onSend={submit} /></div>
  </>;
}

type RealLuaImage = ComposerImage & {
  file: File;
  uploadId?: string;
  uploadUrl?: string;
  uploaded?: boolean;
};

type LuaVoiceLauncher = ReturnType<typeof useLuaVoiceLauncher>;
/**
 * At home the conversation lives in the page, with the composer and the menu floating over its bottom.
 * Bring the newest message into the free space between the header and the composer, moving only when needed
 * and only downwards: a tall message (a card of steps) shows its start; nothing jumps while it is already in view.
 */
function revealInline(element: HTMLElement | null) {
  if (!element) return;
  const footer = document.querySelector('.lua-footer-inline');
  const visibleTop = 72;
  const visibleBottom = Math.min(window.innerHeight, footer?.getBoundingClientRect().top ?? window.innerHeight) - 12;
  const rect = element.getBoundingClientRect();
  if (rect.top >= visibleTop && rect.bottom <= visibleBottom) return;
  const delta = rect.height <= visibleBottom - visibleTop ? rect.bottom - visibleBottom : rect.top - visibleTop;
  if (delta <= 0) return;
  let scroller: HTMLElement | null = element.parentElement;
  while (scroller && !(/(auto|scroll)/.test(getComputedStyle(scroller).overflowY) && scroller.scrollHeight > scroller.clientHeight)) scroller = scroller.parentElement;
  const target = scroller ?? document.scrollingElement as HTMLElement | null;
  const behavior: ScrollBehavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
  if (target === document.scrollingElement || !target) window.scrollBy({ top: delta, behavior });
  else target.scrollBy({ top: delta, behavior });
}

function RealLua({ open, inline = false, request, mode, screen, boardId, onCareChange, onReset, abortRef, voiceStatus, voice }: {
  open: boolean; inline?: boolean; request?: LuaRequest; onReset?: () => void; mode: LuaMode; screen: LuaScreen; boardId?: string; onCareChange: (care: boolean) => void;
  abortRef: React.MutableRefObject<AbortController | null>; voiceStatus: LuaVoiceStatus | undefined; voice: LuaVoiceLauncher;
}) {
  const { base } = useMode();
  const { data: me } = useGetMe();
  const participantId = me?.participantId ?? '';
  const actionsQuery = useListLuaActions({ query: { queryKey: getListLuaActionsQueryKey() } });
  const tasksQuery = useListTasks(undefined, { query: { queryKey: getListTasksQueryKey(), enabled: true } });
  const tasks = tasksQuery.data ?? [];
  // Prefetch: when the Lua opens, she already knows the person's day (server cache of 60 s).
  const todayContextQuery = useGetLuaTodayContext({
    query: { queryKey: getGetLuaTodayContextQueryKey(), enabled: open, staleTime: 50_000, retry: false },
  });
  const determinant = sortActiveDeterminants(tasks, saoPauloToday())[0];
  const [lines, setLines] = useState<ChatLine[]>([]);
  const [input, setInput] = useState('');
  const [proposal, setProposal] = useState<LuaActionProposal | null>(null);
  const [sentMessage, setSentMessage] = useState('');
  const [lastError, setLastError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [savedTaskId, setSavedTaskId] = useState<string | undefined>();
  const resolvedVoiceProposalIdsRef = useRef(new Set<string>());
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [images, setImages] = useState<RealLuaImage[]>([]);
  const conversationIdRef = useRef<string | null>(null);
  if (!conversationIdRef.current) conversationIdRef.current = crypto.randomUUID();
  const bodyRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const previewUrlsRef = useRef(new Set<string>());
  const uploadImage = useRequestLuaImageUpload();
  const completeImage = useCompleteLuaImageUpload();
  const deleteImage = useDeleteLuaImageUpload();
  useEffect(() => () => {
    for (const url of previewUrlsRef.current) URL.revokeObjectURL(url);
    previewUrlsRef.current.clear();
  }, []);
  const [steps, setSteps] = useState<LuaStep[]>([]);
  const stepsRef = useRef<LuaStep[]>([]);
  const careRef = useRef(false);
  const inputRef = useRef(input);
  inputRef.current = input;
  const dictation = useDictation((text) => setInput(text));
  // The microphone never stays on behind the person's back: changing screen, closing the Lua or leaving
  // the browser tab stops listening. What was already said stays in the field.
  const cancelDictationRef = useRef(dictation.cancel);
  cancelDictationRef.current = dictation.cancel;
  useEffect(() => { cancelDictationRef.current(); }, [screen, boardId, inline, open]);
  useEffect(() => {
    const onHidden = () => { if (document.visibilityState === 'hidden') cancelDictationRef.current(); };
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('pagehide', onHidden);
    return () => {
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('pagehide', onHidden);
    };
  }, []);
  const pushStep = (update: (old: LuaStep[]) => LuaStep[]) => {
    stepsRef.current = update(stepsRef.current);
    setSteps(stepsRef.current);
  };
  const create = useCreateTask();
  const update = useUpdateTask();
  const decideLuaProposal = useDecideLuaProposal();
  const qc = useQueryClient();
  const activeTask = determinant ?? tasks.find((task) => task.id === proposal?.taskId);
  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    // Inline at home the page itself scrolls; in the panel, the panel body does.
    if (inline) { if (lines.length) revealInline(body.lastElementChild as HTMLElement | null); }
    else body.scrollTo({ top: body.scrollHeight, behavior: 'auto' });
  }, [lines, proposal, lastError, success, inline]);
  const careNow = lines.some((line) => line.care);
  // Arriving home (or tapping Início) shows the clean home; the conversation waits behind "Continuar a conversa".
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => { if (inline) setCollapsed(true); }, [inline]);
  useEffect(() => {
    const tuck = () => setCollapsed(true);
    window.addEventListener('lume:home-reset', tuck);
    return () => window.removeEventListener('lume:home-reset', tuck);
  }, []);
  const tucked = inline && collapsed && !careNow && !busy && !dictation.listening && !dictation.transcribing && !proposal;
  const inlineActive = !tucked && (lines.length > 0 || mode !== 'conversa' || dictation.listening || dictation.transcribing || Boolean(proposal));
  useEffect(() => {
    if (inline) setLuaHomeConversation({ active: inlineActive, care: careNow });
  }, [inline, inlineActive, careNow]);
  const startOver = () => {
    abortRef.current?.abort();
    dictation.stop();
    setLines([]);
    setProposal(null);
    setLastError(null);
    setInput('');
    conversationIdRef.current = crypto.randomUUID();
    onCareChange(false);
    onReset?.();
  };
  // Optimistic screen: what the Lua does on request shows up right away and is reconciled with the server.
  const optimisticCompleteRef = useRef(new Map<string, string>());
  const applyOptimisticLuaEvent = (event: LuaStreamEvent) => {
    if (event.type === 'action_started' && event.tempId) {
      const tempId = event.tempId;
      const named = event.taskId ? tasks.find((item) => item.id === event.taskId)?.title : undefined;
      const label = event.actionKind === 'create'
        ? `Anotando “${event.title ?? 'tarefa'}”${screen === 'quadro' ? '' : ' na caixa de entrada'}`
        : event.actionKind === 'move' ? `Movendo “${named ?? 'tarefa'}”`
          : `Concluindo “${named ?? 'tarefa'}”`;
      pushStep((old) => [...old.filter((step) => step.id !== tempId), { id: tempId, label, state: 'running' }]);
      if (event.actionKind === 'create' && event.title) setStatusMessage(`Anotando “${event.title}”…`);
    }
    if ((event.type === 'action_completed' || event.type === 'action_failed') && event.tempId) {
      const tempId = event.tempId;
      const state: LuaStep['state'] = event.type === 'action_completed' ? 'done' : 'failed';
      pushStep((old) => old.map((step) => step.id === tempId ? { ...step, state, label: state === 'failed' ? `${step.label} · não deu certo` : step.label } : step));
    }
    if (event.type === 'action_started' && event.actionKind === 'move') {
      void qc.invalidateQueries({ queryKey: getListTasksQueryKey() });
    }
    if (event.type === 'action_started' && event.actionKind === 'complete' && event.taskId && event.tempId) {
      const taskId = event.taskId;
      const tempId = event.tempId;
      qc.setQueriesData<Task[]>({ queryKey: getListTasksQueryKey() }, (old) => {
        if (!Array.isArray(old)) return old;
        const current = old.find((item) => item.id === taskId);
        if (current) optimisticCompleteRef.current.set(tempId, current.status);
        return old.map((item) => item.id === taskId ? { ...item, status: 'done' } : item);
      });
    }
    if (event.type === 'action_completed') {
      if (event.task) {
        const task = event.task as Task;
        qc.setQueriesData<Task[]>({ queryKey: getListTasksQueryKey() }, (old) => {
          if (!Array.isArray(old)) return old;
          return old.some((item) => item.id === task.id)
            ? old.map((item) => item.id === task.id ? task : item)
            : [task, ...old];
        });
      }
      if (event.tempId) optimisticCompleteRef.current.delete(event.tempId);
      void qc.invalidateQueries({ queryKey: getListTasksQueryKey() });
      void qc.invalidateQueries({ queryKey: getListLuaActionsQueryKey() });
      void qc.invalidateQueries({ queryKey: getGetLuaTodayContextQueryKey() });
      void qc.invalidateQueries({ queryKey: getGetDashboardQueryKey() });
    }
    if (event.type === 'action_failed') {
      const previousStatus = event.tempId ? optimisticCompleteRef.current.get(event.tempId) : undefined;
      if (event.tempId && previousStatus && event.taskId) {
        const taskId = event.taskId;
        qc.setQueriesData<Task[]>({ queryKey: getListTasksQueryKey() }, (old) => Array.isArray(old)
          ? old.map((item) => item.id === taskId ? { ...item, status: previousStatus as Task['status'] } : item)
          : old);
        optimisticCompleteRef.current.delete(event.tempId);
      }
      void qc.invalidateQueries({ queryKey: getListTasksQueryKey() });
    }
  };
  const sendText = async (message: string, retry = false) => {
    if (busyRef.current) return false;
    // A tap on a steps card ("Fiz", "Terminei o bloco"): the reply comes with an easy way to answer by voice.
    const fromCard = cardReportRef.current;
    cardReportRef.current = false;
    setCollapsed(false);
    const previous = retry && lines.at(-1)?.role === 'assistant' && !lines.at(-1)?.content
      ? lines.slice(0, -2)
      : lines;
    const history: LuaChatMessage[] = previous.filter((line) => line.content.trim()).slice(-20).map((line) => ({ role: line.role, content: line.content.slice(0, 4000) }));
    setLines([...previous, { role: 'user', content: message, imageUrls: images.map((image) => image.previewUrl) }, { role: 'assistant', content: '' }]);
    setSentMessage(message);
    setLastError(null);
    setProposal(null);
    setSuccess(false);
    setSavedTaskId(undefined);
    busyRef.current = true;
    setBusy(true);
    setStatusMessage(mode === 'esvaziar' ? 'Separando o que você disse…' : 'Estou aqui, acompanhando…');
    stepsRef.current = [];
    setSteps([]);
    careRef.current = false;
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const imageIds: string[] = [];
      for (const image of images) {
        if (controller.signal.aborted) throw new Error('aborted');
        if (image.uploaded && image.uploadId) {
          imageIds.push(image.uploadId);
          continue;
        }
        let uploadId = image.uploadId;
        let uploadUrl = image.uploadUrl;
        try {
          if (!uploadId || !uploadUrl) {
            const uploaded = await uploadImage.mutateAsync({ data: { name: image.name, size: image.file.size, contentType: image.file.type as LuaImageInputContentType } });
            uploadId = uploaded.id;
            uploadUrl = uploaded.uploadUrl;
            setImages((old) => old.map((item) => item.key === image.key ? { ...item, uploadId, uploadUrl } : item));
          }
          const result = await fetch(uploadUrl, {
            method: 'PUT',
            headers: { 'Content-Type': image.file.type },
            body: image.file,
            signal: controller.signal,
          });
          if (!result.ok) throw new Error('Não foi possível enviar uma imagem.');
          await completeImage.mutateAsync({ id: uploadId });
          setImages((old) => old.map((item) => item.key === image.key ? { ...item, uploadId, uploadUrl, uploaded: true } : item));
          imageIds.push(uploadId);
        } catch (error) {
          if (uploadId) await deleteImage.mutateAsync({ id: uploadId }).catch(() => undefined);
          setImages((old) => old.map((item) => item.key === image.key ? { ...item, uploadId: undefined, uploadUrl: undefined, uploaded: false } : item));
          throw error;
        }
      }
      const response = await readLuaMessageStream({
        message,
        conversationId: conversationIdRef.current!,
        ...((contextTaskRef.current ?? activeTask?.id) ? { contextTaskId: contextTaskRef.current ?? activeTask?.id } : {}),
        history,
        ...(imageIds.length ? { imageIds } : {}),
        ...(todayContextQuery.data?.contextId ? { todayContextId: todayContextQuery.data.contextId } : {}),
        screen,
        ...(boardId ? { boardId } : {}),
        ...(luaExperimentVariant() ? { variant: luaExperimentVariant()! } : {}),
      }, (event: LuaStreamEvent) => {
        applyOptimisticLuaEvent(event);
        if (event.type === 'status') setStatusMessage(event.message ?? 'Estou aqui, acompanhando…');
        if (event.type === 'delta' && event.text) {
          setLines((old) => {
            const next = [...old];
            const last = next[next.length - 1];
            if (last?.role === 'assistant') next[next.length - 1] = { ...last, content: last.content + event.text };
            return next;
          });
        }
        if (event.type === 'replace') {
          // The server swaps the reply when it notices someone may need care: show the calm care card at once.
          careRef.current = true;
          onCareChange(true);
          setLines((old) => {
            const next = [...old];
            const last = next[next.length - 1];
            if (last?.role === 'assistant') next[next.length - 1] = { ...last, content: event.text ?? '', care: true };
            return next;
          });
        }
      }, controller.signal);
      setLines((old) => {
        const next = [...old];
        const last = next[next.length - 1];
        const care = response.careUrgent || careRef.current;
        const doneSteps = stepsRef.current.map((step) => step.state === 'running' ? { ...step, state: 'done' as const } : step);
        const created = response.actions.filter((action) => /caixa de entrada/i.test(action.title)).length;
        const finalSteps = !care && created > 1 ? [...doneSteps, { id: 'resumo', label: `Pronto · ${created} na caixa de entrada`, state: 'done' as const }] : doneSteps;
        if (last?.role === 'assistant') next[next.length - 1] = { ...last, content: response.message, actions: care ? [] : response.actions, documents: care ? [] : response.documents, plans: care ? [] : response.plans ?? [], choices: care ? [] : response.choices ?? [], sources: care ? [] : response.sources ?? [], askReply: fromCard && !care, steps: care ? [] : finalSteps, care };
        return next;
      });
      onCareChange(Boolean(response.careUrgent || careRef.current));
      stepsRef.current = [];
      setSteps([]);
      setProposal(response.proposal);
      setSuccess(false);
      setSavedTaskId(undefined);
      setImages([]);
    } catch {
      if (optimisticCompleteRef.current.size) {
        optimisticCompleteRef.current.clear();
        void qc.invalidateQueries({ queryKey: getListTasksQueryKey() });
      }
      if (!controller.signal.aborted) setLastError('A Lua não conseguiu responder agora. Sua mensagem continua aqui para tentar novamente.');
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      busyRef.current = false;
      setBusy(false);
      setStatusMessage('');
    }
    return true;
  };
  const lastUser = [...lines].reverse().find((line) => line.role === 'user')?.content ?? sentMessage;
  const canCall = Boolean(voiceStatus?.available && voiceStatus.remainingSeconds > 0);
  const startListening = () => {
    if (busyRef.current) return;
    setCollapsed(false);
    if (dictation.start(inputRef.current.trim())) playLuaChime('listen');
  };
  // "Pronto": stop listening and hand everything to the Lua. Final words arrive a moment after stop().
  const finishListening = async () => {
    // The punctuated transcript wins; if it does not come back, the live captions already in the field go.
    const transcript = await dictation.finish();
    const text = (transcript ?? inputRef.current).trim();
    if (!text) return;
    setInput('');
    inputRef.current = '';
    void sendText(text);
  };
  const reportFromCard = (value: string) => {
    cardReportRef.current = true;
    void sendText(value);
  };
  const handledRequestRef = useRef<number | null>(null);
  const contextTaskRef = useRef<string | null>(null);
  const cardReportRef = useRef(false);
  useEffect(() => {
    if (!request || handledRequestRef.current === request.id) return;
    handledRequestRef.current = request.id;
    // An opened card stays the subject of this conversation until another one is opened.
    if (request.taskId) contextTaskRef.current = request.taskId;
    setCollapsed(false);
    if (request.prompt && request.send) void sendText(request.prompt);
    else if (request.prompt) setInput(request.prompt);
    if (request.listen) {
      // Full voice call only for the voice group; everyone else talks and sees the words typed live.
      if (request.mode !== 'esvaziar' && canCall) voice.openVoice();
      else startListening();
    }
    // sendText and the voice launcher change every render; the request id is what matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request?.id]);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const clean = input.trim() || (images.length ? 'Pode me ajudar a organizar o que aparece nesta imagem?' : '');
    if (!clean || busy) return;
    dictation.cancel();
    setInput('');
    inputRef.current = '';
    void sendText(clean);
  };
  const applyProposal = async (current: LuaActionProposal): Promise<boolean> => {
    setLastError(null);
    try {
      if (current.kind === 'organize_day') {
        if (current.tasks.length < 1 || current.tasks.length > 5) throw new Error('A proposta precisa ter de uma a cinco tarefas.');
        let firstTaskId: string | undefined;
        for (const [index, task] of current.tasks.entries()) {
          const created = await create.mutateAsync({ data: {
            title: task.title,
            description: task.description,
            boardId: task.boardId,
            sectionId: task.sectionId,
            dueDate: task.dueDate,
            dueTime: task.dueTime,
            priority: task.priority,
            status: task.status,
            visibility: 'private',
            idempotencyKey: `${current.id}-${index + 1}`,
          } });
          firstTaskId ??= created.id;
        }
        await recordProposalDecision(current, 'confirmed');
        setSavedTaskId(firstTaskId);
        finishMutation();
        return true;
      }
      if (current.kind === 'create') {
        if (!current.boardId || !current.sectionId) throw new Error('Esta proposta chegou sem um quadro ou coluna válidos.');
        const task = await create.mutateAsync({ data: {
          title: current.title ?? current.summary,
          description: current.description ?? '',
          boardId: current.boardId,
          sectionId: current.sectionId,
          dueDate: current.dueDate,
          dueTime: current.dueTime,
          priority: current.priority ?? 'medium',
          status: current.status ?? 'week',
          visibility: 'private',
          idempotencyKey: current.id,
        } });
        await recordProposalDecision(current, 'confirmed');
        setSavedTaskId(task.id);
        finishMutation();
        return true;
      }
      if (!current.taskId || current.version == null) throw new Error('Esta proposta chegou sem a versão necessária. Peça à Lua para preparar novamente.');
      const data = current.kind === 'move'
        ? { version: current.version, boardId: current.boardId!, sectionId: current.sectionId! }
        : current.kind === 'archive'
          ? { version: current.version, archived: true }
          : {
              version: current.version,
              title: current.title ?? undefined,
              description: current.description ?? undefined,
              // The Lua changes the date that shows on the card, which is not always the deadline.
              ...(current.dateField === 'agenda' ? { agendaDate: current.dueDate, agendaTime: current.dueTime }
                : current.dateField === 'planned' ? { plannedDate: current.dueDate, plannedTime: current.dueTime }
                  : { dueDate: current.dueDate, dueTime: current.dueTime }),
              priority: current.priority ?? undefined,
              status: current.status ?? undefined,
              completed: current.completed ?? undefined,
            };
      await update.mutateAsync({ id: current.taskId, data });
      await recordProposalDecision(current, 'confirmed');
      finishMutation();
      return true;
    } catch {
      setLastError(current.kind === 'archive'
        ? 'A tarefa não foi arquivada. Confira o acesso e tente novamente.'
        : current.kind === 'organize_day'
          ? 'Nem todas as tarefas foram salvas. Tente novamente; os itens já confirmados não serão duplicados.'
          : current.kind === 'create'
            ? 'A tarefa não foi criada. Você pode tentar novamente; nenhuma alteração foi confirmada.'
            : 'A alteração não foi salva. Revise a proposta e tente novamente.');
      return false;
    }
  };
  const apply = () => proposal ? void applyProposal(proposal) : undefined;
  const recordProposalDecision = async (current: LuaActionProposal, decision: 'confirmed' | 'cancelled') => {
    try {
      await decideLuaProposal.mutateAsync({ proposalId: current.id, data: { decision } });
    } catch {
      // Telemetry is best-effort and must not turn a saved task into a failed action.
    }
  };
  const finishMutation = () => {
    void qc.invalidateQueries({ queryKey: getListTasksQueryKey() });
    void qc.invalidateQueries({ queryKey: getGetDashboardQueryKey() });
    if (participantId) void qc.invalidateQueries({ queryKey: getGetParticipantQueryKey(participantId) });
    setSuccess(true);
    setLastError(null);
  };
  const mutationPending = create.isPending || update.isPending;
  const addImages = (files: FileList | null) => {
    if (!files?.length) return;
    const available = Math.max(0, 3 - images.length);
    const selected = Array.from(files);
    const accepted: RealLuaImage[] = [];
    for (const file of selected.slice(0, available)) {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024 || file.size < 1) {
        setLastError('Escolha imagens JPEG, PNG ou WebP de até 10 MB.');
        continue;
      }
      const previewUrl = URL.createObjectURL(file);
      previewUrlsRef.current.add(previewUrl);
      accepted.push({ key: crypto.randomUUID(), file, name: file.name, previewUrl });
    }
    if (selected.length > available) setLastError('Você pode anexar até três imagens por mensagem.');
    setImages((old) => [...old, ...accepted]);
  };
  const removeImage = (key: string) => {
    const image = images.find((item) => item.key === key);
    if (!image) return;
    URL.revokeObjectURL(image.previewUrl);
    previewUrlsRef.current.delete(image.previewUrl);
    if (image.uploadId) void deleteImage.mutateAsync({ id: image.uploadId }).catch(() => undefined);
    setImages((old) => old.filter((item) => item.key !== key));
  };
  const handleVoiceCallEnded = (result: LuaVoiceCallSummary) => {
    void qc.invalidateQueries({ queryKey: getListLuaActionsQueryKey() });
    if (result.summary) {
      setLines((old) => [...old, {
        role: 'assistant',
        content: result.summary!,
        suggestOrganizeDay: result.suggestOrganizeDay,
      }]);
    }
    if (result.pendingProposal && !resolvedVoiceProposalIdsRef.current.has(result.pendingProposal.id)) {
      setProposal(result.pendingProposal);
    }
  };
  return <>
    <div className={inline ? `lua-content lua-content-inline${inlineActive || lastError ? '' : ' lua-content-empty'}` : 'lua-content'} ref={bodyRef} data-testid="lua-scroll-body">
      {inline && inlineActive && <button type="button" onClick={startOver} className="lua-start-over" data-testid="button-lua-start-over"><RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />Começar de novo</button>}
      {voiceStatus?.available && !inline && (
        <div className="mb-2 flex items-center justify-between gap-2 rounded-2xl border border-[hsl(var(--amber)/.32)] bg-[hsl(var(--amber)/.08)] px-3 py-2">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-foreground">Ligação ao vivo</p>
            <p className="text-[11px] text-muted-foreground">
              {voiceStatus.remainingSeconds > 0
                ? `${Math.ceil(voiceStatus.remainingSeconds / 60)} min disponíveis hoje`
                : voiceStatus.monthlyLimitReached ? 'Volta no dia 1º. No chat, eu continuo aqui.' : 'Limite diário atingido hoje'}
            </p>
          </div>
          <span className="sr-only">{voiceStatus.remainingSeconds > 0 ? 'Ligação disponível' : 'Ligação indisponível agora'}</span>
        </div>
      )}
      {tasksQuery.isError && <p className="lua-error-inline" role="alert">Não foi possível carregar o contexto agora. A conversa continua disponível.</p>}
      <ChatTranscript
        lines={lines}
        waiting={busy}
        statusMessage={statusMessage}
        recentActions={mode === 'conversa' && !inline ? actionsQuery.data ?? [] : []}
        steps={steps}
        welcome={mode === 'esvaziar'
          ? <div className="lua-welcome"><p className="text-sm font-medium">Respira. Fala tudo, do jeito que vier.</p><p className="mt-1 text-xs leading-relaxed text-muted-foreground">Cada coisa vira uma tarefa na sua caixa de entrada. Depois a gente escolhe juntos por onde começar. Tudo pode ser desfeito.</p></div>
          : mode === 'dia' ? <div className="lua-welcome"><p className="text-sm font-medium">Olhando seu dia…</p></div> : inline ? false
          : <LuaPartnerWelcome firstName={me?.name.trim().split(/\s+/)[0] || undefined} suggestions={luaSuggestions(todayContextQuery.data, determinant?.title)} onPick={(value) => { void sendText(value); }} />}
        onOrganizeDay={() => { void sendText('Organizar meu dia com o que combinamos na ligação'); }}
        onChoice={(value) => { void sendText(value); }}
        onCardReport={reportFromCard}
        replyActions={<div className="lua-reply-actions">
          <button type="button" className="lua-choice" onClick={startListening} data-testid="button-lua-reply-voice"><Mic className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />Responder falando</button>
          {canCall && <button type="button" className="lua-choice" onClick={voice.openVoice} data-testid="button-lua-reply-call"><Phone className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />Me liga</button>}
        </div>}
      />
      {lastError && !proposal && <div className="lua-error-inline" role="alert"><p>{lastError}</p><button type="button" className="lua-text-button mt-2" onClick={() => void sendText(lastUser, true)}><RotateCcw className="mr-1 inline h-3.5 w-3.5" />Tentar novamente</button></div>}
      {proposal && <ProposalCard proposal={proposal} base={base} savedTaskId={savedTaskId} directConfirm onCancel={() => { void recordProposalDecision(proposal, 'cancelled'); setProposal(null); setLastError(null); }} onConfirm={() => void apply()} pending={mutationPending} success={success} error={lastError ?? undefined} onRetry={() => void apply()} />}
    </div>
    {voice.consentOpen && voiceStatus && (
      <LuaVoiceConsentModal
        dailyLimitMinutes={voiceStatus.dailyLimitMinutes}
        pending={voice.acceptingConsent}
        error={voice.consentError}
        onAccept={() => void voice.confirmConsent()}
        onCancel={() => voice.setConsentOpen(false)}
      />
    )}
    {voice.callOpen && voiceStatus && (
      <LuaVoiceCallModal
        voiceStatus={voiceStatus}
        onClose={() => voice.setCallOpen(false)}
        onCallEnded={handleVoiceCallEnded}
        history={lines.map((line) => ({ role: line.role, content: line.content }))}
        onConfirmProposal={async (current) => {
          const saved = await applyProposal(current);
          if (saved) resolvedVoiceProposalIdsRef.current.add(current.id);
          return saved;
        }}
        onCancelProposal={(current) => {
          resolvedVoiceProposalIdsRef.current.add(current.id);
          void recordProposalDecision(current, 'cancelled');
        }}
      />
    )}
    <div className={inline ? 'lua-footer lua-footer-inline' : 'lua-footer'}>
      {tucked && lines.length > 0 && <button type="button" onClick={() => setCollapsed(false)} className="lua-continue" data-testid="button-lua-continue">
        <MessageCircle className="h-4 w-4" aria-hidden="true" />Continuar a conversa
      </button>}
      {(dictation.listening || dictation.transcribing) && <div className="lua-listen" role="status" data-testid="lua-listening">
        <span className={`lua-listen-wave${dictation.transcribing ? ' is-writing' : ''}`} aria-hidden="true">{[8, 14, 18, 12, 16, 9].map((height, index) => <span key={index} style={{ height, animationDelay: `${index * 90}ms` }} />)}</span>
        <span className="min-w-0 flex-1 text-muted-foreground">{dictation.transcribing ? 'Escrevendo o que você disse…' : 'Ouvindo… pode falar tudo.'}</span>
        <button type="button" disabled={dictation.transcribing} onClick={() => { void finishListening(); }} className="lua-primary-button !min-h-8 !px-3 !text-xs disabled:opacity-60" data-testid="button-lua-finish-listening">{dictation.transcribing ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : mode === 'esvaziar' ? 'Pronto, organiza' : 'Pronto'}</button>
      </div>}
      {dictation.unsupported && !dictation.listening && <p className="mb-2 text-[11px] text-muted-foreground">Este navegador não transcreve a voz. Pode escrever aqui que eu organizo.</p>}
      <input ref={fileInputRef} type="file" accept="image/jpeg,image/png,image/webp" multiple className="sr-only" tabIndex={-1} onChange={(event) => { addImages(event.currentTarget.files); event.currentTarget.value = ''; }} />
      <input ref={cameraInputRef} type="file" accept="image/jpeg,image/png,image/webp" capture="environment" className="sr-only" tabIndex={-1} onChange={(event) => { addImages(event.currentTarget.files); event.currentTarget.value = ''; }} />
      <Composer
        value={input}
        setValue={setInput}
        onSend={submit}
        disabled={busy}
        images={images}
        onPickImages={() => fileInputRef.current?.click()}
        onTakePhoto={() => cameraInputRef.current?.click()}
        onRemoveImage={removeImage}
        onMic={dictation.unsupported ? undefined : startListening}
        talkLabel={inline ? 'Falar' : undefined}
        placeholder={mode === 'esvaziar' ? 'Fala ou escreve tudo, do jeito que vier…' : boardId ? 'Pede algo pra este quadro…' : inline ? 'Fala com a Lua…' : undefined}
      />
    </div>
  </>;
}
