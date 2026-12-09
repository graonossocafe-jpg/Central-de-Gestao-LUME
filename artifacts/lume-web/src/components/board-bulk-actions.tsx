import { useState } from 'react';
import { Archive, ArrowRight, Check, Pencil, X } from 'lucide-react';
import type { BoardSection, TaskUpdatePriority, TaskUpdateStatus } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { PRIORITY, TASK_ORDER, TASK_STATUS } from '@/lib/lume';

type BulkTaskChange = { status?: TaskUpdateStatus; priority?: TaskUpdatePriority };

export function BoardBulkActions({
  active,
  selectedCount,
  totalCount,
  allSelected,
  sections,
  pending,
  progress,
  result,
  onStart,
  onCancel,
  onToggleAll,
  onApplyChange,
  onApplyMove,
  onArchive,
}: {
  active: boolean;
  selectedCount: number;
  totalCount: number;
  allSelected: boolean;
  sections: BoardSection[];
  pending: boolean;
  progress: string;
  result: string;
  onStart: () => void;
  onCancel: () => void;
  onToggleAll: () => void;
  onApplyChange: (change: BulkTaskChange) => void;
  onApplyMove: (sectionId: string) => void;
  onArchive: () => void;
}) {
  const [editOpen, setEditOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [status, setStatus] = useState<TaskUpdateStatus | ''>('');
  const [priority, setPriority] = useState<TaskUpdatePriority | ''>('');
  const [sectionId, setSectionId] = useState('');

  const openEdit = () => {
    setStatus('');
    setPriority('');
    setEditOpen(true);
  };
  const applyEdit = () => {
    if (!status && !priority) return;
    const change: BulkTaskChange = {};
    if (status) change.status = status;
    if (priority) change.priority = priority;
    setEditOpen(false);
    onApplyChange(change);
  };
  const applyMove = () => {
    if (!sectionId) return;
    setMoveOpen(false);
    onApplyMove(sectionId);
  };
  const confirmArchive = () => {
    setArchiveOpen(false);
    onArchive();
  };

  return (
    <>
      <div className="w-full" data-testid="board-bulk-actions">
        {!active ? (
          <div className="flex items-center justify-end gap-3">
            {result && <p role="status" aria-live="polite" className="mr-auto text-xs text-muted-foreground">{result}</p>}
            <Button
              type="button"
              data-testid="button-select-board-cards"
              onClick={onStart}
              className="min-h-11 shadow-lg"
            >
              <Check className="mr-2 h-4 w-4" />
              Selecionar cards
            </Button>
          </div>
        ) : (
          <div className="panel flex flex-col gap-2.5 p-2.5 shadow-lg sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
              <span className="text-sm font-semibold" data-testid="text-selected-card-count">
                {selectedCount} {selectedCount === 1 ? 'card selecionado' : 'cards selecionados'}
              </span>
              <Button type="button" size="sm" variant="ghost" data-testid="button-select-all-board-cards" onClick={onToggleAll} disabled={!totalCount || pending}>
                {allSelected ? 'Desmarcar todos' : `Selecionar todos (${totalCount})`}
              </Button>
              <Button type="button" size="icon" variant="ghost" className="h-9 w-9" data-testid="button-cancel-card-selection" aria-label="Cancelar seleção" title="Cancelar seleção" onClick={onCancel} disabled={pending}>
                <X className="h-4 w-4" />
              </Button>
            </div>
            <div className="grid grid-cols-3 gap-2 sm:flex sm:shrink-0">
              <Button type="button" size="sm" variant="outline" className="min-h-11" data-testid="button-bulk-edit-cards" onClick={openEdit} disabled={!selectedCount || pending}>
                <Pencil className="mr-1.5 h-4 w-4" />Alterar
              </Button>
              <Button type="button" size="sm" variant="outline" className="min-h-11" data-testid="button-bulk-move-cards" onClick={() => { setSectionId(''); setMoveOpen(true); }} disabled={!selectedCount || sections.length < 2 || pending}>
                <ArrowRight className="mr-1.5 h-4 w-4" />Mover
              </Button>
              <Button type="button" size="sm" variant="outline" className="min-h-11 text-amber hover:text-amber" data-testid="button-bulk-archive-cards" onClick={() => setArchiveOpen(true)} disabled={!selectedCount || pending}>
                <Archive className="mr-1.5 h-4 w-4" />Arquivar
              </Button>
            </div>
            {(progress || result) && (
              <p role="status" aria-live="polite" data-testid="status-bulk-task-action" className="text-xs text-muted-foreground sm:absolute sm:-top-7 sm:right-0">
                {progress || result}
              </p>
            )}
          </div>
        )}
      </div>

      <Dialog open={editOpen} onOpenChange={(open) => !pending && setEditOpen(open)}>
        <DialogContent className="border-border bg-popover">
          <DialogHeader>
            <DialogTitle className="font-display text-xl font-normal">Alterar {selectedCount} {selectedCount === 1 ? 'card' : 'cards'}</DialogTitle>
            <DialogDescription>Escolha etapa e/ou prioridade. Campos sem alteração ficam como estão; mudar a etapa pode mover o card para outra sessão.</DialogDescription>
          </DialogHeader>
          <label className="block space-y-1.5 text-sm">
            <span className="text-xs font-semibold">Etapa</span>
            <select data-testid="select-bulk-card-status" className="h-11 w-full rounded-lg border border-input bg-background px-3" value={status} onChange={(event) => setStatus(event.target.value as TaskUpdateStatus | '')}>
              <option value="">Manter etapa atual</option>
              {TASK_ORDER.map((value) => <option key={value} value={value}>{TASK_STATUS[value]}</option>)}
            </select>
          </label>
          <label className="block space-y-1.5 text-sm">
            <span className="text-xs font-semibold">Prioridade</span>
            <select data-testid="select-bulk-card-priority" className="h-11 w-full rounded-lg border border-input bg-background px-3" value={priority} onChange={(event) => setPriority(event.target.value as TaskUpdatePriority | '')}>
              <option value="">Manter prioridade atual</option>
              {Object.entries(PRIORITY).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setEditOpen(false)} disabled={pending}>Cancelar</Button>
            <Button type="button" data-testid="button-apply-bulk-card-edit" onClick={applyEdit} disabled={(!status && !priority) || pending}>
              {pending ? 'Aplicando…' : 'Aplicar alterações'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={moveOpen} onOpenChange={(open) => !pending && setMoveOpen(open)}>
        <DialogContent className="border-border bg-popover">
          <DialogHeader>
            <DialogTitle className="font-display text-xl font-normal">Mover {selectedCount} {selectedCount === 1 ? 'card' : 'cards'}</DialogTitle>
            <DialogDescription>Os cards serão movidos para uma sessão deste quadro. O histórico e os demais dados permanecem.</DialogDescription>
          </DialogHeader>
          <label className="block space-y-1.5 text-sm">
            <span className="text-xs font-semibold">Sessão de destino</span>
            <select data-testid="select-bulk-card-destination" className="h-11 w-full rounded-lg border border-input bg-background px-3" value={sectionId} onChange={(event) => setSectionId(event.target.value)}>
              <option value="">Escolha uma sessão</option>
              {sections.map((section) => <option key={section.id} value={section.id}>{section.name}</option>)}
            </select>
          </label>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setMoveOpen(false)} disabled={pending}>Cancelar</Button>
            <Button type="button" data-testid="button-apply-bulk-card-move" onClick={applyMove} disabled={!sectionId || pending}>
              {pending ? 'Movendo…' : 'Mover cards'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={archiveOpen} onOpenChange={(open) => !pending && setArchiveOpen(open)}>
        <AlertDialogContent className="border-border bg-popover">
          <AlertDialogHeader>
            <AlertDialogTitle className="font-display text-xl font-normal">Arquivar {selectedCount} {selectedCount === 1 ? 'card' : 'cards'}?</AlertDialogTitle>
            <AlertDialogDescription>Os cards sairão do quadro, mas o histórico será mantido. Você confirma o arquivamento?</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancelar</AlertDialogCancel>
            <AlertDialogAction data-testid="button-confirm-bulk-archive" onClick={(event) => { event.preventDefault(); confirmArchive(); }} disabled={pending} className="bg-amber text-primary-foreground hover:bg-amber/90">
              {pending ? 'Arquivando…' : 'Arquivar cards'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
