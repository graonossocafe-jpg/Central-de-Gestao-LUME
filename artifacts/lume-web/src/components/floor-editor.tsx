import { useEffect, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useFieldArray, useForm } from 'react-hook-form';
import { z } from 'zod';
import {
  getGetParticipantFloorQueryKey,
  getGetParticipantFloorTodayQueryKey,
  useGetParticipantFloor,
  useSetParticipantFloor,
  type ParticipantFloorInput,
} from '@workspace/api-client-react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Plus, RotateCw, Save, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { fDateTime } from '@/lib/lume';

const itemSchema = z.object({
  id: z.string().optional(),
  text: z.string().trim().min(2, 'Escreva um comportamento curto.').max(120, 'Use até 120 caracteres.'),
  pillar: z.enum(['morning_ritual', 'agenda', 'body', 'other']),
});
const formSchema = z.object({ items: z.array(itemSchema).min(1, 'Defina pelo menos um comportamento.').max(3, 'O piso pode ter até três comportamentos.') });
type FormValues = z.infer<typeof formSchema>;

const pillarLabels = {
  morning_ritual: 'Ritual da manhã',
  agenda: 'Agenda',
  body: 'Corpo',
  other: 'Outro',
} as const;

export function FloorEditor({ participantId }: { participantId: string }) {
  const queryClient = useQueryClient();
  const queryKey = getGetParticipantFloorQueryKey(participantId);
  const { data, isLoading, isError, refetch } = useGetParticipantFloor(participantId, {
    query: { enabled: Boolean(participantId), queryKey },
  });
  const update = useSetParticipantFloor();
  const [status, setStatus] = useState('');
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: { items: [{ text: '', pillar: 'other' }] },
  });
  const array = useFieldArray({ control: form.control, name: 'items', keyName: 'fieldKey' });

  useEffect(() => {
    if (!data || form.formState.isDirty) return;
    form.reset({
      items: data.items.length
        ? data.items.map(({ id, text, pillar }) => ({ id, text, pillar: pillar as FormValues['items'][number]['pillar'] }))
        : [{ text: '', pillar: 'other' }],
    });
  }, [data, form, form.formState.isDirty]);

  const submit = form.handleSubmit((values) => {
    if (!data?.canManage || update.isPending) return;
    setStatus('');
    const input: ParticipantFloorInput = {
      version: data.version,
      items: values.items.map((item) => ({ ...item, text: item.text.trim() })),
    };
    update.mutate({ id: participantId, data: input }, {
      onSuccess: async (saved) => {
        await queryClient.setQueryData(queryKey, saved);
        form.reset({
          items: saved.items.map(({ id, text, pillar }) => ({ id, text, pillar: pillar as FormValues['items'][number]['pillar'] })),
        });
        await queryClient.invalidateQueries({ queryKey: getGetParticipantFloorTodayQueryKey(participantId) });
        setStatus('Piso salvo. Você pode ajustar de novo quando precisar.');
      },
      onError: (error) => {
        setStatus(error instanceof Error ? `Não foi possível salvar. ${error.message}` : 'Não foi possível salvar. Tente novamente.');
        void queryClient.invalidateQueries({ queryKey });
      },
    });
  });

  if (isLoading) return <section className="panel space-y-3 p-5"><Skeleton className="h-6 w-1/3" /><Skeleton className="h-14" /><Skeleton className="h-14" /></section>;
  if (isError || !data) return (
    <section className="panel p-5" role="alert" data-testid="floor-editor-error">
      <p className="text-sm text-muted-foreground">Não conseguimos abrir o Piso do participante.</p>
      <button type="button" onClick={() => void refetch()} data-testid="floor-editor-retry" className="mt-2 inline-flex min-h-10 items-center gap-2 text-sm text-amber">
        <RotateCw className="h-4 w-4" />Tentar novamente
      </button>
    </section>
  );
  if (!data.canManage) return null;

  return (
    <section className="panel p-5 sm:p-6" data-testid="floor-editor">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="eyebrow text-amber">Ciclo · Jornada de Ascensão</p>
          <h2 className="font-display mt-1 text-xl">Piso do participante</h2>
          <p className="mt-1 text-xs text-muted-foreground">De 1 a 3 comportamentos curtos, combinados com a pessoa.</p>
        </div>
        <span className="text-xs text-muted-foreground">{data.version ? `Versão ${data.version}` : 'Ainda não definido'}</span>
      </div>

      <Form {...form}>
        <form onSubmit={submit} className="space-y-3">
          {array.fields.map((field, index) => (
            <div key={field.fieldKey} className="grid gap-3 rounded-xl border border-border/80 bg-background/35 p-3 sm:grid-cols-[minmax(0,1fr)_12rem_auto]">
              <FormField control={form.control} name={`items.${index}.text`} render={({ field: input }) => (
                <FormItem>
                  <FormLabel>Comportamento {index + 1}</FormLabel>
                  <FormControl><Input {...input} maxLength={120} placeholder="Ex.: abrir a agenda depois do café" data-testid={`input-floor-item-${index}`} /></FormControl>
                  <FormMessage />
                </FormItem>
              )} />
              <FormField control={form.control} name={`items.${index}.pillar`} render={({ field: select }) => (
                <FormItem>
                  <FormLabel>Pilar</FormLabel>
                  <Select onValueChange={select.onChange} value={select.value}>
                    <FormControl><SelectTrigger data-testid={`select-floor-pillar-${index}`}><SelectValue /></SelectTrigger></FormControl>
                    <SelectContent>
                      {Object.entries(pillarLabels).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )} />
              <div className="flex items-end">
                <Button type="button" variant="ghost" size="icon" aria-label={`Remover comportamento ${index + 1}`} data-testid={`button-remove-floor-item-${index}`}
                  disabled={array.fields.length === 1} onClick={() => array.remove(index)}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            </div>
          ))}
          {form.formState.errors.items?.root?.message && <p role="alert" className="text-xs text-destructive">{form.formState.errors.items.root.message}</p>}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button type="button" variant="outline" size="sm" disabled={array.fields.length >= 3} onClick={() => array.append({ text: '', pillar: 'other' })} data-testid="button-add-floor-item">
              <Plus className="mr-1.5 h-4 w-4" />Adicionar comportamento
            </Button>
            <Button type="submit" disabled={update.isPending || !form.formState.isDirty} data-testid="button-save-floor">
              {update.isPending ? <RotateCw className="mr-1.5 h-4 w-4 animate-spin" /> : <Save className="mr-1.5 h-4 w-4" />}
              {update.isPending ? 'Salvando…' : 'Salvar piso'}
            </Button>
          </div>
        </form>
      </Form>

      {status && <p className={`mt-3 text-xs ${status.startsWith('Não') ? 'text-destructive' : 'text-muted-foreground'}`} role={status.startsWith('Não') ? 'alert' : 'status'} data-testid="floor-editor-status">{status}</p>}

      {data.history.length > 0 && (
        <details className="mt-5 border-t border-border pt-4" data-testid="floor-editor-history">
          <summary className="cursor-pointer text-sm font-medium">Histórico de alterações · {data.history.length}</summary>
          <ol className="mt-3 space-y-3">
            {data.history.map((entry) => (
              <li key={entry.id} className="rounded-lg border border-border/70 p-3" data-testid={`floor-history-${entry.id}`}>
                <p className="text-xs text-muted-foreground">{fDateTime(entry.createdAt)}</p>
                <p className="mt-1 text-xs text-muted-foreground">Alterado por {entry.actorName}</p>
                <div className="mt-2 grid gap-3 sm:grid-cols-2">
                  <div><p className="eyebrow">Antes</p><ul className="mt-1 space-y-1 text-xs">
                    {entry.beforeItems.map((item) => <li key={`${entry.id}-before-${item.id}`}>{item.text} · {pillarLabels[item.pillar as keyof typeof pillarLabels] ?? 'Outro'}</li>)}
                    {!entry.beforeItems.length && <li className="text-muted-foreground">Piso ainda não definido.</li>}
                  </ul></div>
                  <div><p className="eyebrow">Depois</p><ul className="mt-1 space-y-1 text-xs">
                    {entry.afterItems.map((item) => <li key={`${entry.id}-after-${item.id}`} className="flex items-start gap-1.5"><Check className="mt-0.5 h-3 w-3 shrink-0 text-amber" />{item.text} · {pillarLabels[item.pillar as keyof typeof pillarLabels] ?? 'Outro'}</li>)}
                    {!entry.afterItems.length && <li className="text-muted-foreground">Nenhum comportamento ativo.</li>}
                  </ul></div>
                </div>
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  );
}
