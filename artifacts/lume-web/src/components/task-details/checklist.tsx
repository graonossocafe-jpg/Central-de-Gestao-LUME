import type { ReactNode } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { CalendarDays, ChevronRight, Clock, ListChecks, ListPlus, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  useCreateTaskChecklistItem, useUpdateTaskChecklistItem, useDeleteTaskChecklistItem,
  type TaskChecklistItem, type TaskChecklistItemInputKind,
} from '@workspace/api-client-react';
import { Checkbox } from '@/components/ui/checkbox';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { useMutationFeedback } from '@/lib/lume';
import { NodeForm, type NodePayload } from './node-form';

const MAX_DEPTH = 8;
const MAX_NODES = 200;
type Tree = Map<string | null, TaskChecklistItem[]>;
type Mode = { id: string; type: 'edit' | 'add-checklist' | 'add-item' } | null;

const calDate = (v: string) => { try { return format(parseISO(v.slice(0, 10)), "d 'de' MMM", { locale: ptBR }); } catch { return v; } };
const dur = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}min` : ''}` : `${m} min`);
function descendants(tree: Tree, id: string): TaskChecklistItem[] {
  const out: TaskChecklistItem[] = [];
  for (const c of tree.get(id) ?? []) out.push(c, ...descendants(tree, c.id));
  return out;
}

export function TaskChecklists({ taskId, items, addToken = 0, startAddingRoot = false }: { taskId: string; items: TaskChecklistItem[]; addToken?: number; startAddingRoot?: boolean }) {
  const fb = useMutationFeedback();
  const create = useCreateTaskChecklistItem();
  const update = useUpdateTaskChecklistItem();
  const remove = useDeleteTaskChecklistItem();
  const [mode, setMode] = useState<Mode>(null);
  const [addingRoot, setAddingRoot] = useState(startAddingRoot);
  const [recentCreatedId, setRecentCreatedId] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<{ node: TaskChecklistItem; count: number } | null>(null);
  const lastAddToken = useRef(addToken);

  useEffect(() => {
    if (addToken > 0 && addToken !== lastAddToken.current) {
      lastAddToken.current = addToken;
      setAddingRoot(true);
      requestAnimationFrame(() => document.getElementById(`section-task-checklists-${taskId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    }
  }, [addToken, taskId]);

  const tree = useMemo(() => {
    const t: Tree = new Map();
    for (const i of items) { const k = i.parentId ?? null; t.set(k, [...(t.get(k) ?? []), i]); }
    for (const list of t.values()) list.sort((a, b) => a.position - b.position);
    return t;
  }, [items]);
  const done = items.filter((i) => i.completed).length;
  const full = items.length >= MAX_NODES;

  const add = (parentId: string | null, kind: TaskChecklistItemInputKind, p: NodePayload, reset: () => void) =>
    create.mutate({ id: taskId, data: { ...p, kind, parentId } }, {
      onSuccess: (created) => { reset(); setRecentCreatedId(created.id); fb.done(kind === 'checklist' ? 'Checklist criado' : 'Item adicionado'); if (parentId) setCollapsed((s) => { const n = new Set(s); n.delete(parentId); return n; }); },
      onError: fb.fail,
    });
  const toggle = (n: TaskChecklistItem, completed: boolean) =>
    update.mutate({ id: taskId, itemId: n.id, data: { version: n.version, completed } }, { onSuccess: () => fb.done(completed ? 'Etapa concluída' : 'Etapa reaberta'), onError: fb.fail });
  const doDelete = (n: TaskChecklistItem) =>
    remove.mutate({ id: taskId, itemId: n.id, data: { version: n.version } }, { onSuccess: () => { setConfirm(null); fb.done('Removido'); }, onError: fb.fail });
  const askDelete = (n: TaskChecklistItem) => { const count = descendants(tree, n.id).length; if (count) setConfirm({ node: n, count }); else doDelete(n); };
  const startChild = (id: string, type: 'add-checklist' | 'add-item') => {
    setCollapsed((s) => { const next = new Set(s); next.delete(id); return next; });
    setMode({ id, type });
  };

  const renderNode = (n: TaskChecklistItem, depth: number) => {
    const kids = tree.get(n.id) ?? [];
    const isList = n.kind === 'checklist';
    const desc = isList ? descendants(tree, n.id) : [];
    const pct = desc.length ? Math.round((desc.filter((d) => d.completed).length / desc.length) * 100) : 0;
    const open = !collapsed.has(n.id);
    const canNest = isList && depth < MAX_DEPTH && !full;
    const editing = mode?.id === n.id && mode.type === 'edit';
    return (
      <li key={n.id} data-testid={`checklist-node-${n.id}`} className={recentCreatedId === n.id ? 'tdx-created rounded-md' : 'tdx-in'}>
        {editing ? (
          <NodeForm testId={`edit-node-${n.id}`} submitLabel="Salvar" pending={update.isPending}
            defaults={{ title: n.title, duration: n.durationMinutes ? String(n.durationMinutes) : '', date: n.scheduledDate?.slice(0, 10) ?? '', time: n.scheduledTime ?? '' }}
            onCancel={() => setMode(null)}
            onSubmit={(p) => update.mutate({ id: taskId, itemId: n.id, data: { version: n.version, ...p } }, { onSuccess: () => { setMode(null); fb.done('Etapa atualizada'); }, onError: fb.fail })} />
        ) : (
          <div className={`tdx-row group/node flex min-w-0 flex-wrap items-start gap-2 rounded-md px-1.5 py-1.5 hover:bg-[hsl(var(--ember)/.05)] sm:flex-nowrap ${isList ? 'mt-1' : ''}`}>
            {isList ? (
              <button type="button" aria-label={open ? 'Recolher' : 'Expandir'} aria-expanded={open} data-testid={`button-toggle-node-${n.id}`}
                onClick={() => setCollapsed((s) => { const x = new Set(s); if (x.has(n.id)) x.delete(n.id); else x.add(n.id); return x; })}
                className="mt-0.5 grid h-4 w-4 place-items-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <ChevronRight className={`h-3.5 w-3.5 transition-transform duration-200 ${open ? 'rotate-90' : ''}`} />
              </button>
            ) : <span className="w-4 shrink-0" />}
            <Checkbox data-testid={`checkbox-node-${n.id}`} disabled={update.isPending} checked={n.completed} aria-label={`${n.completed ? 'Reabrir' : 'Concluir'} ${n.title}`} className="mt-0.5"
              onCheckedChange={(v) => toggle(n, v === true)} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span data-testid={`text-node-title-${n.id}`} className={`break-words text-sm ${isList ? 'font-semibold' : ''} ${n.completed ? 'text-muted-foreground line-through decoration-[hsl(var(--ember)/.6)]' : ''}`}>{n.title}</span>
                {isList && desc.length > 0 && <span className="font-mono text-[10.5px] text-amber">{pct}% dos subitens</span>}
              </div>
              {(n.durationMinutes || n.scheduledDate) && (
                <div className="mt-0.5 flex flex-wrap gap-3 font-mono text-[11px] text-muted-foreground">
                  {n.durationMinutes ? <span data-testid={`text-node-duration-${n.id}`} className="inline-flex items-center gap-1"><Clock className="h-3 w-3" />{dur(n.durationMinutes)}</span> : null}
                  {n.scheduledDate ? <span data-testid={`text-node-date-${n.id}`} className="inline-flex items-center gap-1"><CalendarDays className="h-3 w-3" />{calDate(n.scheduledDate)}{n.scheduledTime ? ` às ${n.scheduledTime}` : ''}</span> : null}
                </div>
              )}
            </div>
            <div className="tdx-actions ml-auto flex w-full shrink-0 items-center justify-end gap-0.5 sm:w-auto">
              {isList && <>
                <IconBtn testId={`button-add-sublist-${n.id}`} label="Adicionar checklist interno" disabled={!canNest} onClick={() => startChild(n.id, 'add-checklist')}><ListPlus className="h-3.5 w-3.5" /></IconBtn>
                <IconBtn testId={`button-add-item-${n.id}`} label="Adicionar item" disabled={depth >= MAX_DEPTH || full} onClick={() => startChild(n.id, 'add-item')}><Plus className="h-3.5 w-3.5" /></IconBtn>
              </>}
              <IconBtn testId={`button-edit-node-${n.id}`} label="Editar" onClick={() => setMode({ id: n.id, type: 'edit' })}><Pencil className="h-3.5 w-3.5" /></IconBtn>
              <IconBtn testId={`button-delete-node-${n.id}`} label="Remover" danger onClick={() => askDelete(n)}><Trash2 className="h-3.5 w-3.5" /></IconBtn>
            </div>
          </div>
        )}
        {isList && open && (kids.length > 0 || (mode?.id === n.id && mode.type !== 'edit')) && (
          <div className="ml-2 min-w-0 border-l border-[hsl(var(--ember)/.18)] pl-2 sm:ml-[15px] sm:pl-3">
            {kids.length > 0 && <ul>{kids.map((k) => renderNode(k, depth + 1))}</ul>}
            {mode?.id === n.id && mode.type !== 'edit' && !full && (
              <NodeForm continuous key={mode.type} testId={`new-${mode.type === 'add-checklist' ? 'sublist' : 'item'}-${n.id}`} pending={create.isPending}
                submitLabel={mode.type === 'add-checklist' ? 'Criar checklist' : 'Adicionar item'} onCancel={() => setMode(null)}
                onSubmit={(p, reset) => add(n.id, mode.type === 'add-checklist' ? 'checklist' : 'item', p, reset)} />
            )}
          </div>
        )}
      </li>
    );
  };

  const roots = tree.get(null) ?? [];
  return (
    <section id={`section-task-checklists-${taskId}`} className="min-w-0 space-y-3" data-testid="section-task-checklists">
      <style>{`
        @keyframes tdx-in { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
        .tdx-in { animation: tdx-in .28s cubic-bezier(.2,.8,.2,1) both; }
        @keyframes tdx-created { from { background-color: rgb(16 185 129 / .2); box-shadow: 0 0 0 1px rgb(52 211 153 / .6); } to { background-color: transparent; box-shadow: 0 0 0 1px transparent; } }
        .tdx-created { animation: tdx-created 1.6s ease-out both; }
        .tdx-actions { opacity: 0; pointer-events: none; transform: translateX(4px); transition: opacity .18s ease, transform .18s ease; }
        .tdx-row:hover .tdx-actions, .tdx-row:focus-within .tdx-actions { opacity: 1; pointer-events: auto; transform: none; }
        @media (hover: none), (pointer: coarse) { .tdx-actions { opacity: 1; pointer-events: auto; transform: none; } }
      `}</style>
      <div className="flex items-center justify-between gap-3">
        <h2 className="eyebrow flex items-center gap-2"><ListChecks className="h-3.5 w-3.5" />Checklists</h2>
        <Button size="sm" variant="outline" data-testid="button-add-checklist" disabled={full} onClick={() => setAddingRoot(true)} className="h-7 text-xs"><Plus className="mr-1 h-3.5 w-3.5" />Checklist</Button>
      </div>
      {items.length > 0 && (
        <div className="flex items-center gap-3" data-testid="status-checklist-progress">
          <Progress value={(done / items.length) * 100} className="h-1.5 flex-1" />
          <span className="font-mono text-[11px] text-muted-foreground">{done}/{items.length} etapas</span>
        </div>
      )}
      {full && <p className="text-xs text-amber">Limite de {MAX_NODES} etapas por tarefa atingido.</p>}
      {addingRoot && !full && (
        <NodeForm continuous testId="new-checklist" submitLabel="Criar checklist" pending={create.isPending} onCancel={() => setAddingRoot(false)}
          onSubmit={(p, reset) => add(null, 'checklist', p, reset)} />
      )}
      {roots.length === 0 && !addingRoot ? (
        <button type="button" data-testid="button-empty-add-checklist" onClick={() => setAddingRoot(true)}
          className="w-full rounded-lg border border-dashed border-border px-4 py-5 text-center text-sm text-muted-foreground transition-colors hover:border-[hsl(var(--ember)/.4)] hover:text-foreground">
          Quebre este compromisso em etapas claras. Crie o primeiro checklist.
        </button>
      ) : <ul className="space-y-1">{roots.map((r) => renderNode(r, 1))}</ul>}
      <AlertDialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)}>
        <AlertDialogContent className="border-border bg-popover">
          <AlertDialogHeader>
            <AlertDialogTitle className="font-display font-normal">Remover “{confirm?.node.title}”?</AlertDialogTitle>
            <AlertDialogDescription>Isso também remove {confirm?.count} {confirm?.count === 1 ? 'etapa interna' : 'etapas internas'}. Não é possível desfazer.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-cancel-remove-branch">Manter</AlertDialogCancel>
            <AlertDialogAction data-testid="button-confirm-remove-branch" disabled={remove.isPending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={(e) => { e.preventDefault(); if (confirm) doDelete(confirm.node); }}>{remove.isPending ? 'Removendo…' : 'Remover tudo'}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

function IconBtn({ children, label, onClick, testId, disabled, danger }: { children: ReactNode; label: string; onClick: () => void; testId: string; disabled?: boolean; danger?: boolean }) {
  return (
    <button type="button" aria-label={label} title={label} data-testid={testId} disabled={disabled} onClick={onClick}
      className={`grid h-7 w-7 place-items-center rounded-md text-muted-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-30 ${danger ? 'hover:bg-destructive/10 hover:text-destructive' : 'hover:bg-[hsl(var(--ember)/.1)] hover:text-foreground'}`}>
      {children}
    </button>
  );
}
