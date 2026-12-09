import { useState, type FormEvent, type ReactNode } from 'react';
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
type DemoTask = { id: string; title: string; board: string; section: string; due: string; determinant: boolean };

const fixtureTask: DemoTask = {
  id: 'demo-lua-task-ponto-b',
  title: 'Rascunhar a proposta para a primeira cliente',
  board: 'Jornada de Marina · fictícia',
  section: 'Esta semana',
  due: '2025-06-18',
  determinant: true,
};

function Orb({ size = 'large' }: { size?: 'large' | 'small' }) {
  return (
    <span className={`lua-orb lua-orb-${size}`} aria-hidden="true">
      <img src={`${import.meta.env.BASE_URL}images/moon-mosaic.webp`} alt="" />
      <span className="lua-orb-light" />
    </span>
  );
}

function DockFrame({ children, onClose, demo = false, hidden = false }: { children: ReactNode; onClose: () => void; demo?: boolean; hidden?: boolean }) {
  return (
    <section id="lua-panel" className="lua-dock" aria-label="Lua, apoio para tarefas" data-testid="panel-lua" hidden={hidden}>
      <header className="lua-head">
        <div className="flex min-w-0 items-center gap-3">
          <Orb size="small" />
          <div className="min-w-0">
            <p className="font-display text-lg leading-tight">Lua</p>
            <p className="text-[11px] text-muted-foreground">{demo ? 'Demonstração · dados fictícios' : 'Mentoria ligada ao seu quadro'}</p>
          </div>
        </div>
        <button type="button" aria-label="Fechar Lua" data-testid="button-close-lua" onClick={onClose} className="lua-icon-button"><X className="h-4 w-4" /></button>
      </header>
      {demo && <p className="lua-credit">Orbe: NASA / GSFC / SVS · exemplo local fictício</p>}
      <div className="lua-content">{children}</div>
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
  if (base !== '/app') return null;
  return <RealLuaDock open={open} setOpen={setOpen} />;
}

export function LuaDemoHome() {
  const [open, setOpen] = useState(false);
  const [taskVisible, setTaskVisible] = useState(true);
  const [localTask, setLocalTask] = useState(fixtureTask);
  const openBoards = () => {
    setOpen(false);
    requestAnimationFrame(() => document.getElementById('lua-demo-board')?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  };
  return (
    <main className="min-h-[72dvh] space-y-5 px-1 py-2" data-testid="lua-demo-home">
      <div className="lua-demo-hero">
        <div className="flex items-start gap-4"><Orb size="large" /><div>
          <p className="lua-kicker">Demonstração isolada · desenvolvimento</p>
          <h1 className="font-display mt-2 text-3xl">A rotina começa no próximo passo.</h1>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">Uma conversa local da Lua com uma rotina de mentoria fictícia. Nenhuma conta, tarefa ou serviço é consultado.</p>
        </div></div>
        <p className="lua-credit mt-4 px-0">Imagem lunar: NASA / GSFC / SVS</p>
      </div>
      <div className="lua-demo-layout">
        <section id="lua-demo-board" className="lua-demo-board">
          <span className="lua-kicker">Quadro de exemplo · Marina</span>
          <h2 className="font-display mt-2 text-2xl">Jornada fictícia</h2>
          <p className="mt-1 text-sm text-muted-foreground">Ponto B: preparar uma proposta para a primeira cliente.</p>
          {taskVisible ? <div className="mt-5 border-t border-border pt-4">
            <p className="lua-kicker">Esta semana · Determinante</p>
            <p className="mt-2 max-w-sm text-sm font-semibold">{localTask.title}</p>
            <p className="mt-2 text-xs text-muted-foreground">{localTask.due} · Exemplo inventado para demonstração</p>
            <p className="mt-1 text-xs text-muted-foreground">{localTask.board} · {localTask.section}</p>
          </div> : <div className="mt-5 border-t border-border pt-4"><p className="text-sm text-muted-foreground">Nenhuma Determinante ativa neste quadro fictício.</p></div>}
        </section>
        <section className="lua-demo-explainer">
          <span className="lua-kicker">Como explorar</span>
          <ol className="mt-3 space-y-3 text-sm text-muted-foreground">
            <li><b>01</b> Use “O que faço agora?” para consultar o Ponto B.</li>
            <li><b>02</b> Diga “Travei” ou escreva livremente.</li>
            <li><b>03</b> Peça para criar, editar ou mover uma tarefa; revise e confirme ou cancele.</li>
          </ol>
          <p className="mt-4 border-t border-border pt-3 text-xs leading-relaxed text-muted-foreground">As confirmações alteram apenas o estado desta página e desaparecem ao recarregar.</p>
        </section>
      </div>
      <div className="fixed bottom-[calc(env(safe-area-inset-bottom)+6.5rem)] right-4 z-40 sm:bottom-7 sm:right-7">
        <OrbLauncher open={open} onClick={() => setOpen((value) => !value)} />
        <DockFrame demo hidden={!open} onClose={() => setOpen(false)}>
          <DemoLua
            taskVisible={taskVisible}
            setTaskVisible={setTaskVisible}
            localTask={localTask}
            setLocalTask={setLocalTask}
            onOpenBoards={openBoards}
          />
        </DockFrame>
      </div>
    </main>
  );
}

function RealLuaDock({ open, setOpen }: { open: boolean; setOpen: (v: boolean) => void }) {
  const status = useGetLuaStatus({ query: { queryKey: getGetLuaStatusQueryKey(), retry: false } });
  // Status is deliberately fail-closed for Lua only; never for the authenticated home.
  if (!status.data?.enabled) return null;
  return <><OrbLauncher open={open} onClick={() => setOpen(!open)} /><DockFrame hidden={!open} onClose={() => setOpen(false)}><RealLua /></DockFrame></>;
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
        <span className="lua-kicker">{kind} · confirmar antes de aplicar</span>
        <span className="text-[10px] text-muted-foreground">Proposta</span>
      </div>
      <h3 className="mt-2 text-sm font-semibold leading-snug">{proposal.title || proposal.summary}</h3>
      {proposal.description && <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{proposal.description}</p>}
      <dl className="lua-proposal-meta">
        <div><dt>Quadro</dt><dd>{proposal.boardName}</dd></div>
        <div><dt>Coluna</dt><dd>{proposal.sectionName}</dd></div>
        {proposal.dueDate && <div><dt>Prazo</dt><dd>{proposal.dueDate}</dd></div>}
      </dl>
      <p className="mt-2 text-xs text-muted-foreground">{proposal.summary}</p>
      {success ? <div className="mt-3 space-y-2" role="status"><p className="flex items-center gap-2 text-xs text-emerald-300"><Check className="h-4 w-4" />{demo ? 'Estado atualizado apenas neste exemplo.' : 'Alteração salva no quadro.'}</p>
        {demo && onOpenTask ? <button type="button" onClick={onOpenTask} className="lua-text-button inline-flex items-center gap-1">Abrir tarefa <ArrowUpRight className="h-3.5 w-3.5" /></button>
          : !demo && base && resultTaskId && <Link href={`${base}/quadro?tarefa=${encodeURIComponent(resultTaskId)}`} className="lua-text-button inline-flex min-h-9 items-center gap-1">Abrir tarefa <ArrowUpRight className="h-3.5 w-3.5" /></Link>}
      </div>
        : error ? <div className="mt-3 rounded-lg border border-destructive/40 p-2 text-xs text-destructive-foreground" role="alert"><p>{error}</p><div className="mt-2 flex flex-wrap gap-3"><button type="button" data-testid="button-lua-retry" onClick={onRetry} className="inline-flex min-h-9 items-center gap-1 text-amber"><RotateCcw className="h-3.5 w-3.5" />Tentar novamente</button><button type="button" onClick={onCancel} className="min-h-9 text-muted-foreground">Cancelar proposta</button></div></div>
        : prepared ? <div className="mt-3 flex gap-2">
          <button type="button" data-testid="button-lua-confirm-proposal" onClick={onConfirm} disabled={pending} className="lua-primary-button">{pending ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}{pending ? 'Salvando…' : demo ? 'Confirmar no exemplo' : 'Confirmar alteração'}</button>
          <button type="button" data-testid="button-lua-cancel-proposal" onClick={onCancel} disabled={pending} className="lua-secondary-button">Cancelar</button>
        </div>
        : <button type="button" data-testid="button-lua-review-proposal" onClick={onPrepare} className="lua-primary-button mt-3"><ArrowDownLeft className="h-4 w-4" />Revisar proposta</button>}
      {demo && <p className="mt-2 text-[10px] text-muted-foreground">A confirmação muda somente este exemplo local.</p>}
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
    <textarea id="lua-input" data-testid="input-lua-message" rows={2} maxLength={1200} value={value} onChange={(event) => setValue(event.target.value)} placeholder={placeholder} disabled={disabled} />
    <button type="submit" aria-label="Enviar mensagem" disabled={disabled || !value.trim()} data-testid="button-send-lua"><Send className="h-4 w-4" /></button>
  </form>;
}

function DemoLua({
  taskVisible,
  setTaskVisible,
  localTask,
  setLocalTask,
  onOpenBoards,
}: {
  taskVisible: boolean;
  setTaskVisible: (visible: boolean) => void;
  localTask: DemoTask;
  setLocalTask: (task: DemoTask) => void;
  onOpenBoards: () => void;
}) {
  const [lines, setLines] = useState<ChatLine[]>([]);
  const [input, setInput] = useState('');
  const [proposal, setProposal] = useState<LuaActionProposal | null>(null);
  const [prepared, setPrepared] = useState(false);
  const [done, setDone] = useState(false);
  const [cardOpen, setCardOpen] = useState(false);
  const ask = (raw: string) => {
    const message = raw.trim();
    if (!message) return;
    setLines((old) => [...old, { role: 'user', content: message }]);
    const text = message.toLocaleLowerCase('pt-BR');
    const twoSteps = text.includes('duas etapas') || text.includes('dois passos');
    let reply: string;
    if (twoSteps) reply = 'Para avançar em duas etapas: 1. Escreva três tópicos sobre o problema da cliente. 2. Revise esses tópicos e transforme-os em um primeiro rascunho. Preparei a primeira etapa para você revisar.';
    else if (text.includes('ponto b') || text.includes('destino') || text.includes('agora')) reply = 'No seu Ponto B fictício — ter uma proposta pronta para a primeira cliente — o passo de agora é escrever só o problema que ela quer resolver. Deixe o restante para depois.';
    else if (text.includes('travei') || text.includes('bloque')) reply = 'Vamos diminuir o tamanho do passo: abra o rascunho e escreva três tópicos imperfeitos. Quer transformar isso em uma tarefa com prazo?';
    else if (text.includes('mover')) reply = 'Posso mover “Rascunhar a proposta…” para Em andamento no quadro Jornada de Marina. Revise a proposta abaixo antes de confirmar.';
    else if (text.includes('editar')) reply = 'Preparei uma edição da tarefa fictícia. Confira título, quadro, coluna e prazo antes de aplicar.';
    else if (text.includes('criar') || text.includes('tarefa') || text.includes('prazo')) reply = 'Entendi. Preparei uma tarefa no quadro fictício. Nada muda até você revisar e confirmar.';
    else reply = 'Estou com você. Pela rotina fictícia de Marina, podemos começar pelo Ponto B, destravar um passo ou organizar uma tarefa. O que faria diferença hoje?';
    const hasAction = /criar|tarefa|prazo|mover|editar/.test(text) || twoSteps;
    setLines((old) => [...old, { role: 'assistant', content: `Demonstração · ${reply}` }]);
    if (hasAction) {
      const move = text.includes('mover');
      const edit = text.includes('editar');
      setProposal({
        id: `demo-proposal-${move ? 'move' : edit ? 'edit' : 'create'}-${lines.length}`,
        kind: move ? 'move' : edit ? 'update' : 'create',
        summary: move ? 'Mover o card para a coluna Em andamento.' : edit ? 'Atualizar os detalhes do card sem alterar o histórico.' : 'Criar um próximo passo pequeno e com prazo definido.',
        taskId: move || edit ? fixtureTask.id : null,
        version: move || edit ? 4 : null,
        boardId: 'demo-board-marina',
        boardName: fixtureTask.board,
        sectionId: 'demo-section-week',
        sectionName: move ? 'Em andamento' : fixtureTask.section,
        title: move ? localTask.title : edit ? 'Escrever 3 tópicos para a proposta' : 'Escrever três tópicos sobre a cliente',
        description: twoSteps
          ? 'Etapa 1: escrever três tópicos. Etapa 2: revisar e transformar em um primeiro rascunho.'
          : 'Rascunho breve para avançar em direção ao Ponto B.',
        dueDate: '2025-06-18',
        priority: 'medium',
        status: move ? 'progress' : 'week',
      });
      setPrepared(false);
      setDone(false);
    }
  };
  const submit = (event: FormEvent) => { event.preventDefault(); ask(input); setInput(''); };
  return <>
    <div className="lua-demo-note" data-testid="lua-demo-fixture"><span className="lua-kicker">Conta fictícia · Marina</span><p>Ponto B: preparar uma proposta para a primeira cliente.</p></div>
    <Shortcuts onPrompt={ask} />
    <button type="button" className="lua-text-button self-start" onClick={() => { setTaskVisible((v) => !v); setCardOpen(false); }}>
      {taskVisible ? 'Demonstrar ausência de Determinante' : 'Restaurar Determinante fictícia'}
    </button>
    <ChatTranscript lines={lines} card={taskVisible ? <button type="button" className="lua-task-card" onClick={() => setCardOpen(true)}><span>{localTask.title}</span><small>{localTask.board} · {localTask.section}</small></button> : undefined} onOpenCard={() => setCardOpen(true)} />
    {!taskVisible && <div className="lua-empty-determinant" data-testid="lua-no-determinant"><p>Nenhuma Determinante ativa neste cenário fictício.</p><button type="button" onClick={onOpenBoards} className="lua-text-button mt-2">Abrir Quadros</button></div>}
    {cardOpen && <div className="lua-card-detail" role="dialog" aria-label="Tarefa fictícia">
      <div className="flex items-start justify-between gap-3"><div><span className="lua-kicker">Card de demonstração</span><h3 className="mt-1 text-sm font-semibold">{localTask.title}</h3></div><button type="button" aria-label="Fechar tarefa" onClick={() => setCardOpen(false)} className="lua-icon-button"><X className="h-4 w-4" /></button></div>
      <p className="mt-2 text-xs text-muted-foreground">{localTask.board} · {localTask.section} · prazo {localTask.due}</p>
      <button type="button" className="lua-text-button mt-2" onClick={() => setTaskVisible((v) => !v)}>{taskVisible ? 'Ocultar card do histórico' : 'Mostrar card no histórico'}</button>
    </div>}
    {proposal && <ProposalCard proposal={proposal} demo prepared={prepared} onPrepare={() => setPrepared(true)} onCancel={() => { setProposal(null); setPrepared(false); }} onOpenTask={() => setCardOpen(true)} onConfirm={() => {
      setDone(true);
      setTaskVisible(true);
      setLocalTask((old) => proposal.kind === 'create'
        ? { id: `demo-created-${proposal.id}`, title: proposal.title ?? proposal.summary, board: proposal.boardName, section: proposal.sectionName, due: proposal.dueDate ?? 'Sem prazo', determinant: false }
        : { ...old, title: proposal.title ?? old.title, board: proposal.boardName, section: proposal.sectionName, due: proposal.dueDate ?? old.due });
    }} success={done} />}
    <Composer value={input} setValue={setInput} onSend={submit} />
  </>;
}

function RealLua() {
  const { data: me } = useGetMe();
  const participantId = me?.participantId ?? '';
  const tasksQuery = useListTasks(undefined, { query: { queryKey: getListTasksQueryKey(), enabled: true } });
  const tasks = tasksQuery.data ?? [];
  const determinant = tasks.find((task) => task.isDeterminant && !task.completed && task.status !== 'done' && task.status !== 'not_done');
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
  const send = useSendLuaMessage();
  const create = useCreateTask();
  const update = useUpdateTask();
  const qc = useQueryClient();
  const activeTask = determinant ?? tasks.find((task) => task.id === proposal?.taskId);
  const busy = send.isPending;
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
        visibility: 'team',
        idempotencyKey: proposal.id,
      } }, { onSuccess: () => finishMutation(), onError: () => setLastError('A tarefa não foi criada. Você pode tentar novamente; nenhuma alteração foi confirmada.') });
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
    <Shortcuts onPrompt={sendText} />
    <div className="lua-context-strip">
      {pointB ? <><span className="lua-kicker">Ponto B</span><p>{pointB}</p></> : <p className="text-xs text-muted-foreground" data-testid="lua-no-point-b">Ponto B ainda não foi registrado no seu perfil.</p>}
    </div>
    {!tasksQuery.isLoading && !determinant && <p className="lua-empty-determinant" data-testid="lua-no-determinant">Nenhuma Determinante ativa no seu quadro. Você pode conversar livremente ou pedir ajuda para organizar outra tarefa.</p>}
    {tasksQuery.isError && <p className="lua-error-inline" role="alert">Não foi possível carregar as tarefas para contexto. A conversa continua disponível.</p>}
    <ChatTranscript lines={lines} waiting={busy} card={taskCard} onOpenCard={() => setCardOpen(true)} />
    {cardOpen && activeTask && <RealTaskCard task={activeTask} onClose={() => setCardOpen(false)} />}
    {lastError && !proposal && <div className="lua-error-inline" role="alert"><p>{lastError}</p><button type="button" className="lua-text-button mt-2" onClick={() => sendText(lastUser)}><RotateCcw className="mr-1 inline h-3.5 w-3.5" />Tentar novamente</button></div>}
    {proposal && <ProposalCard proposal={proposal} prepared={prepared} onPrepare={() => setPrepared(true)} onCancel={() => { setProposal(null); setPrepared(false); setLastError(null); }} onConfirm={apply} pending={mutationPending} success={success} error={lastError ?? undefined} onRetry={apply} />}
    <Composer value={input} setValue={setInput} onSend={submit} disabled={busy} />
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
