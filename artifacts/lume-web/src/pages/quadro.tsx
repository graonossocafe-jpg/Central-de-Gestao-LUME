import { Fragment, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { motion, Reorder, useDragControls, useReducedMotion, type DragControls } from 'framer-motion';
import { Archive, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, CalendarDays, Check, ChevronRight, Flame, GripVertical, Loader2, MoreHorizontal, Pencil, Plus, Search, Settings2, Sparkles, Tag, Users, X } from 'lucide-react';
import {
  getListBoardRoomsQueryKey, getListTasksQueryKey, useAcceptBoardInvitation, useCreateBoard, useCreateBoardRoom, useCreateBoardSection, useCreateTask, useListBoardRooms, useListTasks,
  useUpdateBoard, useUpdateBoardRoom, useUpdateBoardSection, useUpdateTask, useGetMe,
  useReorderBoardSectionTasks,
  type Board, type BoardRoom, type BoardSection, type BoardSectionInputStatus, type TaskInputStatus,
  type BoardRoomInputVisibility, type Task, type TaskUpdateStatus,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { EmptyState, ErrorState, ListSkeleton, PageHeader, Pill } from '@/components/lume-ui';
import { TaskDialog } from '@/components/dialogs';
import { TaskDetailsDialog } from '@/components/task-details-dialog';
import { TaskChecklists } from '@/components/task-details/checklist';
import { TaskDetailsPanel } from '@/components/task-details/details-panel';
import { TaskQuickActions, type TaskQuickAction } from '@/components/task-details/quick-actions';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { BoardCollaborationDialog } from '@/components/board-collaboration-dialog';
import { useMode, TASK_STATUS, TASK_ORDER, fDate, isOverdue, useMutationFeedback } from '@/lib/lume';
import { cn } from '@/lib/utils';

function useTaskActions() {
  const fb = useMutationFeedback();
  const update = useUpdateTask();
  return {
    move: (t: Task, status: TaskUpdateStatus) => status !== t.status && update.mutate({ id: t.id, data: { version: t.version, status } }, { onSuccess: () => fb.done(`Movida para ${TASK_STATUS[status]}`), onError: fb.fail }),
    archive: (t: Task) => update.mutate({ id: t.id, data: { version: t.version, archived: true } }, { onSuccess: () => fb.done('Tarefa arquivada', 'Ela sai do quadro, mas o histórico permanece.'), onError: fb.fail }),
  };
}

function ReorderableSession({ id, reducedMotion, taskBeingDragged, onDragStart, onDragEnd, children }: {
  id: string;
  reducedMotion: boolean;
  taskBeingDragged: boolean;
  onDragStart: () => void;
  onDragEnd: () => void;
  children: (controls: DragControls) => ReactNode;
}) {
  const controls = useDragControls();
  return (
    <Reorder.Item
      value={id}
      drag="x"
      dragListener={false}
      dragControls={controls}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      layout
      transition={reducedMotion ? { duration: 0 } : { type: 'spring', stiffness: 360, damping: 32 }}
      whileDrag={reducedMotion ? undefined : { scale: 1.015, zIndex: 20, boxShadow: '0 18px 42px hsl(24 35% 3% / .42)' }}
      className={cn('relative h-full w-[82vw] max-w-[400px] shrink-0 sm:w-[min(70vw,440px)] xl:w-[clamp(300px,22vw,520px)] 2xl:w-[clamp(340px,19vw,620px)]', taskBeingDragged && 'z-30')}
    >
      {children(controls)}
    </Reorder.Item>
  );
}

type TaskDropTarget = { sectionId: string; beforeTaskId: string | null };

function taskIdsWithCardBefore(taskIds: string[], taskId: string, beforeTaskId: string | null) {
  const remaining = taskIds.filter((id) => id !== taskId);
  const requestedIndex = beforeTaskId ? remaining.indexOf(beforeTaskId) : -1;
  remaining.splice(requestedIndex < 0 ? remaining.length : requestedIndex, 0, taskId);
  return remaining;
}

function taskDropTargetAtPointer(event: MouseEvent | TouchEvent | PointerEvent, taskId: string): TaskDropTarget | null {
  const pointer = event as PointerEvent;
  const touch = (event as TouchEvent).touches?.[0] ?? (event as TouchEvent).changedTouches?.[0];
  const x = typeof pointer.clientX === 'number' ? pointer.clientX : touch?.clientX;
  const y = typeof pointer.clientY === 'number' ? pointer.clientY : touch?.clientY;
  if (x === undefined || y === undefined) return null;

  const draggedCardSelector = `[data-task-card-id="${taskId}"]`;
  const target = document.elementsFromPoint(x, y).find((element) => !element.closest(draggedCardSelector));
  const section = target?.closest<HTMLElement>('[data-session-drop-id]');
  if (!section?.dataset.sessionDropId) return null;
  const cards = Array.from(section.querySelectorAll<HTMLElement>('[data-task-card-id]'))
    .filter((card) => card.dataset.taskCardId !== taskId);
  const beforeTaskId = cards.find((card) => {
    const rect = card.getBoundingClientRect();
    return y < rect.top + rect.height / 2;
  })?.dataset.taskCardId ?? null;
  return { sectionId: section.dataset.sessionDropId, beforeTaskId };
}

function DraggableTaskCard({ task, reducedMotion, isDropTarget, onDragStart, onDragTarget, onDragEnd, children }: {
  task: Task;
  reducedMotion: boolean;
  isDropTarget: boolean;
  onDragStart: (task: Task) => void;
  onDragTarget: (task: Task, target: TaskDropTarget | null) => void;
  onDragEnd: (task: Task, target: TaskDropTarget | null) => void;
  children: ReactNode;
}) {
  const [isDragging, setIsDragging] = useState(false);
  useEffect(() => () => {
    document.documentElement.classList.remove('task-card-dragging');
  }, []);

  return (
    <motion.div
      layout
      transition={reducedMotion
        ? { layout: { duration: 0 } }
        : { layout: { type: 'spring', stiffness: 420, damping: 30 } }}
      data-task-card
      data-task-card-id={task.id}
      data-testid={`card-task-${task.id}`}
      className="relative"
    >
      <article
        draggable
        onDragStart={(event) => {
          if ((event.target as HTMLElement).closest('button,a,input,textarea,select,[role="checkbox"]')) {
            event.preventDefault();
            return;
          }
          const card = event.currentTarget;
          const rect = card.getBoundingClientRect();
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', task.id);
          event.dataTransfer.setDragImage(card, event.clientX - rect.left, event.clientY - rect.top);
          setIsDragging(true);
          document.documentElement.classList.add('task-card-dragging');
          onDragStart(task);
        }}
        onDrag={(event) => onDragTarget(task, taskDropTargetAtPointer(event.nativeEvent, task.id))}
        onDragEnd={(event) => {
          setIsDragging(false);
          document.documentElement.classList.remove('task-card-dragging');
          onDragEnd(task, taskDropTargetAtPointer(event.nativeEvent, task.id));
        }}
        className={cn('task-card lift group relative cursor-grab select-none touch-none rounded-xl border border-border bg-card p-2.5 active:cursor-grabbing', isDragging && 'opacity-35', isDropTarget && 'ring-2 ring-[hsl(var(--amber)/.8)]')}
      >
        {children}
      </article>
    </motion.div>
  );
}

function TaskMenu({ task, onEdit, onArchive }: { task: Task; onEdit: () => void; onArchive: () => void }) {
  const { move } = useTaskActions();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><button data-testid={`button-task-menu-${task.id}`} className="rounded-md p-1 text-muted-foreground hover:bg-secondary hover:text-foreground" aria-label="Ações"><MoreHorizontal className="h-4 w-4" /></button></DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuItem onClick={onEdit}><Pencil className="mr-2 h-3.5 w-3.5" />Editar</DropdownMenuItem>
        <DropdownMenuSeparator /><DropdownMenuLabel className="eyebrow">Mover para</DropdownMenuLabel>
        {TASK_ORDER.filter((s) => s !== task.status).map((s) => <DropdownMenuItem key={s} data-testid={`menu-move-${s}-${task.id}`} onClick={() => move(task, s)}>{TASK_STATUS[s]}</DropdownMenuItem>)}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={onArchive} data-testid={`menu-archive-${task.id}`}><Archive className="mr-2 h-3.5 w-3.5" />Arquivar</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function TaskBody({ task, completion }: { task: Task; completion?: ReactNode }) {
  const overdue = isOverdue(task.dueDate, task.status);
  const assignees = task.assignees.flatMap((person) => {
    const nickname = person.nickname?.trim();
    return nickname ? [{ id: person.id, nickname }] : [];
  });
  return (
    <>
      {task.labels.length > 0 && <div className="mb-1.5 flex flex-wrap gap-1.5" aria-label={`Etiquetas da tarefa: ${task.labels.map((label) => label.name).join(', ')}`}>
        {task.labels.map((label) => <span key={label.id} role="img" aria-label={label.name} title={label.name} className="h-1.5 w-8 rounded-full shadow-sm" style={{ backgroundColor: label.color }} />)}
      </div>}
      <div className="task-title-row flex items-start gap-0 text-[13px] font-semibold leading-snug">{completion}<span className="min-w-0 break-words">{task.title}</span></div>
      {task.dueDate && <div className="mt-2">
        <span className={cn('inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium leading-tight', overdue ? 'border-[hsl(var(--ember)/.5)] bg-[hsl(var(--ember)/.11)] text-[hsl(24_95%_72%)]' : 'border-[hsl(var(--amber)/.35)] bg-[hsl(var(--amber)/.10)] text-amber')}>
          <CalendarDays className="h-3.5 w-3.5 shrink-0" />
          <span>{overdue ? 'Vencido' : 'Prazo'} · {fDate(task.dueDate, 'd MMM')}{task.dueTime ? ` · ${task.dueTime}` : ''}</span>
        </span>
      </div>}
      {assignees.length > 0 && <div className="mt-2 flex flex-wrap justify-end gap-1" aria-label="Membros responsáveis">
        {assignees.map((person) => <span key={person.id} title={person.nickname} aria-label={`Vulgo ${person.nickname}`} className="inline-flex max-w-full items-center rounded-full border border-[hsl(var(--amber)/.35)] bg-[hsl(var(--amber)/.10)] px-2 py-0.5 text-[10px] font-semibold text-foreground/90"><span className="truncate">{person.nickname}</span></span>)}
      </div>}
    </>
  );
}

function QuickTaskComposer({ boardId, section, onClose, isDropTarget = false }: {
  boardId: string;
  section: BoardSection;
  onClose: () => void;
  isDropTarget?: boolean;
}) {
  const [title, setTitle] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const createTask = useCreateTask();
  const queryClient = useQueryClient();
  const feedback = useMutationFeedback();
  const currentTitle = useRef(title);
  const pending = useRef(createTask.isPending);
  const closeRef = useRef(onClose);
  const saveRef = useRef<(value: string, keepOpen: boolean) => void>(() => undefined);
  currentTitle.current = title;
  pending.current = createTask.isPending;
  closeRef.current = onClose;

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const saveTitle = async (cleanTitle: string, keepOpen: boolean) => {
    if (!cleanTitle || pending.current) return;
    pending.current = true;
    try {
      await createTask.mutateAsync({ data: {
        title: cleanTitle,
        description: '',
        status: section.status as TaskInputStatus,
        priority: 'medium',
        dueDate: null,
        dueTime: null,
        plannedDate: null,
        plannedTime: null,
        visibility: 'team',
        participantId: null,
        assigneeIds: [],
        labelIds: [],
        boardId,
        sectionId: section.id,
      } });
      void queryClient.invalidateQueries({ queryKey: getListTasksQueryKey() });
      if (keepOpen) {
        setTitle('');
        setConfirmation('Cartão criado. Digite o próximo título ou clique no cartão para adicionar detalhes.');
        requestAnimationFrame(() => inputRef.current?.focus());
      }
    } catch (error) {
      feedback.fail(error);
      if (keepOpen) requestAnimationFrame(() => inputRef.current?.focus());
    } finally {
      pending.current = false;
    }
  };
  saveRef.current = (value, keepOpen) => { void saveTitle(value, keepOpen); };

  useEffect(() => {
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (formRef.current?.contains(event.target as Node)) return;
      const cleanTitle = currentTitle.current.trim();
      if (cleanTitle && !pending.current) saveRef.current(cleanTitle, false);
      closeRef.current();
    };
    document.addEventListener('pointerdown', closeOnOutsideClick, true);
    return () => document.removeEventListener('pointerdown', closeOnOutsideClick, true);
  }, []);

  return (
    <form
      ref={formRef}
      aria-label={`Adicionar compromisso à sessão ${section.name}`}
      data-testid={`quick-add-task-form-${section.id}`}
      onSubmit={(event) => { event.preventDefault(); void saveTitle(title.trim(), true); }}
      className={cn('shrink-0 space-y-2 rounded-xl border border-[hsl(var(--amber)/.4)] bg-card p-2.5 shadow-[0_8px_24px_hsl(24_35%_3%/.18)]', isDropTarget && 'ring-2 ring-[hsl(var(--amber)/.8)]')}
    >
      <Input
        ref={inputRef}
        autoFocus
        data-testid={`input-quick-task-title-${section.id}`}
        aria-label="Título do novo cartão"
        placeholder="Insira um título ou cole um link"
        value={title}
        onChange={(event) => { setTitle(event.target.value); setConfirmation(''); }}
        onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); onClose(); } }}
        disabled={createTask.isPending}
        maxLength={250}
        className="min-h-16 rounded-lg bg-background/60"
      />
      <div className="flex items-center gap-2">
        <Button type="submit" size="sm" data-testid={`button-quick-add-task-${section.id}`} disabled={!title.trim() || createTask.isPending}>
          {createTask.isPending ? 'Adicionando…' : 'Adicionar cartão'}
        </Button>
        <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label="Cancelar criação rápida" title="Cancelar" onClick={onClose}>
          <X className="h-4 w-4" />
        </Button>
      </div>
      <p role="status" aria-live="polite" className="text-[11px] text-muted-foreground">
        {createTask.isPending ? 'Salvando cartão…' : confirmation || 'Enter cria outro; clique fora salva e fecha.'}
      </p>
    </form>
  );
}

export function TaskRow({ task }: { task: Task }) {
  const [edit, setEdit] = useState(false);
  const [arch, setArch] = useState(false);
  const { archive } = useTaskActions();
  return (
    <div className="panel flex items-start gap-3 p-3.5" data-testid={`row-task-${task.id}`}>
      <div className="min-w-0 flex-1"><Pill className="mb-1.5">{TASK_STATUS[task.status]}</Pill><TaskBody task={task} /></div>
      <TaskMenu task={task} onEdit={() => setEdit(true)} onArchive={() => setArch(true)} />
      <TaskDialog open={edit} onOpenChange={setEdit} task={task} />
      <ArchiveConfirm open={arch} onOpenChange={setArch} onConfirm={() => archive(task)} />
    </div>
  );
}

function ArchiveConfirm({ open, onOpenChange, onConfirm }: { open: boolean; onOpenChange: (o: boolean) => void; onConfirm: () => void }) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="border-border bg-popover">
        <AlertDialogHeader><AlertDialogTitle className="font-display text-xl font-normal">Arquivar esta tarefa?</AlertDialogTitle>
          <AlertDialogDescription>Ela sai do quadro. Nada é apagado: o registro continua no histórico.</AlertDialogDescription></AlertDialogHeader>
        <AlertDialogFooter><AlertDialogCancel>Manter</AlertDialogCancel><AlertDialogAction data-testid="button-confirm-archive" onClick={onConfirm}>Arquivar</AlertDialogAction></AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

type StructureEditor =
  | { kind: 'room'; room?: BoardRoom }
  | { kind: 'board'; roomId: string; board?: Board }
  | { kind: 'section'; boardId: string; section?: BoardSection }
  | null;

function StructureDialog({ editor, rooms, canCreateTeamRoom, onClose }: { editor: StructureEditor; rooms: BoardRoom[]; canCreateTeamRoom: boolean; onClose: () => void }) {
  const fb = useMutationFeedback();
  const createRoom = useCreateBoardRoom();
  const updateRoom = useUpdateBoardRoom();
  const createBoard = useCreateBoard();
  const updateBoard = useUpdateBoard();
  const createSection = useCreateBoardSection();
  const updateSection = useUpdateBoardSection();
  const [name, setName] = useState('');
  const [visibility, setVisibility] = useState<BoardRoomInputVisibility>('private');
  const [fireColor, setFireColor] = useState('#E8641E');
  const [sectionColor, setSectionColor] = useState('#E8641E');
  const [roomId, setRoomId] = useState('');
  const [status, setStatus] = useState<BoardSectionInputStatus>('later');

  useEffect(() => {
    if (!editor) return;
    if (editor.kind === 'room') {
      setName(editor.room?.name ?? '');
      setVisibility(editor.room?.visibility ?? 'private');
    } else if (editor.kind === 'board') {
      setName(editor.board?.name ?? '');
      setFireColor(editor.board?.fireColor ?? '#E8641E');
      setRoomId(editor.board?.roomId ?? editor.roomId);
    } else {
      setName(editor.section?.name ?? '');
      setSectionColor(editor.section?.color ?? '#E8641E');
      setStatus(editor.section?.status ?? 'later');
    }
  }, [editor]);

  if (!editor) return null;
  const pending = createRoom.isPending || updateRoom.isPending || createBoard.isPending || updateBoard.isPending || createSection.isPending || updateSection.isPending;
  const title = editor.kind === 'room'
    ? editor.room ? 'Personalizar sala' : 'Nova sala'
    : editor.kind === 'board'
      ? editor.board ? 'Personalizar quadro' : 'Novo quadro'
      : editor.section ? 'Personalizar sessão' : 'Nova sessão';
  const completed = () => { fb.done('Alterações salvas'); onClose(); };

  const submit = () => {
    if (!name.trim()) return;
    if (editor.kind === 'room') {
      if (editor.room) updateRoom.mutate({ id: editor.room.id, data: { version: editor.room.version, name: name.trim(), ...(!editor.room.isDefault ? { visibility } : {}) } }, { onSuccess: completed, onError: fb.fail });
      else createRoom.mutate({ data: { name: name.trim(), visibility } }, { onSuccess: completed, onError: fb.fail });
    } else if (editor.kind === 'board') {
      if (editor.board) updateBoard.mutate({ id: editor.board.id, data: { version: editor.board.version, name: name.trim(), fireColor, roomId } }, { onSuccess: completed, onError: fb.fail });
      else createBoard.mutate({ roomId: editor.roomId, data: { name: name.trim(), fireColor } }, { onSuccess: completed, onError: fb.fail });
    } else if (editor.section) {
      updateSection.mutate({ id: editor.section.id, data: { version: editor.section.version, name: name.trim(), color: sectionColor } }, { onSuccess: completed, onError: fb.fail });
    } else {
      createSection.mutate({ boardId: editor.boardId, data: { name: name.trim(), status, color: sectionColor } }, { onSuccess: completed, onError: fb.fail });
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto border-border bg-popover sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-display text-2xl font-normal">{title}</DialogTitle>
          <DialogDescription>
            {editor.kind === 'section' && !editor.section
              ? 'Digite o nome e pressione Enter para criar. A sessão começa em Depois; a etapa pode ser ajustada nas opções.'
              : 'Os limites são aplicados pela central: 4 salas, 10 quadros por sala e 10 sessões por quadro.'}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <label className="block space-y-1.5 text-sm"><span>Nome</span><Input data-testid="input-structure-name" value={name} onChange={(event) => setName(event.target.value)} onKeyDown={(event) => {
            if (event.key === 'Enter' && editor.kind === 'section' && !editor.section) {
              event.preventDefault();
              submit();
            }
          }} maxLength={80} autoFocus /></label>
          {editor.kind === 'section' && <label className="flex items-center gap-3 rounded-xl border border-border bg-background/50 p-3 text-sm">
            <span className="h-9 w-9 shrink-0 rounded-lg border border-white/10" style={{ background: `linear-gradient(135deg, ${sectionColor}, ${sectionColor}88)` }} aria-hidden="true" />
            <span className="min-w-0 flex-1"><span className="block">Cor da sessão</span><span className="text-xs text-muted-foreground">Use uma cor para identificar esta etapa no quadro.</span></span>
            <Input aria-label="Cor da sessão" data-testid="input-section-color" type="color" value={sectionColor} onChange={(event) => setSectionColor(event.target.value.toUpperCase())} className="h-9 w-12 cursor-pointer p-1" />
          </label>}
          {editor.kind === 'room' && !editor.room?.isDefault && (
            <label className="block space-y-1.5 text-sm"><span>Visibilidade da sala</span>
              <select data-testid="select-room-visibility" className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm" value={visibility} onChange={(event) => setVisibility(event.target.value as BoardRoomInputVisibility)}>
                <option value="private">Privada — só você</option>
                {canCreateTeamRoom && <option value="team">Equipe — gestão e operação</option>}
              </select>
            </label>
          )}
          {editor.kind === 'board' && (
            <>
              <label className="block space-y-1.5 text-sm"><span>Sala</span>
                <select data-testid="select-board-room" className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm" value={roomId} onChange={(event) => setRoomId(event.target.value)}>
                  {rooms.map((room) => <option key={room.id} value={room.id}>{room.name}</option>)}
                </select>
              </label>
              <label className="flex items-center gap-3 rounded-xl border border-border bg-background/50 p-3 text-sm"><span className="grid h-9 w-9 place-items-center rounded-lg" style={{ backgroundColor: `${fireColor}22`, color: fireColor }}><Flame className="h-5 w-5" /></span><span className="min-w-0 flex-1"><span className="block">Cor do fogo</span><span className="text-xs text-muted-foreground">A cor identifica o quadro sem reduzir a leitura.</span></span><Input aria-label="Cor do fogo" data-testid="input-board-fire-color" type="color" value={fireColor} onChange={(event) => setFireColor(event.target.value.toUpperCase())} className="h-9 w-12 cursor-pointer p-1" /></label>
            </>
          )}
          {editor.kind === 'section' && !editor.section && (
            <details className="rounded-xl border border-border bg-background/50 px-3 py-2.5">
              <summary data-testid="toggle-session-options" className="cursor-pointer text-sm text-muted-foreground">Opções da sessão · etapa do Pulse</summary>
              <label className="mt-3 block space-y-1.5 text-sm"><span>Etapa padrão das tarefas</span>
                <select data-testid="select-section-status" className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm" value={status} onChange={(event) => setStatus(event.target.value as BoardSectionInputStatus)}>
                  {TASK_ORDER.map((key) => <option key={key} value={key}>{TASK_STATUS[key]}</option>)}
                </select>
              </label>
            </details>
          )}
        </div>
        <DialogFooter className="gap-2">
          <Button variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button data-testid="button-save-structure" disabled={pending || !name.trim() || (editor.kind === 'board' && !roomId)} onClick={submit}>
            {pending ? 'Salvando…' : editor.kind === 'section' && !editor.section ? 'Criar sessão' : 'Salvar'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TaskCardEditMenu({ task, boardId, sections, positionIndex, taskCount, isReordering, onArchive, onMove, onMovePosition, onOpen }: {
  task: Task;
  boardId: string;
  sections: BoardSection[];
  positionIndex: number;
  taskCount: number;
  isReordering: boolean;
  onArchive: () => void;
  onMove: (task: Task, section: BoardSection) => void;
  onMovePosition: (task: Task, delta: number) => void;
  onOpen: (task: Task, action?: TaskQuickAction | 'checklist' | null) => void;
}) {
  type EditView = 'menu' | 'move' | 'reorder' | TaskQuickAction | 'checklist' | null;
  const [view, setView] = useState<EditView>(null);
  const menuItemClass = 'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50';
  const choose = (action: () => void) => {
    setView(null);
    action();
  };
  const quickActionTitle: Record<TaskQuickAction | 'checklist', string> = {
    labels: 'Editar etiquetas',
    members: 'Alterar membros',
    dates: 'Editar datas',
    checklist: 'Criar checklist',
  };
  return (
    <Popover open={view !== null} onOpenChange={(open) => setView((current) => open ? current ?? 'menu' : null)}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid={`button-edit-menu-task-${task.id}`}
          className="task-card-edit-trigger grid h-7 w-7 shrink-0 place-items-center rounded-md text-muted-foreground transition hover:bg-secondary hover:text-amber"
          aria-label={`Editar cartão: ${task.title}`}
          title="Editar cartão"
        ><Pencil className="h-3.5 w-3.5" /></button>
      </PopoverTrigger>
      {view && <PopoverContent
        data-testid={`popover-task-menu-${task.id}`}
        side="left"
        align="start"
        collisionPadding={12}
        onClick={(event) => event.stopPropagation()}
        className={cn(
          'max-h-[min(82dvh,40rem)] overflow-y-auto',
          view === 'menu' || view === 'move' || view === 'reorder'
            ? 'w-56 p-2'
            : view === 'dates'
              ? 'w-[min(38rem,calc(100vw-2rem))] p-4'
              : view === 'checklist'
                ? 'w-[min(34rem,calc(100vw-2rem))] p-4'
                : 'w-[min(24rem,calc(100vw-2rem))] p-4',
        )}
      >
        {view === 'menu' && <>
          <div className="eyebrow px-2 py-1.5">Editar cartão</div>
          <button type="button" data-testid={`menu-open-task-${task.id}`} className={menuItemClass} onClick={() => choose(() => onOpen(task))}>
            <ArrowRight className="h-3.5 w-3.5" />Abrir cartão
          </button>
          <div className="my-1 h-px bg-border" />
          <button type="button" data-testid={`menu-edit-labels-${task.id}`} className={menuItemClass} onClick={() => setView('labels')}>
            <Tag className="h-3.5 w-3.5" />Editar etiquetas
          </button>
          <button type="button" data-testid={`menu-edit-members-${task.id}`} className={menuItemClass} onClick={() => setView('members')}>
            <Users className="h-3.5 w-3.5" />Alterar membros
          </button>
          <button type="button" data-testid={`menu-edit-dates-${task.id}`} className={menuItemClass} onClick={() => setView('dates')}>
            <CalendarDays className="h-3.5 w-3.5" />Editar datas
          </button>
          <button type="button" data-testid={`menu-reorder-task-${task.id}`} className={menuItemClass} onClick={() => setView('reorder')}>
            <GripVertical className="h-3.5 w-3.5" />Ordenar nesta sessão<ChevronRight className="ml-auto h-3.5 w-3.5" />
          </button>
          <button type="button" data-testid={`menu-add-checklist-${task.id}`} className={menuItemClass} onClick={() => setView('checklist')}>
            <Check className="h-3.5 w-3.5" />Criar checklist
          </button>
          <button type="button" data-testid={`menu-move-task-${task.id}`} className={menuItemClass} onClick={() => setView('move')}>
            <ArrowRight className="h-3.5 w-3.5" />Mover<ChevronRight className="ml-auto h-3.5 w-3.5" />
          </button>
          <div className="my-1 h-px bg-border" />
          <button type="button" data-testid={`menu-archive-task-${task.id}`} className={cn(menuItemClass, 'text-amber')} onClick={() => choose(onArchive)}>
            <Archive className="h-3.5 w-3.5" />Arquivar
          </button>
        </>}
        {view === 'reorder' && <>
          <button type="button" className={cn(menuItemClass, 'mb-1 text-muted-foreground')} onClick={() => setView('menu')}>
            <ArrowLeft className="h-3.5 w-3.5" />Voltar ao cartão
          </button>
          <div className="eyebrow px-2 py-1.5">Ordenar nesta sessão</div>
          <button type="button" data-testid={`menu-move-up-${task.id}`} disabled={isReordering || positionIndex === 0} className={menuItemClass} onClick={() => choose(() => onMovePosition(task, -1))}>
            {isReordering ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArrowUp className="h-3.5 w-3.5" />}Subir uma posição
          </button>
          <button type="button" data-testid={`menu-move-down-${task.id}`} disabled={isReordering || positionIndex >= taskCount - 1} className={menuItemClass} onClick={() => choose(() => onMovePosition(task, 1))}>
            <ArrowDown className="h-3.5 w-3.5" />Descer uma posição
          </button>
        </>}
        {view === 'move' && <>
          <button type="button" className={cn(menuItemClass, 'mb-1 text-muted-foreground')} onClick={() => setView('menu')}>
            <ArrowLeft className="h-3.5 w-3.5" />Voltar ao cartão
          </button>
          <div className="eyebrow px-2 py-1.5">Mover para sessão</div>
          {sections.filter((section) => section.id !== task.sectionId).length === 0
            ? <p className="px-2 py-2 text-sm text-muted-foreground">Não há outra sessão neste quadro.</p>
            : sections.filter((section) => section.id !== task.sectionId).map((section) => (
              <button type="button" key={section.id} data-testid={`menu-move-task-to-${section.id}-${task.id}`} className={menuItemClass} onClick={() => choose(() => onMove(task, section))}>{section.name}</button>
            ))}
        </>}
        {view && view !== 'menu' && view !== 'move' && view !== 'reorder' && <>
          <div className="mb-3 flex items-center gap-2 border-b border-border pb-2">
            <button type="button" className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground" aria-label="Voltar ao menu do cartão" onClick={() => setView('menu')}>
              <ArrowLeft className="h-4 w-4" />
            </button>
            <h3 className="text-sm font-semibold">{quickActionTitle[view]}</h3>
          </div>
          {view === 'checklist'
            ? <TaskDetailsPanel taskId={task.id}>{(details) => <TaskChecklists taskId={task.id} items={details.checklistItems} startAddingRoot />}</TaskDetailsPanel>
            : <TaskQuickActions action={view} task={task} boardId={boardId} />}
        </>}
      </PopoverContent>}
    </Popover>
  );
}

export default function Quadro() {
  const { base } = useMode();
  const prefersReducedMotion = useReducedMotion();
  const feedback = useMutationFeedback();
  const queryClient = useQueryClient();
  const acceptInvitation = useAcceptBoardInvitation();
  const handledInvite = useRef<string | null>(null);
  const { data: me } = useGetMe();
  const { data: workspace, isLoading: roomsLoading, isError: roomsError, refetch } = useListBoardRooms();
  const rooms = workspace?.rooms ?? [];
  const { data: allTasks, isLoading: tasksLoading } = useListTasks();
  const tasks = allTasks ?? [];
  const [search, setSearch] = useState('');
  const [active, setActive] = useState<{ roomId: string; boardId: string } | null>(null);
  const [editor, setEditor] = useState<StructureEditor>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [detailQuickAction, setDetailQuickAction] = useState<TaskQuickAction | 'checklist' | null>(null);
  const dragEndedAt = useRef(0);
  const boardCanvasRef = useRef<HTMLDivElement>(null);
  const boardPan = useRef<{ pointerId: number; startX: number; startScrollLeft: number } | null>(null);
  const [isBoardPanning, setIsBoardPanning] = useState(false);
  const [creating, setCreating] = useState<{ boardId?: string; section?: BoardSection } | null>(null);
  const [quickAddSectionId, setQuickAddSectionId] = useState<string | null>(null);
  const [archiving, setArchiving] = useState<Task | null>(null);
  const [collaborating, setCollaborating] = useState<{ kind: 'room' | 'board'; id: string; name: string } | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [taskInsertionTarget, setTaskInsertionTarget] = useState<TaskDropTarget | null>(null);
  const taskDropTargetRef = useRef<TaskDropTarget | null>(null);
  const [draggedTaskSectionId, setDraggedTaskSectionId] = useState<string | null>(null);
  const draggedTaskOrderRef = useRef<{ sectionId: string; taskIds: string[] } | null>(null);
  useEffect(() => {
    const canvas = boardCanvasRef.current;
    if (!canvas) return;

    const handleTrackpadScroll = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) return;
      if (canvas.scrollWidth <= canvas.clientWidth) return;

      const target = event.target instanceof HTMLElement ? event.target : null;
      const taskList = target?.closest<HTMLElement>('[data-session-task-list]');
      const verticalGestureDominates = Math.abs(event.deltaY) >= Math.abs(event.deltaX);
      const canScrollTaskList = verticalGestureDominates && taskList && taskList.scrollHeight > taskList.clientHeight &&
        (event.deltaY < 0
          ? taskList.scrollTop > 0
          : taskList.scrollTop + taskList.clientHeight < taskList.scrollHeight - 1);
      if (canScrollTaskList) return;

      const horizontalDelta = verticalGestureDominates ? event.deltaY : event.deltaX;
      if (!horizontalDelta) return;
      event.preventDefault();
      canvas.scrollLeft += horizontalDelta;
    };

    canvas.addEventListener('wheel', handleTrackpadScroll, { passive: false });
    return () => canvas.removeEventListener('wheel', handleTrackpadScroll);
  }, [active?.boardId]);
  useEffect(() => {
    const handleInboxDragTarget = (event: Event) => {
      const detail = (event as CustomEvent<{ itemId: string; sectionId: string | null }>).detail;
      setDragId(`inbox:${detail.itemId}`);
      setOver(detail.sectionId);
      setTaskInsertionTarget(null);
      taskDropTargetRef.current = null;
      setDraggedTaskSectionId(null);
    };
    const clearInboxDrag = () => {
      setDragId(null);
      setOver(null);
      setTaskInsertionTarget(null);
      taskDropTargetRef.current = null;
      setDraggedTaskSectionId(null);
    };
    window.addEventListener('lume:inbox-drag-target', handleInboxDragTarget);
    window.addEventListener('lume:inbox-drag-end', clearInboxDrag);
    return () => {
      window.removeEventListener('lume:inbox-drag-target', handleInboxDragTarget);
      window.removeEventListener('lume:inbox-drag-end', clearInboxDrag);
    };
  }, []);
  const [sessionOrderIds, setSessionOrderIds] = useState<string[]>([]);
  const sessionOrderRef = useRef<string[]>([]);
  const sessionDragEndedAtRef = useRef(0);
  const updateTask = useUpdateTask();
  const reorderSectionTasks = useReorderBoardSectionTasks();
  const updateRoom = useUpdateBoardRoom();
  const updateBoard = useUpdateBoard();
  const updateSection = useUpdateBoardSection();
  const isManager = me?.role === 'admin' || me?.role === 'operational';
  const activeRoom = active ? rooms.find((room) => room.id === active.roomId) : undefined;
  const activeBoard = activeRoom?.boards.find((board) => board.id === active?.boardId);
  const sectionsSignature = activeBoard?.sections.map((section) => `${section.id}:${section.position}:${section.version}`).join('|') ?? '';
  const orderedSections = activeBoard && sessionOrderIds.length === activeBoard.sections.length &&
    sessionOrderIds.every((id) => activeBoard.sections.some((section) => section.id === id))
    ? sessionOrderIds.flatMap((id) => {
      const section = activeBoard.sections.find((item) => item.id === id);
      return section ? [section] : [];
    })
    : activeBoard?.sections ?? [];
  const roomSearch = search.trim().toLocaleLowerCase('pt-BR');
  const matchesTaskSearch = (task: Task) => !roomSearch ||
    `${task.title} ${task.description} ${task.participantName ?? ''}`.toLocaleLowerCase('pt-BR').includes(roomSearch);
  const filteredRooms = useMemo(() => rooms.map((room) => ({
    ...room,
    boards: room.boards.filter((board) => !roomSearch || `${room.name} ${board.name}`.toLocaleLowerCase('pt-BR').includes(roomSearch)),
  })).filter((room) => !roomSearch || room.name.toLocaleLowerCase('pt-BR').includes(roomSearch) || room.boards.length), [rooms, roomSearch]);
  const boardTasks = activeBoard ? tasks.filter((task) => task.boardId === activeBoard.id && matchesTaskSearch(task)) : [];
  const detailTask = tasks.find((task) => task.id === detailId) ?? null;
  const { archive } = useTaskActions();
  const openTaskDetails = (task: Task, action: TaskQuickAction | 'checklist' | null = null) => {
    setDetailQuickAction(action);
    setDetailId(task.id);
  };
  const canCreateTeamRoom = isManager;
  useEffect(() => {
    const invitationId = new URLSearchParams(window.location.search).get('convite');
    if (!invitationId || handledInvite.current === invitationId) return;
    handledInvite.current = invitationId;
    acceptInvitation.mutate({ id: invitationId }, {
      onSuccess: async (result) => {
        const url = new URL(window.location.href);
        url.searchParams.delete('convite');
        window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: getListBoardRoomsQueryKey() }),
          queryClient.invalidateQueries({ queryKey: getListTasksQueryKey() }),
        ]);
        feedback.done(`Acesso confirmado: ${result.resourceName}`);
      },
      onError: feedback.fail,
    });
  }, [acceptInvitation, feedback, queryClient]);
  useEffect(() => {
    const openPicker = () => {
      setActive(null);
      setQuickAddSectionId(null);
      setSearch('');
    };
    window.addEventListener('lume:open-board-picker', openPicker);
    return () => window.removeEventListener('lume:open-board-picker', openPicker);
  }, []);
  useEffect(() => {
    if (!activeBoard) return;
    boardPan.current = null;
    if (boardCanvasRef.current) boardCanvasRef.current.scrollLeft = 0;
  }, [activeBoard?.id]);
  useEffect(() => {
    const ids = activeBoard?.sections.map((section) => section.id) ?? [];
    sessionOrderRef.current = ids;
    setSessionOrderIds(ids);
  }, [activeBoard?.id, sectionsSignature]);
  const editorKey = !editor ? 'closed' : editor.kind === 'room'
    ? `room-${editor.room?.id ?? 'new'}`
    : editor.kind === 'board'
      ? `board-${editor.board?.id ?? editor.roomId}`
      : `section-${editor.section?.id ?? editor.boardId}`;

  const moveRoom = (index: number, delta: number) => {
    const to = index + delta;
    const first = rooms[index];
    const second = rooms[to];
    if (!first || !second) return;
    Promise.all([
      updateRoom.mutateAsync({ id: first.id, data: { version: first.version, position: second.position } }),
      updateRoom.mutateAsync({ id: second.id, data: { version: second.version, position: first.position } }),
    ]).then(() => feedback.done('Ordem das salas atualizada')).catch(feedback.fail);
  };
  const moveBoard = (room: BoardRoom, index: number, delta: number) => {
    const to = index + delta;
    const first = room.boards[index];
    const second = room.boards[to];
    if (!first || !second) return;
    Promise.all([
      updateBoard.mutateAsync({ id: first.id, data: { version: first.version, position: second.position } }),
      updateBoard.mutateAsync({ id: second.id, data: { version: second.version, position: first.position } }),
    ]).then(() => feedback.done('Ordem dos quadros atualizada')).catch(feedback.fail);
  };
  const persistSectionOrder = (ids: string[]) => {
    if (!activeBoard) return;
    const sections = ids.flatMap((id) => {
      const section = activeBoard.sections.find((item) => item.id === id);
      return section ? [section] : [];
    });
    if (sections.length !== activeBoard.sections.length ||
      sections.every((section, index) => activeBoard.sections[index]?.id === section.id)) return;
    void Promise.all(sections.map((section, position) =>
      section.position === position ? Promise.resolve() : updateSection.mutateAsync({
        id: section.id,
        data: { version: section.version, position },
      }),
    )).then(async () => {
      await queryClient.invalidateQueries({ queryKey: getListBoardRoomsQueryKey() });
      feedback.done('Ordem das sessões atualizada');
    }).catch(async (error) => {
      await queryClient.invalidateQueries({ queryKey: getListBoardRoomsQueryKey() });
      feedback.fail(error);
    });
  };
  const moveSection = (index: number, delta: number) => {
    const to = index + delta;
    if (!orderedSections[index] || !orderedSections[to]) return;
    const next = [...orderedSections.map((section) => section.id)];
    [next[index], next[to]] = [next[to]!, next[index]!];
    sessionOrderRef.current = next;
    setSessionOrderIds(next);
    persistSectionOrder(next);
  };
  const handleSessionReorder = (ids: string[]) => {
    sessionOrderRef.current = ids;
    setSessionOrderIds(ids);
  };
  const moveTaskToSection = (task: Task, section: BoardSection, beforeTaskId: string | null = null) => {
    if (task.sectionId === section.id) return;
    const tasksKey = getListTasksQueryKey();
    const cachedTasks = queryClient.getQueryData<Task[]>(tasksKey) ?? [];
    const previousTask = cachedTasks.find((item) => item.id === task.id);
    const destinationIds = getSectionTaskIds(section.id, cachedTasks);
    const position = Math.max(-1, ...cachedTasks.filter((item) => item.sectionId === section.id).map((item) => item.position)) + 1;
    queryClient.setQueryData<Task[]>(tasksKey, (current) => current?.map((item) => item.id === task.id
      ? { ...item, boardId: section.boardId, sectionId: section.id, status: section.status, position }
      : item));

    void updateTask.mutateAsync({
      id: task.id,
      data: { version: task.version, boardId: section.boardId, sectionId: section.id },
    }).then(async (updated) => {
      queryClient.setQueryData<Task[]>(tasksKey, (current) => current?.map((item) => item.id === updated.id ? updated : item));
      if (beforeTaskId && destinationIds.includes(beforeTaskId)) {
        const appendedIds = [...destinationIds, updated.id];
        const nextIds = taskIdsWithCardBefore(appendedIds, updated.id, beforeTaskId);
        applyTaskOrder(section.id, nextIds);
        try {
          await reorderSectionTasks.mutateAsync({ id: section.id, data: { taskIds: nextIds } });
        } catch (error) {
          applyTaskOrder(section.id, appendedIds);
          await queryClient.invalidateQueries({ queryKey: tasksKey });
          feedback.fail(error);
          return;
        }
      }
      await queryClient.invalidateQueries({ queryKey: tasksKey });
      feedback.done(`Movida para ${section.name}`);
    }).catch(async (error: unknown) => {
      if (previousTask) {
        queryClient.setQueryData<Task[]>(tasksKey, (current) => current?.map((item) => item.id === previousTask.id ? previousTask : item));
      }
      await queryClient.invalidateQueries({ queryKey: tasksKey });
      feedback.fail(error);
    });
  };
  const getSectionTaskIds = (sectionId: string, current = queryClient.getQueryData<Task[]>(getListTasksQueryKey()) ?? tasks) =>
    current.filter((item) => item.sectionId === sectionId)
      .sort((a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt))
      .map((item) => item.id);
  const applyTaskOrder = (sectionId: string, taskIds: string[]) => {
    const positions = new Map(taskIds.map((taskId, position) => [taskId, position]));
    queryClient.setQueryData<Task[]>(getListTasksQueryKey(), (current) => current?.map((item) => {
      const position = positions.get(item.id);
      return item.sectionId === sectionId && position !== undefined && item.position !== position
        ? { ...item, position }
        : item;
    }));
  };
  const persistTaskOrder = (sectionId: string, taskIds: string[], rollbackIds: string[]) => {
    reorderSectionTasks.mutate({ id: sectionId, data: { taskIds } }, {
      onSuccess: async () => {
        await queryClient.invalidateQueries({ queryKey: getListTasksQueryKey() });
        feedback.done('Ordem dos cartões atualizada');
      },
      onError: async (error) => {
        applyTaskOrder(sectionId, rollbackIds);
        await queryClient.invalidateQueries({ queryKey: getListTasksQueryKey() });
        feedback.fail(error);
      },
    });
  };
  const moveTaskWithinSection = (task: Task, delta: number) => {
    if (!task.sectionId) return;
    const previousIds = getSectionTaskIds(task.sectionId);
    const from = previousIds.indexOf(task.id);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= previousIds.length) return;
    const nextIds = [...previousIds];
    [nextIds[from], nextIds[to]] = [nextIds[to]!, nextIds[from]!];
    applyTaskOrder(task.sectionId, nextIds);
    persistTaskOrder(task.sectionId, nextIds, previousIds);
  };
  const startTaskDrag = (task: Task) => {
    dragEndedAt.current = 0;
    setDragId(task.id);
    setOver(null);
    setTaskInsertionTarget(null);
    taskDropTargetRef.current = null;
    setDraggedTaskSectionId(task.sectionId);
    draggedTaskOrderRef.current = task.sectionId
      ? { sectionId: task.sectionId, taskIds: getSectionTaskIds(task.sectionId) }
      : null;
  };
  const updateTaskDragTarget = (task: Task, target: TaskDropTarget | null) => {
    taskDropTargetRef.current = target;
    const targetSectionId = target?.sectionId ?? null;
    setOver((current) => current === targetSectionId ? current : targetSectionId);
    setTaskInsertionTarget((current) => current?.sectionId === target?.sectionId &&
      current?.beforeTaskId === target?.beforeTaskId ? current : target);
  };
  const finishTaskDrag = (task: Task, dropTarget: TaskDropTarget | null) => {
    const original = draggedTaskOrderRef.current;
    const finalDropTarget = dropTarget ?? taskDropTargetRef.current;
    draggedTaskOrderRef.current = null;
    taskDropTargetRef.current = null;
    dragEndedAt.current = Date.now();
    setDragId(null);
    setOver(null);
    setTaskInsertionTarget(null);
    setDraggedTaskSectionId(null);
    // Let the browser finish the native drag before moving the card in the list.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const target = activeBoard?.sections.find((section) => section.id === finalDropTarget?.sectionId);
      if (finalDropTarget?.sectionId && finalDropTarget.sectionId !== task.sectionId && target) {
        moveTaskToSection(task, target, finalDropTarget.beforeTaskId);
        return;
      }
      if (finalDropTarget?.sectionId === task.sectionId && original) {
        const nextIds = taskIdsWithCardBefore(original.taskIds, task.id, finalDropTarget.beforeTaskId);
        if (nextIds.some((id, index) => id !== original.taskIds[index])) {
          applyTaskOrder(original.sectionId, nextIds);
          persistTaskOrder(original.sectionId, nextIds, original.taskIds);
        }
      }
    }));
  };
  const canManageRoom = (room: BoardRoom) => room.canManage;
  const fullScreenBoardOpen = Boolean(activeBoard && activeRoom);

  return (
    <div className={fullScreenBoardOpen
      ? 'flex h-full min-h-0 flex-col px-4 pt-4 pb-[calc(6rem+env(safe-area-inset-bottom))] md:px-6 md:pb-24 md:pt-5'
      : 'min-h-full px-4 py-5 pb-[calc(6rem+env(safe-area-inset-bottom))] md:px-8 md:py-8 md:pb-28'}>
      {!activeBoard || !activeRoom ? (
        <>
          <PageHeader eyebrow="Intenção em movimento" title="Quadros" lead="Organize seus compromissos em salas e abra cada quadro para acompanhar os próximos passos.">
            <Button data-testid="button-new-task" variant="outline" onClick={() => {
              const defaultBoard = rooms.flatMap((room) => room.boards).find((board) => board.isDefault);
              setCreating({ boardId: defaultBoard?.id });
            }}><Plus className="mr-1.5 h-4 w-4" />Nova tarefa</Button>
            <Button data-testid="button-new-room" onClick={() => setEditor({ kind: 'room' })} disabled={(workspace?.roomCount ?? 0) >= 4} title={(workspace?.roomCount ?? 0) >= 4 ? 'Limite de quatro salas atingido' : undefined}><Plus className="mr-1.5 h-4 w-4" />Nova sala</Button>
          </PageHeader>
          <div className="mb-5 flex flex-wrap items-center gap-3">
            <div className="relative min-w-[230px] flex-1 sm:max-w-sm"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input data-testid="input-search-boards" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar salas e quadros" className="bg-card pl-9" /></div>
            <div className="rounded-full border border-border px-3 py-2 text-xs text-muted-foreground"><span className="font-mono text-foreground">{workspace?.roomCount ?? 0}/4</span> salas <span className="mx-1.5">·</span><span className="font-mono text-foreground">{rooms.reduce((sum, room) => sum + room.boards.length, 0)}</span> quadros</div>
          </div>
          {roomsLoading || tasksLoading ? <ListSkeleton rows={5} /> : roomsError ? <ErrorState onRetry={() => refetch()} /> : filteredRooms.length === 0 ? (
            <EmptyState title={roomSearch ? 'Nada encontrado' : 'Nenhuma sala disponível'}>{roomSearch ? 'Tente outro termo de busca.' : 'Crie uma sala para organizar seus quadros.'}</EmptyState>
          ) : (
            <div className="space-y-5">
              {filteredRooms.map((room) => {
                const manageable = canManageRoom(room);
                return (
                  <section key={room.id} data-testid={`room-${room.id}`} className="panel overflow-hidden">
                    <header className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3.5 md:px-5">
                      <span className="grid h-8 w-8 place-items-center rounded-lg bg-[hsl(var(--amber)/.08)] text-amber"><Sparkles className="h-4 w-4" /></span>
                      <h2 className="font-display text-xl">{room.name}</h2>
                      <span className="rounded-full border border-border px-2 py-0.5 font-mono text-[10px] text-muted-foreground">{room.boards.length}/10</span>
                      <span className="text-xs text-muted-foreground">{room.visibility === 'private' && !room.isDefault ? 'privada' : 'equipe'}</span>
                      {manageable && <div className="ml-auto flex items-center gap-1">
                        <Button size="sm" variant="ghost" onClick={() => setCollaborating({ kind: 'room', id: room.id, name: room.name })}><Users className="mr-1.5 h-4 w-4" />Pessoas</Button>
                        <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={`Mover sala ${room.name} para cima`} onClick={() => moveRoom(rooms.findIndex((item) => item.id === room.id), -1)} disabled={rooms.findIndex((item) => item.id === room.id) === 0}><ArrowUp className="h-4 w-4" /></Button>
                        <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={`Mover sala ${room.name} para baixo`} onClick={() => moveRoom(rooms.findIndex((item) => item.id === room.id), 1)} disabled={rooms.findIndex((item) => item.id === room.id) === rooms.length - 1}><ArrowDown className="h-4 w-4" /></Button>
                        <Button size="sm" variant="ghost" onClick={() => setEditor({ kind: 'room', room })}><Pencil className="mr-1.5 h-3.5 w-3.5" />Editar sala</Button>
                        <Button size="sm" variant="outline" onClick={() => setEditor({ kind: 'board', roomId: room.id })} disabled={room.boards.length >= 10}><Plus className="mr-1.5 h-3.5 w-3.5" />Novo quadro</Button>
                      </div>}
                    </header>
                    {room.boards.length ? (
                      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,320px),1fr))] gap-4 p-3 md:p-4">
                        {room.boards.map((board, index) => {
                          const boardCount = tasks.filter((task) => task.boardId === board.id).length;
                          const boardManageable = manageable;
                          return (
                            <article key={board.id} data-testid={`board-tile-${board.id}`} className="group relative overflow-hidden rounded-xl border border-border bg-card/70 transition hover:-translate-y-0.5 hover:border-[hsl(var(--ember)/.35)]">
                              <button onClick={() => { setQuickAddSectionId(null); setActive({ roomId: room.id, boardId: board.id }); setSearch(''); }} className="block w-full p-4 text-left" aria-label={`Abrir ${board.name}`}>
                                <div className="mb-3 flex items-center justify-between">
                                  <span className="grid h-8 w-8 place-items-center rounded-lg" style={{ backgroundColor: `${board.fireColor}1f`, color: board.fireColor }}><Flame className="h-4 w-4" /></span>
                                  <span className="font-mono text-[10px] text-muted-foreground">{boardCount} compromissos</span>
                                </div>
                                <h3 className="font-medium">{board.name}</h3>
                                <div className="mt-2 flex min-h-5 flex-wrap gap-1.5">{board.sections.slice(0, 4).map((section) => <span key={section.id} className="inline-flex items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-[10px] text-muted-foreground"><span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: section.color }} aria-hidden="true" />{section.name}</span>)}{board.sections.length > 4 && <span className="px-1 py-0.5 text-[10px] text-muted-foreground">+{board.sections.length - 4}</span>}</div>
                                <div className="mt-4 flex items-center justify-between text-[11px] text-muted-foreground"><span>{board.sections.length}/10 sessões</span><span className="text-amber">Abrir quadro ↗</span></div>
                              </button>
                              {boardManageable && <div className="flex items-center justify-end gap-1 border-t border-border/70 px-3 py-1.5">
                                <Button size="sm" variant="ghost" className="mr-auto" onClick={() => setCollaborating({ kind: 'board', id: board.id, name: board.name })}><Users className="mr-1 h-3.5 w-3.5" />Pessoas e etiquetas</Button>
                                <Button size="icon" variant="ghost" className="h-7 w-7" aria-label={`Mover ${board.name} para cima`} onClick={() => moveBoard(room, index, -1)} disabled={index === 0}><ArrowUp className="h-3.5 w-3.5" /></Button>
                                <Button size="icon" variant="ghost" className="h-7 w-7" aria-label={`Mover ${board.name} para baixo`} onClick={() => moveBoard(room, index, 1)} disabled={index === room.boards.length - 1}><ArrowDown className="h-3.5 w-3.5" /></Button>
                                <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => setEditor({ kind: 'board', roomId: room.id, board })}><Settings2 className="mr-1 h-3.5 w-3.5" />Personalizar</Button>
                              </div>}
                            </article>
                          );
                        })}
                        {manageable && room.boards.length < 10 && <button onClick={() => setEditor({ kind: 'board', roomId: room.id })} className="flex min-h-36 items-center justify-center gap-2 rounded-xl border border-dashed border-border text-sm text-muted-foreground transition hover:border-[hsl(var(--ember)/.45)] hover:text-foreground"><Plus className="h-4 w-4" />Criar quadro</button>}
                      </div>
                    ) : <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-6 text-sm text-muted-foreground"><span>Esta sala ainda não tem quadros.</span>{manageable && <Button size="sm" variant="outline" onClick={() => setEditor({ kind: 'board', roomId: room.id })}><Plus className="mr-1.5 h-4 w-4" />Criar quadro</Button>}</div>}
                  </section>
                );
              })}
            </div>
          )}
          <p className="mt-5 flex items-center gap-2 text-xs text-muted-foreground"><Flame className="h-3.5 w-3.5 text-amber" />Até 4 salas · 10 quadros por sala · 10 sessões por quadro</p>
        </>
      ) : (
        <div
          ref={boardCanvasRef}
          data-testid="board-canvas"
          role="region"
          aria-label="Quadro deslizante. Use dois dedos no trackpad ou arraste uma área vazia para navegar."
          tabIndex={0}
          onPointerDown={(event) => {
            if (event.pointerType !== 'mouse' || event.button !== 0) return;
            if ((event.target as HTMLElement).closest('[data-task-card],button,a,input,textarea,select,[role="button"]')) return;
            event.preventDefault();
            boardPan.current = { pointerId: event.pointerId, startX: event.clientX, startScrollLeft: event.currentTarget.scrollLeft };
            setIsBoardPanning(true);
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            const pan = boardPan.current;
            if (!pan || pan.pointerId !== event.pointerId) return;
            event.preventDefault();
            event.currentTarget.scrollLeft = pan.startScrollLeft - (event.clientX - pan.startX);
          }}
          onPointerUp={(event) => {
            if (boardPan.current?.pointerId !== event.pointerId) return;
            boardPan.current = null;
            setIsBoardPanning(false);
          }}
          onPointerCancel={() => { boardPan.current = null; setIsBoardPanning(false); }}
          onLostPointerCapture={() => { boardPan.current = null; setIsBoardPanning(false); }}
          className={cn(
            '-mx-4 flex min-h-0 flex-1 w-auto overflow-x-auto overflow-y-hidden overscroll-x-contain px-4 touch-pan-x scrollbar-none md:-mx-6 md:px-6',
            isBoardPanning ? 'cursor-grabbing select-none' : 'cursor-grab',
          )}
        >
          <div className="flex min-h-0 w-max min-w-full flex-1 flex-col">
          <div className="mb-4 shrink-0 md:mb-5">
            <button data-testid="button-back-to-boards" onClick={() => { setQuickAddSectionId(null); setActive(null); setSearch(''); }} className="mb-4 inline-flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" />Todos os quadros</button>
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="flex items-center gap-3">
                <span className="grid h-11 w-11 place-items-center rounded-xl" style={{ backgroundColor: `${activeBoard.fireColor}22`, color: activeBoard.fireColor }}><Flame className="h-5 w-5" /></span>
                <div><div className="eyebrow">{activeRoom.name}</div><h1 className="font-display mt-1 text-3xl font-normal">{activeBoard.name}</h1></div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input data-testid="input-search-tasks" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar tarefas" className="w-52 bg-card pl-9" /></div>
                <Button size="sm" variant="outline" onClick={() => setCollaborating({ kind: 'board', id: activeBoard.id, name: activeBoard.name })}><Users className="mr-1.5 h-4 w-4" />Pessoas e etiquetas</Button>
                {canManageRoom(activeRoom) && <Button size="sm" variant="outline" onClick={() => setEditor({ kind: 'board', roomId: activeRoom.id, board: activeBoard })}><Settings2 className="mr-1.5 h-4 w-4" />Personalizar</Button>}
              </div>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">{activeBoard.sections.length} sessões · {boardTasks.length} compromissos · use dois dedos no trackpad para navegar · arraste cartões para movê-los.</p>
          </div>
          {tasksLoading ? <ListSkeleton rows={5} /> : activeBoard.sections.length === 0 ? (
            <EmptyState title="Este quadro ainda não tem sessões" action={canManageRoom(activeRoom) ? <Button data-testid="button-create-first-session" onClick={() => setEditor({ kind: 'section', boardId: activeBoard.id })}><Plus className="mr-1.5 h-4 w-4" />Nova sessão</Button> : undefined}>Crie a primeira sessão para organizar os próximos passos.</EmptyState>
          ) : (
            <div data-testid="board-session-strip" className="flex w-max min-h-0 min-w-full flex-1 items-stretch gap-3 px-0.5 pb-3 pt-1">
            <Reorder.Group axis="x" values={orderedSections.map((section) => section.id)} onReorder={handleSessionReorder} role="list" aria-label="Sessões do quadro" className="flex w-max min-h-0 shrink-0 items-stretch gap-3">
              {orderedSections.map((section, index) => {
                const sectionTasks = tasks.filter((task) => task.sectionId === section.id)
                  .sort((a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt));
                const columnTasks = sectionTasks.filter(matchesTaskSearch);
                return (
                  <ReorderableSession
                    key={section.id}
                    id={section.id}
                    reducedMotion={!!prefersReducedMotion}
                    taskBeingDragged={draggedTaskSectionId === section.id}
                    onDragStart={() => { sessionDragEndedAtRef.current = 0; }}
                    onDragEnd={() => {
                      sessionDragEndedAtRef.current = Date.now();
                      persistSectionOrder(sessionOrderRef.current);
                    }}
                  >
                    {(dragControls) => <section
                      role="group"
                      aria-label={section.name}
                      data-session-drop-id={section.id}
                      data-testid={`column-${section.id}`}
                      onDragOver={(event) => {
                        if (!dragId || dragId.startsWith('inbox:')) return;
                        const movingTask = tasks.find((item) => item.id === dragId);
                        if (!movingTask) return;
                        event.preventDefault();
                        event.dataTransfer.dropEffect = 'move';
                        updateTaskDragTarget(movingTask, taskDropTargetAtPointer(event.nativeEvent, movingTask.id));
                      }}
                      className={cn('relative flex h-full min-h-0 w-full flex-col rounded-2xl border border-border bg-card/40 p-2.5 transition-[background-color,border-color,box-shadow] duration-200', over === section.id && dragId && 'border-[hsl(var(--amber)/.75)] bg-[hsl(var(--amber)/.08)] shadow-[0_0_0_2px_hsl(var(--amber)/.12),0_14px_32px_hsl(24_55%_4%/.22)]')} style={{ borderColor: over === section.id && dragId ? undefined : `${section.color}70` }}>
                    <span className="-mx-2.5 -mt-2.5 mb-2.5 h-1.5 shrink-0 rounded-t-2xl" style={{ background: `linear-gradient(90deg, ${section.color}, ${section.color}48)` }} aria-hidden="true" />
                      {over === section.id && dragId && <div aria-live="polite" className="pointer-events-none absolute inset-x-3 top-12 z-30 flex items-center justify-center gap-2 rounded-lg border border-[hsl(var(--amber)/.55)] bg-[hsl(var(--amber)/.16)] px-3 py-2 text-xs font-semibold text-foreground shadow-lg backdrop-blur-sm">
                        <GripVertical className="h-3.5 w-3.5 rotate-90 text-amber" />
                        {draggedTaskSectionId === section.id ? 'Solte para reorganizar nesta sessão' : `Solte aqui para mover para “${section.name}”`}
                      </div>}
                    <header className="mb-2 flex shrink-0 items-center gap-2 px-1.5 pt-1">
                      <span className={cn('h-2 w-2 shrink-0 rounded-full', section.status === 'progress' ? 'bg-amber' : section.status === 'done' ? 'bg-[hsl(150_35%_68%)]' : section.status === 'not_done' ? 'bg-[hsl(var(--ember))]' : 'bg-muted-foreground/55')} />
                      <h2 className="min-w-0 flex-1 truncate">
                        <button type="button" disabled={!canManageRoom(activeRoom)} onClick={() => {
                          if (Date.now() - sessionDragEndedAtRef.current < 300) {
                            sessionDragEndedAtRef.current = 0;
                            return;
                          }
                          setEditor({ kind: 'section', boardId: activeBoard.id, section });
                        }}
                          data-testid={`button-edit-section-name-${section.id}`}
                          onPointerDown={(event) => {
                            if (!canManageRoom(activeRoom)) return;
                            event.stopPropagation();
                            sessionDragEndedAtRef.current = 0;
                            dragControls.start(event);
                          }}
                          title={canManageRoom(activeRoom) ? 'Clique para editar; segure e arraste para reorganizar' : section.name}
                          className="max-w-full truncate rounded-md text-left font-display text-base font-semibold tracking-wide text-foreground transition-colors hover:text-amber focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default sm:text-lg enabled:cursor-grab enabled:active:cursor-grabbing">
                          {section.name}
                        </button>
                      </h2>
                      <span className="font-mono text-[11px] text-muted-foreground">{columnTasks.length}</span>
                      {canManageRoom(activeRoom) && (
                        <Button type="button" size="icon" variant="ghost" className="h-7 w-7 shrink-0 cursor-grab touch-none active:cursor-grabbing" aria-label={`Segurar para mover a sessão ${section.name}`} title="Segure e arraste para reorganizar" onPointerDown={(event) => { event.stopPropagation(); dragControls.start(event); }}>
                          <GripVertical className="h-4 w-4" />
                        </Button>
                      )}
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7 shrink-0"
                            aria-label={`Mais opções para ${section.name}`}
                            title="Adicionar compromisso ou ajustar sessão"
                            data-testid={`button-session-options-${section.id}`}
                          ><Plus className="h-4 w-4" /></Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-56">
                          <DropdownMenuLabel>Opções da sessão</DropdownMenuLabel>
                          <DropdownMenuItem
                            data-testid={`menu-add-task-${section.id}`}
                            onClick={() => setQuickAddSectionId(section.id)}
                          ><Plus className="mr-2 h-3.5 w-3.5" />Adicionar compromisso</DropdownMenuItem>
                          {canManageRoom(activeRoom) && <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem onClick={() => setEditor({ kind: 'section', boardId: activeBoard.id, section })}>
                              <Pencil className="mr-2 h-3.5 w-3.5" />Editar sessão
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuLabel className="eyebrow">Mover sessão</DropdownMenuLabel>
                            <DropdownMenuItem
                              aria-label={`Mover sessão ${section.name} para cima`}
                              data-testid={`menu-move-session-up-${section.id}`}
                              disabled={index === 0}
                              onClick={() => moveSection(index, -1)}
                            ><ArrowUp className="mr-2 h-3.5 w-3.5" />Mover para cima</DropdownMenuItem>
                            <DropdownMenuItem
                              aria-label={`Mover sessão ${section.name} para baixo`}
                              data-testid={`menu-move-session-down-${section.id}`}
                              disabled={index === orderedSections.length - 1}
                              onClick={() => moveSection(index, 1)}
                            ><ArrowDown className="mr-2 h-3.5 w-3.5" />Mover para baixo</DropdownMenuItem>
                          </>}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </header>
                    <div data-session-task-list className="min-h-0 flex-1 space-y-1.5 overflow-y-auto overscroll-contain pr-1">
                      {columnTasks.map((task) => (
                        <DraggableTaskCard
                          key={task.id}
                          task={task}
                          reducedMotion={!!prefersReducedMotion}
                          isDropTarget={taskInsertionTarget?.sectionId === section.id && taskInsertionTarget.beforeTaskId === task.id}
                          onDragStart={startTaskDrag}
                          onDragTarget={updateTaskDragTarget}
                          onDragEnd={finishTaskDrag}
                        >
                          <div className="float-right -mr-1 -mt-1 ml-2 flex items-center gap-0.5">
                            <span data-task-drag-handle title="Segure e arraste para outra sessão" aria-hidden="true" className="grid h-6 w-6 shrink-0 cursor-grab touch-none place-items-center rounded-md text-muted-foreground/70 transition hover:bg-secondary hover:text-amber active:cursor-grabbing"><GripVertical className="h-4 w-4" /></span>
                            <TaskCardEditMenu
                              task={task}
                              boardId={activeBoard.id}
                              sections={activeBoard.sections}
                              positionIndex={sectionTasks.findIndex((sectionTask) => sectionTask.id === task.id)}
                              taskCount={sectionTasks.length}
                              isReordering={reorderSectionTasks.isPending}
                              onMove={moveTaskToSection}
                              onMovePosition={moveTaskWithinSection}
                              onArchive={() => setArchiving(task)}
                              onOpen={openTaskDetails}
                            />
                          </div>
                          {task.status === 'done' && <span className="mb-2 block text-[11px] font-medium text-emerald-300">Concluída</span>}
                          <div role="button" tabIndex={0} aria-label={`Ver detalhes de ${task.title}`} data-testid={`button-task-details-${task.id}`}
                            className="cursor-pointer rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card"
                            onClick={(event) => {
                              if (!(event.target as HTMLElement).closest('a,button') && Date.now() - dragEndedAt.current > 250) {
                                 openTaskDetails(task);
                              }
                            }}
                             onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); openTaskDetails(task); } }}>
                            <TaskBody task={task} completion={<button type="button" role="checkbox" aria-checked={task.status === 'done'}
                              aria-label={task.status === 'done' ? `Tarefa concluída: ${task.title}` : `Concluir tarefa: ${task.title}`}
                              data-testid={`button-complete-task-${task.id}`}
                              disabled={task.status === 'done' || updateTask.isPending}
                              onClick={(event) => { event.stopPropagation(); updateTask.mutate({ id: task.id, data: { version: task.version, status: 'done' } }, { onSuccess: () => feedback.done('Tarefa concluída', 'Movida para a sessão Feito deste quadro.'), onError: feedback.fail }); }}
                               className={cn('task-completion-control grid h-6 w-6 shrink-0 place-items-center rounded-full border border-amber/70 text-amber hover:border-emerald-400 hover:bg-emerald-500/20 hover:text-emerald-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-default', task.status === 'done' && 'border-emerald-400 bg-emerald-500/20 text-emerald-300')}>
                              {updateTask.isPending && updateTask.variables?.id === task.id ? <Loader2 className="h-4 w-4 animate-spin" /> : task.status === 'done' ? <Check className="h-4 w-4" /> : null}
                            </button>} />
                          </div>
                        </DraggableTaskCard>
                      ))}
                      {!columnTasks.length && <div className="rounded-xl border border-dashed border-border/80 px-3 py-5 text-center text-[11px] text-muted-foreground">Sem compromissos nesta sessão.</div>}
                      {quickAddSectionId === section.id ? (
                        <QuickTaskComposer
                          boardId={activeBoard.id}
                          section={section}
                          onClose={() => setQuickAddSectionId(null)}
                          isDropTarget={taskInsertionTarget?.sectionId === section.id && taskInsertionTarget.beforeTaskId === null}
                        />
                      ) : (
                        <button type="button" data-testid={`button-add-task-${section.id}`} onClick={() => setQuickAddSectionId(section.id)}
                          className={cn('group/add flex w-full shrink-0 items-center gap-3 rounded-xl border border-dashed border-[hsl(var(--amber)/.35)] bg-[hsl(var(--amber)/.035)] px-3 py-3 text-left transition duration-200 hover:-translate-y-0.5 hover:border-[hsl(var(--amber)/.7)] hover:bg-[hsl(var(--amber)/.08)] hover:shadow-[0_8px_24px_hsl(24_35%_3%/.16)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber', taskInsertionTarget?.sectionId === section.id && taskInsertionTarget.beforeTaskId === null && 'ring-2 ring-[hsl(var(--amber)/.8)]')}>
                          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[hsl(var(--amber)/.12)] text-amber transition group-hover/add:bg-[hsl(var(--ember)/.18)] group-hover/add:text-[hsl(var(--ember))]"><Plus className="h-4 w-4" /></span>
                          <span><span className="block text-sm font-semibold text-foreground/90">Adicionar compromisso</span><span className="mt-0.5 block text-[11px] text-muted-foreground">Digite o título e pressione Enter</span></span>
                        </button>
                      )}
                    </div>
                    </section>}
                  </ReorderableSession>
                );
              })}
            </Reorder.Group>
            {canManageRoom(activeRoom) && activeBoard.sections.length < 10 && <button data-testid="button-add-section" onClick={() => setEditor({ kind: 'section', boardId: activeBoard.id })} className="flex h-full min-h-36 w-[82vw] max-w-[400px] shrink-0 items-center justify-center gap-2 rounded-2xl border border-dashed border-border text-sm text-muted-foreground transition hover:border-[hsl(var(--ember)/.45)] hover:text-foreground sm:w-[min(70vw,440px)] xl:w-[clamp(300px,22vw,520px)] 2xl:w-[clamp(340px,19vw,620px)]"><Plus className="h-4 w-4" />Nova sessão</button>}
            </div>
          )}
          </div>
        </div>
      )}
      <StructureDialog key={editorKey} editor={editor} rooms={rooms} canCreateTeamRoom={canCreateTeamRoom} onClose={() => setEditor(null)} />
      <BoardCollaborationDialog resource={collaborating} open={!!collaborating} onOpenChange={(open) => !open && setCollaborating(null)} />
      <TaskDetailsDialog
        task={detailTask}
        initialAction={detailQuickAction}
        board={activeBoard}
        boardName={activeBoard?.name}
        sectionName={activeBoard?.sections.find((section) => section.id === detailTask?.sectionId)?.name}
        onClose={() => { setDetailId(null); setDetailQuickAction(null); }}
      />
      <TaskDialog open={!!creating} onOpenChange={(open) => !open && setCreating(null)} boardId={creating?.boardId} sectionId={creating?.section?.id} initialStatus={creating?.section?.status} />
      <ArchiveConfirm open={!!archiving} onOpenChange={(open) => !open && setArchiving(null)} onConfirm={() => { if (archiving) archive(archiving); setArchiving(null); }} />
    </div>
  );
}
