import { Fragment, memo, useEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { setLuaBoardContext } from '@/lib/lua-bus';
import { useQueryClient } from '@tanstack/react-query';
import { motion, Reorder, useDragControls, useReducedMotion, type DragControls } from 'framer-motion';
import { Archive, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, CalendarDays, Check, ChevronRight, Flame, GripVertical, Heart, Leaf, Loader2, MoreHorizontal, Pencil, Plus, Search, Settings2, Sparkles, Star, Sun, Tag, Target, Trash2, Users, X, Zap, type LucideIcon } from 'lucide-react';
import {
  getGetDashboardQueryKey, getGetParticipantQueryKey, getListBoardRoomsQueryKey, getListTasksQueryKey, getListTasksQueryOptions, useAcceptBoardInvitation, useCreateBoard, useCreateBoardRoom, useCreateBoardSection, useCreateTask, useDeleteBoardStructure, useGetBoardStructureDeletePreview, useListBoardRooms, useListTasks,
  useUpdateBoard, useUpdateBoardRoom, useUpdateBoardSection, useUpdateTask, useGetMe,
  useReorderBoardSectionTasks,
  type Board, type BoardRoom, type BoardSection, type BoardSectionInputStatus, type BoardStructureDeletePreview, type BoardStructureKind, type TaskInputStatus,
  type BoardRoomInputVisibility, type Task, type TaskUpdate, type TaskUpdateStatus,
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
import { BoardBulkActions } from '@/components/board-bulk-actions';
import { useToast } from '@/hooks/use-toast';
import { useMode, TASK_STATUS, TASK_ORDER, fDate, isOverdue, useMutationFeedback } from '@/lib/lume';
import { cn } from '@/lib/utils';
import { taskAgendaLabel, taskAgendaValue } from '@/lib/task-agenda';

function useTaskActions() {
  const fb = useMutationFeedback();
  const queryClient = useQueryClient();
  const update = useUpdateTask();
  const patchTaskCaches = (updated: Task, remove = false) => {
    queryClient.setQueriesData<Task[]>({ queryKey: getListTasksQueryKey() }, (current) => current?.flatMap((task) =>
      task.id !== updated.id ? [task] : remove ? [] : [updated],
    ));
  };
  const refreshTask = async (updated: Task, remove = false) => {
    patchTaskCaches(updated, remove);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: getGetDashboardQueryKey() }),
      ...(updated.participantId ? [queryClient.invalidateQueries({ queryKey: getGetParticipantQueryKey(updated.participantId) })] : []),
    ]);
  };
  return {
    move: (t: Task, status: TaskUpdateStatus) => status !== t.status && update.mutate({ id: t.id, data: { version: t.version, status } }, { onSuccess: async (updated) => { await refreshTask(updated); fb.done(`Movida para ${TASK_STATUS[status]}`); }, onError: fb.fail }),
    archive: (t: Task) => update.mutate({ id: t.id, data: { version: t.version, archived: true } }, { onSuccess: async (updated) => { await refreshTask(updated, true); fb.done('Tarefa arquivada', 'Ela sai do quadro, mas o histórico permanece.'); }, onError: fb.fail }),
  };
}

function ReorderableSession({ id, reducedMotion, onDragEnd, children }: {
  id: string;
  reducedMotion: boolean;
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
      onDragEnd={onDragEnd}
      layout
      transition={reducedMotion ? { duration: 0 } : { type: 'spring', stiffness: 360, damping: 32 }}
      whileDrag={reducedMotion ? undefined : { scale: 1.015, zIndex: 20, boxShadow: '0 18px 42px hsl(24 35% 3% / .42)' }}
      data-session-reorder-id={id}
      className="relative h-full w-[82vw] max-w-[400px] shrink-0 sm:w-[min(70vw,440px)] xl:w-[clamp(300px,22vw,520px)] 2xl:w-[clamp(340px,19vw,620px)]"
    >
      {children(controls)}
    </Reorder.Item>
  );
}

type TaskDropTarget = { sectionId: string; beforeTaskId: string | null };
type BoardSelection = { roomId: string; boardId: string };
type BulkTaskPatch = Omit<TaskUpdate, 'version'>;
type TaskPlacement = Pick<Task, 'boardId' | 'sectionId' | 'status' | 'position'>;

function readLastBoard(storageKey: string): BoardSelection | null {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(storageKey) ?? 'null') as Partial<BoardSelection> | null;
    return parsed && typeof parsed.roomId === 'string' && typeof parsed.boardId === 'string'
      ? { roomId: parsed.roomId, boardId: parsed.boardId }
      : null;
  } catch {
    return null;
  }
}

function writeLastBoard(storageKey: string, selection: BoardSelection) {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(selection));
  } catch {
    // Remembering the last board is optional when browser storage is unavailable.
  }
}

function clearLastBoard(storageKey: string) {
  try {
    window.localStorage.removeItem(storageKey);
  } catch {
    // A stale preference will be ignored if browser storage is unavailable.
  }
}

const BOARD_SYMBOLS: { key: Board['iconKey']; label: string; Icon: LucideIcon }[] = [
  { key: 'flame', label: 'Fogo', Icon: Flame },
  { key: 'sparkles', label: 'Brilhos', Icon: Sparkles },
  { key: 'star', label: 'Estrela', Icon: Star },
  { key: 'zap', label: 'Raio', Icon: Zap },
  { key: 'heart', label: 'Coração', Icon: Heart },
  { key: 'target', label: 'Alvo', Icon: Target },
  { key: 'leaf', label: 'Folha', Icon: Leaf },
  { key: 'sun', label: 'Sol', Icon: Sun },
];

function BoardSymbolIcon({ symbol, className }: { symbol: Board['iconKey']; className?: string }) {
  const Icon = BOARD_SYMBOLS.find((option) => option.key === symbol)?.Icon ?? Flame;
  return <Icon aria-hidden="true" className={className} />;
}

function taskIdsWithCardBefore(taskIds: string[], taskId: string, beforeTaskId: string | null) {
  const remaining = taskIds.filter((id) => id !== taskId);
  const requestedIndex = beforeTaskId ? remaining.indexOf(beforeTaskId) : -1;
  remaining.splice(requestedIndex < 0 ? remaining.length : requestedIndex, 0, taskId);
  return remaining;
}

function taskDropTargetAtPoint(x: number, y: number, taskId: string): TaskDropTarget | null {
  const draggedCardSelector = `[data-task-card-id="${taskId}"]`;
  const elements = document.elementsFromPoint(x, y);
  if (elements[0]?.closest(draggedCardSelector)) return null;
  const target = elements.find((element) => !element.closest(draggedCardSelector));
  const section = elements.map((element) => element.closest<HTMLElement>('[data-session-drop-id]'))
    .find((candidate) => Boolean(candidate?.dataset.sessionDropId));
  if (!section?.dataset.sessionDropId) return null;
  const targetCard = target?.closest<HTMLElement>('[data-task-card-id]');
  let beforeTaskId: string | null = null;
  if (targetCard && targetCard.dataset.taskCardId !== taskId && section.contains(targetCard)) {
    const rect = targetCard.getBoundingClientRect();
    if (y < rect.top + rect.height / 2) {
      beforeTaskId = targetCard.dataset.taskCardId ?? null;
    } else {
      let next = targetCard.nextElementSibling as HTMLElement | null;
      while (next && !next.dataset.taskCardId) next = next.nextElementSibling as HTMLElement | null;
      while (next?.dataset.taskCardId === taskId) next = next.nextElementSibling as HTMLElement | null;
      beforeTaskId = next?.dataset.taskCardId ?? null;
    }
  }
  return { sectionId: section.dataset.sessionDropId, beforeTaskId };
}

function taskDropTargetAtPointer(event: MouseEvent | TouchEvent | PointerEvent, taskId: string): TaskDropTarget | null {
  const pointer = event as PointerEvent;
  const touch = (event as TouchEvent).touches?.[0] ?? (event as TouchEvent).changedTouches?.[0];
  const x = typeof pointer.clientX === 'number' ? pointer.clientX : touch?.clientX;
  const y = typeof pointer.clientY === 'number' ? pointer.clientY : touch?.clientY;
  return x === undefined || y === undefined ? null : taskDropTargetAtPoint(x, y, taskId);
}

function taskDropTargetAtElement(element: EventTarget | null, sectionId: string, y: number, taskId: string): TaskDropTarget | null {
  const targetElement = element instanceof Element ? element : null;
  const targetCard = targetElement?.closest<HTMLElement>('[data-task-card-id]');
  if (targetCard?.dataset.taskCardId === taskId) return null;

  let beforeTaskId: string | null = null;
  if (targetCard && targetCard.dataset.taskCardId !== taskId) {
    const rect = targetCard.getBoundingClientRect();
    if (y < rect.top + rect.height / 2) {
      beforeTaskId = targetCard.dataset.taskCardId ?? null;
    } else {
      let next = targetCard.nextElementSibling as HTMLElement | null;
      while (next && !next.dataset.taskCardId) next = next.nextElementSibling as HTMLElement | null;
      while (next?.dataset.taskCardId === taskId) next = next.nextElementSibling as HTMLElement | null;
      beforeTaskId = next?.dataset.taskCardId ?? null;
    }
  }
  return { sectionId, beforeTaskId };
}

type DraggableTaskCardProps = {
  task: Task;
  reducedMotion: boolean;
  selectionMode: boolean;
  selected: boolean;
  boardId: string;
  sectionsSignature: string;
  positionIndex: number;
  taskCount: number;
  isReordering: boolean;
  onDragStart: (task: Task) => void;
  onDragEnd: (task: Task, target: TaskDropTarget | null) => void;
  children: ReactNode;
};

// Dragging changes ordering metadata without changing most card content; keep untouched card subtrees mounted.
const DraggableTaskCard = memo(function DraggableTaskCard({ task, reducedMotion, selectionMode, onDragStart, onDragEnd, children }: DraggableTaskCardProps) {
  useEffect(() => () => {
    document.documentElement.classList.remove('task-card-dragging');
  }, []);

  return (
    <motion.div
      layout="position"
      transition={reducedMotion
        ? { layout: { duration: 0 } }
        : { layout: { type: 'tween', duration: 0.025, ease: 'easeOut' } }}
      data-task-card
      data-task-card-id={task.id}
      data-testid={`card-task-${task.id}`}
      className="relative"
    >
      <article
        draggable={!selectionMode}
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
          card.classList.add('opacity-35');
          document.documentElement.classList.add('task-card-dragging');
          onDragStart(task);
        }}
        onDragEnd={(event) => {
          onDragEnd(task, taskDropTargetAtPointer(event.nativeEvent, task.id));
          const card = event.currentTarget;
          requestAnimationFrame(() => {
            card.classList.remove('opacity-35');
            document.documentElement.classList.remove('task-card-dragging');
          });
        }}
        className="task-card lift group relative cursor-grab select-none touch-none rounded-xl border border-border bg-card p-2.5 active:cursor-grabbing"
      >
        {children}
      </article>
    </motion.div>
  );
}, (previous, next) => previous.task.id === next.task.id &&
  previous.task.version === next.task.version &&
  previous.task.position === next.task.position &&
  previous.reducedMotion === next.reducedMotion &&
  previous.selectionMode === next.selectionMode &&
  previous.selected === next.selected &&
  previous.boardId === next.boardId &&
  previous.sectionsSignature === next.sectionsSignature &&
  previous.positionIndex === next.positionIndex &&
  previous.taskCount === next.taskCount &&
  previous.isReordering === next.isReordering);

function TaskMenu({ task, onEdit, onArchive, canMove = true }: { task: Task; onEdit: () => void; onArchive: () => void; canMove?: boolean }) {
  const { move } = useTaskActions();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><button data-testid={`button-task-menu-${task.id}`} className="rounded-md p-1 text-muted-foreground hover:bg-secondary hover:text-foreground" aria-label="Ações"><MoreHorizontal className="h-4 w-4" /></button></DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuItem onClick={onEdit}><Pencil className="mr-2 h-3.5 w-3.5" />Editar</DropdownMenuItem>
        {canMove && <><DropdownMenuSeparator /><DropdownMenuLabel className="eyebrow">Mover para</DropdownMenuLabel>
        {TASK_ORDER.filter((s) => s !== task.status).map((s) => <DropdownMenuItem key={s} data-testid={`menu-move-${s}-${task.id}`} onClick={() => move(task, s)}>{TASK_STATUS[s]}</DropdownMenuItem>)}</>}
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={onArchive} data-testid={`menu-archive-${task.id}`}><Archive className="mr-2 h-3.5 w-3.5" />Arquivar</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function TaskBody({ task, completion }: { task: Task; completion?: ReactNode }) {
  const agenda = taskAgendaValue(task);
  const overdue = isOverdue(agenda.date || null, task.status, task.completed);
  const assignees = task.assignees.flatMap((person) => {
    const nickname = person.nickname?.trim();
    return nickname ? [{ id: person.id, nickname }] : [];
  });
  const senderInitials = task.sentByName?.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '').join('');
  return (
    <>
      {task.labels.length > 0 && <div className="mb-1.5 flex flex-wrap gap-1.5" aria-label={`Etiquetas da tarefa: ${task.labels.map((label) => label.name).join(', ')}`}>
        {task.labels.map((label) => <span key={label.id} role="img" aria-label={label.name} title={label.name} className="h-1.5 w-8 rounded-full shadow-sm" style={{ backgroundColor: label.color }} />)}
      </div>}
      <div className="task-title-row flex flex-wrap items-start gap-x-1.5 gap-y-1 text-[13px] font-semibold leading-snug">
        {completion}
        <span className="min-w-0 break-words">{task.title}</span>
        {task.isDeterminant && (
          <span data-testid={`badge-determinant-${task.id}`} className="inline-flex min-h-5 shrink-0 items-center rounded-full border border-[hsl(var(--amber)/.45)] bg-[hsl(var(--amber)/.11)] px-2 text-[10px] font-semibold leading-none text-amber">
            Determinante
          </span>
        )}
      </div>
      {task.sentByName && <div className="mt-2 flex items-center gap-1.5 text-[10px] text-muted-foreground">
        <span aria-hidden="true" className="grid h-5 w-5 shrink-0 place-items-center rounded-full border border-[hsl(var(--amber)/.3)] bg-[hsl(var(--amber)/.08)] text-[8px] font-semibold text-amber">{senderInitials || 'L'}</span>
        <span>Enviado por {task.sentByName}</span>
      </div>}
      {agenda.date && <div className="mt-2">
        <span className={cn('inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium leading-tight', overdue ? 'border-[hsl(var(--ember)/.5)] bg-[hsl(var(--ember)/.11)] text-[hsl(24_95%_72%)]' : 'border-[hsl(var(--amber)/.35)] bg-[hsl(var(--amber)/.10)] text-amber')}>
          <CalendarDays className="h-3.5 w-3.5 shrink-0" />
          <span>{overdue ? 'Vencido' : ''}{overdue ? ' · ' : ''}{taskAgendaLabel(task, (date) => fDate(date, 'd MMM'))}</span>
        </span>
      </div>}
      {assignees.length > 0 && <div className="mt-2 flex flex-wrap justify-end gap-1" aria-label="Membros responsáveis">
        {assignees.map((person) => <span key={person.id} title={person.nickname} aria-label={`Vulgo ${person.nickname}`} className="inline-flex max-w-full items-center rounded-full border border-[hsl(var(--amber)/.35)] bg-[hsl(var(--amber)/.10)] px-2 py-0.5 text-[10px] font-semibold text-foreground/90"><span className="truncate">{person.nickname}</span></span>)}
      </div>}
    </>
  );
}

function QuickTaskComposer({ boardId, section, isParticipant, onClose }: {
  boardId: string;
  section: BoardSection;
  isParticipant: boolean;
  onClose: () => void;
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
        visibility: isParticipant ? 'private' : 'team',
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
      data-task-add-to-section={section.id}
      onSubmit={(event) => { event.preventDefault(); void saveTitle(title.trim(), true); }}
      className="shrink-0 space-y-2 rounded-xl border border-[hsl(var(--amber)/.4)] bg-card p-2.5 shadow-[0_8px_24px_hsl(24_35%_3%/.18)]"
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
      <div className="min-w-0 flex-1">
        <div className="mb-1.5 flex flex-wrap gap-1.5">
          {task.deliveryState && <Pill tone="amber">{task.deliveryState === 'inbox' ? 'Na Entrada' : 'Organizada'}</Pill>}
          <Pill tone={task.completed ? 'ok' : undefined}>{task.completed ? 'Concluída' : TASK_STATUS[task.status]}</Pill>
        </div>
        <TaskBody task={task} />
      </div>
      <TaskMenu task={task} onEdit={() => setEdit(true)} onArchive={() => setArch(true)} canMove={!task.deliveryState} />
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

type StructureDeleteTarget = { kind: BoardStructureKind; id: string; name: string } | null;

function StructureDeleteDialog({ target, preview, isLoading, isError, isPending, onClose, onRetry, onConfirm }: {
  target: StructureDeleteTarget;
  preview?: BoardStructureDeletePreview;
  isLoading: boolean;
  isError: boolean;
  isPending: boolean;
  onClose: () => void;
  onRetry: () => void;
  onConfirm: () => void;
}) {
  const kindLabel = target?.kind === 'room' ? 'sala' : target?.kind === 'board' ? 'quadro' : 'sessão';
  const counts = preview?.counts;
  const countRows = counts ? [
    ...(preview?.kind === 'room' ? [{ label: 'Quadros', value: counts.boards }] : []),
    ...(preview?.kind !== 'section' ? [{ label: 'Sessões', value: counts.sections }] : []),
    { label: 'Cartões', value: counts.tasks },
    { label: 'Comentários', value: counts.comments },
    { label: 'Itens de checklist', value: counts.checklistItems },
    { label: 'Anexos', value: counts.attachments },
  ] : [];
  return (
    <AlertDialog open={!!target} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent className="max-h-[90dvh] overflow-y-auto border-border bg-popover">
        <AlertDialogHeader>
          <AlertDialogTitle className="font-display text-xl font-normal">Excluir {kindLabel} “{preview?.name ?? target?.name}”?</AlertDialogTitle>
          <AlertDialogDescription>
            Esta ação é permanente. A exclusão remove também cartões, comentários, checklists, anexos, acessos e convites vinculados.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {isLoading ? <p role="status" className="rounded-lg border border-border bg-background/50 p-3 text-sm text-muted-foreground">Conferindo o conteúdo que será removido…</p> :
        isError ? <div className="space-y-2 rounded-lg border border-border bg-background/50 p-3">
          <p role="alert" className="text-sm text-muted-foreground">Não foi possível carregar a prévia. Nada foi excluído.</p>
          <Button type="button" size="sm" variant="outline" onClick={onRetry}>Tentar novamente</Button>
        </div> :
        preview && <>
          {preview.isDefault ? <p role="alert" className="rounded-lg border border-border bg-background/50 p-3 text-sm text-muted-foreground">A estrutura padrão do LUME não pode ser excluída.</p> :
          <dl className="grid grid-cols-2 gap-2 rounded-xl border border-border bg-background/50 p-3 text-sm">
            {countRows.map(({ label, value }) => <div key={label} className="flex items-center justify-between gap-2 rounded-lg bg-card/70 px-3 py-2">
              <dt className="text-muted-foreground">{label}</dt><dd className="font-mono font-medium text-foreground">{value}</dd>
            </div>)}
          </dl>}
        </>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isPending}>Manter</AlertDialogCancel>
          <AlertDialogAction
            data-testid="button-confirm-delete-structure"
            disabled={!preview || preview.isDefault || isLoading || isError || isPending}
            onClick={(event) => { event.preventDefault(); onConfirm(); }}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >{isPending ? 'Excluindo…' : 'Excluir permanentemente'}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function StructureDialog({ editor, rooms, canCreateTeamRoom, onClose }: { editor: StructureEditor; rooms: BoardRoom[]; canCreateTeamRoom: boolean; onClose: () => void }) {
  const fb = useMutationFeedback();
  const { data: me } = useGetMe();
  const isParticipant = me?.role === 'participant';
  const createRoom = useCreateBoardRoom();
  const updateRoom = useUpdateBoardRoom();
  const createBoard = useCreateBoard();
  const updateBoard = useUpdateBoard();
  const createSection = useCreateBoardSection();
  const updateSection = useUpdateBoardSection();
  const [name, setName] = useState('');
  const [visibility, setVisibility] = useState<BoardRoomInputVisibility>('private');
  const [fireColor, setFireColor] = useState('#E8641E');
  const [iconKey, setIconKey] = useState<Board['iconKey']>('flame');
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
      setIconKey(editor.board?.iconKey ?? 'flame');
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
      if (editor.board) updateBoard.mutate({ id: editor.board.id, data: { version: editor.board.version, name: name.trim(), fireColor, iconKey, roomId } }, { onSuccess: completed, onError: fb.fail });
      else createBoard.mutate({ roomId: editor.roomId, data: { name: name.trim(), fireColor, iconKey } }, { onSuccess: completed, onError: fb.fail });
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
              ? isParticipant ? 'Digite o nome da coluna. Você pode criar outras colunas depois.' : 'Digite o nome e pressione Enter para criar. A sessão começa em Depois; a etapa pode ser ajustada nas opções.'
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
              <fieldset className="space-y-2">
                <legend className="text-sm">Símbolo do quadro</legend>
                <div role="radiogroup" aria-label="Símbolo do quadro" className="grid grid-cols-4 gap-2">
                  {BOARD_SYMBOLS.map(({ key, label, Icon }) => (
                    <button
                      key={key}
                      type="button"
                      role="radio"
                      aria-checked={iconKey === key}
                      aria-label={label}
                      title={label}
                      data-testid={`board-symbol-${key}`}
                      onClick={() => setIconKey(key)}
                      className={cn(
                        'flex min-h-16 flex-col items-center justify-center gap-1.5 rounded-xl border bg-background/50 px-2 py-2 text-xs transition-colors hover:bg-muted',
                        iconKey === key ? 'border-[hsl(var(--ember)/.65)] bg-[hsl(var(--ember)/.08)] text-foreground' : 'border-border text-muted-foreground',
                      )}
                    >
                      <Icon aria-hidden="true" className="h-5 w-5" style={{ color: iconKey === key ? fireColor : undefined }} />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>
              </fieldset>
              <label className="flex items-center gap-3 rounded-xl border border-border bg-background/50 p-3 text-sm"><span className="grid h-9 w-9 place-items-center rounded-lg" style={{ backgroundColor: `${fireColor}22`, color: fireColor }}><BoardSymbolIcon symbol={iconKey} className="h-5 w-5" /></span><span className="min-w-0 flex-1"><span className="block">Cor do símbolo</span><span className="text-xs text-muted-foreground">A cor identifica o quadro sem reduzir a leitura.</span></span><Input aria-label="Cor do símbolo" data-testid="input-board-fire-color" type="color" value={fireColor} onChange={(event) => setFireColor(event.target.value.toUpperCase())} className="h-9 w-12 cursor-pointer p-1" /></label>
            </>
          )}
          {editor.kind === 'section' && !editor.section && !isParticipant && (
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

function TaskCardEditMenu({ task, boardId, sections, positionIndex, taskCount, isReordering, onArchive, onMove, onMovePosition, onOpen, onToggleDeterminant, isUpdating }: {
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
  onToggleDeterminant: (task: Task) => void;
  isUpdating: boolean;
}) {
  type EditView = 'menu' | 'move' | 'reorder' | TaskQuickAction | 'checklist' | null;
  const [view, setView] = useState<EditView>(null);
  const menuItemClass = 'flex min-h-11 w-full touch-manipulation items-center gap-2 rounded-md px-2 py-2 text-left text-sm outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50 sm:min-h-8 sm:py-1.5';
  const choose = (action: () => void) => {
    setView(null);
    action();
  };
  const quickActionTitle: Record<TaskQuickAction | 'checklist', string> = {
    labels: 'Editar etiquetas',
    members: 'Alterar membros',
    dates: 'Editar Agenda',
    checklist: 'Criar checklist',
  };
  return (
    <Popover open={view !== null} onOpenChange={(open) => setView((current) => open ? current ?? 'menu' : null)}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid={`button-edit-menu-task-${task.id}`}
          className="task-card-edit-trigger grid h-11 w-11 shrink-0 touch-manipulation place-items-center rounded-md text-muted-foreground transition hover:bg-secondary hover:text-amber sm:h-7 sm:w-7"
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
          <button
            type="button"
            data-testid={`menu-toggle-determinant-${task.id}`}
            disabled={isUpdating}
            className={menuItemClass}
            onClick={() => choose(() => onToggleDeterminant(task))}
          >
            {isUpdating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Star className="h-3.5 w-3.5" />}
            {task.isDeterminant ? 'Remover destaque' : 'Marcar como determinante'}
          </button>
          <div className="my-1 h-px bg-border" />
          <button type="button" data-testid={`menu-edit-labels-${task.id}`} className={menuItemClass} onClick={() => setView('labels')}>
            <Tag className="h-3.5 w-3.5" />Editar etiquetas
          </button>
          <button type="button" data-testid={`menu-edit-members-${task.id}`} className={menuItemClass} onClick={() => setView('members')}>
            <Users className="h-3.5 w-3.5" />Alterar membros
          </button>
          <button type="button" data-testid={`menu-edit-dates-${task.id}`} className={menuItemClass} onClick={() => setView('dates')}>
            <CalendarDays className="h-3.5 w-3.5" />Editar Agenda
          </button>
          {task.sectionId && <button type="button" data-testid={`menu-reorder-task-${task.id}`} className={menuItemClass} onClick={() => setView('reorder')}>
            <GripVertical className="h-3.5 w-3.5" />Ordenar nesta sessão<ChevronRight className="ml-auto h-3.5 w-3.5" />
          </button>}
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

function UnsectionedTaskColumn({ tasks, boardId, sections, selectionMode, selectedTaskIds, toggleSelectedTask, openTaskDetails, archive, moveTaskToSection, toggleTaskDeterminant, isUpdating, toggleTaskCompletion }: {
  tasks: Task[];
  boardId: string;
  sections: BoardSection[];
  selectionMode: boolean;
  selectedTaskIds: Set<string>;
  toggleSelectedTask: (taskId: string) => void;
  openTaskDetails: (task: Task) => void;
  archive: (task: Task) => void;
  moveTaskToSection: (task: Task, section: BoardSection) => void;
  toggleTaskDeterminant: (task: Task) => void;
  isUpdating: (task: Task) => boolean;
  toggleTaskCompletion: (task: Task) => void;
}) {
  return (
    <section data-testid="column-unsectioned-tasks" role="group" aria-label="Tarefas sem sessão" className="flex h-full min-h-0 w-[82vw] max-w-[400px] shrink-0 flex-col rounded-2xl border border-dashed border-border bg-card/35 p-2.5 sm:w-[min(70vw,440px)] xl:w-[clamp(300px,22vw,520px)]">
      <header className="mb-2 flex shrink-0 items-center gap-2 px-1.5 pt-1">
        <span className="h-2 w-2 shrink-0 rounded-full bg-muted-foreground/55" aria-hidden="true" />
        <h2 className="min-w-0 flex-1 truncate font-display text-base font-semibold text-foreground sm:text-lg">Sem sessão</h2>
        <span className="font-mono text-[11px] text-muted-foreground">{tasks.length}</span>
      </header>
      <div data-session-task-list className="min-h-0 flex-1 space-y-1.5 overflow-y-auto overscroll-contain pr-1">
        {tasks.map((task, index) => (
          <article key={task.id} data-testid={`unsectioned-task-${task.id}`} className="group relative rounded-xl border border-border/80 bg-card p-3 text-card-foreground shadow-sm">
            <div className="float-right -mr-1 -mt-1 ml-2 flex items-center gap-0.5">
              {selectionMode ? (
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={selectedTaskIds.has(task.id)}
                  aria-label={`${selectedTaskIds.has(task.id) ? 'Desmarcar' : 'Selecionar'} card: ${task.title}`}
                  data-testid={`button-select-task-${task.id}`}
                  onClick={() => toggleSelectedTask(task.id)}
                  className={cn('grid h-11 w-11 shrink-0 place-items-center rounded-lg border sm:h-8 sm:w-8', selectedTaskIds.has(task.id) ? 'border-amber bg-[hsl(var(--amber)/.16)] text-amber' : 'border-border text-muted-foreground')}
                >{selectedTaskIds.has(task.id) && <Check className="h-4 w-4" />}</button>
              ) : (
                <TaskCardEditMenu
                  task={task}
                  boardId={boardId}
                  sections={sections}
                  positionIndex={index}
                  taskCount={1}
                  isReordering={false}
                  onMove={moveTaskToSection}
                  onMovePosition={() => undefined}
                  onArchive={() => archive(task)}
                  onOpen={openTaskDetails}
                  onToggleDeterminant={toggleTaskDeterminant}
                  isUpdating={isUpdating(task)}
                />
              )}
            </div>
            {task.completed && <span className="mb-2 block text-[11px] font-medium text-emerald-300">Concluída</span>}
            <div
              role="button"
              tabIndex={0}
              aria-label={selectionMode ? `${selectedTaskIds.has(task.id) ? 'Desmarcar' : 'Selecionar'} card: ${task.title}` : `Ver detalhes de ${task.title}`}
              aria-pressed={selectionMode ? selectedTaskIds.has(task.id) : undefined}
              data-testid={selectionMode ? `button-select-card-body-${task.id}` : `button-task-details-${task.id}`}
              className="cursor-pointer rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card"
              onClick={(event) => {
                if (!(event.target as HTMLElement).closest('a,button')) {
                  if (selectionMode) toggleSelectedTask(task.id);
                  else openTaskDetails(task);
                }
              }}
              onKeyDown={(event) => {
                if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return;
                event.preventDefault();
                if (selectionMode) toggleSelectedTask(task.id);
                else openTaskDetails(task);
              }}
            >
              <TaskBody task={task} completion={!selectionMode ? (
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={task.completed}
                  aria-label={task.completed ? `Reabrir tarefa: ${task.title}` : `Concluir tarefa: ${task.title}`}
                  data-testid={`button-complete-task-${task.id}`}
                  disabled={isUpdating(task)}
                  onClick={(event) => { event.stopPropagation(); toggleTaskCompletion(task); }}
                  className={cn('task-completion-control grid h-6 w-6 shrink-0 place-items-center rounded-full border border-amber/70 text-amber hover:border-emerald-400 hover:bg-emerald-500/20 hover:text-emerald-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-default', task.completed && 'border-emerald-400 bg-emerald-500/20 text-emerald-300')}
                >{isUpdating(task) ? <Loader2 className="h-4 w-4 animate-spin" /> : task.completed ? <Check className="h-4 w-4" /> : null}</button>
              ) : null} />
            </div>
          </article>
        ))}
        {tasks.length === 0 && <p className="rounded-xl border border-dashed border-border/80 px-3 py-5 text-center text-[11px] text-muted-foreground">Os cards criados antes da primeira sessão aparecem aqui.</p>}
      </div>
      {sections.length > 0 && <p className="mt-2 shrink-0 px-1 text-[11px] text-muted-foreground">Use “Mover” no card para organizá-lo em uma sessão.</p>}
    </section>
  );
}

export default function Quadro() {
  const { base } = useMode();
  const prefersReducedMotion = useReducedMotion();
  const feedback = useMutationFeedback();
  const queryClient = useQueryClient();
  const acceptInvitation = useAcceptBoardInvitation();
  const handledInvite = useRef<string | null>(null);
  const handledTaskLink = useRef<string | null>(null);
  const taskLinkId = useRef<string | null>(new URLSearchParams(window.location.search).get('tarefa')).current;
  const { data: me } = useGetMe();
  const { data: workspace, isLoading: roomsLoading, isError: roomsError, refetch } = useListBoardRooms({
    query: { staleTime: 60_000, refetchInterval: 60_000 },
  });
  const rooms = workspace?.rooms ?? [];
  const [deleteTarget, setDeleteTarget] = useState<StructureDeleteTarget>(null);
  const deletePreviewQuery = useGetBoardStructureDeletePreview(deleteTarget?.kind ?? 'room', deleteTarget?.id ?? '', {
    query: { enabled: !!deleteTarget },
  });
  const deleteStructure = useDeleteBoardStructure();
  const [search, setSearch] = useState('');
  const [activeState, setActiveState] = useState<{ ownerId: string | null; selection: BoardSelection | null }>({ ownerId: null, selection: null });
  const active = me?.id && activeState.ownerId === me.id ? activeState.selection : null;
  const setActive = (selection: BoardSelection | null) => setActiveState({ ownerId: me?.id ?? null, selection });
  const lastBoardStorageKey = me?.id ? `lume-last-board:${me.id}` : null;
  const [forceBoardPicker, setForceBoardPicker] = useState(() => new URLSearchParams(window.location.search).get('seletor') === '1');
  const [editor, setEditor] = useState<StructureEditor>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [linkedTask, setLinkedTask] = useState<Task | null>(null);
  const [detailQuickAction, setDetailQuickAction] = useState<TaskQuickAction | 'checklist' | null>(null);
  const dragEndedAt = useRef(0);
  const boardCanvasRef = useRef<HTMLDivElement>(null);
  const boardPan = useRef<{ pointerId: number; startX: number; startScrollLeft: number } | null>(null);
  const [isBoardPanning, setIsBoardPanning] = useState(false);
  const [creating, setCreating] = useState<{ boardId?: string; section?: BoardSection } | null>(null);
  const [quickAddSectionId, setQuickAddSectionId] = useState<string | null>(null);
  const [collaborating, setCollaborating] = useState<{ kind: 'room' | 'board'; id: string; name: string } | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedTaskIds, setSelectedTaskIds] = useState<Set<string>>(() => new Set());
  const [bulkPending, setBulkPending] = useState(false);
  const [bulkProgress, setBulkProgress] = useState('');
  const [bulkResult, setBulkResult] = useState('');
  const [pendingBoardWrites, setPendingBoardWrites] = useState(0);
  const [pendingTaskPlacements, setPendingTaskPlacements] = useState<Map<string, TaskPlacement>>(() => new Map());
  const [pendingTaskMoveIds, setPendingTaskMoveIds] = useState<Set<string>>(() => new Set());
  const pendingTaskPlacementsRef = useRef(new Map<string, TaskPlacement>());
  const pendingTaskMoveCountsRef = useRef(new Map<string, number>());
  const boardWriteQueuesRef = useRef(new Map<string, Promise<void>>());
  const boardWriteCountsRef = useRef(new Map<string, number>());
  const boardWriteRevisionsRef = useRef(new Map<string, number>());
  const taskMoveRevisionsRef = useRef(new Map<string, number>());
  const sectionOrderRevisionsRef = useRef(new Map<string, number>());
  const { toast } = useToast();
  const taskDropTargetRef = useRef<TaskDropTarget | null>(null);
  const taskDropTargetMarkerRef = useRef<HTMLElement | null>(null);
  const dragHitTestFrameRef = useRef<number | null>(null);
  const pendingDragPointerRef = useRef<{ taskId: string; sectionId: string; element: EventTarget | null; y: number } | null>(null);
  const taskDragIdRef = useRef<string | null>(null);
  const taskDraggedSectionIdRef = useRef<string | null>(null);
  const taskDropHintSectionIdRef = useRef<string | null>(null);
  const touchTaskDragRef = useRef<{
    task: Task;
    pointerId: number;
    startX: number;
    startY: number;
    active: boolean;
    card: HTMLElement;
    handle: HTMLElement;
    preview: HTMLElement | null;
    previewWidth: number;
    previewHeight: number;
  } | null>(null);
  useEffect(() => () => {
    const drag = touchTaskDragRef.current;
    drag?.preview?.remove();
    drag?.card.classList.remove('opacity-35');
    if (drag?.handle.hasPointerCapture(drag.pointerId)) {
      drag.handle.releasePointerCapture(drag.pointerId);
    }
    touchTaskDragRef.current = null;
    document.documentElement.classList.remove('task-card-dragging');
  }, []);
  const draggedTaskOrderRef = useRef<{ sectionId: string; taskIds: string[] } | null>(null);
  const clearTaskDropTargetMarker = () => {
    const marker = taskDropTargetMarkerRef.current;
    if (marker) {
      marker.style.outline = '';
      marker.style.outlineOffset = '';
    }
    taskDropTargetMarkerRef.current = null;
    const sectionId = taskDropHintSectionIdRef.current;
    if (sectionId) {
      const section = document.querySelector<HTMLElement>(`[data-session-drop-id="${CSS.escape(sectionId)}"]`);
      const hint = section?.querySelector<HTMLElement>('[data-task-drop-hint]');
      if (section) {
        section.style.borderColor = section.dataset.sectionColor ? `${section.dataset.sectionColor}70` : '';
        section.style.backgroundColor = '';
        section.style.boxShadow = '';
      }
      if (hint) {
        hint.hidden = true;
        const text = hint.querySelector<HTMLElement>('[data-task-drop-hint-text]');
        if (text) text.textContent = '';
      }
      section?.closest<HTMLElement>('[data-session-reorder-id]')?.style.removeProperty('z-index');
    }
    taskDropHintSectionIdRef.current = null;
  };
  const showTaskDropTargetMarker = (target: TaskDropTarget | null) => {
    clearTaskDropTargetMarker();
    if (!target) return;
    const section = document.querySelector<HTMLElement>(`[data-session-drop-id="${CSS.escape(target.sectionId)}"]`);
    if (section) {
      const sourceSectionId = taskDraggedSectionIdRef.current;
      section.style.borderColor = 'hsl(var(--amber) / .75)';
      section.style.backgroundColor = 'hsl(var(--amber) / .08)';
      section.style.boxShadow = '0 0 0 2px hsl(var(--amber) / .12), 0 14px 32px hsl(24 55% 4% / .22)';
      section.closest<HTMLElement>('[data-session-reorder-id]')?.style.setProperty('z-index', '30');
      const hint = section.querySelector<HTMLElement>('[data-task-drop-hint]');
      if (hint) {
        const text = hint.querySelector<HTMLElement>('[data-task-drop-hint-text]');
        if (text) text.textContent = sourceSectionId === target.sectionId
          ? 'Solte para reorganizar nesta sessão'
          : `Solte aqui para mover para “${section.dataset.sectionName ?? 'esta sessão'}”`;
        hint.hidden = false;
      }
      taskDropHintSectionIdRef.current = target.sectionId;
    }
    const selector = target.beforeTaskId
      ? `[data-task-card-id="${CSS.escape(target.beforeTaskId)}"] article`
      : `[data-task-add-to-section="${CSS.escape(target.sectionId)}"]`;
    const marker = document.querySelector<HTMLElement>(selector);
    if (!marker) return;
    marker.style.outline = '2px solid hsl(var(--amber) / 0.8)';
    marker.style.outlineOffset = '2px';
    taskDropTargetMarkerRef.current = marker;
  };
  useEffect(() => {
    if (!forceBoardPicker) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get('seletor') !== '1') return;
    url.searchParams.delete('seletor');
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
  }, [forceBoardPicker]);
  useEffect(() => {
    if (!lastBoardStorageKey || roomsLoading || roomsError || forceBoardPicker || new URLSearchParams(window.location.search).has('tarefa')) return;
    const selectionExists = (selection: BoardSelection) => rooms.some((room) =>
      room.id === selection.roomId && room.boards.some((board) => board.id === selection.boardId));
    if (active) {
      if (selectionExists(active)) return;
      setActive(null);
      clearLastBoard(lastBoardStorageKey);
      return;
    }
    const previous = readLastBoard(lastBoardStorageKey);
    if (!previous) return;
    if (selectionExists(previous)) setActive(previous);
    else clearLastBoard(lastBoardStorageKey);
  }, [active, forceBoardPicker, lastBoardStorageKey, rooms, roomsError, roomsLoading]);
  const openBoard = (selection: BoardSelection) => {
    setForceBoardPicker(false);
    setActive(selection);
    setQuickAddSectionId(null);
    setSearch('');
    if (lastBoardStorageKey) writeLastBoard(lastBoardStorageKey, selection);
  };
  const warmBoardTasks = (boardId: string) => {
    void queryClient.prefetchQuery(getListTasksQueryOptions({ boardId }, {
      query: { staleTime: 60_000 },
    }));
  };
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
      clearTaskDropTargetMarker();
      taskDropTargetRef.current = null;
      taskDragIdRef.current = null;
      taskDraggedSectionIdRef.current = null;
    };
    const clearInboxDrag = () => {
      setDragId(null);
      setOver(null);
      clearTaskDropTargetMarker();
      taskDropTargetRef.current = null;
      taskDragIdRef.current = null;
      taskDraggedSectionIdRef.current = null;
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
  const pendingSessionMenuActionRef = useRef<
    | { kind: 'edit'; section: BoardSection }
    | { kind: 'delete'; section: BoardSection }
    | null
  >(null);
  const updateTask = useUpdateTask();
  const reorderSectionTasks = useReorderBoardSectionTasks();
  const updateRoom = useUpdateBoardRoom();
  const updateBoard = useUpdateBoard();
  const updateSection = useUpdateBoardSection();
  const isManager = me?.role === 'admin' || me?.role === 'operational';
  const activeRoom = active ? rooms.find((room) => room.id === active.roomId) : undefined;
  const activeBoard = activeRoom?.boards.find((board) => board.id === active?.boardId);
  useEffect(() => {
    setLuaBoardContext(activeBoard ? { boardId: activeBoard.id, boardName: activeBoard.name } : null);
  }, [activeBoard?.id, activeBoard?.name]);
  useEffect(() => () => setLuaBoardContext(null), []);
  const taskQueryParams = activeBoard
    ? { boardId: activeBoard.id }
    : taskLinkId
      ? { taskId: taskLinkId }
      : undefined;
  const taskQueryEnabled = Boolean(activeBoard || taskLinkId || search.trim());
  const taskQuery = useListTasks(taskQueryParams, {
    query: {
      enabled: taskQueryEnabled,
      queryKey: getListTasksQueryKey(taskQueryParams),
      staleTime: 60_000,
      refetchInterval: pendingBoardWrites ? false : 60_000,
    },
  });
  const { data: allTasks, isLoading: tasksLoading, isError: tasksError } = taskQuery;
  const tasks = useMemo(() => (allTasks ?? []).map((task) => {
    const placement = pendingTaskPlacements.get(task.id);
    return placement ? { ...task, ...placement } : task;
  }), [allTasks, pendingTaskPlacements]);
  const tasksById = useMemo(() => new Map(tasks.map((task) => [task.id, task])), [tasks]);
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
  const sectionTasksById = useMemo(() => {
    const grouped = new Map<string, Task[]>();
    for (const section of activeBoard?.sections ?? []) grouped.set(section.id, []);
    for (const task of tasks) {
      if (task.boardId !== activeBoard?.id || !task.sectionId) continue;
      grouped.get(task.sectionId)?.push(task);
    }
    for (const sectionTasks of grouped.values()) {
      sectionTasks.sort((a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt));
    }
    return grouped;
  }, [activeBoard?.id, activeBoard?.sections, tasks]);
  const unsectionedTasks = useMemo(() => tasks
    .filter((task) => task.boardId === activeBoard?.id && !task.sectionId)
    .sort((a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt)),
  [activeBoard?.id, tasks]);
  const allBoardTasks = useMemo(() => [...sectionTasksById.values()].flat().concat(unsectionedTasks), [sectionTasksById, unsectionedTasks]);
  const selectedTasks = useMemo(
    () => allBoardTasks.filter((task) => selectedTaskIds.has(task.id)),
    [allBoardTasks, selectedTaskIds],
  );
  const allBoardTasksSelected = allBoardTasks.length > 0 && selectedTasks.length === allBoardTasks.length;
  const boardTasks = useMemo(() => allBoardTasks.filter(matchesTaskSearch), [allBoardTasks, roomSearch]);
  const unsectionedBoardTasks = useMemo(() => unsectionedTasks.filter(matchesTaskSearch), [unsectionedTasks, roomSearch]);
  const detailTask = tasks.find((task) => task.id === detailId) ?? (linkedTask?.id === detailId ? linkedTask : null);
  const { archive } = useTaskActions();
  const openTaskDetails = (task: Task, action: TaskQuickAction | 'checklist' | null = null) => {
    setDetailQuickAction(action);
    setDetailId(task.id);
  };
  const completionPendingRef = useRef(new Set<string>());
  const toggleTaskCompletion = (task: Task) => {
    if (completionPendingRef.current.has(task.id) ||
      (pendingTaskMoveCountsRef.current.get(task.id) ?? 0) > 0 ||
      (updateTask.isPending && updateTask.variables?.id === task.id)) return;

    const current = queryClient.getQueryData<Task[]>(taskQuery.queryKey)?.find((item) => item.id === task.id) ?? task;
    const nextCompleted = !task.completed;
    completionPendingRef.current.add(task.id);
    void queryClient.cancelQueries({ queryKey: getListTasksQueryKey() });
    queryClient.setQueriesData<Task[]>({ queryKey: getListTasksQueryKey() }, (list) =>
      list?.map((item) => item.id === task.id ? { ...item, completed: nextCompleted } : item),
    );

    updateTask.mutate({
      id: task.id,
      data: { version: current.version, completed: nextCompleted },
    }, {
      onSuccess: async (updated) => {
        queryClient.setQueriesData<Task[]>({ queryKey: getListTasksQueryKey() }, (list) =>
          list?.map((item) => {
            if (item.id !== updated.id) return item;
            const placement = pendingTaskPlacementsRef.current.get(updated.id);
            return placement ? { ...updated, ...placement } : updated;
          }),
        );
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: getGetDashboardQueryKey() }),
          ...(updated.participantId ? [queryClient.invalidateQueries({ queryKey: getGetParticipantQueryKey(updated.participantId) })] : []),
        ]);
        completionPendingRef.current.delete(task.id);
        toast({
          title: updated.completed ? 'Tarefa concluída' : 'Tarefa reaberta',
          description: 'Ela permaneceu na mesma coluna.',
        });
      },
      onError: (error) => {
        queryClient.setQueriesData<Task[]>({ queryKey: getListTasksQueryKey() }, (list) =>
          list?.map((item) => item.id === task.id ? { ...item, completed: current.completed } : item),
        );
        completionPendingRef.current.delete(task.id);
        feedback.fail(error);
      },
    });
  };
  const toggleTaskDeterminant = (task: Task) => updateTask.mutate({
    id: task.id,
    data: { version: task.version, isDeterminant: !task.isDeterminant },
  }, {
    onSuccess: async (updated) => {
      queryClient.setQueriesData<Task[]>({ queryKey: getListTasksQueryKey() }, (current) =>
        current?.map((item) => item.id === updated.id ? updated : item),
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: getGetDashboardQueryKey() }),
        ...(updated.participantId ? [queryClient.invalidateQueries({ queryKey: getGetParticipantQueryKey(updated.participantId) })] : []),
      ]);
      feedback.done(task.isDeterminant ? 'Destaque removido' : 'Tarefa marcada como determinante');
    },
    onError: feedback.fail,
  });
  const toggleSelectedTask = (taskId: string) => {
    setBulkResult('');
    setSelectedTaskIds((current) => {
      const next = new Set(current);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  };
  const toggleAllBoardTasks = () => {
    setBulkResult('');
    setSelectedTaskIds(allBoardTasksSelected
      ? new Set()
      : new Set(allBoardTasks.map((task) => task.id)));
  };
  const runBulkTaskUpdates = async (
    progressLabel: string,
    successLabel: string,
    getPatch: (task: Task) => BulkTaskPatch | null,
    removeArchived = false,
  ) => {
    if (bulkPending) return;
    const requests = selectedTasks.flatMap((task) => {
      const patch = getPatch(task);
      return patch ? [{ task, patch }] : [];
    });
    if (!requests.length) {
      setBulkResult('Nenhuma alteração necessária.');
      feedback.done('Nenhuma alteração necessária');
      return;
    }

    setBulkPending(true);
    setBulkResult('');
    setBulkProgress(`${progressLabel} 0/${requests.length}…`);
    const succeeded: { task: Task; updated: Task }[] = [];
    const failures: { task: Task; error: unknown }[] = [];

    for (const [index, request] of requests.entries()) {
      try {
        const updated = await updateTask.mutateAsync({
          id: request.task.id,
          data: { version: request.task.version, ...request.patch },
        });
        succeeded.push({ task: request.task, updated });
      } catch (error) {
        failures.push({ task: request.task, error });
      }
      setBulkProgress(`${progressLabel} ${index + 1}/${requests.length}…`);
    }

    const successfulById = new Map(succeeded.map(({ task, updated }) => [task.id, updated]));
    queryClient.setQueriesData<Task[]>({ queryKey: getListTasksQueryKey() }, (current) => current?.flatMap((task) => {
      const updated = successfulById.get(task.id);
      if (!updated) return [task];
      return removeArchived ? [] : [updated];
    }));
    const participantIds = [...new Set(succeeded
      .map(({ updated }) => updated.participantId)
      .filter((id): id is string => Boolean(id)))];
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: getListTasksQueryKey() }),
      queryClient.invalidateQueries({ queryKey: getGetDashboardQueryKey() }),
      ...participantIds.map((id) => queryClient.invalidateQueries({ queryKey: getGetParticipantQueryKey(id) })),
    ]);

    setSelectedTaskIds(new Set(failures.map(({ task }) => task.id)));
    setSelectionMode(failures.length > 0);
    setBulkProgress('');
    const result = failures.length
      ? `${succeeded.length} concluídos; ${failures.length} falharam. Os que falharam continuam selecionados.`
      : `${successLabel}: ${succeeded.length} ${succeeded.length === 1 ? 'card' : 'cards'}.`;
    setBulkResult(result);
    setBulkPending(false);
    if (failures.length) feedback.fail(failures[0]!.error);
    else feedback.done(successLabel, result);
  };
  const applyBulkEdit = (change: { status?: TaskUpdateStatus; priority?: TaskUpdate['priority'] }) => {
    void runBulkTaskUpdates('Alterando cards', 'Cards alterados', (task) => {
      const patch: BulkTaskPatch = {};
      if (change.status && task.status !== change.status) patch.status = change.status;
      if (change.priority && task.priority !== change.priority) patch.priority = change.priority;
      return Object.keys(patch).length ? patch : null;
    });
  };
  const applyBulkMove = (sectionId: string) => {
    const destination = activeBoard?.sections.find((section) => section.id === sectionId);
    if (!activeBoard || !destination) return;
    void runBulkTaskUpdates('Movendo cards', `Cards movidos para ${destination.name}`, (task) =>
      task.sectionId === destination.id ? null : { boardId: activeBoard.id, sectionId: destination.id },
    );
  };
  const archiveBulkSelection = () => {
    void runBulkTaskUpdates('Arquivando cards', 'Cards arquivados', () => ({ archived: true }), true);
  };
  useEffect(() => {
    const url = new URL(window.location.href);
    const taskId = taskLinkId;
    if (!taskId || handledTaskLink.current === taskId || !me?.id || roomsLoading || roomsError || tasksLoading || tasksError) return;
    handledTaskLink.current = taskId;

    const task = tasks.find((item) => item.id === taskId);
    if (task) setLinkedTask(task);
    if (task?.boardId) {
      const room = rooms.find((item) => item.boards.some((board) => board.id === task.boardId));
      const board = room?.boards.find((item) => item.id === task.boardId);
      if (room && board) openBoard({ roomId: room.id, boardId: board.id });
    }
    if (task) openTaskDetails(task);

    url.searchParams.delete('tarefa');
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
  }, [me?.id, rooms, roomsError, roomsLoading, taskLinkId, tasks, tasksError, tasksLoading]);
  const canCreateTeamRoom = isManager;
  const confirmStructureDelete = () => {
    const target = deleteTarget;
    const preview = deletePreviewQuery.data;
    if (!target || !preview || preview.isDefault || deleteStructure.isPending) return;
    deleteStructure.mutate({
      kind: target.kind,
      id: target.id,
      data: { version: preview.version, expectedCounts: preview.counts },
    }, {
      onSuccess: () => {
        void Promise.all([
          queryClient.invalidateQueries({ queryKey: getListBoardRoomsQueryKey() }),
          queryClient.invalidateQueries({ queryKey: getListTasksQueryKey() }),
        ]);
        if ((target.kind === 'room' && active?.roomId === target.id) ||
          (target.kind === 'board' && active?.boardId === target.id)) {
          setActive(null);
          if (lastBoardStorageKey) clearLastBoard(lastBoardStorageKey);
        }
        setDeleteTarget(null);
        feedback.done(`${target.kind === 'room' ? 'Sala' : target.kind === 'board' ? 'Quadro' : 'Sessão'} excluída`);
      },
      onError: (error) => {
        feedback.fail(error);
        void deletePreviewQuery.refetch();
      },
    });
  };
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
      setForceBoardPicker(true);
      setActive(null);
      setQuickAddSectionId(null);
      setSearch('');
    };
    const restoreLastBoard = () => setForceBoardPicker(false);
    window.addEventListener('lume:open-board-picker', openPicker);
    window.addEventListener('lume:restore-last-board', restoreLastBoard);
    return () => {
      window.removeEventListener('lume:open-board-picker', openPicker);
      window.removeEventListener('lume:restore-last-board', restoreLastBoard);
    };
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
  const taskListWithPendingPlacements = (list: Task[] | undefined) => (list ?? []).map((item) => {
    const placement = pendingTaskPlacementsRef.current.get(item.id);
    return placement ? { ...item, ...placement } : item;
  });
  const setTaskPlacementOverrides = (updates: Iterable<[string, TaskPlacement]>, removeIds: Iterable<string> = []) => {
    const next = new Map(pendingTaskPlacementsRef.current);
    for (const id of removeIds) next.delete(id);
    for (const [id, placement] of updates) next.set(id, placement);
    pendingTaskPlacementsRef.current = next;
    setPendingTaskPlacements(next);
  };
  const clearTaskPlacementOverridesForBoard = (boardId: string) => {
    const next = new Map(pendingTaskPlacementsRef.current);
    for (const [id, placement] of next) {
      if (placement.boardId === boardId) {
        next.delete(id);
        taskMoveRevisionsRef.current.delete(id);
      }
    }
    pendingTaskPlacementsRef.current = next;
    setPendingTaskPlacements(next);
  };
  const nextBoardWriteRevision = (boardId: string) => {
    const revision = (boardWriteRevisionsRef.current.get(boardId) ?? 0) + 1;
    boardWriteRevisionsRef.current.set(boardId, revision);
    return revision;
  };
  const nextSectionOrderRevision = (sectionId: string) => {
    const revision = (sectionOrderRevisionsRef.current.get(sectionId) ?? 0) + 1;
    sectionOrderRevisionsRef.current.set(sectionId, revision);
    return revision;
  };
  const queueBoardWrite = (boardId: string, operation: () => Promise<void>) => {
    const count = (boardWriteCountsRef.current.get(boardId) ?? 0) + 1;
    boardWriteCountsRef.current.set(boardId, count);
    setPendingBoardWrites([...boardWriteCountsRef.current.values()].reduce((sum, value) => sum + value, 0));

    const previous = boardWriteQueuesRef.current.get(boardId) ?? Promise.resolve();
    const queued = previous.catch(() => undefined).then(operation).catch((error: unknown) => {
      feedback.fail(error);
    });
    boardWriteQueuesRef.current.set(boardId, queued);
    void queued.finally(async () => {
      const remaining = Math.max(0, (boardWriteCountsRef.current.get(boardId) ?? 1) - 1);
      if (remaining) boardWriteCountsRef.current.set(boardId, remaining);
      else boardWriteCountsRef.current.delete(boardId);
      setPendingBoardWrites([...boardWriteCountsRef.current.values()].reduce((sum, value) => sum + value, 0));

      if (boardWriteQueuesRef.current.get(boardId) !== queued) return;
      await queryClient.invalidateQueries({ queryKey: getListTasksQueryKey({ boardId }), exact: true });
      if (boardWriteQueuesRef.current.get(boardId) === queued) {
        boardWriteQueuesRef.current.delete(boardId);
        clearTaskPlacementOverridesForBoard(boardId);
      }
    }).catch((error: unknown) => feedback.fail(error));
    return queued;
  };
  const moveTaskToSection = (task: Task, section: BoardSection, beforeTaskId: string | null = null) => {
    if (task.sectionId === section.id) return;
    const tasksKey = taskQuery.queryKey;
    const cachedTasks = taskListWithPendingPlacements(queryClient.getQueryData<Task[]>(tasksKey));
    const destinationIds = getSectionTaskIds(section.id, cachedTasks);
    const appendedIds = [...destinationIds, task.id];
    const nextIds = beforeTaskId && destinationIds.includes(beforeTaskId)
      ? taskIdsWithCardBefore(appendedIds, task.id, beforeTaskId)
      : appendedIds;
    const orderRevision = beforeTaskId && destinationIds.includes(beforeTaskId)
      ? nextSectionOrderRevision(section.id)
      : null;
    const optimisticPositions = new Map(nextIds.map((id, position) => [id, position]));
    const placements = new Map<string, TaskPlacement>();
    for (const id of nextIds) {
      const current = cachedTasks.find((item) => item.id === id);
      if (!current) continue;
      placements.set(id, {
        boardId: section.boardId,
        sectionId: section.id,
        status: section.status,
        position: optimisticPositions.get(id) ?? current.position,
      });
    }
    setTaskPlacementOverrides(placements);
    const boardRevision = nextBoardWriteRevision(section.boardId);
    const taskRevision = (taskMoveRevisionsRef.current.get(task.id) ?? 0) + 1;
    taskMoveRevisionsRef.current.set(task.id, taskRevision);
    const movePendingCount = (pendingTaskMoveCountsRef.current.get(task.id) ?? 0) + 1;
    pendingTaskMoveCountsRef.current.set(task.id, movePendingCount);
    setPendingTaskMoveIds(new Set(pendingTaskMoveCountsRef.current.keys()));
    void queryClient.cancelQueries({ queryKey: tasksKey, exact: true });

    queueBoardWrite(section.boardId, async () => {
      const confirmedTasks = queryClient.getQueryData<Task[]>(tasksKey) ?? [];
      const currentTask = confirmedTasks.find((item) => item.id === task.id) ?? task;
      const confirmedDestinationIds = confirmedTasks
        .filter((item) => item.sectionId === section.id && item.id !== task.id)
        .sort((a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt))
        .map((item) => item.id);
      const confirmedAppendedIds = [...confirmedDestinationIds, task.id];
      const sourceTaskIds = currentTask.sectionId
        ? confirmedTasks
          .filter((item) => item.sectionId === currentTask.sectionId)
          .sort((a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt))
          .map((item) => item.id)
        : [];
      const confirmedNextIds = beforeTaskId && confirmedDestinationIds.includes(beforeTaskId)
        ? taskIdsWithCardBefore(confirmedAppendedIds, task.id, beforeTaskId)
        : confirmedAppendedIds;
      let updated: Task;
      try {
        updated = await updateTask.mutateAsync({
          id: task.id,
          data: { version: currentTask.version, boardId: section.boardId, sectionId: section.id },
        });
      } catch (error) {
        if (taskMoveRevisionsRef.current.get(task.id) === taskRevision) {
          setTaskPlacementOverrides(new Map([[task.id, {
            boardId: currentTask.boardId,
            sectionId: currentTask.sectionId,
            status: currentTask.status,
            position: currentTask.position,
          }]]));
          feedback.fail(error);
        }
        await queryClient.invalidateQueries({ queryKey: tasksKey, exact: true });
        return;
      }
      queryClient.setQueriesData<Task[]>({ queryKey: getListTasksQueryKey() }, (current) =>
        current?.map((item) => item.id === updated.id ? updated : item),
      );
      if (beforeTaskId && confirmedDestinationIds.includes(beforeTaskId)) {
        try {
          await reorderSectionTasks.mutateAsync({ id: section.id, data: { taskIds: confirmedNextIds } });
        } catch (error) {
          let restored = false;
          try {
            const reverted = await updateTask.mutateAsync({
              id: task.id,
              data: {
                version: updated.version,
                boardId: currentTask.boardId ?? section.boardId,
                ...(currentTask.sectionId ? { sectionId: currentTask.sectionId } : {}),
                status: currentTask.status,
              },
            });
            queryClient.setQueriesData<Task[]>({ queryKey: getListTasksQueryKey() }, (current) =>
              current?.map((item) => item.id === reverted.id ? reverted : item),
            );
            if (currentTask.sectionId && sourceTaskIds.length) {
              await reorderSectionTasks.mutateAsync({
                id: currentTask.sectionId,
                data: { taskIds: sourceTaskIds },
              });
            }
            restored = true;
          } catch {
            // The following refetch becomes the source of truth if compensation also fails.
          }
          await queryClient.invalidateQueries({ queryKey: tasksKey, exact: true });
          if (taskMoveRevisionsRef.current.get(task.id) === taskRevision) {
            const confirmed = queryClient.getQueryData<Task[]>(tasksKey)?.find((item) => item.id === task.id);
            if (restored && confirmed) {
              setTaskPlacementOverrides(new Map([[task.id, {
                boardId: confirmed.boardId,
                sectionId: confirmed.sectionId,
                status: confirmed.status,
                position: confirmed.position,
              }]]));
              toast({
                title: 'Movimento não salvo',
                description: 'O card voltou à posição anterior. Você pode tentar novamente.',
                variant: 'destructive',
              });
            } else {
              setTaskPlacementOverrides([], [task.id]);
              toast({
                title: 'Não foi possível salvar a posição',
                description: 'O quadro foi atualizado com a última posição confirmada. Você pode tentar novamente.',
                variant: 'destructive',
              });
            }
          }
          return;
        }
        if (taskMoveRevisionsRef.current.get(task.id) === taskRevision &&
          orderRevision !== null && sectionOrderRevisionsRef.current.get(section.id) === orderRevision) {
          const positions = new Map(confirmedNextIds.map((id, position) => [id, position]));
          const currentList = taskListWithPendingPlacements(queryClient.getQueryData<Task[]>(tasksKey));
          const confirmedPlacements = new Map<string, TaskPlacement>();
          for (const id of confirmedNextIds) {
            const current = currentList.find((item) => item.id === id);
            if (!current) continue;
            confirmedPlacements.set(id, {
              boardId: section.boardId,
              sectionId: section.id,
              status: section.status,
              position: positions.get(id) ?? current.position,
            });
          }
          setTaskPlacementOverrides(confirmedPlacements);
        }
        await queryClient.invalidateQueries({ queryKey: tasksKey, exact: true });
      }
      if (taskMoveRevisionsRef.current.get(task.id) === taskRevision &&
        boardWriteRevisionsRef.current.get(section.boardId) === boardRevision) {
        toast({ title: `Movida para ${section.name}` });
      }
    }).finally(() => {
      const remaining = Math.max(0, (pendingTaskMoveCountsRef.current.get(task.id) ?? 1) - 1);
      if (remaining) pendingTaskMoveCountsRef.current.set(task.id, remaining);
      else pendingTaskMoveCountsRef.current.delete(task.id);
      setPendingTaskMoveIds(new Set(pendingTaskMoveCountsRef.current.keys()));
    });
  };
  const getSectionTaskIds = (sectionId: string, current = taskListWithPendingPlacements(queryClient.getQueryData<Task[]>(taskQuery.queryKey) ?? tasks)) =>
    current.filter((item) => item.sectionId === sectionId)
      .sort((a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt))
      .map((item) => item.id);
  const applyTaskOrder = (sectionId: string, taskIds: string[]) => {
    const positions = new Map(taskIds.map((taskId, position) => [taskId, position]));
    const currentTasks = taskListWithPendingPlacements(queryClient.getQueryData<Task[]>(taskQuery.queryKey) ?? tasks);
    const placements = new Map<string, TaskPlacement>();
    for (const taskId of taskIds) {
      const current = currentTasks.find((item) => item.id === taskId);
      const position = positions.get(taskId);
      if (!current || position === undefined) continue;
      placements.set(taskId, { boardId: current.boardId, sectionId, status: current.status, position });
    }
    setTaskPlacementOverrides(placements);
  };
  const persistTaskOrder = (sectionId: string, taskIds: string[], rollbackIds: string[]) => {
    if (!activeBoard) return;
    const boardId = activeBoard.id;
    const boardRevision = nextBoardWriteRevision(boardId);
    const sectionRevision = nextSectionOrderRevision(sectionId);
    void queryClient.cancelQueries({ queryKey: taskQuery.queryKey, exact: true });
    queueBoardWrite(boardId, async () => {
      const confirmedTasks = queryClient.getQueryData<Task[]>(taskQuery.queryKey) ?? [];
      const confirmedIds = confirmedTasks
        .filter((task) => task.sectionId === sectionId)
        .sort((a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt))
        .map((task) => task.id);
      const confirmedIdSet = new Set(confirmedIds);
      const normalizedIds = [
        ...taskIds.filter((id) => confirmedIdSet.has(id)),
        ...confirmedIds.filter((id) => !taskIds.includes(id)),
      ];
      try {
        await reorderSectionTasks.mutateAsync({ id: sectionId, data: { taskIds: normalizedIds } });
      } catch (error) {
        if (sectionOrderRevisionsRef.current.get(sectionId) === sectionRevision) {
          applyTaskOrder(sectionId, confirmedIds.length ? confirmedIds : rollbackIds);
          feedback.fail(error);
        }
        await queryClient.invalidateQueries({ queryKey: taskQuery.queryKey, exact: true });
        return;
      }
      if (sectionOrderRevisionsRef.current.get(sectionId) === sectionRevision) {
        applyTaskOrder(sectionId, normalizedIds);
      }
      await queryClient.invalidateQueries({ queryKey: taskQuery.queryKey, exact: true });
      if (boardWriteRevisionsRef.current.get(boardId) === boardRevision &&
        sectionOrderRevisionsRef.current.get(sectionId) === sectionRevision) {
        toast({ title: 'Ordem dos cartões atualizada' });
      }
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
    clearTaskDropTargetMarker();
    pendingDragPointerRef.current = null;
    if (dragHitTestFrameRef.current !== null) {
      cancelAnimationFrame(dragHitTestFrameRef.current);
      dragHitTestFrameRef.current = null;
    }
    taskDragIdRef.current = task.id;
    taskDraggedSectionIdRef.current = task.sectionId;
    taskDropTargetRef.current = null;
    draggedTaskOrderRef.current = task.sectionId
      ? { sectionId: task.sectionId, taskIds: getSectionTaskIds(task.sectionId) }
      : null;
  };
  const updateTaskDragTarget = (target: TaskDropTarget | null) => {
    const previous = taskDropTargetRef.current;
    if (previous?.sectionId === target?.sectionId && previous?.beforeTaskId === target?.beforeTaskId) return;
    taskDropTargetRef.current = target;
    showTaskDropTargetMarker(target);
    const targetSectionId = target?.sectionId ?? null;
    if (!taskDragIdRef.current) {
      setOver((current) => current === targetSectionId ? current : targetSectionId);
    }
  };
  const finishTaskDrag = (task: Task, dropTarget: TaskDropTarget | null) => {
    const original = draggedTaskOrderRef.current;
    const finalDropTarget = dropTarget ?? taskDropTargetRef.current;
    pendingDragPointerRef.current = null;
    if (dragHitTestFrameRef.current !== null) {
      cancelAnimationFrame(dragHitTestFrameRef.current);
      dragHitTestFrameRef.current = null;
    }
    clearTaskDropTargetMarker();
    draggedTaskOrderRef.current = null;
    taskDropTargetRef.current = null;
    taskDragIdRef.current = null;
    taskDraggedSectionIdRef.current = null;
    dragEndedAt.current = Date.now();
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
  };
  const beginTouchTaskDrag = (task: Task, event: ReactPointerEvent<HTMLSpanElement>) => {
    if (event.pointerType === 'mouse' || selectionMode) return;
    const handle = event.currentTarget;
    const card = handle.closest<HTMLElement>('[data-task-card-id]')?.querySelector<HTMLElement>('article');
    if (!card) return;
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    touchTaskDragRef.current = {
      task,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      active: false,
      card,
      handle,
      preview: null,
      previewWidth: 0,
      previewHeight: 0,
    };
  };
  const moveTouchTaskDrag = (event: ReactPointerEvent<HTMLSpanElement>) => {
    const drag = touchTaskDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const distance = Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY);
    if (!drag.active && distance < 6) return;
    event.preventDefault();
    if (!drag.active) {
      drag.active = true;
      startTaskDrag(drag.task);
      drag.card.classList.add('opacity-35');
      document.documentElement.classList.add('task-card-dragging');
      const preview = drag.card.cloneNode(true) as HTMLElement;
      preview.removeAttribute('data-testid');
      preview.removeAttribute('data-task-card-id');
      preview.setAttribute('aria-hidden', 'true');
      preview.querySelectorAll('[id], [data-testid], button, a, input, textarea, select').forEach((element) => {
        element.removeAttribute('id');
        element.removeAttribute('data-testid');
        if (element instanceof HTMLButtonElement) element.disabled = true;
      });
      const rect = drag.card.getBoundingClientRect();
      drag.previewWidth = rect.width;
      drag.previewHeight = rect.height;
      Object.assign(preview.style, {
        position: 'fixed',
        left: '0',
        top: '0',
        width: `${rect.width}px`,
        height: `${rect.height}px`,
        boxSizing: 'border-box',
        margin: '0',
        transform: `translate3d(${event.clientX - rect.width / 2}px, ${event.clientY - rect.height / 2}px, 0)`,
        transition: 'none',
        opacity: '0.96',
        pointerEvents: 'none',
        zIndex: '9999',
        boxShadow: '0 16px 36px rgba(0, 0, 0, 0.38)',
        willChange: 'transform',
      });
      document.body.appendChild(preview);
      drag.preview = preview;
    }
    if (drag.preview) {
      drag.preview.style.transform = `translate3d(${event.clientX - drag.previewWidth / 2}px, ${event.clientY - drag.previewHeight / 2}px, 0)`;
    }
    updateTaskDragTarget(taskDropTargetAtPointer(event.nativeEvent, drag.task.id));
  };
  const endTouchTaskDrag = (event: ReactPointerEvent<HTMLSpanElement>, cancelled = false) => {
    const drag = touchTaskDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    touchTaskDragRef.current = null;
    if (drag.active) {
      drag.preview?.remove();
      if (cancelled) taskDropTargetRef.current = null;
      finishTaskDrag(
        drag.task,
        cancelled ? null : taskDropTargetAtPointer(event.nativeEvent, drag.task.id),
      );
      const card = drag.card;
      requestAnimationFrame(() => {
        card.classList.remove('opacity-35');
        document.documentElement.classList.remove('task-card-dragging');
      });
    }
    if (drag.handle.hasPointerCapture(event.pointerId)) {
      drag.handle.releasePointerCapture(event.pointerId);
    }
  };
  const canManageRoom = (room: BoardRoom) => room.canManage;
  const fullScreenBoardOpen = Boolean(activeBoard && activeRoom);
  useEffect(() => {
    setSelectionMode(false);
    setSelectedTaskIds(new Set());
    setBulkProgress('');
    setBulkResult('');
  }, [activeBoard?.id]);

  return (
    <div className={fullScreenBoardOpen
      ? 'flex h-full min-h-0 flex-col px-4 pt-4 pb-[calc(6rem+env(safe-area-inset-bottom))] md:px-6 md:pb-24 md:pt-5'
      : 'min-h-full px-4 py-5 pb-[calc(6rem+env(safe-area-inset-bottom))] md:px-8 md:py-8 md:pb-28'}>
      {!activeBoard || !activeRoom ? (
        <>
          <PageHeader eyebrow="Intenção em movimento" title="Quadros" lead="Organize seus compromissos em salas e abra cada quadro para acompanhar os próximos passos.">
            <Button data-testid="button-new-task" variant="outline" onClick={() => {
              const available = rooms.flatMap((room) => room.boards.map((board) => ({ room, board })));
              const target = available.find(({ room, board }) => room.visibility === 'private' && room.canManage && board.isDefault)
                ?? available.find(({ board }) => board.isDefault)
                ?? available.find(({ room }) => room.canManage)
                ?? available[0];
              setCreating({ boardId: target?.board.id });
            }}><Plus className="mr-1.5 h-4 w-4" />Nova tarefa</Button>
            <Button data-testid="button-new-room" onClick={() => setEditor({ kind: 'room' })} disabled={(workspace?.roomCount ?? 0) >= 4} title={(workspace?.roomCount ?? 0) >= 4 ? 'Limite de quatro salas atingido' : undefined}><Plus className="mr-1.5 h-4 w-4" />Nova sala</Button>
          </PageHeader>
          <div className="mb-5 flex flex-wrap items-center gap-3">
            <div className="relative min-w-[230px] flex-1 sm:max-w-sm"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input data-testid="input-search-boards" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar salas e quadros" className="bg-card pl-9" /></div>
            <div className="rounded-full border border-border px-3 py-2 text-xs text-muted-foreground"><span className="font-mono text-foreground">{workspace?.roomCount ?? 0}/4</span> salas <span className="mx-1.5">·</span><span className="font-mono text-foreground">{rooms.reduce((sum, room) => sum + room.boards.length, 0)}</span> quadros</div>
          </div>
          {roomsLoading ? <ListSkeleton rows={5} /> : roomsError ? <ErrorState onRetry={() => refetch()} /> : filteredRooms.length === 0 ? (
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
                        {!room.isDefault && <Button size="sm" variant="ghost" data-testid={`button-delete-room-${room.id}`} className="text-destructive hover:text-destructive" onClick={() => setDeleteTarget({ kind: 'room', id: room.id, name: room.name })}><Trash2 className="mr-1.5 h-3.5 w-3.5" />Excluir sala</Button>}
                        <Button size="sm" variant="outline" onClick={() => setEditor({ kind: 'board', roomId: room.id })} disabled={room.boards.length >= 10}><Plus className="mr-1.5 h-3.5 w-3.5" />Novo quadro</Button>
                      </div>}
                    </header>
                    {room.boards.length ? (
                      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,320px),1fr))] gap-4 p-3 md:p-4">
                        {room.boards.map((board, index) => {
                          const boardCount = allTasks?.filter((task) => task.boardId === board.id).length;
                          const boardManageable = manageable;
                          return (
                            <article key={board.id} data-testid={`board-tile-${board.id}`} className="group relative overflow-hidden rounded-xl border border-border bg-card/70 transition hover:-translate-y-0.5 hover:border-[hsl(var(--ember)/.35)]">
                               <button
                                 onPointerEnter={(event) => { if (event.pointerType !== 'touch') warmBoardTasks(board.id); }}
                                 onPointerDown={(event) => { if (event.pointerType === 'touch') warmBoardTasks(board.id); }}
                                 onFocus={() => warmBoardTasks(board.id)}
                                 onClick={() => openBoard({ roomId: room.id, boardId: board.id })}
                                 className="block w-full p-4 text-left"
                                 aria-label={`Abrir ${board.name}`}
                               >
                                <div className="mb-3 flex items-center justify-between">
                                  <span className="grid h-8 w-8 place-items-center rounded-lg" style={{ backgroundColor: `${board.fireColor}1f`, color: board.fireColor }}><BoardSymbolIcon symbol={board.iconKey} className="h-4 w-4" /></span>
                                  {boardCount !== undefined && <span className="font-mono text-[10px] text-muted-foreground">{boardCount} compromissos</span>}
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
                                {!board.isDefault && <Button size="icon" variant="ghost" data-testid={`button-delete-board-${board.id}`} className="h-7 w-7 text-destructive hover:text-destructive" aria-label={`Excluir quadro ${board.name}`} title="Excluir quadro" onClick={() => setDeleteTarget({ kind: 'board', id: board.id, name: board.name })}><Trash2 className="h-3.5 w-3.5" /></Button>}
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
            <button data-testid="button-back-to-boards" onClick={() => { setForceBoardPicker(true); setQuickAddSectionId(null); setActive(null); setSearch(''); }} className="mb-4 inline-flex items-center gap-2 text-xs text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" />Todos os quadros</button>
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="flex items-center gap-3">
                <span className="grid h-11 w-11 place-items-center rounded-xl" style={{ backgroundColor: `${activeBoard.fireColor}22`, color: activeBoard.fireColor }}><BoardSymbolIcon symbol={activeBoard.iconKey} className="h-5 w-5" /></span>
                <div><div className="eyebrow">{activeRoom.name}</div><h1 className="font-display mt-1 text-3xl font-normal">{activeBoard.name}</h1></div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input data-testid="input-search-tasks" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar tarefas" className="w-52 bg-card pl-9" /></div>
                <Button data-testid="button-new-task-board" size="sm" variant="outline" onClick={() => setCreating({ boardId: activeBoard.id })}><Plus className="mr-1.5 h-4 w-4" />Nova tarefa</Button>
                <Button size="sm" variant="outline" onClick={() => setCollaborating({ kind: 'board', id: activeBoard.id, name: activeBoard.name })}><Users className="mr-1.5 h-4 w-4" />Pessoas e etiquetas</Button>
                {canManageRoom(activeRoom) && <Button size="sm" variant="outline" onClick={() => setEditor({ kind: 'board', roomId: activeRoom.id, board: activeBoard })}><Settings2 className="mr-1.5 h-4 w-4" />Personalizar</Button>}
              </div>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">{activeBoard.sections.length} sessões · {boardTasks.length} compromissos · use dois dedos no trackpad para navegar · arraste cartões para movê-los.</p>
          </div>
          {tasksLoading ? <ListSkeleton rows={5} /> : activeBoard.sections.length === 0 && unsectionedBoardTasks.length === 0 ? (
            <EmptyState title="Este quadro está vazio" action={canManageRoom(activeRoom) ? <Button data-testid="button-create-first-session" onClick={() => setEditor({ kind: 'section', boardId: activeBoard.id })}><Plus className="mr-1.5 h-4 w-4" />Nova sessão</Button> : undefined}>Você pode criar uma tarefa agora sem abrir uma sessão. Se preferir, crie uma sessão quando quiser organizar seus cards.</EmptyState>
          ) : (
            <div data-testid="board-session-strip" className="flex w-max min-h-0 min-w-full flex-1 items-stretch gap-3 px-0.5 pb-3 pt-4">
            {unsectionedBoardTasks.length > 0 && <UnsectionedTaskColumn
              tasks={unsectionedBoardTasks}
              boardId={activeBoard.id}
              sections={activeBoard.sections}
              selectionMode={selectionMode}
              selectedTaskIds={selectedTaskIds}
              toggleSelectedTask={toggleSelectedTask}
              openTaskDetails={openTaskDetails}
              archive={archive}
              moveTaskToSection={(task, section) => moveTaskToSection(task, section)}
              toggleTaskDeterminant={toggleTaskDeterminant}
              isUpdating={(task) => pendingTaskMoveIds.has(task.id) || (updateTask.isPending && updateTask.variables?.id === task.id)}
              toggleTaskCompletion={toggleTaskCompletion}
            />}
            <Reorder.Group axis="x" values={orderedSections.map((section) => section.id)} onReorder={handleSessionReorder} role="list" aria-label="Sessões do quadro" className="flex w-max min-h-0 shrink-0 items-stretch gap-3">
              {orderedSections.map((section, index) => {
                const sectionTasks = sectionTasksById.get(section.id) ?? [];
                const columnTasks = sectionTasks.filter(matchesTaskSearch);
                return (
                  <ReorderableSession
                    key={section.id}
                    id={section.id}
                    reducedMotion={!!prefersReducedMotion}
                    onDragEnd={() => persistSectionOrder(sessionOrderRef.current)}
                  >
                    {(dragControls) => <section
                      role="group"
                      aria-label={section.name}
                      data-session-drop-id={section.id}
                      data-section-name={section.name}
                      data-section-color={section.color}
                      data-testid={`column-${section.id}`}
                      onDragOver={(event) => {
                        const activeTaskId = taskDragIdRef.current;
                        if (!activeTaskId || dragId?.startsWith('inbox:')) return;
                        event.preventDefault();
                        event.dataTransfer.dropEffect = 'move';
                        pendingDragPointerRef.current = {
                          taskId: activeTaskId,
                          sectionId: section.id,
                          element: event.target,
                          y: event.clientY,
                        };
                        if (dragHitTestFrameRef.current !== null) return;
                        dragHitTestFrameRef.current = requestAnimationFrame(() => {
                          dragHitTestFrameRef.current = null;
                          const pointer = pendingDragPointerRef.current;
                          pendingDragPointerRef.current = null;
                          if (!pointer) return;
                          const target = taskDropTargetAtElement(pointer.element, pointer.sectionId, pointer.y, pointer.taskId);
                          updateTaskDragTarget(target);
                        });
                      }}
                      className={cn('relative flex h-full min-h-0 w-full flex-col rounded-2xl border border-border bg-card/40 p-2.5 transition-[background-color,border-color,box-shadow] duration-200', over === section.id && dragId && 'border-[hsl(var(--amber)/.75)] bg-[hsl(var(--amber)/.08)] shadow-[0_0_0_2px_hsl(var(--amber)/.12),0_14px_32px_hsl(24_55%_4%/.22)]')} style={{ borderColor: over === section.id && dragId ? undefined : `${section.color}70` }}>
                    <span className="-mx-2.5 -mt-2.5 mb-2.5 h-1.5 shrink-0 rounded-t-2xl" style={{ background: `linear-gradient(90deg, ${section.color}, ${section.color}48)` }} aria-hidden="true" />
                      {over === section.id && dragId && <div aria-live="polite" className="pointer-events-none absolute inset-x-3 top-12 z-30 flex items-center justify-center gap-2 rounded-lg border border-[hsl(var(--amber)/.55)] bg-[hsl(var(--amber)/.16)] px-3 py-2 text-xs font-semibold text-foreground shadow-lg backdrop-blur-sm">
                        <GripVertical className="h-3.5 w-3.5 rotate-90 text-amber" />
                        Solte aqui para mover para “{section.name}”
                      </div>}
                      <div data-task-drop-hint aria-live="polite" hidden className="pointer-events-none absolute inset-x-3 top-12 z-30 flex items-center justify-center gap-2 rounded-lg border border-[hsl(var(--amber)/.55)] bg-[hsl(var(--amber)/.16)] px-3 py-2 text-xs font-semibold text-foreground shadow-lg backdrop-blur-sm">
                        <GripVertical className="h-3.5 w-3.5 rotate-90 text-amber" />
                        <span data-task-drop-hint-text />
                      </div>
                    <header className="mb-2 flex shrink-0 items-center gap-2 px-1.5 pt-1">
                      <span className={cn('h-2 w-2 shrink-0 rounded-full', section.status === 'progress' ? 'bg-amber' : section.status === 'done' ? 'bg-[hsl(150_35%_68%)]' : section.status === 'not_done' ? 'bg-[hsl(var(--ember))]' : 'bg-muted-foreground/55')} />
                      <h2 className="min-w-0 flex-1 truncate">
                        <button type="button" disabled={!canManageRoom(activeRoom)} onClick={() => {
                          setEditor({ kind: 'section', boardId: activeBoard.id, section });
                        }}
                          data-testid={`button-edit-section-name-${section.id}`}
                          title={canManageRoom(activeRoom) ? 'Editar sessão' : section.name}
                          className="max-w-full truncate rounded-md text-left font-display text-base font-semibold tracking-wide text-foreground transition-colors hover:text-amber focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default sm:text-lg enabled:cursor-pointer">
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
                        <DropdownMenuContent
                          align="end"
                          className="w-56"
                          onCloseAutoFocus={() => {
                            const action = pendingSessionMenuActionRef.current;
                            if (!action) return;
                            pendingSessionMenuActionRef.current = null;
                            requestAnimationFrame(() => {
                              if (action.kind === 'edit') {
                                setEditor({ kind: 'section', boardId: activeBoard.id, section: action.section });
                              } else {
                                setDeleteTarget({ kind: 'section', id: action.section.id, name: action.section.name });
                              }
                            });
                          }}
                        >
                          <DropdownMenuLabel>Opções da sessão</DropdownMenuLabel>
                          <DropdownMenuItem
                            data-testid={`menu-add-task-${section.id}`}
                            onSelect={() => setQuickAddSectionId(section.id)}
                          ><Plus className="mr-2 h-3.5 w-3.5" />Adicionar compromisso</DropdownMenuItem>
                          {canManageRoom(activeRoom) && <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem onSelect={() => { pendingSessionMenuActionRef.current = { kind: 'edit', section }; }}>
                              <Pencil className="mr-2 h-3.5 w-3.5" />Editar sessão
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuLabel className="eyebrow">Mover sessão</DropdownMenuLabel>
                            <DropdownMenuItem
                              aria-label={`Mover sessão ${section.name} para cima`}
                              data-testid={`menu-move-session-up-${section.id}`}
                              disabled={index === 0}
                              onSelect={() => moveSection(index, -1)}
                            ><ArrowUp className="mr-2 h-3.5 w-3.5" />Mover para cima</DropdownMenuItem>
                            <DropdownMenuItem
                              aria-label={`Mover sessão ${section.name} para baixo`}
                              data-testid={`menu-move-session-down-${section.id}`}
                              disabled={index === orderedSections.length - 1}
                              onSelect={() => moveSection(index, 1)}
                            ><ArrowDown className="mr-2 h-3.5 w-3.5" />Mover para baixo</DropdownMenuItem>
                            {!section.isDefault && <>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                data-testid={`menu-delete-session-${section.id}`}
                                className="text-destructive focus:text-destructive"
                                onSelect={() => { pendingSessionMenuActionRef.current = { kind: 'delete', section }; }}
                              ><Trash2 className="mr-2 h-3.5 w-3.5" />Excluir sessão</DropdownMenuItem>
                            </>}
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
                          selectionMode={selectionMode}
                          selected={selectedTaskIds.has(task.id)}
                          boardId={activeBoard.id}
                          sectionsSignature={sectionsSignature}
                          positionIndex={sectionTasks.findIndex((sectionTask) => sectionTask.id === task.id)}
                          taskCount={sectionTasks.length}
                          isReordering={reorderSectionTasks.isPending}
                          onDragStart={startTaskDrag}
                          onDragEnd={finishTaskDrag}
                        >
                          <div className="float-right -mr-1 -mt-1 ml-2 flex items-center gap-0.5">
                            {selectionMode ? (
                              <button
                                type="button"
                                role="checkbox"
                                aria-checked={selectedTaskIds.has(task.id)}
                                aria-label={`${selectedTaskIds.has(task.id) ? 'Desmarcar' : 'Selecionar'} card: ${task.title}`}
                                title={selectedTaskIds.has(task.id) ? 'Desmarcar card' : 'Selecionar card'}
                                data-testid={`button-select-task-${task.id}`}
                                onClick={(event) => { event.stopPropagation(); toggleSelectedTask(task.id); }}
                                className={cn(
                                  'grid h-11 w-11 shrink-0 place-items-center rounded-lg border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-8 sm:w-8',
                                  selectedTaskIds.has(task.id)
                                    ? 'border-amber bg-[hsl(var(--amber)/.16)] text-amber'
                                    : 'border-border text-muted-foreground hover:border-amber hover:text-amber',
                                )}
                              >{selectedTaskIds.has(task.id) && <Check className="h-4 w-4" />}</button>
                            ) : <>
                              <span
                                data-task-drag-handle
                                title="Segure e arraste para outra sessão"
                                aria-hidden="true"
                                onPointerDown={(event) => beginTouchTaskDrag(task, event)}
                                onPointerMove={moveTouchTaskDrag}
                                onPointerUp={endTouchTaskDrag}
                                onPointerCancel={(event) => endTouchTaskDrag(event, true)}
                                className="grid h-11 w-11 shrink-0 cursor-grab touch-none place-items-center rounded-md text-muted-foreground/70 transition hover:bg-secondary hover:text-amber active:cursor-grabbing sm:h-6 sm:w-6"
                              ><GripVertical className="h-4 w-4" /></span>
                              <TaskCardEditMenu
                                task={task}
                                boardId={activeBoard.id}
                                sections={activeBoard.sections}
                                positionIndex={sectionTasks.findIndex((sectionTask) => sectionTask.id === task.id)}
                                taskCount={sectionTasks.length}
                                isReordering={reorderSectionTasks.isPending}
                                onMove={moveTaskToSection}
                                onMovePosition={moveTaskWithinSection}
                                onArchive={() => archive(task)}
                                onOpen={openTaskDetails}
                                onToggleDeterminant={toggleTaskDeterminant}
                                isUpdating={pendingTaskMoveIds.has(task.id) || (updateTask.isPending && updateTask.variables?.id === task.id)}
                              />
                            </>}
                          </div>
                          {task.completed && <span className="mb-2 block text-[11px] font-medium text-emerald-300">Concluída</span>}
                          <div
                            role="button"
                            tabIndex={0}
                            aria-label={selectionMode
                              ? `${selectedTaskIds.has(task.id) ? 'Desmarcar' : 'Selecionar'} card: ${task.title}`
                              : `Ver detalhes de ${task.title}`}
                            aria-pressed={selectionMode ? selectedTaskIds.has(task.id) : undefined}
                            data-testid={selectionMode ? `button-select-card-body-${task.id}` : `button-task-details-${task.id}`}
                            className="cursor-pointer rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card"
                            onClick={(event) => {
                              if (!(event.target as HTMLElement).closest('a,button') && Date.now() - dragEndedAt.current > 250) {
                                if (selectionMode) toggleSelectedTask(task.id);
                                else openTaskDetails(task);
                              }
                            }}
                            onKeyDown={(event) => {
                              if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return;
                              event.preventDefault();
                              if (selectionMode) toggleSelectedTask(task.id);
                              else openTaskDetails(task);
                            }}
                          >
                            <TaskBody task={task} completion={!selectionMode ? <button type="button" role="checkbox" aria-checked={task.completed}
                              aria-label={task.completed ? `Reabrir tarefa: ${task.title}` : `Concluir tarefa: ${task.title}`}
                              data-testid={`button-complete-task-${task.id}`}
                              disabled={updateTask.isPending}
                               onClick={(event) => { event.stopPropagation(); toggleTaskCompletion(task); }}
                               className={cn('task-completion-control grid h-6 w-6 shrink-0 place-items-center rounded-full border border-amber/70 text-amber hover:border-emerald-400 hover:bg-emerald-500/20 hover:text-emerald-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-default', task.completed && 'border-emerald-400 bg-emerald-500/20 text-emerald-300')}>
                              {pendingTaskMoveIds.has(task.id) || (updateTask.isPending && updateTask.variables?.id === task.id) ? <Loader2 className="h-4 w-4 animate-spin" /> : task.completed ? <Check className="h-4 w-4" /> : null}
                            </button> : null} />
                          </div>
                        </DraggableTaskCard>
                      ))}
                      {!columnTasks.length && <div className="rounded-xl border border-dashed border-border/80 px-3 py-5 text-center text-[11px] text-muted-foreground">Sem compromissos nesta sessão.</div>}
                      {quickAddSectionId === section.id ? (
                        <QuickTaskComposer
                          boardId={activeBoard.id}
                          section={section}
                          isParticipant={me?.role === 'participant' || !me}
                          onClose={() => setQuickAddSectionId(null)}
                        />
                      ) : (
                        <button type="button" data-testid={`button-add-task-${section.id}`} data-task-add-to-section={section.id} onClick={() => setQuickAddSectionId(section.id)}
                          className="group/add flex w-full shrink-0 items-center gap-3 rounded-xl border border-dashed border-[hsl(var(--amber)/.35)] bg-[hsl(var(--amber)/.035)] px-3 py-3 text-left transition duration-200 hover:-translate-y-0.5 hover:border-[hsl(var(--amber)/.7)] hover:bg-[hsl(var(--amber)/.08)] hover:shadow-[0_8px_24px_hsl(24_35%_3%/.16)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber">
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
      {activeBoard && activeRoom && allBoardTasks.length > 0 && (
        <div className="-mx-4 mt-2 flex shrink-0 border-t border-border/60 bg-background/95 px-4 py-2 backdrop-blur-md md:-mx-6 md:px-6" data-testid="board-bulk-actions-dock">
          <BoardBulkActions
            key={activeBoard.id}
            active={selectionMode}
            selectedCount={selectedTasks.length}
            totalCount={allBoardTasks.length}
            allSelected={allBoardTasksSelected}
            sections={activeBoard.sections}
            pending={bulkPending}
            progress={bulkProgress}
            result={bulkResult}
            onStart={() => { setSelectionMode(true); setBulkResult(''); }}
            onCancel={() => { setSelectionMode(false); setSelectedTaskIds(new Set()); }}
            onToggleAll={toggleAllBoardTasks}
            onApplyChange={applyBulkEdit}
            onApplyMove={applyBulkMove}
            onArchive={archiveBulkSelection}
          />
        </div>
      )}
      <StructureDialog key={editorKey} editor={editor} rooms={rooms} canCreateTeamRoom={canCreateTeamRoom} onClose={() => setEditor(null)} />
      <StructureDeleteDialog
        target={deleteTarget}
        preview={deletePreviewQuery.data}
        isLoading={deletePreviewQuery.isLoading}
        isError={deletePreviewQuery.isError}
        isPending={deleteStructure.isPending}
        onClose={() => setDeleteTarget(null)}
        onRetry={() => { void deletePreviewQuery.refetch(); }}
        onConfirm={confirmStructureDelete}
      />
      <BoardCollaborationDialog resource={collaborating} open={!!collaborating} onOpenChange={(open) => !open && setCollaborating(null)} />
      <TaskDetailsDialog
        task={detailTask}
        initialAction={detailQuickAction}
        board={activeBoard}
        boardName={activeBoard?.name}
        sectionName={activeBoard?.sections.find((section) => section.id === detailTask?.sectionId)?.name}
        isCompleting={updateTask.isPending && updateTask.variables?.id === detailTask?.id}
        onToggleCompletion={toggleTaskCompletion}
        onClose={() => { setDetailId(null); setDetailQuickAction(null); }}
      />
      <TaskDialog
        open={!!creating}
        onOpenChange={(open) => !open && setCreating(null)}
        boardId={creating?.boardId}
        sectionId={creating?.section?.id}
        initialStatus={creating?.section?.status}
      />
    </div>
  );
}
