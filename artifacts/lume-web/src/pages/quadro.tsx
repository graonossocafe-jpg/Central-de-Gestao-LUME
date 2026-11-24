import { useState } from 'react';
import { Link } from 'wouter';
import { Archive, MoreHorizontal, Pencil, Plus, Search } from 'lucide-react';
import { useListTasks, useUpdateTask, type Task, type TaskUpdateStatus } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { EmptyState, ErrorState, ListSkeleton, PageHeader, Pill } from '@/components/lume-ui';
import { TaskDialog } from '@/components/dialogs';
import { useMode, TASK_STATUS, TASK_ORDER, PRIORITY, VISIBILITY, fDate, isOverdue, useMutationFeedback } from '@/lib/lume';
import { cn } from '@/lib/utils';

function useTaskActions() {
  const fb = useMutationFeedback();
  const update = useUpdateTask();
  return {
    move: (t: Task, status: TaskUpdateStatus) => status !== t.status && update.mutate({ id: t.id, data: { version: t.version, status } }, { onSuccess: () => fb.done(`Movida para ${TASK_STATUS[status]}`), onError: fb.fail }),
    archive: (t: Task) => update.mutate({ id: t.id, data: { version: t.version, archived: true } }, { onSuccess: () => fb.done('Tarefa arquivada', 'Ela sai do quadro, mas o histórico permanece.'), onError: fb.fail }),
  };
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

function TaskBody({ task }: { task: Task }) {
  const { base } = useMode();
  const overdue = isOverdue(task.dueDate, task.status);
  return (
    <>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className={cn('h-1.5 w-1.5 rounded-full', task.priority === 'high' ? 'bg-[hsl(var(--ember))]' : task.priority === 'medium' ? 'bg-[hsl(var(--amber))]' : 'bg-muted-foreground/50')} />
        <span className="text-[10.5px] text-muted-foreground">{PRIORITY[task.priority]}</span>
        <span className="text-[10.5px] text-muted-foreground">· {VISIBILITY[task.visibility] ?? task.visibility}</span>
        {overdue && <Pill tone="ember" className="ml-auto">prazo vencido</Pill>}
      </div>
      <div className="mt-1.5 text-sm font-medium leading-snug">{task.title}</div>
      {task.description && <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{task.description}</p>}
      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
        {task.dueDate && <span className={overdue ? 'text-[hsl(24_95%_66%)]' : ''}>prazo {fDate(task.dueDate, 'd MMM')}</span>}
        {task.plannedDate && <span>planejada {fDate(task.plannedDate, 'd MMM')}</span>}
        {task.participantName && task.participantId && <Link href={`${base}/iluminados/${task.participantId}`} className="hover:text-amber">{task.participantName}</Link>}
        {task.assignee && <span>{task.assignee}</span>}
      </div>
    </>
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

export default function Quadro() {
  const [search, setSearch] = useState('');
  const params = search.trim() ? { search: search.trim() } : undefined;
  const { data, isLoading, isError, refetch } = useListTasks(params);
  const { move, archive } = useTaskActions();
  const [editing, setEditing] = useState<Task | null>(null);
  const [creating, setCreating] = useState(false);
  const [archiving, setArchiving] = useState<Task | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);

  return (
    <div>
      <PageHeader eyebrow="Compromissos visíveis" title="Quadro" lead="Mova pelo menu de cada cartão ou arraste. Prazo vencido é sinalizado, nunca empurrado de coluna.">
        <div className="relative"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input data-testid="input-search-tasks" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar tarefas" className="w-56 bg-card pl-9" /></div>
        <Button data-testid="button-new-task" onClick={() => setCreating(true)}><Plus className="mr-1.5 h-4 w-4" />Nova tarefa</Button>
      </PageHeader>
      {isLoading ? <ListSkeleton rows={5} /> : isError ? <ErrorState onRetry={() => refetch()} /> : !data?.length ? (
        <EmptyState title={params ? 'Nada encontrado' : 'Quadro vazio'} action={!params ? <Button onClick={() => setCreating(true)}>Criar a primeira tarefa</Button> : undefined}>
          {params ? 'Tente outra busca.' : 'Uma promessa escrita é meio caminho andado.'}
        </EmptyState>
      ) : (
        <div className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-4 md:mx-0 md:grid md:grid-cols-5 md:overflow-visible md:px-0">
          {TASK_ORDER.map((s) => {
            const col = data.filter((t) => t.status === s);
            return (
              <div key={s} data-testid={`column-${s}`}
                onDragOver={(e) => { e.preventDefault(); setOver(s); }} onDragLeave={() => setOver(null)}
                onDrop={() => { const t = data.find((x) => x.id === dragId); if (t) move(t, s); setDragId(null); setOver(null); }}
                className={cn('w-[78vw] shrink-0 snap-start rounded-2xl border border-border bg-card/40 p-2.5 transition-colors sm:w-[300px] md:w-auto', over === s && 'border-[hsl(var(--amber)/.5)] bg-[hsl(var(--amber)/.04)]')}>
                <div className="mb-2 flex items-center justify-between px-1.5 pt-1">
                  <span className={cn('text-xs font-semibold', s === 'progress' && 'text-amber', s === 'done' && 'text-[hsl(150_35%_68%)]')}>{TASK_STATUS[s]}</span>
                  <span className="font-mono text-[11px] text-muted-foreground">{col.length}</span>
                </div>
                <div className="min-h-[80px] space-y-2">
                  {col.map((t) => (
                    <div key={t.id} draggable onDragStart={() => setDragId(t.id)} onDragEnd={() => setDragId(null)} data-testid={`card-task-${t.id}`}
                      className={cn('lift group cursor-grab rounded-xl border border-border bg-card p-3 active:cursor-grabbing', dragId === t.id && 'opacity-50')}>
                      <div className="float-right -mr-1 -mt-1"><TaskMenu task={t} onEdit={() => setEditing(t)} onArchive={() => setArchiving(t)} /></div>
                      <TaskBody task={t} />
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
      <TaskDialog open={creating} onOpenChange={setCreating} />
      <TaskDialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)} task={editing} />
      <ArchiveConfirm open={!!archiving} onOpenChange={(o) => !o && setArchiving(null)} onConfirm={() => { if (archiving) archive(archiving); setArchiving(null); }} />
    </div>
  );
}
