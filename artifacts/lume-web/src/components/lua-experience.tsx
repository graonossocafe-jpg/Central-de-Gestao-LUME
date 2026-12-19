import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowDownLeft, ArrowUpRight, Check, LoaderCircle, RotateCcw, Send, X } from 'lucide-react';
import {
  getGetDashboardQueryKey,
  getGetLuaStatusQueryKey,
  getGetParticipantQueryKey,
  getListTasksQueryKey,
  useCreateTask,
  useGetLuaStatus,
  useGetMe,
  useGetParticipant,
  useListTasks,
  useSendLuaMessage,
  useUpdateTask,
  type LuaActionProposal,
  type LuaChatMessage,
  type Task,
} from '@workspace/api-client-react';
import { Link } from 'wouter';
import { useMode } from '@/lib/lume';
import { saoPauloToday, sortActiveDeterminants } from '@/lib/determinant-tasks';

type ChatLine = { role: 'user' | 'assistant'; content: string };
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

function DockFrame({ children, onClose, demo = false, hidden = false }: { children: ReactNode; onClose: () => void; demo?: boolean; hidden?: boolean }) {
  const dockRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (hidden) return;
    const frame = window.requestAnimationFrame(() => {
      dockRef.current?.querySelector<HTMLTextAreaElement>('#lua-input')?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [hidden]);

  return (
    <section ref={dockRef} id="lua-panel" className="lua-dock" aria-label="Lua, apoio para tarefas" data-testid="panel-lua" hidden={hidden}>
      <header className="lua-head">
        <div className="flex min-w-0 items-center gap-3">
          <Orb size="small" />
          <div className="min-w-0">
            <p className="font-display text-lg leading-tight">Lua</p>
            <p className="text-[11px] text-muted-foreground">{demo ? 'Demonstração' : 'Mentoria ligada ao seu quadro'}</p>
          </div>
        </div>
        <button type="button" aria-label="Fechar Lua" data-testid="button-close-lua" onClick={onClose} className="lua-icon-button"><X className="h-4 w-4" /></button>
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

export function LuaExperience() {
  const { base } = useMode();
  const [open, setOpen] = useState(false);
  const [initialPrompt, setInitialPrompt] = useState<string | undefined>();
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
  if (base !== '/app') return null;
  return <RealLuaDock open={open} setOpen={setOpen} initialPrompt={initialPrompt} />;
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

function RealLuaDock({ open, setOpen, initialPrompt }: { open: boolean; setOpen: (v: boolean) => void; initialPrompt?: string }) {
  const status = useGetLuaStatus({ query: { queryKey: getGetLuaStatusQueryKey(), retry: false } });
  // Status is deliberately fail-closed for Lua only; never for the authenticated home.
  if (!status.data?.enabled) return null;
  return <><OrbLauncher open={open} onClick={() => setOpen(!open)} /><DockFrame hidden={!open} onClose={() => setOpen(false)}><RealLua initialPrompt={initialPrompt} /></DockFrame></>;
}

function ProposalCard({ proposal, demo, base, savedTaskId, onOpenTask, onPrepare, prepared, onConfirm, onCancel, pending, success, error, onRetry }: {
  proposal: LuaActionProposal; demo?: boolean; base?: string; savedTaskId?: string; onOpenTask?: () => void; onPrepare?: () => void; prepared?: boolean; onConfirm?: () => void; onCancel?: () => void;
  pending?: boolean; success?: boolean; error?: string; onRetry?: () => void;
}) {
  const kind = proposal.kind === 'create' ? 'Criar tarefa' : proposal.kind === 'move' ? 'Mover tarefa' : 'Editar tarefa';
  const resultTaskId = savedTaskId ?? proposal.taskId;
  return (
    <div className="lua-proposal" data-testid="lua-proposal-card">
      <div className="flex items-center justify-between gap-3">
        <span className="lua-kicker">{kind}</span>
      </div>
      <h3 className="mt-2 text-sm font-semibold leading-snug">{proposal.title || proposal.summary}</h3>
      {proposal.description && <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{proposal.description}</p>}
      <dl className="lua-proposal-meta">
        <div><dt>Quadro</dt><dd>{proposal.boardName}</dd></div>
        <div><dt>Coluna</dt><dd>{proposal.sectionName}</dd></div>
        {proposal.dueDate && <div><dt>Prazo</dt><dd>{proposal.dueDate}</dd></div>}
      </dl>
      {!demo && <p className="mt-2 text-xs text-muted-foreground">{proposal.summary}</p>}
      {success ? <div className="mt-3 space-y-2" role="status"><p className="flex items-center gap-2 text-xs text-emerald-300"><Check className="h-4 w-4" />{demo ? 'Alteração aplicada ao exemplo.' : 'Alteração salva no quadro.'}</p>
        {demo && onOpenTask ? <button type="button" onClick={onOpenTask} className="lua-text-button inline-flex items-center gap-1">Abrir tarefa <ArrowUpRight className="h-3.5 w-3.5" /></button>
          : !demo && base && resultTaskId && <Link href={`${base}/quadro?tarefa=${encodeURIComponent(resultTaskId)}`} className="lua-text-button inline-flex min-h-9 items-center gap-1">Abrir tarefa <ArrowUpRight className="h-3.5 w-3.5" /></Link>}
      </div>
        : error ? <div className="mt-3 rounded-lg border border-destructive/40 p-2 text-xs text-destructive-foreground" role="alert"><p>{error}</p><div className="mt-2 flex flex-wrap gap-3"><button type="button" data-testid="button-lua-retry" onClick={onRetry} className="inline-flex min-h-9 items-center gap-1 text-amber"><RotateCcw className="h-3.5 w-3.5" />Tentar novamente</button><button type="button" onClick={onCancel} className="min-h-9 text-muted-foreground">Cancelar proposta</button></div></div>
        : prepared ? <div className="mt-3 flex gap-2">
          <button type="button" data-testid="button-lua-confirm-proposal" onClick={onConfirm} disabled={pending} className="lua-primary-button">{pending ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}{pending ? 'Salvando…' : demo ? 'Confirmar no exemplo' : 'Confirmar alteração'}</button>
          <button type="button" data-testid="button-lua-cancel-proposal" onClick={onCancel} disabled={pending} className="lua-secondary-button">Cancelar</button>
        </div>
        : <div className="mt-3 flex flex-wrap gap-2"><button type="button" data-testid="button-lua-review-proposal" onClick={onPrepare} className="lua-primary-button"><ArrowDownLeft className="h-4 w-4" />Revisar proposta</button><button type="button" data-testid="button-lua-cancel-proposal" onClick={onCancel} className="lua-secondary-button">Cancelar</button></div>}
    </div>
  );
}

function ChatTranscript({ lines, waiting, card, onOpenCard }: { lines: ChatLine[]; waiting?: boolean; card?: React.ReactNode; onOpenCard?: () => void }) {
  return (
    <div className="lua-transcript" aria-live="polite" data-testid="lua-conversation">
      {!lines.length && <div className="lua-welcome"><p className="text-sm font-medium">Em que você quer avançar hoje?</p><p className="mt-1 text-xs leading-relaxed text-muted-foreground">Posso olhar seu Ponto B, ajudar num bloqueio ou organizar uma tarefa no quadro.</p></div>}
      {lines.map((line, index) => <div key={`${index}-${line.role}`} className={`lua-message lua-message-${line.role}`} data-testid={`lua-message-${index}`}><span className="lua-message-by">{line.role === 'user' ? 'Você' : 'Lua'}</span><p>{line.content}</p></div>)}
      {waiting && <div className="lua-message lua-message-assistant" role="status"><span className="lua-message-by">Lua</span><div className="flex items-center gap-2 text-xs text-muted-foreground"><span className="lua-wait-pip" />Um instante, estou olhando seu contexto…</div></div>}
      {card && <div className="lua-card-link"><div><span className="lua-kicker">Tarefa relacionada</span>{card}</div><button type="button" aria-label="Abrir esta tarefa" onClick={onOpenCard} className="lua-icon-button"><ArrowUpRight className="h-4 w-4" /></button></div>}
    </div>
  );
}

function Shortcuts({ onPrompt }: { onPrompt: (value: string) => void }) {
  return <div className="lua-shortcuts">
    <button type="button" onClick={() => onPrompt('O que faço agora?')} data-testid="button-lua-next">O que faço agora?</button>
    <button type="button" onClick={() => onPrompt('Travei')} data-testid="button-lua-stuck">Travei</button>
  </div>;
}

function Composer({ onSend, disabled, value, setValue, placeholder = 'Escreva para a Lua…' }: {
  onSend: (event: FormEvent) => void; disabled?: boolean; value: string; setValue: (v: string) => void; placeholder?: string;
}) {
  return <form onSubmit={onSend} className="lua-composer">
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
    <button type="submit" aria-label="Enviar mensagem" disabled={disabled || !value.trim()} data-testid="button-send-lua"><Send className="h-4 w-4" /></button>
  </form>;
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
        priority: 'medium',
        status: destination === 'Em andamento' ? 'progress' : 'week',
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

function RealLua({ initialPrompt }: { initialPrompt?: string }) {
  const { base } = useMode();
  const { data: me } = useGetMe();
  const participantId = me?.participantId ?? '';
  const tasksQuery = useListTasks(undefined, { query: { queryKey: getListTasksQueryKey(), enabled: true } });
  const tasks = tasksQuery.data ?? [];
  const determinant = sortActiveDeterminants(tasks, saoPauloToday())[0];
  const contextParticipantId = participantId || determinant?.participantId || tasks.find((task) => task.participantId)?.participantId || '';
  const participant = useGetParticipant(contextParticipantId, { query: { enabled: !!contextParticipantId, queryKey: getGetParticipantQueryKey(contextParticipantId) } });
  const [lines, setLines] = useState<ChatLine[]>([]);
  const [input, setInput] = useState('');
  const [proposal, setProposal] = useState<LuaActionProposal | null>(null);
  const [prepared, setPrepared] = useState(false);
  const [sentMessage, setSentMessage] = useState('');
  const [lastError, setLastError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [cardOpen, setCardOpen] = useState(false);
  const [savedTaskId, setSavedTaskId] = useState<string | undefined>();
  const bodyRef = useRef<HTMLDivElement>(null);
  const send = useSendLuaMessage();
  useEffect(() => {
    if (initialPrompt) setInput(initialPrompt);
  }, [initialPrompt]);
  const create = useCreateTask();
  const update = useUpdateTask();
  const qc = useQueryClient();
  const activeTask = determinant ?? tasks.find((task) => task.id === proposal?.taskId);
  const busy = send.isPending;
  useEffect(() => {
    const body = bodyRef.current;
    if (body) body.scrollTo({ top: body.scrollHeight, behavior: 'smooth' });
  }, [lines.length, proposal, lastError, success, cardOpen]);
  const sendText = (message: string) => {
    const history: LuaChatMessage[] = lines.slice(-12).map((line) => ({ role: line.role, content: line.content }));
    setLines((old) => [...old, { role: 'user', content: message }]);
    setSentMessage(message);
    setLastError(null);
    send.mutate({ data: { message, ...(activeTask?.id ? { contextTaskId: activeTask.id } : {}), history } }, {
      onSuccess: (response) => {
        setLines((old) => [...old, { role: 'assistant', content: response.message }]);
        setProposal(response.proposal);
        setPrepared(false);
        setSuccess(false);
        setSavedTaskId(undefined);
      },
      onError: () => setLastError('A Lua não conseguiu responder agora. Sua mensagem continua aqui para tentar novamente.'),
    });
  };
  const lastUser = [...lines].reverse().find((line) => line.role === 'user')?.content ?? sentMessage;
  const submit = (event: FormEvent) => { event.preventDefault(); const clean = input.trim(); if (!clean) return; setInput(''); sendText(clean); };
  const apply = () => {
    if (!proposal) return;
    setLastError(null);
    if (proposal.kind === 'create') {
      create.mutate({ data: {
        title: proposal.title ?? proposal.summary,
        description: proposal.description ?? '',
        boardId: proposal.boardId,
        sectionId: proposal.sectionId,
        dueDate: proposal.dueDate,
        priority: proposal.priority ?? 'medium',
        status: proposal.status ?? 'week',
        visibility: 'private',
        idempotencyKey: proposal.id,
      } }, { onSuccess: (task) => { setSavedTaskId(task.id); finishMutation(); }, onError: () => setLastError('A tarefa não foi criada. Você pode tentar novamente; nenhuma alteração foi confirmada.') });
      return;
    }
    if (!proposal.taskId || proposal.version == null) {
      setLastError('Esta proposta chegou sem a versão necessária. Peça à Lua para preparar novamente.');
      return;
    }
    const data = proposal.kind === 'move'
      ? { version: proposal.version, boardId: proposal.boardId, sectionId: proposal.sectionId }
      : {
          version: proposal.version,
          title: proposal.title ?? undefined,
          description: proposal.description ?? undefined,
          dueDate: proposal.dueDate,
          priority: proposal.priority ?? undefined,
          status: proposal.status ?? undefined,
        };
    update.mutate({ id: proposal.taskId, data }, { onSuccess: () => finishMutation(), onError: () => setLastError('A alteração não foi salva. Revise o card e tente novamente.') });
  };
  const finishMutation = () => {
    void qc.invalidateQueries({ queryKey: getListTasksQueryKey() });
    void qc.invalidateQueries({ queryKey: getGetDashboardQueryKey() });
    if (participantId) void qc.invalidateQueries({ queryKey: getGetParticipantQueryKey(participantId) });
    setSuccess(true);
    setLastError(null);
  };
  const mutationPending = create.isPending || update.isPending;
  const pointB = participant.data?.participant.pointB;
  const taskCard = activeTask && <button type="button" className="lua-task-card" onClick={() => setCardOpen(true)} data-testid={`lua-task-card-${activeTask.id}`}>
    <span>{activeTask.title}</span><small>{activeTask.boardId ? 'Tarefa do seu quadro' : 'Tarefa da sua rotina'}{activeTask.dueDate ? ` · prazo ${activeTask.dueDate}` : ''}</small>
  </button>;
  return <>
    <div className="lua-content" ref={bodyRef} data-testid="lua-scroll-body">
      <Shortcuts onPrompt={sendText} />
      <div className="lua-context-strip">
        {pointB ? <><span className="lua-kicker">Ponto B</span><p>{pointB}</p></> : <p className="text-xs text-muted-foreground" data-testid="lua-no-point-b">Ponto B ainda não foi registrado no seu perfil.</p>}
      </div>
      {!tasksQuery.isLoading && !determinant && <div className="lua-empty-determinant" data-testid="lua-no-determinant"><p>Nenhuma Determinante ativa no seu quadro. Você ainda pode conversar livremente.</p><Link href={`${base}/quadro`} className="lua-text-button mt-2 inline-flex">Abrir Quadros</Link></div>}
      {tasksQuery.isError && <p className="lua-error-inline" role="alert">Não foi possível carregar as tarefas para contexto. A conversa continua disponível.</p>}
      <ChatTranscript lines={lines} waiting={busy} card={taskCard} onOpenCard={() => setCardOpen(true)} />
      {cardOpen && activeTask && <RealTaskCard task={activeTask} onClose={() => setCardOpen(false)} />}
      {lastError && !proposal && <div className="lua-error-inline" role="alert"><p>{lastError}</p><button type="button" className="lua-text-button mt-2" onClick={() => sendText(lastUser)}><RotateCcw className="mr-1 inline h-3.5 w-3.5" />Tentar novamente</button></div>}
      {proposal && <ProposalCard proposal={proposal} base={base} savedTaskId={savedTaskId} prepared={prepared} onPrepare={() => setPrepared(true)} onCancel={() => { setProposal(null); setPrepared(false); setLastError(null); }} onConfirm={apply} pending={mutationPending} success={success} error={lastError ?? undefined} onRetry={apply} />}
    </div>
    <div className="lua-footer"><Composer value={input} setValue={setInput} onSend={submit} disabled={busy} /></div>
  </>;
}

function RealTaskCard({ task, onClose }: { task: Task; onClose: () => void }) {
  const { base } = useMode();
  return <div className="lua-card-detail" role="dialog" aria-label="Detalhes da tarefa">
    <div className="flex items-start justify-between gap-3"><div><span className="lua-kicker">Tarefa relacionada</span><h3 className="mt-1 text-sm font-semibold">{task.title}</h3></div><button type="button" aria-label="Fechar tarefa" onClick={onClose} className="lua-icon-button"><X className="h-4 w-4" /></button></div>
    <p className="mt-2 text-xs text-muted-foreground">{task.dueDate ? `Prazo ${task.dueDate}` : 'Sem prazo registrado'} · {task.status}</p>
    <Link href={`${base}/quadro?tarefa=${encodeURIComponent(task.id)}`} onClick={onClose} className="lua-text-button mt-2 inline-flex items-center gap-1">Abrir no quadro <ArrowUpRight className="h-3.5 w-3.5" /></Link>
  </div>;
}
