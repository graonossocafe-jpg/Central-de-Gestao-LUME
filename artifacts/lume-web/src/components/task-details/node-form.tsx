import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { CircleCheck } from 'lucide-react';
import { parseChecklistDuration } from '@/lib/checklist-duration';

const schema = z.object({
  title: z.string().trim().min(1, 'Informe um título').max(250),
  duration: z.string(),
  date: z.string().refine((v) => v === '' || /^\d{4}-\d{2}-\d{2}$/.test(v), 'Data inválida'),
  time: z.string().refine((v) => v === '' || /^([01]\d|2[0-3]):[0-5]\d$/.test(v), 'Horário inválido'),
}).superRefine((v, ctx) => {
  const detected = parseChecklistDuration(v.title);
  if (!detected && v.duration !== '' && !(/^\d+$/.test(v.duration) && Number(v.duration) >= 1 && Number(v.duration) <= 525600)) {
    ctx.addIssue({ code: 'custom', path: ['duration'], message: 'Entre 1 e 525600 minutos' });
  }
  if (detected && (!Number.isSafeInteger(detected.minutes) || detected.minutes < 1 || detected.minutes > 525600)) {
    ctx.addIssue({ code: 'custom', path: ['title'], message: 'Use uma duração entre 1 e 525600 minutos.' });
  }
  if (v.time && !v.date) ctx.addIssue({ code: 'custom', path: ['date'], message: 'Escolha uma data para informar o horário.' });
});
export type NodeFormValues = z.infer<typeof schema>;
export type NodePayload = { title: string; durationMinutes: number | null; scheduledDate: string | null; scheduledTime: string | null };

export function NodeForm({ testId, defaults, submitLabel, pending, continuous = false, onSubmit, onCancel }: {
  testId: string; defaults?: Partial<NodeFormValues>; submitLabel: string; pending: boolean;
  continuous?: boolean;
  onSubmit: (p: NodePayload, reset: () => void) => void; onCancel: () => void;
}) {
  const form = useForm<NodeFormValues>({ resolver: zodResolver(schema), defaultValues: { title: '', duration: '', date: '', time: '', ...defaults } });
  const detected = parseChecklistDuration(form.watch('title'));
  const [saved, setSaved] = useState<{ title: string } | null>(null);
  useEffect(() => {
    if (continuous && saved && !pending) form.setFocus('title');
  }, [continuous, saved, pending, form]);
  const submit = form.handleSubmit((v) => {
    if (pending) return;
    setSaved(null);
    const parsed = parseChecklistDuration(v.title);
    const title = parsed?.title ?? v.title.trim();
    onSubmit(
      { title, durationMinutes: parsed?.minutes ?? (v.duration ? Number(v.duration) : null), scheduledDate: v.date || null, scheduledTime: v.time || null },
      () => {
        form.reset({ title: '', duration: '', date: '', time: '' });
        if (continuous) setSaved({ title });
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
        <div className="flex flex-wrap items-end gap-2">
          <FormField control={form.control} name="title" render={({ field }) => (
            <FormItem className="min-w-0 flex-[1_1_180px]"><FormLabel className="eyebrow">Título da etapa</FormLabel><FormControl><Input autoFocus disabled={pending} data-testid={`input-${testId}-title`} placeholder="Ex.: Limpar quarto 5min" maxLength={250} className="h-8 min-w-0 bg-background/60" {...field} /></FormControl><FormMessage /></FormItem>
          )} />
          <FormField control={form.control} name="duration" render={({ field }) => (
            <FormItem className="w-28 min-w-0 shrink-0"><FormLabel className="eyebrow">Duração (min)</FormLabel><FormControl><Input type="number" min={1} max={525600} inputMode="numeric" data-testid={`input-${testId}-duration`} className="h-8 min-w-0 bg-background/60" {...field} value={detected ? String(detected.minutes) : field.value} disabled={pending || !!detected} /></FormControl><FormMessage /></FormItem>
          )} />
        </div>
        <p role="status" aria-live="polite" data-testid={`status-${testId}-duration`} className={detected ? 'text-xs text-amber' : 'text-xs text-muted-foreground'}>
          {detected ? `Duração identificada: ${detected.minutes} min. O título será “${detected.title}”.` : 'Use 5min, 5mim ou 1h 30min no final do título, ou preencha a duração ao lado.'}
        </p>
        {continuous && <div role="status" aria-live="polite" aria-atomic="true" className="text-xs">
          {saved ? <p data-testid={`status-${testId}-created`} className="flex items-start gap-1.5 break-words text-emerald-300"><CircleCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" /><span>“{saved.title}” criado. Pode adicionar outro.</span></p>
            : <p className="text-muted-foreground">Enter cria e deixa este campo pronto para o próximo.</p>}
        </div>}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <FormField control={form.control} name="date" render={({ field }) => (
            <FormItem className="min-w-0"><FormLabel className="eyebrow">Data</FormLabel><FormControl><Input disabled={pending} type="date" data-testid={`input-${testId}-date`} className="h-8 min-w-0 bg-background/60" {...field} /></FormControl><FormMessage /></FormItem>
          )} />
          <FormField control={form.control} name="time" render={({ field }) => (
            <FormItem className="min-w-0"><FormLabel className="eyebrow">Horário (opcional)</FormLabel><FormControl><Input disabled={pending} type="time" step={60} data-testid={`input-${testId}-time`} className="h-8 min-w-0 bg-background/60" {...field} /></FormControl><FormMessage /></FormItem>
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
