import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { motion, useDragControls, useReducedMotion } from 'framer-motion';
import { ArrowRight, CheckCircle2, ChevronDown, Circle, Clock3, GripVertical, Inbox, LockKeyhole, Plus, Trash2, X } from 'lucide-react';
import {
  getListBoardRoomsQueryKey, getListInboxItemsQueryKey, getListTasksQueryKey,
  useCreateInboxItem, useDeleteInboxItem, useListBoardRooms, useListInboxItems,
  useMoveInboxItemToBoard, useUpdateInboxItem, type Board, type BoardSection, type InboxItem,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { EmptyState, ErrorState } from '@/components/lume-ui';
import { fAgo, useMutationFeedback } from '@/lib/lume';

type Destination = { board: Board; section: BoardSection; roomName: string };

function inboxDropTargetAtPointer(event: MouseEvent | TouchEvent | PointerEvent, itemId: string) {
  const pointer = event as PointerEvent;
  const touch = (event as TouchEvent).touches?.[0] ?? (event as TouchEvent).changedTouches?.[0];
  const x = typeof pointer.clientX === 'number' ? pointer.clientX : touch?.clientX;
  const y = typeof pointer.clientY === 'number' ? pointer.clientY : touch?.clientY;
  if (x === undefined || y === undefined) return null;
  const target = document.elementsFromPoint(x, y).find((element) => !element.closest(`[data-inbox-card-id="${itemId}"]`));
  return target?.closest<HTMLElement>('[data-session-drop-id]')?.dataset.sessionDropId ?? null;
}

function CaptureComposer() {
  const [expanded, setExpanded] = useState(true);
  const [title, setTitle] = useState('');
  const formRef = useRef<HTMLFormElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const titleRef = useRef(title);
  const pendingRef = useRef(false);
  const create = useCreateInboxItem();
  const queryClient = useQueryClient();
  const feedback = useMutationFeedback();
  titleRef.current = title;
  pendingRef.current = create.isPending;

  const submit = (keepOpen: boolean) => {
    const cleanTitle = titleRef.current.trim();
    if (!cleanTitle || pendingRef.current) return;
    pendingRef.current = true;
    create.mutate({ data: { title: cleanTitle } }, {
      onSuccess: () => {
        void queryClient.invalidateQueries({ queryKey: getListInboxItemsQueryKey() });
        setTitle('');
        titleRef.current = '';
        if (!keepOpen) setExpanded(false);
        if (keepOpen) requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
      },
      onError: (error) => { feedback.fail(error); setExpanded(true); },
      onSettled: () => { pendingRef.current = false; },
    });
  };

  useEffect(() => {
    const focusFrame = requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
    const outside = (event: PointerEvent) => {
      if (formRef.current?.contains(event.target as Node)) return;
      if (pendingRef.current) return;
      if (titleRef.current.trim()) submit(false);
      else setExpanded(false);
    };
    document.addEventListener('pointerdown', outside, true);
    return () => {
      cancelAnimationFrame(focusFrame);
      document.removeEventListener('pointerdown', outside, true);
    };
  }, []);

  return (
    <form ref={formRef} data-testid="form-quick-add-inbox" onSubmit={(event) => { event.preventDefault(); submit(true); }} className="relative rounded-2xl border border-[hsl(var(--amber)/.35)] bg-card/80 p-2 shadow-[0_14px_35px_-28px_hsl(var(--ember)/.65)]">
      {!expanded ? <button type="button" data-testid="button-expand-inbox-composer" onClick={() => { setExpanded(true); requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true })); }} className="flex min-h-14 w-full items-center gap-3 rounded-xl px-2 text-left text-sm text-muted-foreground transition-colors hover:bg-secondary/50 hover:text-foreground"><span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[hsl(var(--amber)/.10)] text-amber"><Plus className="h-5 w-5" /></span>Nova tarefa ou ideia</button> : <>
      <label className="sr-only" htmlFor="quick-inbox-title">Adicionar tarefa ou ideia à caixa de entrada</label>
      <div className="flex items-center gap-2">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[hsl(var(--amber)/.10)] text-amber"><Plus className="h-5 w-5" /></span>
        <Input ref={inputRef} id="quick-inbox-title" data-testid="input-quick-inbox-title" maxLength={250} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Anote uma tarefa ou ideia…" disabled={create.isPending} className="h-12 border-0 bg-transparent text-base shadow-none focus-visible:ring-0" />
        <Button data-testid="button-add-inbox-item" type="submit" disabled={!title.trim() || create.isPending} className="min-h-10 shrink-0 px-3 sm:px-4">{create.isPending ? 'Salvando…' : <><span className="hidden sm:inline">Adicionar</span><Plus className="sm:hidden" /></>}</Button>
      </div>
      <div className="flex items-center justify-between pl-12 pr-2 pb-1 text-[11px] text-muted-foreground">
        <span role="status" aria-live="polite">{create.isPending ? 'Salvando na sua caixa…' : 'Enter adiciona · fica privado até você mover.'}</span>
        <span className="hidden items-center gap-1 sm:inline-flex"><LockKeyhole className="h-3 w-3" /> Privada</span>
      </div>
      </>}
    </form>
  );
}

function MoveDialog({ item, destinations, loading, error, onClose, onMove, pending }: {
  item: InboxItem | null; destinations: Destination[]; loading: boolean; error: boolean;
  onClose: () => void; onMove: (item: InboxItem, boardId: string, sectionId: string) => void; pending: boolean;
}) {
  const [selected, setSelected] = useState('');
  useEffect(() => { setSelected(''); }, [item?.id]);
  const availableDestinations = destinations.filter((entry) => !item?.completed || entry.section.status === 'done');
  const destination = availableDestinations.find((entry) => `${entry.board.id}:${entry.section.id}` === selected);
  return (
    <Dialog open={!!item} onOpenChange={(open) => !open && onClose()}>
      <DialogContent data-testid="dialog-move-inbox-item" className="border-border bg-popover sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display text-2xl font-normal">Levar para um quadro</DialogTitle>
          <DialogDescription>Este pensamento deixa de ser privado e vira um compromisso visível à equipe na sessão escolhida.</DialogDescription>
        </DialogHeader>
        <div className="rounded-xl border border-border bg-background/60 px-3 py-2.5 text-sm leading-relaxed">{item?.title}</div>
        {loading ? <div className="space-y-2 py-2" aria-label="Carregando quadros"><div className="h-11 animate-pulse rounded-lg bg-secondary" /><div className="h-11 animate-pulse rounded-lg bg-secondary" /></div> :
          error ? <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive-foreground">Não foi possível carregar os quadros. Feche e tente novamente.</p> :
          destinations.length === 0 ? <p className="rounded-lg border border-border bg-secondary/40 p-3 text-sm text-muted-foreground">Nenhuma sessão disponível nos quadros acessíveis.</p> :
          availableDestinations.length === 0 ? <p className="rounded-lg border border-border bg-secondary/40 p-3 text-sm text-muted-foreground">Não há uma sessão Feito disponível. Reabra a tarefa para movê-la para outra sessão.</p> :
          <label className="block space-y-1.5 text-sm"><span>{item?.completed ? 'Sessão Feito' : 'Quadro e sessão'}</span><span className="relative block"><select data-testid="select-inbox-destination" value={selected} onChange={(event) => setSelected(event.target.value)} className="h-11 w-full appearance-none rounded-lg border border-input bg-background px-3 pr-9 text-sm"><option value="">Escolha onde continuar</option>{availableDestinations.map(({ board, section, roomName }) => <option key={`${board.id}:${section.id}`} value={`${board.id}:${section.id}`}>{roomName} / {board.name} · {section.name}</option>)}</select><ChevronDown className="pointer-events-none absolute right-3 top-3 h-4 w-4 text-muted-foreground" /></span></label>}
        <DialogFooter className="gap-2">
          <Button type="button" variant="ghost" data-testid="button-cancel-move-inbox" onClick={onClose}>Manter privado</Button>
          <Button type="button" data-testid="button-confirm-move-inbox" disabled={!item || !destination || pending} onClick={() => item && destination && onMove(item, destination.board.id, destination.section.id)}>
            {pending ? 'Movendo…' : <>{item?.completed ? 'Mover como concluída' : 'Mover para equipe'} <ArrowRight className="h-4 w-4" /></>}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function InboxCard({ item, onDelete, onMove, saving, deleting, onDragStart, onDragTarget, onDragEnd }: {
  item: InboxItem;
  onDelete: (item: InboxItem) => void;
  onMove: (item: InboxItem) => void;
  saving: boolean;
  deleting: boolean;
  onDragStart: (item: InboxItem) => void;
  onDragTarget: (item: InboxItem, sectionId: string | null) => void;
  onDragEnd: (item: InboxItem, sectionId: string | null) => void;
}) {
  const [title, setTitle] = useState(item.title);
  const latest = useRef(item);
  const queryClient = useQueryClient();
  const update = useUpdateInboxItem();
  const feedback = useMutationFeedback();
  const controls = useDragControls();
  const prefersReducedMotion = useReducedMotion();
  useEffect(() => { setTitle(item.title); latest.current = item; }, [item.id, item.version, item.title]);

  const save = () => {
    const clean = title.trim();
    if (!clean || clean === item.title || update.isPending) {
      if (!clean) setTitle(item.title);
      return;
    }
    update.mutate({ id: item.id, data: { version: item.version, title: clean } }, {
      onSuccess: (updated) => {
        latest.current = { ...latest.current, title: clean, version: updated.version };
        void queryClient.invalidateQueries({ queryKey: getListInboxItemsQueryKey() });
      },
      onError: (error) => { feedback.fail(error); setTitle(item.title); },
    });
  };
  const toggleCompletion = () => {
    if (saving || deleting || update.isPending) return;
    const completed = !item.completed;
    update.mutate({ id: item.id, data: { version: item.version, completed } }, {
      onSuccess: (updated) => {
        latest.current = updated;
        void queryClient.invalidateQueries({ queryKey: getListInboxItemsQueryKey() });
        feedback.done(completed ? 'Tarefa concluída' : 'Tarefa reaberta');
      },
      onError: feedback.fail,
    });
  };
  const startDrag = (event: ReactPointerEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    if (saving || update.isPending || item.completed) {
      event.stopPropagation();
      return;
    }
    if (target.closest('[data-inbox-drag-handle]')) {
      event.stopPropagation();
      controls.start(event);
      return;
    }
    if (target.closest('button,a,input,textarea,select,[role="checkbox"]')) {
      event.stopPropagation();
      return;
    }
    event.stopPropagation();
    controls.start(event);
  };
  return (
    <motion.article
      drag={!saving && !update.isPending && !item.completed}
      dragControls={controls}
      dragListener={false}
      dragMomentum={false}
      dragElastic={0.08}
      onPointerDown={startDrag}
      onDragStart={() => onDragStart(item)}
      onDrag={(event) => onDragTarget(item, inboxDropTargetAtPointer(event, item.id))}
      onDragEnd={(event) => onDragEnd(item, inboxDropTargetAtPointer(event, item.id))}
      whileDrag={prefersReducedMotion ? undefined : { scale: 1.035, rotate: -0.7, zIndex: 60, boxShadow: '0 18px 42px hsl(24 35% 3% / .48)' }}
      data-inbox-card-id={item.id}
      data-testid={`card-inbox-${item.id}`}
      className={`group relative rounded-2xl border border-border/90 bg-card/75 p-3 transition-[border-color,background-color] duration-200 hover:border-[hsl(var(--amber)/.3)] hover:bg-card sm:p-4 ${item.completed ? 'opacity-80' : ''}`}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            role="checkbox"
            aria-checked={item.completed}
            aria-label={item.completed ? `Reabrir tarefa: ${item.title}` : `Concluir tarefa: ${item.title}`}
            title={item.completed ? 'Reabrir tarefa' : 'Concluir tarefa'}
            data-testid={`button-toggle-inbox-${item.id}`}
            disabled={saving || deleting || update.isPending}
            onClick={toggleCompletion}
            className={`grid h-8 w-8 shrink-0 place-items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber ${item.completed ? 'text-emerald-300 hover:bg-emerald-500/10' : 'text-muted-foreground hover:bg-emerald-500/10 hover:text-emerald-300'}`}
          >{item.completed ? <CheckCircle2 className="h-5 w-5" /> : <Circle className="h-5 w-5" />}</button>
          <span className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[.1em] text-muted-foreground"><Clock3 className="h-3.5 w-3.5" />{fAgo(item.createdAt)}</span>
        </div>
        <div className="flex items-center gap-1">
          <button type="button" disabled={saving || update.isPending || item.completed} data-inbox-drag-handle data-testid={`button-drag-inbox-${item.id}`} aria-label={`Segure para arrastar ${item.title} até uma sessão do quadro`} title={item.completed ? 'Reabra para arrastar para outra sessão' : 'Segure e arraste para uma sessão do quadro'} className="grid h-8 w-8 touch-none place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-secondary hover:text-amber active:cursor-grabbing disabled:opacity-40">
            <GripVertical className="h-4 w-4" />
          </button>
          <button type="button" data-testid={`button-delete-inbox-${item.id}`} aria-label={`Excluir: ${item.title}`} title="Excluir" disabled={deleting || update.isPending} onClick={() => onDelete(item)} className="grid h-8 w-8 place-items-center rounded-lg text-muted-foreground opacity-70 transition-colors hover:bg-destructive/10 hover:text-destructive disabled:opacity-40 sm:opacity-0 sm:group-hover:opacity-100 sm:focus:opacity-100"><Trash2 className="h-4 w-4" /></button>
        </div>
      </div>
      <label className="sr-only" htmlFor={`inbox-title-${item.id}`}>Editar pensamento</label>
      <textarea id={`inbox-title-${item.id}`} data-testid={`input-inbox-title-${item.id}`} value={title} onChange={(event) => setTitle(event.target.value)} onBlur={save} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); event.currentTarget.blur(); } if (event.key === 'Escape') { setTitle(item.title); event.currentTarget.blur(); } }} maxLength={250} rows={Math.min(4, Math.max(1, title.split('\n').length))} className={`min-h-10 w-full resize-none bg-transparent p-0 text-[15px] font-medium leading-relaxed outline-none placeholder:text-muted-foreground focus:ring-0 ${item.completed ? 'text-muted-foreground line-through' : 'text-foreground'}`} aria-label={`Editar pensamento: ${item.title}`} />
      <div className="mt-3 flex items-center justify-between gap-2 border-t border-border/70 pt-3">
        <span role="status" className="text-[11px] text-muted-foreground">{saving ? 'Movendo…' : update.isPending ? 'Salvando…' : item.completed ? 'Concluída · privada' : <><LockKeyhole className="mr-1 inline h-3 w-3" />Privada</>}</span>
        <Button data-testid={`button-move-inbox-${item.id}`} size="sm" variant="outline" onClick={() => onMove(item)} disabled={saving || deleting || update.isPending} className="min-h-9 gap-1.5 px-2.5 text-xs">Mover <ArrowRight className="h-3.5 w-3.5" /></Button>
      </div>
    </motion.article>
  );
}

export default function InboxPage({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const feedback = useMutationFeedback();
  const inbox = useListInboxItems();
  const workspace = useListBoardRooms();
  const remove = useDeleteInboxItem();
  const move = useMoveInboxItemToBoard();
  const [moving, setMoving] = useState<InboxItem | null>(null);
  const [deleting, setDeleting] = useState<InboxItem | null>(null);
  const [showCompleted, setShowCompleted] = useState(false);
  const items = inbox.data ?? [];
  const openItems = items.filter((item) => !item.completed);
  const completedItems = items.filter((item) => item.completed);
  const destinations = useMemo(() => (workspace.data?.rooms ?? []).flatMap((room) => room.boards.flatMap((board) => board.sections.map((section) => ({ board, section, roomName: room.name })))), [workspace.data]);
  const renderCards = (cards: InboxItem[]) => cards.map((item) => <InboxCard
    key={item.id}
    item={item}
    onDelete={setDeleting}
    onMove={setMoving}
    onDragStart={(dragged) => announceDragTarget(dragged, null)}
    onDragTarget={announceDragTarget}
    onDragEnd={finishDrag}
    saving={move.isPending}
    deleting={remove.isPending && remove.variables?.id === item.id}
  />);

  const confirmDelete = () => {
    if (!deleting) return;
    remove.mutate({ id: deleting.id }, {
      onSuccess: () => { void queryClient.invalidateQueries({ queryKey: getListInboxItemsQueryKey() }); setDeleting(null); },
      onError: feedback.fail,
    });
  };
  const confirmMove = (item: InboxItem, boardId: string, sectionId: string) => move.mutate({ id: item.id, data: { version: item.version, boardId, sectionId } }, {
    onSuccess: () => {
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: getListInboxItemsQueryKey() }),
        queryClient.invalidateQueries({ queryKey: getListTasksQueryKey() }),
        queryClient.invalidateQueries({ queryKey: getListBoardRoomsQueryKey() }),
      ]);
      setMoving(null);
      feedback.done('Compromisso movido para o quadro');
    },
    onError: feedback.fail,
  });
  const announceDragTarget = (item: InboxItem, sectionId: string | null) => {
    window.dispatchEvent(new CustomEvent('lume:inbox-drag-target', { detail: { itemId: item.id, sectionId } }));
  };
  const finishDrag = (item: InboxItem, sectionId: string | null) => {
    window.dispatchEvent(new Event('lume:inbox-drag-end'));
    const destination = destinations.find((entry) => entry.section.id === sectionId);
    if (destination) confirmMove(item, destination.board.id, destination.section.id);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-border/80 px-3 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[hsl(var(--amber)/.11)] text-amber"><Inbox className="h-4.5 w-4.5" /></span>
          <h2 className="truncate font-display text-lg font-semibold">Caixa de entrada</h2>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <span className="hidden items-center gap-1 rounded-full border border-[hsl(var(--amber)/.22)] bg-[hsl(var(--amber)/.06)] px-2 py-1 text-[10px] text-foreground/80 sm:inline-flex"><LockKeyhole className="h-3 w-3 text-amber" />Privada</span>
          <button type="button" data-testid="button-close-inbox" aria-label="Fechar caixa de entrada" title="Fechar caixa de entrada" onClick={onClose} className="grid h-9 w-9 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"><X className="h-4 w-4" /></button>
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        <section aria-label="Captura rápida" className="sticky top-0 z-10 mb-4 bg-[hsl(24_10%_10%/.98)] pb-3">
          <CaptureComposer />
        </section>
        <section aria-labelledby="inbox-list-heading">
          <div className="mb-3 flex items-end justify-between gap-2 border-b border-border/70 pb-2">
            <h3 id="inbox-list-heading" className="font-display text-lg font-semibold">A fazer</h3>
            <span data-testid="text-inbox-count" className="rounded-full border border-border bg-card/60 px-2.5 py-1 font-mono text-[11px] text-muted-foreground">{openItems.length}</span>
          </div>
          {inbox.isLoading ? <div className="grid gap-3" aria-label="Carregando caixa de entrada">{[0, 1, 2].map((index) => <div key={index} className="h-32 animate-pulse rounded-2xl border border-border/60 bg-card/50" />)}</div> :
          inbox.isError ? <ErrorState message="Não foi possível carregar sua caixa de entrada." onRetry={() => { void inbox.refetch(); }} /> :
          items.length === 0 ? <EmptyState title="Sua caixa está vazia" action={<button type="button" data-testid="button-empty-inbox-focus" onClick={() => document.querySelector<HTMLButtonElement>('[data-testid="button-expand-inbox-composer"]')?.click()} className="inline-flex min-h-10 items-center gap-2 rounded-full border border-[hsl(var(--amber)/.32)] px-3 text-xs text-amber transition-colors hover:bg-[hsl(var(--amber)/.08)]"><Inbox className="h-4 w-4" />Adicionar tarefa</button>}>Anote uma tarefa ou ideia. Só você vê até decidir movê-la para um quadro.</EmptyState> :
          <div className="space-y-4">
            {openItems.length ? <div className="grid gap-3" data-testid="list-inbox-items">{renderCards(openItems)}</div> :
              <p className="rounded-xl border border-dashed border-border px-4 py-5 text-center text-sm text-muted-foreground">Tudo concluído. Você pode reabrir uma tarefa em Concluídas.</p>}
            {completedItems.length > 0 && <section className="overflow-hidden rounded-xl border border-border/70">
              <button
                type="button"
                data-testid="button-toggle-completed-inbox"
                aria-expanded={showCompleted}
                onClick={() => setShowCompleted((value) => !value)}
                className="flex min-h-12 w-full items-center justify-between gap-3 px-3 text-left text-sm font-medium transition-colors hover:bg-secondary/40"
              >
                <span className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4 text-emerald-300" />Concluídas <span className="font-mono text-xs text-muted-foreground">{completedItems.length}</span></span>
                <ChevronDown className={`h-4 w-4 text-muted-foreground transition-transform ${showCompleted ? 'rotate-180' : ''}`} />
              </button>
              {showCompleted && <div className="grid gap-3 border-t border-border/70 bg-background/20 p-3" data-testid="list-completed-inbox-items">{renderCards(completedItems)}</div>}
            </section>}
          </div>}
        </section>
      </div>
      <MoveDialog item={moving} destinations={destinations} loading={workspace.isLoading} error={workspace.isError} onClose={() => setMoving(null)} onMove={confirmMove} pending={move.isPending} />
      <AlertDialog open={!!deleting} onOpenChange={(open) => !open && setDeleting(null)}>
        <AlertDialogContent className="border-border bg-popover">
          <AlertDialogHeader><AlertDialogTitle className="font-display text-xl font-normal">Excluir este pensamento?</AlertDialogTitle><AlertDialogDescription>“{deleting?.title}” será removido da sua caixa de entrada. Esta ação não pode ser desfeita.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel data-testid="button-cancel-delete-inbox" disabled={remove.isPending}>Manter</AlertDialogCancel><AlertDialogAction data-testid="button-confirm-delete-inbox" disabled={remove.isPending} onClick={(event) => { event.preventDefault(); confirmDelete(); }}>{remove.isPending ? 'Excluindo…' : 'Excluir pensamento'}</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
