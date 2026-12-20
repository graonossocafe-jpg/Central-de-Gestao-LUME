import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useAuth } from '@clerk/react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowDownLeft, ArrowUpRight, Camera, Check, ImagePlus, LoaderCircle, Phone, RotateCcw, Send, X } from 'lucide-react';
import {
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
  type LuaChatMessage,
  type LuaImageInputContentType,
  type LuaStreamEvent,
  type LuaVoiceStatus,
  type Task,
} from '@workspace/api-client-react';
import { Link } from 'wouter';
import { useMode } from '@/lib/lume';
import { saoPauloToday, sortActiveDeterminants } from '@/lib/determinant-tasks';
import { LuaVoiceCallModal, LuaVoiceConsentModal, useLuaVoiceLauncher, type LuaVoiceCallSummary } from '@/components/lua-voice';

type ChatLine = { role: 'user' | 'assistant'; content: string; imageUrls?: string[]; suggestOrganizeDay?: boolean; action?: LuaAction; actions?: LuaAction[] };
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
    <span className={`lua-orb lua-orb-${size}`} aria-hidden="true">
      <img src={`${import.meta.env.BASE_URL}images/moon-mosaic.webp`} alt="" />
      <span className="lua-orb-light" />
    </span>
  );
}

function DockFrame({ children, onClose, demo = false, hidden = false, style, voiceAction, voiceEnabled = false }: { children: ReactNode; onClose: () => void; demo?: boolean; hidden?: boolean; style?: React.CSSProperties; voiceAction?: () => void; voiceEnabled?: boolean }) {
  const dockRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (hidden) return;
    const frame = window.requestAnimationFrame(() => {
      dockRef.current?.querySelector<HTMLTextAreaElement>('#lua-input')?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [hidden]);

  return (
    <section ref={dockRef} id="lua-panel" className="lua-dock" style={style} aria-label="Lua, apoio para tarefas" data-testid="panel-lua" hidden={hidden}>
      <header className="lua-head">
        <div className="flex min-w-0 items-center gap-3">
          <Orb size="small" />
          <div className="min-w-0">
            <p className="font-display text-xl leading-tight">Lua</p>
            <p className="text-[11px] text-muted-foreground">{demo ? 'Demonstração' : 'Sempre por aqui'}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {voiceAction && <button type="button" aria-label="Ligar para a Lua" data-testid="button-call-lua" onClick={voiceAction} disabled={!voiceEnabled} className="lua-icon-button lua-call-button disabled:opacity-45"><Phone className="h-4 w-4" /></button>}
          <button type="button" aria-label="Fechar Lua" data-testid="button-close-lua" onClick={onClose} className="lua-icon-button"><X className="h-4 w-4" /></button>
        </div>
      </header>
      {children}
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
  const [initialPrompt, setInitialPrompt] = useState<string | undefined>();
  const [position, setPosition] = useState<OrbPoint | null>(null);
  const storageKey = userId ? `lume-lua-orb:v1:${userId}` : null;
  useEffect(() => {
    if (!isLoaded || !isSignedIn || !storageKey) {
      setOpen(false);
      setPosition(null);
      setInitialPrompt(undefined);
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
      const prompt = (event as CustomEvent<{ prompt?: unknown }>).detail?.prompt;
      if (typeof prompt !== 'string' || !prompt.trim()) return;
      setInitialPrompt(prompt);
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
    initialPrompt={initialPrompt}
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

function RealLuaDock({ userId, open, setOpen, initialPrompt, position, onPositionChange }: {
  userId: string; open: boolean; setOpen: (v: boolean) => void; initialPrompt?: string;
  position: OrbPoint | null; onPositionChange: (point: OrbPoint, persist: boolean) => void;
}) {
  const abortRef = useRef<AbortController | null>(null);
  const status = useGetLuaStatus({ query: { queryKey: getGetLuaStatusQueryKey(), retry: false } });
  const { data: me } = useGetMe();
  const voiceStatusQuery = useGetLuaVoiceStatus({
    query: { enabled: me?.role === 'participant', queryKey: getGetLuaVoiceStatusQueryKey(), retry: false },
  });
  const voiceStatus = voiceStatusQuery.data as LuaVoiceStatus | undefined;
  const voice = useLuaVoiceLauncher(voiceStatus);
  // Status is deliberately fail-closed for Lua only; never for the authenticated home.
  if (!status.data?.enabled) return null;
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const mobile = viewportWidth < 768;
  const point = position ?? { x: viewportWidth - LUA_ORB_SIZE - 18, y: viewportHeight - LUA_ORB_SIZE - 100 };
  const panelWidth = Math.min(388, viewportWidth - 28);
  const panelHeight = Math.min(680, viewportHeight - 28);
  const panelLeft = point.x + LUA_ORB_SIZE / 2 > viewportWidth / 2
    ? point.x - panelWidth - 14
    : point.x + LUA_ORB_SIZE + 14;
  const panelStyle: React.CSSProperties | undefined = mobile ? undefined : {
    left: Math.max(14, Math.min(viewportWidth - panelWidth - 14, panelLeft)),
    top: Math.max(14, Math.min(viewportHeight - panelHeight - 14, point.y - panelHeight / 2 + LUA_ORB_SIZE / 2)),
    right: 'auto',
    bottom: 'auto',
  };
  const close = () => {
    abortRef.current?.abort();
    setOpen(false);
  };
  return <>
    <DraggableOrbLauncher open={open} position={position} onPositionChange={onPositionChange} onClick={() => open ? close() : setOpen(true)} />
    <DockFrame hidden={!open} style={panelStyle} onClose={close} voiceAction={me?.role === 'participant' ? voice.openVoice : undefined} voiceEnabled={Boolean(voiceStatus?.available && voiceStatus.remainingSeconds > 0)}>
      <RealLua key={userId} open={open} initialPrompt={initialPrompt} abortRef={abortRef} voiceStatus={voiceStatus} voice={voice} />
    </DockFrame>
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
  if (action.undone || done) return <p className="mt-2 text-xs text-muted-foreground">Ação desfeita.</p>;
  return <div className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-[hsl(var(--amber)/.25)] bg-[hsl(var(--amber)/.06)] px-3 py-2">
    <span className="text-xs text-muted-foreground">Você pode desfazer esta ação por 24 horas.</span>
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

function ChatTranscript({ lines, waiting, statusMessage, card, onOrganizeDay, recentActions = [] }: { lines: ChatLine[]; waiting?: boolean; statusMessage?: string; card?: ReactNode; onOpenCard?: () => void; onOrganizeDay?: () => void; recentActions?: LuaAction[] }) {
  const shownActionIds = new Set(lines.flatMap((line) => [...(line.action ? [line.action.id] : []), ...(line.actions ?? []).map((action) => action.id)]));
  return (
    <div className="lua-transcript" aria-live="polite" data-testid="lua-conversation">
      {!lines.length && <div className="lua-welcome"><p className="text-sm font-medium">Oi, estou por aqui.</p><p className="mt-1 text-xs leading-relaxed text-muted-foreground">O que você gostaria de organizar hoje?</p></div>}
      {recentActions.filter((action) => !shownActionIds.has(action.id)).map((action) => <div key={action.id} className="lua-message lua-message-assistant"><span className="lua-message-by">Lua · ação recente</span><p>{action.title}</p><LuaUndoAction action={action} /></div>)}
      {lines.map((line, index) => <div key={`${index}-${line.role}`} className={`lua-message lua-message-${line.role}`} data-testid={`lua-message-${index}`}><span className="lua-message-by">{line.role === 'user' ? 'Você' : 'Lua'}</span><p>{line.content}</p>{!!line.imageUrls?.length && <div className="lua-message-images">{line.imageUrls.map((url, imageIndex) => <img key={`${index}-${imageIndex}`} src={url} alt={`Imagem anexada ${imageIndex + 1}`} />)}</div>}{line.action && <LuaUndoAction action={line.action} />}{line.actions?.map((action) => <LuaUndoAction key={action.id} action={action} />)}{line.suggestOrganizeDay && onOrganizeDay && <button type="button" onClick={onOrganizeDay} data-testid="button-lua-voice-organize-day" className="lua-primary-button mt-2.5">Organizar meu dia</button>}</div>)}
      {waiting && <div className="lua-message lua-message-assistant" role="status"><span className="lua-message-by">Lua</span><div className="flex items-center gap-2 text-xs text-muted-foreground"><span className="lua-wait-pip" />{statusMessage || 'Estou aqui, acompanhando…'}</div></div>}
      {card && <div className="lua-demo-related">{card}</div>}
    </div>
  );
}

function Shortcuts({ onPrompt }: { onPrompt: (value: string) => void }) {
  return <div className="lua-shortcuts">
    <button type="button" onClick={() => onPrompt('Organizar meu dia')} data-testid="button-lua-organize-day">Organizar meu dia</button>
    <button type="button" onClick={() => onPrompt('Travei')} data-testid="button-lua-stuck">Tô travado</button>
    <button type="button" onClick={() => onPrompt('Me lembra de algo')} data-testid="button-lua-reminder">Me lembra de algo</button>
  </div>;
}

function RealShortcuts({ onPrompt }: { onPrompt: (value: string) => void }) {
  return <div className="lua-shortcuts">
    <button type="button" onClick={() => onPrompt('Organizar meu dia')} data-testid="button-lua-organize-day">Organizar meu dia</button>
    <button type="button" onClick={() => onPrompt('Travei')} data-testid="button-lua-stuck">Tô travado</button>
    <button type="button" onClick={() => onPrompt('Me lembra de algo')} data-testid="button-lua-reminder">Me lembra de algo</button>
  </div>;
}

type ComposerImage = { key: string; previewUrl: string; name: string };
function Composer({ onSend, disabled, value, setValue, placeholder = 'Escreva para a Lua…', images = [], onPickImages, onTakePhoto, onRemoveImage }: {
  onSend: (event: FormEvent) => void; disabled?: boolean; value: string; setValue: (v: string) => void; placeholder?: string;
  images?: ComposerImage[]; onPickImages?: () => void; onTakePhoto?: () => void; onRemoveImage?: (key: string) => void;
}) {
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
      id="lua-input"
      data-testid="input-lua-message"
      rows={2}
      maxLength={1200}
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
    <button type="submit" aria-label="Enviar mensagem" disabled={disabled || (!value.trim() && images.length === 0)} data-testid="button-send-lua"><Send className="h-4 w-4" /></button>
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
function RealLua({ open, initialPrompt, abortRef, voiceStatus, voice }: { open: boolean; initialPrompt?: string; abortRef: React.MutableRefObject<AbortController | null>; voiceStatus: LuaVoiceStatus | undefined; voice: LuaVoiceLauncher }) {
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
  useEffect(() => {
    if (initialPrompt) setInput(initialPrompt);
  }, [initialPrompt]);
  const create = useCreateTask();
  const update = useUpdateTask();
  const decideLuaProposal = useDecideLuaProposal();
  const qc = useQueryClient();
  const activeTask = determinant ?? tasks.find((task) => task.id === proposal?.taskId);
  useEffect(() => {
    const body = bodyRef.current;
    if (body) body.scrollTo({ top: body.scrollHeight, behavior: 'auto' });
  }, [lines, proposal, lastError, success]);
  // Optimistic screen: what the Lua does on request shows up right away and is reconciled with the server.
  const optimisticCompleteRef = useRef(new Map<string, string>());
  const applyOptimisticLuaEvent = (event: LuaStreamEvent) => {
    if (event.type === 'action_started' && event.actionKind === 'create' && event.title) {
      setStatusMessage(`Criando “${event.title}”…`);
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
    const previous = retry && lines.at(-1)?.role === 'assistant' && !lines.at(-1)?.content
      ? lines.slice(0, -2)
      : lines;
    const history: LuaChatMessage[] = previous.filter((line) => line.content.trim()).slice(-12).map((line) => ({ role: line.role, content: line.content }));
    setLines([...previous, { role: 'user', content: message, imageUrls: images.map((image) => image.previewUrl) }, { role: 'assistant', content: '' }]);
    setSentMessage(message);
    setLastError(null);
    setProposal(null);
    setSuccess(false);
    setSavedTaskId(undefined);
    busyRef.current = true;
    setBusy(true);
    setStatusMessage('Estou aqui, acompanhando…');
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
        ...(activeTask?.id ? { contextTaskId: activeTask.id } : {}),
        history,
        ...(imageIds.length ? { imageIds } : {}),
        ...(todayContextQuery.data?.contextId ? { todayContextId: todayContextQuery.data.contextId } : {}),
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
          setLines((old) => {
            const next = [...old];
            const last = next[next.length - 1];
            if (last?.role === 'assistant') next[next.length - 1] = { ...last, content: event.text ?? '' };
            return next;
          });
        }
      }, controller.signal);
      setLines((old) => {
        const next = [...old];
        const last = next[next.length - 1];
        if (last?.role === 'assistant') next[next.length - 1] = { ...last, content: response.message, actions: response.actions };
        return next;
      });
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
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const clean = input.trim() || (images.length ? 'Pode me ajudar a organizar o que aparece nesta imagem?' : '');
    if (!clean || busy) return;
    setInput('');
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
              dueDate: current.dueDate,
              dueTime: current.dueTime,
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
    <div className="lua-content" ref={bodyRef} data-testid="lua-scroll-body">
      {voiceStatus?.available && (
        <div className="mb-2 flex items-center justify-between gap-2 rounded-2xl border border-[hsl(var(--amber)/.32)] bg-[hsl(var(--amber)/.08)] px-3 py-2">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-foreground">Ligação ao vivo</p>
            <p className="text-[11px] text-muted-foreground">
              {voiceStatus.remainingSeconds > 0
                ? `${Math.ceil(voiceStatus.remainingSeconds / 60)} min disponíveis hoje`
                : 'Limite diário atingido hoje'}
            </p>
          </div>
          <span className="sr-only">{voiceStatus.remainingSeconds <= 0 ? 'Limite diário atingido hoje' : 'Ligação disponível'}</span>
        </div>
      )}
      <RealShortcuts onPrompt={(value) => { void sendText(value); }} />
      {tasksQuery.isError && <p className="lua-error-inline" role="alert">Não foi possível carregar o contexto agora. A conversa continua disponível.</p>}
      <ChatTranscript
        lines={lines}
        waiting={busy}
        statusMessage={statusMessage}
        recentActions={actionsQuery.data ?? []}
        onOrganizeDay={() => { void sendText('Organizar meu dia com o que combinamos na ligação'); }}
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
    <div className="lua-footer">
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
      />
    </div>
  </>;
}
