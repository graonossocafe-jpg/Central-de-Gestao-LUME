import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { zodResolver } from '@hookform/resolvers/zod';
import { useFieldArray, useForm } from 'react-hook-form';
import { z } from 'zod';
import {
  getGetParticipantFloorQueryKey,
  getGetParticipantFloorTodayQueryKey,
  useCreateParticipantFloorIncreaseIntent,
  useGetParticipantFloor,
  useSetParticipantOwnFloor,
  type ParticipantFloor,
  type FloorIncreaseIntent,
} from '@workspace/api-client-react';
import { Check, MoveDown, MoveUp, Plus, RotateCw, Trash2 } from 'lucide-react';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import { Input } from '@/components/ui/input';

type Pillar = 'morning_ritual' | 'agenda' | 'body' | 'other';
type DraftItem = { id?: string; text: string; pillar: Pillar };
const formSchema = z.object({
  items: z.array(z.object({
    id: z.string().optional(),
    text: z.string().trim().min(2, 'Escreva um comportamento curto.').max(120, 'Use até 120 caracteres.'),
    pillar: z.enum(['morning_ritual', 'agenda', 'body', 'other']),
  })).min(1, 'Defina pelo menos um comportamento.').max(3, 'O piso pode ter até três comportamentos.'),
});
type FormValues = z.infer<typeof formSchema>;
const pillars: Array<{ id: Pillar; label: string }> = [
  { id: 'morning_ritual', label: 'Ritual da manhã' },
  { id: 'agenda', label: 'Agenda' },
  { id: 'body', label: 'Corpo' },
];
const examples: DraftItem[] = [
  { text: 'Beber um copo de água ao acordar', pillar: 'morning_ritual' },
  { text: 'Olhar a agenda por 1 minuto', pillar: 'agenda' },
  { text: 'Alongar 2 minutos', pillar: 'body' },
];
const increasePause = 'Pisos que crescem rápido demais costumam ficar pesados nos dias difíceis. A recomendação da LUME é subir quando a Lua sugerir ou combinando com seu mentor. Se você sente que está pronto, tudo bem: o piso é seu.';

function formatDay(value: string) {
  const date = new Date(`${value.slice(0, 10)}T12:00:00Z`);
  return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo' }).format(date);
}

export function SelfFloorEditor({ participantId, adjustmentOpen, adjustmentEndsOn, onOpenLua }: {
  participantId: string;
  adjustmentOpen: boolean;
  adjustmentEndsOn: string | null;
  onOpenLua?: (prompt: string) => void;
}) {
  const client = useQueryClient();
  const profileKey = getGetParticipantFloorQueryKey(participantId);
  const todayKey = getGetParticipantFloorTodayQueryKey(participantId);
  const { data, isLoading, isError, refetch } = useGetParticipantFloor(participantId, {
    query: { enabled: Boolean(participantId), queryKey: profileKey },
  });
  const saveFloor = useSetParticipantOwnFloor();
  const createIntent = useCreateParticipantFloorIncreaseIntent();
  const form = useForm<FormValues>({ resolver: zodResolver(formSchema), defaultValues: { items: [] } });
  const array = useFieldArray({ control: form.control, name: 'items', keyName: 'fieldKey' });
  const items = form.watch('items') ?? [];
  const dirty = form.formState.isDirty;
  const [editorOpen, setEditorOpen] = useState(false);
  const [pauseOpen, setPauseOpen] = useState(false);
  const [selectedPillar, setSelectedPillar] = useState<Pillar>('morning_ritual');
  const [intent, setIntent] = useState<FloorIncreaseIntent | null>(null);
  const [now, setNow] = useState(Date.now());
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const isFirstFloor = Boolean(data && data.items.length === 0);
  const freeWeek = adjustmentOpen || Boolean(data && !data.startedOn);
  const remainingSeconds = useMemo(() => intent ? Math.max(0, Math.ceil((new Date(intent.confirmAt).getTime() - now) / 1000)) : 0, [intent, now]);
  const expired = Boolean(intent && now >= new Date(intent.expiresAt).getTime());

  useEffect(() => {
    if (data && !dirty) form.reset({ items: data.items.map(({ id, text, pillar }) => ({ id, text, pillar: pillar as Pillar })) });
  }, [data, dirty, form]);

  useEffect(() => {
    if (!intent) return;
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [intent]);

  const moveItem = (index: number, direction: -1 | 1) => {
    const destination = index + direction;
    if (destination < 0 || destination >= items.length) return;
    const next = [...form.getValues('items')];
    [next[index], next[destination]] = [next[destination], next[index]];
    array.move(index, destination);
    form.setValue('items', next, { shouldDirty: true, shouldValidate: true });
    setStatus('');
  };
  const addItem = () => {
    if (items.length >= 3) return;
    if (!freeWeek && !intent) {
      setPauseOpen(true);
      setStatus('');
      return;
    }
    array.append({ text: '', pillar: 'morning_ritual' });
  };
  const addExample = (example: DraftItem) => {
    if (items.length >= 3 || items.some((item) => item.text === example.text)) return;
    const next = [...form.getValues('items'), { ...example }];
    array.append({ ...example });
    form.setValue('items', next, { shouldDirty: true, shouldValidate: true });
    setStatus('');
    setError('');
  };
  const cancelIncrease = () => {
    const next = items.filter((item) => item.id || item.text.trim());
    const unchanged = Boolean(data && next.length === data.items.length && next.every((item, index) => {
      const original = data.items[index];
      return item.id === original.id && item.text === original.text && item.pillar === original.pillar;
    }));
    if (unchanged) form.reset({ items: next });
    else form.setValue('items', next, { shouldDirty: true, shouldValidate: true });
    setIntent(null);
    setPauseOpen(false);
  };
  const chooseLua = () => {
    const prompt = 'Quero conversar sobre meu piso diário e encontrar um aumento que caiba nos meus dias difíceis.';
    cancelIncrease();
    if (onOpenLua) onOpenLua(prompt);
    else window.dispatchEvent(new CustomEvent('lume:open-lua-context', { detail: { prompt } }));
  };
  const requestIncrease = async () => {
    setError('');
    try {
      const result = await createIntent.mutateAsync({ id: participantId });
      setIntent(result);
      setNow(Date.now());
      if (items.length <= (data?.items.length ?? items.length)) array.append({ text: '', pillar: 'morning_ritual' });
    } catch {
      setError('Não foi possível iniciar a pausa agora. Tente novamente.');
    }
  };
  const continueIncrease = () => {
    if (intent && !expired && remainingSeconds === 0) {
      setPauseOpen(false);
      return;
    }
    void requestIncrease();
  };
  const submit = form.handleSubmit(async (values) => {
    if (!data || saveFloor.isPending) return;
    const isIncrease = !freeWeek && items.some((item) => !item.id);
    if (isIncrease && (!intent || remainingSeconds > 0 || expired)) return;
    setError('');
    setStatus('');
    try {
      const saved = await saveFloor.mutateAsync({
        id: participantId,
        data: {
          version: data.version,
          items: values.items.map(({ id, text, pillar }) => ({ ...(id ? { id } : {}), text: text.trim(), pillar })),
          ...(isIncrease && !freeWeek && intent ? { intentToken: intent.token } : {}),
        },
      });
      client.setQueryData<ParticipantFloor>(profileKey, saved);
      await client.invalidateQueries({ queryKey: todayKey });
      form.reset({ items: saved.items.map(({ id, text, pillar }) => ({ id, text, pillar: pillar as Pillar })) });
      setIntent(null);
      setEditorOpen(true);
      setStatus(isIncrease ? 'Piso atualizado. Siga no seu ritmo.' : freeWeek ? 'Piso salvo. Você pode ajustar livremente durante sua semana de ajuste.' : 'Piso ajustado. Um piso menor é melhor que nenhum.');
    } catch {
      setError('Não foi possível salvar seu piso. Tente novamente; seu progresso continua aqui.');
      void refetch();
    }
  });

  if (isLoading) return <div className="mt-5 space-y-3" aria-label="Carregando seu piso">
    <div className="h-4 w-36 animate-pulse rounded bg-secondary motion-reduce:animate-none" />
    <div className="h-14 animate-pulse rounded-xl bg-secondary/70 motion-reduce:animate-none" />
  </div>;
  if (isError || !data) return <div className="mt-5 rounded-xl border border-border p-4" role="alert" data-testid="self-floor-error">
    <p className="text-sm text-muted-foreground">Não conseguimos abrir as escolhas do seu piso.</p>
    <button type="button" onClick={() => void refetch()} className="mt-2 inline-flex min-h-10 items-center gap-2 text-sm font-semibold text-amber" data-testid="self-floor-retry"><RotateCw className="h-4 w-4" />Tentar novamente</button>
  </div>;
  return <div className={`self-floor-editor ${editorOpen || isFirstFloor ? 'is-open' : ''}`} data-testid="self-floor-editor">
    <div className="floor-section-heading mt-6">
      <div className="eyebrow">{isFirstFloor ? 'Seu primeiro piso' : 'Ajustar piso'}</div>
      {data.items.length > 0 && <button type="button" onClick={() => setEditorOpen((open) => !open)} aria-expanded={editorOpen}
        className="min-h-11 rounded-full px-3 text-sm font-semibold text-amber transition-colors hover:bg-[hsl(var(--amber)/.08)]" data-testid="self-floor-toggle">
        {editorOpen ? 'Fechar ajuste' : 'Ajustar'}
      </button>}
    </div>
    {(isFirstFloor || editorOpen) && <Form {...form}><form onSubmit={submit} className="self-floor-form">
    <div className="self-floor-form-body">
    <div className="self-floor-intro">
      <h3 className={`font-display ${isFirstFloor ? 'text-[34px] leading-tight' : 'text-2xl'}`}>{isFirstFloor ? 'Monte seu piso' : 'Ajustar meu piso'}</h3>
      {isFirstFloor && <p className="mt-1 text-sm leading-relaxed text-muted-foreground">Escolha algo tão pequeno que dê para fazer até no seu pior dia.</p>}
    </div>
    <div className="space-y-3">
      <p className="eyebrow text-muted-foreground">Escolhidos · {items.length} de 3</p>
    {array.fields.length > 0 && <div className="space-y-3">
      {array.fields.map((field, index) => <div key={field.fieldKey} className="self-floor-field rounded-xl border border-border/80 bg-background/30 p-3" data-testid={`self-floor-item-${index}`}>
        <div className="mb-2 flex items-center justify-between gap-2">
          <div>
            <span className="eyebrow">Comportamento {index + 1}</span>
            {items[index]?.pillar === 'other' && <span className="ml-2 text-[11px] text-muted-foreground">Outro · pilar atual</span>}
          </div>
          <div className="flex items-center gap-1">
            {freeWeek && <>
              <button type="button" aria-label={`Mover comportamento ${index + 1} para cima`} onClick={() => moveItem(index, -1)}
                disabled={index === 0} className="grid h-9 w-9 place-items-center rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-30" data-testid={`self-floor-move-up-${index}`}><MoveUp className="h-4 w-4" /></button>
              <button type="button" aria-label={`Mover comportamento ${index + 1} para baixo`} onClick={() => moveItem(index, 1)}
                disabled={index === items.length - 1} className="grid h-9 w-9 place-items-center rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-30" data-testid={`self-floor-move-down-${index}`}><MoveDown className="h-4 w-4" /></button>
            </>}
            <button type="button" aria-label={`Remover comportamento ${index + 1}`} onClick={() => { array.remove(index); setStatus(''); setError(''); }}
              disabled={items.length <= 1} className="self-floor-remove grid h-10 w-10 place-items-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground disabled:opacity-30" data-testid={`self-floor-remove-${index}`}><Trash2 className="h-4 w-4" /></button>
          </div>
        </div>
        <FormField control={form.control} name={`items.${index}.text`} render={({ field: input }) => (
          <FormItem>
            <FormLabel htmlFor={`self-floor-text-${index}`} className="sr-only">Comportamento {index + 1}</FormLabel>
            <FormControl><Input {...input} id={`self-floor-text-${index}`} onChange={(event) => { input.onChange(event); setStatus(''); setError(''); }} maxLength={120} placeholder="Escreva um passo pequeno e concreto"
              className="min-h-12 bg-background/70 text-sm" data-testid={`self-floor-input-${index}`} /></FormControl>
            <FormMessage />
          </FormItem>
        )} />
        <FormField control={form.control} name={`items.${index}.pillar`} render={({ field: selection }) => (
          <FormItem className="mt-2">
            <FormLabel className="sr-only">Pilar do comportamento {index + 1}</FormLabel>
            <FormControl><div className="flex flex-wrap gap-2" aria-label={`Pilar do comportamento ${index + 1}`}>
              {pillars.map((pillar) => <button type="button" key={pillar.id} aria-pressed={selection.value === pillar.id} onClick={() => { selection.onChange(pillar.id); setStatus(''); setError(''); }}
                className={`min-h-11 rounded-lg border px-3 text-xs font-semibold transition-colors ${selection.value === pillar.id ? 'border-[hsl(var(--amber)/.45)] bg-[hsl(var(--amber)/.08)] text-amber' : 'border-border text-muted-foreground hover:text-foreground'}`}
                data-testid={`self-floor-pillar-${index}-${pillar.id}`}>{pillar.label}</button>)}
            </div></FormControl>
            <FormMessage />
          </FormItem>
        )} />
      </div>)}
    </div>}
    {isFirstFloor && items.length < 3 && <button type="button" onClick={addItem}
      className="self-floor-add-area inline-flex min-h-14 w-full items-center justify-center gap-2 rounded-[18px] border border-dashed border-border px-4 text-sm font-semibold hover:border-[hsl(var(--amber)/.4)]" data-testid="self-floor-add"><Plus className="h-4 w-4" />Escrever o meu</button>}
    </div>
    {isFirstFloor && items.length < 3 && <div className="space-y-3" aria-label="Ideias pequenas">
      <p className="eyebrow text-muted-foreground">Ideias pequenas</p>
      <div className="flex gap-1 rounded-2xl bg-background/60 p-1" role="group" aria-label="Escolher um pilar">
        {pillars.map((pillar) => <button key={pillar.id} type="button" aria-pressed={selectedPillar === pillar.id} onClick={() => setSelectedPillar(pillar.id)}
          className={`min-h-11 flex-1 rounded-xl px-2 text-xs font-semibold ${selectedPillar === pillar.id ? 'bg-secondary text-amber' : 'text-muted-foreground'}`}
          data-testid={`self-floor-idea-pillar-${pillar.id}`}>{pillar.id === 'morning_ritual' ? 'Manhã' : pillar.label}</button>)}
      </div>
      <div className="self-floor-examples" aria-label="Exemplos pequenos">
        {examples.filter((example) => example.pillar === selectedPillar).map((example) => <button type="button" key={example.pillar} onClick={() => addExample(example)}
          className="min-h-12 rounded-full border border-[hsl(var(--amber)/.35)] bg-[hsl(var(--amber)/.06)] px-4 text-left text-xs font-semibold transition-colors hover:border-[hsl(var(--amber)/.55)] hover:bg-[hsl(var(--amber)/.1)]" data-testid={`self-floor-example-${example.pillar}`}>
          <Plus className="mr-1 inline h-4 w-4 text-amber" />{example.text}
        </button>)}
      </div>
    </div>}
    {intent && <div className="mt-3 rounded-lg border border-border/70 px-3 py-2 text-xs leading-relaxed text-muted-foreground" role="status" aria-live="polite" data-testid="self-floor-intent-countdown">
      {expired ? <><p>Esta pausa expirou. Para aumentar, comece uma nova pausa consciente.</p><button type="button" onClick={() => { setIntent(null); setPauseOpen(true); }} className="mt-2 min-h-10 font-semibold text-amber" data-testid="self-floor-restart-intent">Iniciar nova pausa</button></> : remainingSeconds > 0 ? `Sua pausa está acontecendo. Você poderá confirmar em ${remainingSeconds} ${remainingSeconds === 1 ? 'segundo' : 'segundos'}.` : 'Sua pausa terminou. Se ainda fizer sentido, você pode confirmar o novo piso.'}
    </div>}
    </div>
    <div className="self-floor-savebar">
      {!isFirstFloor && <button type="button" disabled={items.length >= 3} onClick={addItem}
        className="self-floor-add-area inline-flex min-h-14 items-center justify-center gap-2 rounded-[18px] border border-dashed border-border px-4 text-sm font-semibold hover:border-[hsl(var(--amber)/.4)] disabled:opacity-40" data-testid="self-floor-add"><Plus className="h-4 w-4" />Adicionar comportamento</button>}
      {items.length > 0 && <button type="submit" disabled={!dirty || saveFloor.isPending || items.some((item) => !item.text.trim()) || (items.some((item) => !item.id) && !freeWeek && (!intent || remainingSeconds > 0 || expired))}
         className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-45" data-testid="self-floor-save">
        <Check className="h-4 w-4" />{saveFloor.isPending ? 'Salvando…' : isFirstFloor ? 'Acender meu piso' : intent && items.some((item) => !item.id) ? 'Confirmar novo piso' : 'Salvar piso'}
      </button>}
      {(isFirstFloor || (freeWeek && adjustmentEndsOn)) && <p className="self-floor-adjustment-note text-xs leading-relaxed text-muted-foreground" data-testid="self-floor-free-week">
        {isFirstFloor ? 'Na primeira semana você ajusta livremente.' : `Semana de ajuste: até ${formatDay(adjustmentEndsOn!)} você pode mudar livremente.`}
      </p>}
    </div>
    {form.formState.errors.items?.root?.message && <p className="text-xs text-destructive" role="alert">{form.formState.errors.items.root.message}</p>}
    {status && <p className="mt-3 text-xs text-muted-foreground" role="status" aria-live="polite" data-testid="self-floor-status">{status}</p>}
    {error && <p className="mt-3 text-xs text-destructive" role="alert" data-testid="self-floor-save-error">{error}</p>}
    </form></Form>}
    {pauseOpen && <div className="floor-pause-backdrop" role="presentation">
      <section className="floor-pause-sheet" role="dialog" aria-modal="true" aria-label="Pausa antes de aumentar" data-testid="self-floor-conscious-pause">
        <div className="floor-pause-grab" aria-hidden="true" />
        <p className="eyebrow text-amber">Aumentar o piso</p>
        <h3 className="mt-2 font-display text-[26px] leading-tight">Antes de aumentar, respira um pouco.</h3>
        <p className="mt-3 text-sm leading-relaxed">{increasePause}</p>
        <div className="floor-pause-ring" style={{ '--pause-progress': `${intent && !expired ? Math.max(0, Math.min(100, (1 - remainingSeconds / 20) * 100)) : 0}%` } as CSSProperties & { '--pause-progress': string }} aria-label={`${intent ? remainingSeconds : 20} segundos para a pausa`} data-testid="self-floor-pause-ring">
          <span>{intent ? remainingSeconds : 20}</span>
        </div>
        <button type="button" disabled={createIntent.isPending || Boolean(intent && !expired && remainingSeconds > 0)} onClick={continueIncrease} className="floor-pause-primary rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50" data-testid="self-floor-continue-increase">
          {createIntent.isPending ? 'Preparando sua pausa…' : intent && !expired ? remainingSeconds > 0 ? `Você pode confirmar em ${remainingSeconds}s` : 'Adicionar ao meu piso' : expired ? 'Iniciar nova pausa' : 'Começar pausa de 20s'}
        </button>
        <div className="floor-pause-secondary mt-2">
          <button type="button" onClick={chooseLua} data-testid="self-floor-talk-lua">Prefiro conversar com a Lua</button>
          <button type="button" onClick={cancelIncrease} className="text-muted-foreground" data-testid="self-floor-not-now">Agora não</button>
        </div>
        {error && <p className="mt-3 text-xs text-destructive" role="alert" data-testid="self-floor-increase-error">{error}</p>}
      </section>
    </div>}
  </div>;
}
