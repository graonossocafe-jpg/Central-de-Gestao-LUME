import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { CircleCheck } from 'lucide-react';

const schema = z.object({
  title: z.string().trim().min(1, 'Informe um título').max(250),
  duration: z.string().refine((v) => v === '' || (/^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 525600), 'Entre 1 e 525600 minutos'),
  date: z.string().refine((v) => v === '' || /^\d{4}-\d{2}-\d{2}$/.test(v), 'Data inválida'),
});
export type NodeFormValues = z.infer<typeof schema>;
export type NodePayload = { title: string; durationMinutes: number | null; scheduledDate: string | null };

export function NodeForm({ testId, defaults, submitLabel, pending, continuous = false, onSubmit, onCancel }: {
  testId: string; defaults?: Partial<NodeFormValues>; submitLabel: string; pending: boolean;
  continuous?: boolean;
  onSubmit: (p: NodePayload, reset: () => void) => void; onCancel: () => void;
}) {
  const form = useForm<NodeFormValues>({ resolver: zodResolver(schema), defaultValues: { title: '', duration: '', date: '', ...defaults } });
  const [saved, setSaved] = useState<{ title: string } | null>(null);
  useEffect(() => {
    if (continuous && saved && !pending) form.setFocus('title');
  }, [continuous, saved, pending, form]);
  const submit = form.handleSubmit((v) => {
    if (pending) return;
    setSaved(null);
    onSubmit(
      { title: v.title.trim(), durationMinutes: v.duration ? Number(v.duration) : null, scheduledDate: v.date || null },
      () => {
        form.reset({ title: '', duration: '', date: '' });
        if (continuous) setSaved({ title: v.title.trim() });
      },
    );
  });
  return (
    <Form {...form}>
      <form data-testid={`form-${testId}`} onSubmit={submit} onKeyDown={(e) => {
        if (e.key === 'Escape' && !pending) { e.stopPropagation(); onCancel(); }
        if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.target instanceof HTMLInputElement && e.target.name === 'title') {
          e.preventDefault();
          if (!pending) e.currentTarget.requestSubmit();
        }
      }}
        className="tdx-in mt-2 space-y-2 rounded-lg border border-[hsl(var(--ember)/.25)] bg-background/50 p-3">
        <FormField control={form.control} name="title" render={({ field }) => (
          <FormItem><FormLabel className="sr-only">Título da etapa</FormLabel><FormControl><Input autoFocus disabled={pending} data-testid={`input-${testId}-title`} placeholder="Título da etapa" maxLength={250} className="h-8 min-w-0 bg-background/60" {...field} /></FormControl><FormMessage /></FormItem>
        )} />
        {continuous && <div role="status" aria-live="polite" aria-atomic="true" className="text-xs">
          {saved ? <p data-testid={`status-${testId}-created`} className="flex items-start gap-1.5 break-words text-emerald-300"><CircleCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" /><span>“{saved.title}” criado. Pode adicionar outro.</span></p>
            : <p className="text-muted-foreground">Enter cria e deixa este campo pronto para o próximo.</p>}
        </div>}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <FormField control={form.control} name="duration" render={({ field }) => (
            <FormItem className="min-w-0"><FormLabel className="eyebrow">Duração (min)</FormLabel><FormControl><Input disabled={pending} type="number" min={1} max={525600} inputMode="numeric" data-testid={`input-${testId}-duration`} className="h-8 min-w-0 bg-background/60" {...field} /></FormControl><FormMessage /></FormItem>
          )} />
          <FormField control={form.control} name="date" render={({ field }) => (
            <FormItem className="min-w-0"><FormLabel className="eyebrow">Data</FormLabel><FormControl><Input disabled={pending} type="date" data-testid={`input-${testId}-date`} className="h-8 min-w-0 bg-background/60" {...field} /></FormControl><FormMessage /></FormItem>
          )} />
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" size="sm" variant="ghost" disabled={pending} data-testid={`button-${testId}-cancel`} onClick={onCancel}>{continuous ? 'Fechar criação' : 'Cancelar'}</Button>
          <Button type="submit" size="sm" data-testid={`button-${testId}-save`} disabled={pending}>{pending ? 'Salvando…' : submitLabel}</Button>
        </div>
      </form>
    </Form>
  );
}
