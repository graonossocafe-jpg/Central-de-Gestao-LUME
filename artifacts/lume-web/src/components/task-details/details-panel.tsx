import { useGetTaskDetails, getGetTaskDetailsQueryKey } from '@workspace/api-client-react';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { errMsg } from '@/lib/lume';
import { TaskChecklists } from './checklist';
import { TaskComments } from './comments';
import { TaskAttachments } from './attachments';

export function TaskDetailsPanel({ taskId }: { taskId: string }) {
  const q = useGetTaskDetails(taskId, { query: { enabled: !!taskId, queryKey: getGetTaskDetailsQueryKey(taskId), refetchInterval: 15000 } });
  if (q.isLoading) return (
    <div className="space-y-3" data-testid="status-task-details-loading">
      <Skeleton className="h-4 w-28" /><Skeleton className="h-8 w-full" /><Skeleton className="ml-6 h-8 w-5/6" /><Skeleton className="h-4 w-28" /><Skeleton className="h-16 w-full" />
    </div>
  );
  if (!q.data) return (
    <div data-testid="status-task-details-error" className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm">
      <p>Não foi possível carregar checklists e comentários.</p>
      <p className="mt-1 text-xs text-muted-foreground">{errMsg(q.error)}</p>
      <Button size="sm" variant="outline" className="mt-3" data-testid="button-retry-task-details" onClick={() => q.refetch()}>Tentar de novo</Button>
    </div>
  );
  return (
    <div className="space-y-6">
      {q.isError && <p role="status" className="text-xs text-amber">Não foi possível atualizar agora. Seus campos foram preservados. <button type="button" className="underline" onClick={() => q.refetch()}>Tentar novamente</button></p>}
      <TaskChecklists taskId={taskId} items={q.data.checklistItems} />
      <div className="ember-line opacity-60" />
      <TaskAttachments taskId={taskId} />
      <div className="ember-line opacity-60" />
      <TaskComments taskId={taskId} comments={q.data.comments} />
    </div>
  );
}
