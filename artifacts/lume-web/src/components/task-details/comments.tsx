import { useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { format, parseISO } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { MessageSquare } from 'lucide-react';
import { getGetTaskDetailsQueryKey, useCreateTaskComment, type TaskComment } from '@workspace/api-client-react';
import { Form, FormControl, FormField, FormItem, FormMessage } from '@/components/ui/form';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { useMutationFeedback, uuid } from '@/lib/lume';

const schema = z.object({ body: z.string().trim().min(1, 'Escreva algo antes de enviar').max(5000) });
const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('') || '?';
const when = (v: string) => { try { return format(parseISO(v), "d 'de' MMM yyyy 'às' HH:mm", { locale: ptBR }); } catch { return v; } };

export function TaskComments({ taskId, comments, hideHeading = false }: { taskId: string; comments: TaskComment[]; hideHeading?: boolean }) {
  const fb = useMutationFeedback();
  const queryClient = useQueryClient();
  const create = useCreateTaskComment();
  const submission = useRef({ requestId: uuid(), body: '' });
  const form = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema), defaultValues: { body: '' } });
  const sorted = [...comments].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const submit = form.handleSubmit(({ body }) => {
    if (create.isPending) return;
    if (submission.current.body !== body.trim()) submission.current = { requestId: uuid(), body: body.trim() };
    create.mutate({ id: taskId, data: { body: body.trim(), requestId: submission.current.requestId } }, {
      onSuccess: async () => {
        submission.current = { requestId: uuid(), body: '' };
        form.reset({ body: '' });
        await queryClient.invalidateQueries({ queryKey: getGetTaskDetailsQueryKey(taskId) });
        fb.done('Comentário registrado');
      },
      onError: fb.fail,
    });
  });
  return (
    <section className="min-w-0 space-y-3" data-testid="section-task-comments">
      {!hideHeading && <h2 className="eyebrow flex items-center gap-2"><MessageSquare className="h-3.5 w-3.5" />Comentários <span className="text-foreground/60">{comments.length}</span></h2>}
      <Form {...form}>
        <form onSubmit={submit} className="space-y-2">
          <FormField control={form.control} name="body" render={({ field }) => (
            <FormItem><FormControl><Textarea data-testid="input-task-comment" aria-label="Comentário na tarefa" disabled={create.isPending} rows={2} maxLength={5000} placeholder="Escreva um comentário…" className="bg-background/60"
               onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void submit(); } }} {...field} /></FormControl><FormMessage /></FormItem>
          )} />
          <div className="flex items-center justify-between gap-2">
             <span className="text-[11px] text-muted-foreground">Enter envia · Shift + Enter quebra linha</span>
            <Button type="submit" size="sm" data-testid="button-send-task-comment" disabled={create.isPending}>{create.isPending ? 'Enviando…' : 'Comentar'}</Button>
          </div>
        </form>
      </Form>
      {sorted.length === 0 ? (
        <p data-testid="text-comments-empty" className="rounded-lg border border-dashed border-border px-4 py-5 text-center text-sm text-muted-foreground">Nenhum comentário ainda. Registre um combinado ou um passo dado.</p>
      ) : (
        <ol className="space-y-3">
          {sorted.map((c) => (
            <li key={c.id} data-testid={`comment-${c.id}`} className="tdx-in flex gap-3">
              <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full border border-[hsl(var(--amber)/.3)] bg-[hsl(var(--amber)/.08)] font-mono text-[11px] text-amber">{initials(c.authorName)}</span>
              <div className="min-w-0 flex-1 rounded-lg border border-border bg-background/40 px-3 py-2">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span data-testid={`text-comment-author-${c.id}`} className="text-sm font-semibold">{c.authorName}</span>
                  <time data-testid={`text-comment-date-${c.id}`} dateTime={c.createdAt} className="font-mono text-[11px] text-muted-foreground">{when(c.createdAt)}</time>
                </div>
                <p data-testid={`text-comment-body-${c.id}`} className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed">{c.body}</p>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
