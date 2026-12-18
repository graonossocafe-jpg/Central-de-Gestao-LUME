import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  getGetParticipantFloorTodayQueryKey,
  useGetParticipantFloorToday,
  useUpdateParticipantFloorToday,
  type ParticipantFloorToday,
  type ParticipantFloorTodayInput,
  type ParticipantFloorTodayState,
} from '@workspace/api-client-react';
import { Check, Flame, RotateCw } from 'lucide-react';

type FloorTodayProps = { participantId: string };

const checkInActions: Array<{ value: Exclude<ParticipantFloorTodayState, null>; label: string }> = [
  { value: 'well', label: 'Tô bem' },
  { value: 'difficult', label: 'Foi difícil' },
  { value: 'want_to_talk', label: 'Quero conversar' },
];

const dailyNotes = [
  'Não precisa fazer tudo. Um passo que cabe já conta.',
  'Que bom que você chegou. Vamos no ritmo de hoje.',
  'Seu dia não precisa ser perfeito para ter um começo.',
  'Pode escolher só o que faz sentido agora.',
  'Voltar já é um jeito de cuidar de você.',
  'Um pequeno passo também muda a direção.',
  'Hoje, o suficiente pode ser exatamente suficiente.',
];

function noteForDate(date: string) {
  const dayNumber = Number(date.slice(-2));
  return dailyNotes[(Number.isFinite(dayNumber) ? dayNumber : 1) % dailyNotes.length];
}

function FloorSkeleton() {
  return (
    <section className="panel p-5 sm:p-6" aria-label="Carregando seu ciclo de hoje" data-testid="floor-today-loading">
      <div className="animate-pulse space-y-5 motion-reduce:animate-none">
        <div className="h-3 w-24 rounded bg-secondary" />
        <div className="h-7 w-3/4 rounded bg-secondary" />
        <div className="space-y-3">
          <div className="h-16 rounded-xl bg-secondary/75" />
          <div className="h-16 rounded-xl bg-secondary/75" />
          <div className="h-16 rounded-xl bg-secondary/75" />
        </div>
        <div className="h-12 rounded-xl bg-secondary/60" />
      </div>
    </section>
  );
}

function FlameStatus({ flame }: { flame: ParticipantFloorToday['flame'] }) {
  const status = {
    lit: { label: 'Acesa', detail: 'Sua chama está acesa hoje.' },
    low: { label: 'Baixa', detail: 'Sua chama está baixa hoje.' },
    rekindled: { label: 'Reacendida', detail: 'Sua chama foi reacendida hoje.' },
  }[flame];

  return (
    <div className="flex items-center gap-2.5" data-testid="floor-today-flame-status" role="status" aria-label={`Chama ${status.label}`}>
      <span className="grid h-9 w-9 place-items-center rounded-full border border-[hsl(var(--amber)/.24)] bg-[hsl(var(--amber)/.07)]">
        <Flame className={`h-4 w-4 ${flame === 'low' ? 'text-muted-foreground' : 'text-amber'} ${flame === 'rekindled' ? 'floor-flame-rekindled motion-reduce:animate-none' : ''}`} aria-hidden="true" />
      </span>
      <div>
        <div className="eyebrow">Hoje</div>
        <div className="mt-0.5 text-sm font-medium">{status.label}</div>
      </div>
    </div>
  );
}

export function FloorToday({ participantId }: FloorTodayProps) {
  const queryClient = useQueryClient();
  const queryKey = getGetParticipantFloorTodayQueryKey(participantId);
  const [saveFailure, setSaveFailure] = useState<ParticipantFloorTodayInput | null>(null);
  const { data, isLoading, isError, refetch } = useGetParticipantFloorToday(participantId, {
    query: { enabled: Boolean(participantId), queryKey },
  });
  const update = useUpdateParticipantFloorToday();

  const save = (input: ParticipantFloorTodayInput) => {
    if (!data || !data.canCheckIn || update.isPending) return;

    const previous = queryClient.getQueryData<ParticipantFloorToday>(queryKey) ?? data;
    const nextIds = input.completedItemIds ?? previous.completedItemIds;
    const nextCompleted = previous.floorItems.length > 0 && previous.floorItems.every((item) => nextIds.includes(item.id));
    const next: ParticipantFloorToday = {
      ...previous,
      ...(input.state !== undefined ? { state: input.state } : {}),
      ...(input.completedItemIds !== undefined ? { completedItemIds: input.completedItemIds } : {}),
      completed: nextCompleted,
      flame: nextCompleted ? 'lit' : 'low',
    };

    queryClient.setQueryData(queryKey, next);
    setSaveFailure(null);
    update.mutate(
      { id: participantId, data: { version: previous.version, ...input } },
      {
        onSuccess: (result) => {
          setSaveFailure(null);
          queryClient.setQueryData(queryKey, result);
        },
        onError: () => {
          queryClient.setQueryData(queryKey, previous);
          void queryClient.invalidateQueries({ queryKey });
          setSaveFailure(input);
        },
      },
    );
  };

  if (isLoading) return <FloorSkeleton />;

  if (isError || !data) {
    return (
      <section className="panel flex flex-col items-center gap-3 px-6 py-10 text-center" data-testid="floor-today-error" role="alert">
        <RotateCw className="h-5 w-5 text-amber" aria-hidden="true" />
        <div className="font-display text-xl">Seu dia continua aqui.</div>
        <p className="max-w-sm text-sm text-muted-foreground">Não conseguimos abrir este espaço agora.</p>
        <button
          type="button"
          onClick={() => void refetch()}
          data-testid="floor-today-retry"
          className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border px-4 text-sm font-semibold transition-colors hover:border-[hsl(var(--amber)/.5)] hover:text-amber"
        >
          Tentar de novo
        </button>
      </section>
    );
  }

  const completedIds = new Set(data.completedItemIds);

  return (
    <section className="panel relative overflow-hidden p-5 sm:p-6" data-testid="floor-today">
      <div className="pointer-events-none absolute -right-12 -top-16 h-48 w-48 rounded-full border border-[hsl(var(--amber)/.08)] sm:h-56 sm:w-56" aria-hidden="true" />
      <div className="relative">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="eyebrow text-amber">Piso de hoje</div>
            <h2 className="font-display mt-2 text-[26px] leading-tight tracking-tight sm:text-3xl">Um dia de cada vez.</h2>
            <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted-foreground">{noteForDate(data.date)}</p>
          </div>
          <FlameStatus flame={data.flame} />
        </div>

        {data.floorItems.length === 0 ? (
          <div className="mt-6 rounded-xl border border-dashed border-border px-4 py-5" data-testid="floor-today-empty">
            <p className="text-sm font-medium">Seu piso está sendo combinado com você.</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">Hoje, você pode só dizer como está chegando.</p>
          </div>
        ) : <ul className="mt-6 grid gap-2.5" aria-label="Seus passos de hoje">
          {data.floorItems.map((item, index) => {
            const isDone = completedIds.has(item.id);
            return (
              <li key={item.id}>
                <button
                  type="button"
                  disabled={!data.canCheckIn || update.isPending}
                  aria-pressed={isDone}
                  data-testid={`floor-today-item-${item.id}`}
                  onClick={() => {
                    const nextIds = isDone
                      ? data.completedItemIds.filter((id) => id !== item.id)
                      : [...data.completedItemIds, item.id];
                    save({ completedItemIds: nextIds });
                  }}
                  className="group flex min-h-[64px] w-full items-center gap-4 rounded-xl border border-border/85 bg-background/35 px-4 py-3 text-left transition-[border-color,background-color,transform] duration-200 hover:border-[hsl(var(--amber)/.38)] hover:bg-[hsl(var(--amber)/.035)] active:scale-[.995] disabled:cursor-default disabled:opacity-100 motion-reduce:transition-none motion-reduce:active:transform-none sm:px-5"
                >
                  <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full border transition-colors motion-reduce:transition-none ${isDone ? 'border-[hsl(var(--amber)/.6)] bg-[hsl(var(--amber)/.13)] text-amber' : 'border-border text-transparent group-hover:border-[hsl(var(--amber)/.45)]'}`}>
                    <Check className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <span className={`min-w-0 flex-1 text-[15px] leading-snug sm:text-base ${isDone ? 'text-muted-foreground' : 'text-foreground'}`}>{item.text}</span>
                  <span className="sr-only">{index + 1} de {data.floorItems.length}</span>
                </button>
              </li>
            );
          })}
        </ul>}

        <div className="mt-6 border-t border-border/75 pt-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-medium">Como você está chegando hoje?</p>
              <p className="mt-1 text-xs text-muted-foreground">Escolha o que combina com agora.</p>
            </div>
            <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-3">
              {checkInActions.map((action) => (
                <button
                  key={action.value}
                  type="button"
                  disabled={!data.canCheckIn || update.isPending}
                  aria-pressed={data.state === action.value}
                  data-testid={`floor-today-state-${action.value}`}
                  onClick={() => save({ state: action.value })}
                  className={`min-h-11 rounded-xl border px-3 text-sm font-semibold transition-colors motion-reduce:transition-none disabled:cursor-default ${data.state === action.value ? 'border-[hsl(var(--amber)/.55)] bg-[hsl(var(--amber)/.09)] text-amber' : 'border-border bg-background/25 text-muted-foreground hover:border-[hsl(var(--amber)/.35)] hover:text-foreground'}`}
                >
                  {action.label}
                </button>
              ))}
            </div>
          </div>
          {data.state && (
            <p className="mt-3 text-xs text-muted-foreground" role="status" data-testid="floor-today-state-status">
              Obrigado por compartilhar. Você pode mudar sua resposta quando quiser.
            </p>
          )}
          {saveFailure && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2" role="alert" data-testid="floor-today-save-error">
              <p className="text-xs text-muted-foreground">Não conseguimos salvar agora. Seu espaço voltou ao que estava confirmado.</p>
              <button type="button" data-testid="floor-today-save-retry" onClick={() => save(saveFailure)}
                className="inline-flex min-h-10 items-center rounded-lg px-3 text-xs font-semibold text-amber hover:bg-secondary">
                Tentar novamente
              </button>
            </div>
          )}
        </div>

        {data.completed && (
          <p className="mt-4 text-xs text-muted-foreground" role="status" data-testid="floor-today-completed-status">
            Você esteve aqui hoje. Isso já importa.
          </p>
        )}
      </div>
    </section>
  );
}

export default FloorToday;
