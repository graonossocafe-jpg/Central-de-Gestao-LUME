import type { ReactNode } from "react";
import { useGetTaskDetails, getGetTaskDetailsQueryKey } from '@workspace/api-client-react';
import type { TaskDetails } from '@workspace/api-client-react';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { errMsg } from '@/lib/lume';

export function TaskDetailsPanel({ taskId, children }: { taskId: string; children: (details: TaskDetails) => ReactNode }) {
  const q = useGetTaskDetails(taskId, { query: { enabled: !!taskId, queryKey: getGetTaskDetailsQueryKey(taskId), staleTime: 30000, refetchInterval: 30000 } });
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
  return <div className="flex min-h-0 flex-1 flex-col gap-3">{q.isError && <p role="status" className="shrink-0 px-4 pt-3 text-xs text-amber">Não foi possível atualizar agora. Seus campos foram preservados. <button type="button" className="underline" onClick={() => q.refetch()}>Tentar novamente</button></p>}{children(q.data)}</div>;
}
