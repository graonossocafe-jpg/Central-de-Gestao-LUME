import type { Task } from '@workspace/api-client-react';
import { Pencil } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { TaskDetailsPanel } from '@/components/task-details/details-panel';
import { PRIORITY, TASK_STATUS, VISIBILITY, fDate } from '@/lib/lume';

export function TaskDetailsDialog({ task, boardName, sectionName, onClose, onEdit }: {
  task: Task | null;
  boardName?: string;
  sectionName?: string;
  onClose: () => void;
  onEdit: (task: Task) => void;
}) {
  return (
    <Dialog open={!!task} onOpenChange={(open) => !open && onClose()}>
      <DialogContent data-testid="dialog-task-details" className="max-h-[90dvh] overflow-y-auto border-border bg-popover sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="break-words pr-6 font-display text-2xl font-normal">{task?.title}</DialogTitle>
          <DialogDescription>Detalhes do compromisso{boardName ? ` no quadro ${boardName}` : ''}.</DialogDescription>
        </DialogHeader>
        {task && <>
          <section className="min-w-0 space-y-2">
            <h2 className="eyebrow">Descrição</h2>
            <p data-testid="text-task-detail-description" className="whitespace-pre-wrap break-words text-sm leading-relaxed">{task.description || 'Nenhuma descrição informada.'}</p>
          </section>
          <dl className="grid min-w-0 grid-cols-1 gap-4 rounded-xl border border-border bg-background/40 p-4 text-sm sm:grid-cols-2">
            {[
              ['Etapa', TASK_STATUS[task.status]],
              ['Sessão', sectionName],
              ['Prioridade', PRIORITY[task.priority]],
              ['Visibilidade', VISIBILITY[task.visibility] ?? task.visibility],
              ['Prazo', task.dueDate ? fDate(task.dueDate) : 'Não informado'],
              ['Data planejada', task.plannedDate ? fDate(task.plannedDate) : 'Não informada'],
              ['Responsáveis', task.assignees.length ? task.assignees.map((person) => person.name).join(', ') : task.assignee],
              ['Iluminado', task.participantName],
              ['Área', task.area],
              ['Criada em', fDate(task.createdAt)],
            ].filter(([, value]) => !!value).map(([label, value]) => (
              <div key={label} className="min-w-0"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1 break-words">{value}</dd></div>
            ))}
          </dl>
          {task.labels.length > 0 && <section className="space-y-2"><h2 className="eyebrow">Etiquetas</h2><div className="flex flex-wrap gap-2">{task.labels.map((label) => <span key={label.id} className="rounded-full border px-2.5 py-1 text-xs font-medium" style={{ color: label.color, borderColor: `${label.color}70`, backgroundColor: `${label.color}12` }}>{label.name}</span>)}</div></section>}
          <TaskDetailsPanel key={task.id} taskId={task.id} />
        </>}
        <DialogFooter className="gap-2">
          <Button data-testid="button-close-task-details" variant="ghost" onClick={onClose}>Fechar</Button>
          <Button data-testid="button-edit-task-details" onClick={() => { if (task) onEdit(task); }}><Pencil className="mr-2 h-4 w-4" />Editar tarefa</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
