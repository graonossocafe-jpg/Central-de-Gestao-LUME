import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  applyFloorDraft,
  floorDraftFrom,
  floorDraftMatches,
  floorReturnMessage,
  mergeFloorDraft,
  getGetParticipantFloorTodayQueryKey,
  getGetWeeklyFloorSummaryQueryKey,
  useGetParticipantFloorToday,
  useEvaluateParticipantFloorSuggestion,
  useRespondToParticipantFloorSuggestion,
  useUpdateParticipantFloorToday,
  useGetMe,
  type ParticipantFloorToday,
  type ParticipantFloorTodayInput,
  type ParticipantFloorTodayState,
  type FloorCheckinDraft,
} from '@workspace/api-client-react';
import { Check, Flame, RotateCw } from 'lucide-react';
import { Initials } from '@/components/lume-ui';
import { FloorFriendMessage } from './floor-friend-message';
import { SelfFloorEditor } from './self-floor-editor';

type FloorTodayProps = { participantId: string };

const checkInActions: Array<{ value: Exclude<ParticipantFloorTodayState, null>; label: string }> = [
  { value: 'well', label: 'Tô bem' },
  { value: 'difficult', label: 'Foi difícil' },
  { value: 'want_to_talk', label: 'Quero conversar com alguém' },
];
const floorPillarLabels: Record<string, string> = {
  morning_ritual: 'Ritual da manhã',
  agenda: 'Agenda',
  body: 'Corpo',
  other: 'Outro',
};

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
    ready: { label: 'Pronta para acender', detail: 'Seu piso te espera, no seu ritmo.' },
    lit: { label: 'Acesa', detail: 'Seu piso de hoje está concluído.' },
    rekindled: { label: 'Reacendida', detail: 'Você voltou ao seu ritmo.' },
  }[flame];

  return (
    <div className="floor-flame-stage" data-testid="floor-today-flame-status" role="status" aria-label={`Chama ${status.label}`}>
      <span className="floor-flame-orbit">
        <Flame className={`${flame === 'ready' ? 'text-amber/75' : 'text-amber'} ${flame === 'rekindled' ? 'floor-flame-rekindled motion-reduce:animate-none' : ''}`} aria-hidden="true" />
      </span>
      <div className="floor-flame-title">{status.label}</div>
      <p className="floor-flame-subtitle">{status.detail}</p>
    </div>
  );
}

export function FloorToday({ participantId }: FloorTodayProps) {
  const queryClient = useQueryClient();
  const { data: me } = useGetMe();
  const queryKey = getGetParticipantFloorTodayQueryKey(participantId);
  const [saveFailure, setSaveFailure] = useState<FloorCheckinDraft | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isEvaluatingSuggestion, setIsEvaluatingSuggestion] = useState(false);
  const [suggestionError, setSuggestionError] = useState<string | null>(null);
  const [suggestionStatus, setSuggestionStatus] = useState<string | null>(null);
  const { data, isLoading, isError, refetch } = useGetParticipantFloorToday(participantId, {
    query: { enabled: Boolean(participantId), queryKey },
  });
  const update = useUpdateParticipantFloorToday();
  const evaluateSuggestion = useEvaluateParticipantFloorSuggestion();
  const respondSuggestion = useRespondToParticipantFloorSuggestion();
  const confirmedRef = useRef<ParticipantFloorToday | null>(null);
  const draftRef = useRef<FloorCheckinDraft | null>(null);
  const sendingDraftRef = useRef<FloorCheckinDraft | null>(null);
  const inFlightRef = useRef(false);
  const pauseAfterErrorRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushRef = useRef<() => void>(() => {});
  const evaluatedDateRef = useRef<string | null>(null);
  const respondingRef = useRef(false);

  useEffect(() => {
    if (!data?.canCheckIn || data.suggestion || evaluatedDateRef.current === data.date) return;
    evaluatedDateRef.current = data.date;
    setIsEvaluatingSuggestion(true);
    evaluateSuggestion.mutate({ id: participantId }, {
      onSuccess: (result) => {
        if (result.suggestion) {
          queryClient.setQueryData<ParticipantFloorToday>(queryKey, (current) => current ? { ...current, suggestion: result.suggestion } : current);
        }
        setIsEvaluatingSuggestion(false);
      },
      onError: () => setIsEvaluatingSuggestion(false),
    });
  }, [data?.canCheckIn, data?.date, data?.suggestion, evaluateSuggestion, participantId, queryClient, queryKey]);

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    if (draftRef.current && !inFlightRef.current) flushRef.current();
  }, []);

  useEffect(() => {
    if (!data) return;
    if (!inFlightRef.current && !draftRef.current) confirmedRef.current = data;
    const localDraft = draftRef.current ?? (inFlightRef.current ? sendingDraftRef.current : null);
    if (localDraft && !floorDraftMatches(data, localDraft)) {
      queryClient.setQueryData(queryKey, applyFloorDraft(data, localDraft));
    }
  }, [data, queryClient, queryKey]);

  const scheduleFlush = (delay = 400) => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      flushRef.current();
    }, delay);
  };

  const isConflict = (error: unknown) =>
    typeof error === 'object' && error !== null && 'status' in error && (error as { status?: number }).status === 409;

  const commitSaved = (result: ParticipantFloorToday) => {
    confirmedRef.current = result;
    const latestDraft = draftRef.current;
    queryClient.setQueryData(queryKey, latestDraft ? applyFloorDraft(result, latestDraft) : result);
    setSaveFailure(null);
    pauseAfterErrorRef.current = false;
  };

  flushRef.current = async () => {
    if (inFlightRef.current || pauseAfterErrorRef.current) return;
    const draft = draftRef.current;
    const base = confirmedRef.current ?? data;
    if (!draft || !base) return;
    draftRef.current = null;
    sendingDraftRef.current = draft;
    inFlightRef.current = true;
    setIsSaving(true);

    const send = (version: number, value: FloorCheckinDraft) => update.mutateAsync({
      id: participantId,
      data: { version, state: value.state, completedItemIds: value.completedItemIds },
    });
    try {
      const saved = await send(base.version, draft);
      commitSaved(saved);
    } catch (error) {
      if (isConflict(error)) {
        try {
          const refreshed = await refetch();
          if (!refreshed.data) throw error;
          confirmedRef.current = refreshed.data;
          const pending = draftRef.current ?? draft;
          draftRef.current = null;
          sendingDraftRef.current = pending;
          queryClient.setQueryData(queryKey, applyFloorDraft(refreshed.data, pending));
          try {
            commitSaved(await send(refreshed.data.version, pending));
          } catch {
            const latest = draftRef.current ?? pending;
            draftRef.current = null;
            queryClient.setQueryData(queryKey, applyFloorDraft(confirmedRef.current ?? refreshed.data, latest));
            setSaveFailure(latest);
            pauseAfterErrorRef.current = true;
          }
        } catch {
          const latest = draftRef.current ?? draft;
          draftRef.current = null;
          if (confirmedRef.current) queryClient.setQueryData(queryKey, applyFloorDraft(confirmedRef.current, latest));
          setSaveFailure(latest);
          pauseAfterErrorRef.current = true;
        }
      } else {
        const latest = draftRef.current;
        draftRef.current = null;
        const pending = latest ?? draft;
        if (confirmedRef.current) queryClient.setQueryData(queryKey, applyFloorDraft(confirmedRef.current, pending));
        setSaveFailure(pending);
        pauseAfterErrorRef.current = true;
      }
    } finally {
      inFlightRef.current = false;
      sendingDraftRef.current = null;
      setIsSaving(false);
      if (draftRef.current && !pauseAfterErrorRef.current) scheduleFlush();
    }
  };

  const save = (patch: ParticipantFloorTodayInput) => {
    if (!data?.canCheckIn) return;
    const current = queryClient.getQueryData<ParticipantFloorToday>(queryKey) ?? data;
    if (!draftRef.current && !inFlightRef.current && !saveFailure) confirmedRef.current = current;
    const currentDraft = draftRef.current ?? floorDraftFrom(current);
    const nextDraft = mergeFloorDraft(currentDraft, patch);
    draftRef.current = nextDraft;
    queryClient.setQueryData(queryKey, applyFloorDraft(current, nextDraft));
    setSaveFailure(null);
    pauseAfterErrorRef.current = false;
    scheduleFlush();
  };

  const retrySave = () => {
    if (!saveFailure) return;
    const base = confirmedRef.current ?? data;
    if (!base) return;
    draftRef.current = saveFailure;
    queryClient.setQueryData(queryKey, applyFloorDraft(base, saveFailure));
    setSaveFailure(null);
    pauseAfterErrorRef.current = false;
    scheduleFlush(0);
  };

  const respondToSuggestion = (decision: 'accepted' | 'declined') => {
    const current = queryClient.getQueryData<ParticipantFloorToday>(queryKey) ?? data;
    const suggestion = current?.suggestion;
    if (!suggestion || respondingRef.current) return;
    respondingRef.current = true;
    setSuggestionError(null);
    setSuggestionStatus('Salvando sua escolha…');
    const before = current;
    const optimistic: ParticipantFloorToday = {
      ...current,
      ...(decision === 'accepted' ? {
        floorItems: suggestion.items.map((item, position) => ({
          id: `lua-pending-${suggestion.id}-${position}`, text: item.text, pillar: item.pillar, position,
        })),
        completedItemIds: [],
        completed: false,
        flame: 'ready',
      } : {}),
      suggestion: null,
    };
    queryClient.setQueryData(queryKey, optimistic);
    respondSuggestion.mutate({ id: participantId, suggestionId: suggestion.id, data: { decision } }, {
      onSuccess: () => {
        setSuggestionStatus(decision === 'accepted' ? 'Pronto. Seu piso foi atualizado com cuidado.' : 'Tudo bem. Seu piso continua como está.');
        void queryClient.invalidateQueries({ queryKey });
        void queryClient.invalidateQueries({ queryKey: getGetWeeklyFloorSummaryQueryKey() });
      },
      onError: () => {
        queryClient.setQueryData(queryKey, before);
        setSuggestionStatus(null);
        setSuggestionError('Não conseguimos salvar sua escolha. A proposta continua aqui para você tentar de novo.');
        void queryClient.invalidateQueries({ queryKey });
      },
      onSettled: () => { respondingRef.current = false; },
    });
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
    <section className="panel floor-today relative overflow-hidden p-5 sm:p-6" data-testid="floor-today" aria-busy={isSaving}>
      <div className="pointer-events-none absolute -right-12 -top-16 h-48 w-48 rounded-full border border-[hsl(var(--amber)/.08)] sm:h-56 sm:w-56" aria-hidden="true" />
      <div className="relative">
        <div className="floor-today-head">
          <div className="flex items-center gap-3">
            {me && <Initials name={me.name} size={40} color="hsl(39 91% 64%)" />}
            <div>
              <div className="eyebrow text-amber">Piso de hoje</div>
              <p className="floor-today-date mt-1">{new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Sao_Paulo' }).format(new Date(`${data.date.slice(0, 10)}T12:00:00Z`))}</p>
          </div>
          </div>
          <div className="floor-flame-status" aria-hidden="true"><Flame className="h-5 w-5 text-amber" /></div>
        </div>

        <FlameStatus flame={data.flame} />
        <div className="floor-friend-card">
          <FloorFriendMessage
            participantId={participantId}
            date={data.date}
            returnMessage={data.flame === 'rekindled' ? floorReturnMessage(data.date) : undefined}
          />
        </div>

        {data.floorItems.length > 0 && <div className="floor-progress" aria-label={`${data.completedItemIds.length} de ${data.floorItems.length} passos concluídos`}>
          {data.floorItems.map((item) => <span key={`progress-${item.id}`} className={completedIds.has(item.id) ? 'is-done' : ''} />)}
        </div>}
        {data.floorItems.length > 0 && <p className="floor-progress-count">{data.completedItemIds.length} de {data.floorItems.length} passos</p>}

        <div data-testid={data.floorItems.length === 0 ? 'floor-today-empty' : undefined}>
          {data.canCheckIn && <SelfFloorEditor participantId={participantId} adjustmentOpen={data.adjustmentOpen} adjustmentEndsOn={data.adjustmentEndsOn} />}
        </div>

        {data.floorItems.length > 0 && <ul className="mt-6 grid gap-2.5" aria-label="Seus passos de hoje">
          {data.floorItems.map((item, index) => {
            const isDone = completedIds.has(item.id);
            return (
              <li key={item.id}>
                <button
                  type="button"
                  disabled={!data.canCheckIn}
                  aria-pressed={isDone}
                  data-testid={`floor-today-item-${item.id}`}
                  onClick={() => {
                    const current = draftRef.current ?? floorDraftFrom(queryClient.getQueryData<ParticipantFloorToday>(queryKey) ?? data);
                    const nextIds = current.completedItemIds.includes(item.id)
                      ? current.completedItemIds.filter((id) => id !== item.id)
                      : [...current.completedItemIds, item.id];
                    save({ completedItemIds: nextIds });
                  }}
                  className={`group flex min-h-[64px] w-full items-center gap-4 rounded-[18px] border border-border/85 bg-background/35 px-4 py-3 text-left transition-[border-color,background-color,transform] duration-200 hover:border-[hsl(var(--amber)/.38)] hover:bg-[hsl(var(--amber)/.035)] active:scale-[.995] disabled:cursor-default disabled:opacity-100 motion-reduce:transition-none motion-reduce:active:transform-none sm:px-5 ${isDone ? 'floor-item-done' : ''}`}
                >
                  <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full border transition-colors motion-reduce:transition-none ${isDone ? 'border-[hsl(var(--amber)/.6)] bg-[hsl(var(--amber)/.13)] text-amber' : 'border-border text-transparent group-hover:border-[hsl(var(--amber)/.45)]'}`}>
                    <Check className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <span className={`floor-item-text min-w-0 flex-1 text-[15px] leading-snug sm:text-base ${isDone ? 'text-muted-foreground' : 'text-foreground'}`}>{item.text}</span>
                  <span className="shrink-0 text-[11px] text-muted-foreground">{floorPillarLabels[item.pillar] ?? item.pillar.replace(/_/g, ' ')}</span>
                  <span className="sr-only">{index + 1} de {data.floorItems.length}</span>
                </button>
              </li>
            );
          })}
        </ul>}

        {isEvaluatingSuggestion && !data.suggestion && (
          <div className="mt-5 space-y-2" aria-label="Preparando uma sugestão da Lua" data-testid="floor-suggestion-loading">
            <div className="h-3 w-36 animate-pulse rounded bg-secondary motion-reduce:animate-none" />
            <div className="h-14 animate-pulse rounded-xl bg-secondary/60 motion-reduce:animate-none" />
          </div>
        )}
        {data.suggestion && (
          <section className="mt-5 rounded-xl border border-[hsl(var(--amber)/.28)] bg-[hsl(var(--amber)/.045)] p-4" aria-label="Sugestão da Lua para o seu piso" data-testid="floor-suggestion">
            <p className="text-xs font-semibold uppercase tracking-wide text-amber">Uma ideia da Lua</p>
            <p className="mt-1 text-sm leading-relaxed">{data.suggestion.message}</p>
            <ul className="mt-3 space-y-2">
              {data.suggestion.items.map((item, index) => <li key={`${item.pillar}-${index}`} className="flex items-start gap-2 text-sm">
                <span className="mt-0.5 text-amber" aria-hidden="true">•</span><span>{item.text}</span>
              </li>)}
            </ul>
            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              <button type="button" onClick={() => respondToSuggestion('accepted')} className="min-h-11 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground hover:opacity-90" data-testid="floor-suggestion-accept">Sim, quero assim</button>
              <button type="button" onClick={() => respondToSuggestion('declined')} className="min-h-11 rounded-xl border border-border px-4 text-sm font-semibold hover:bg-secondary" data-testid="floor-suggestion-decline">Manter como está</button>
            </div>
            {suggestionError && <p className="mt-3 text-xs text-destructive" role="alert">{suggestionError}</p>}
          </section>
        )}
        {suggestionStatus && !data.suggestion && <p className="mt-3 text-xs text-muted-foreground" role="status" aria-live="polite">{suggestionStatus}</p>}

        <div className="mt-6 border-t border-border/75 pt-5">
          <div className="flex flex-col gap-3">
            <div>
              <p className="text-sm font-medium">Como você está chegando hoje?</p>
              <p className="mt-1 text-xs text-muted-foreground">Escolha o que combina com agora.</p>
            </div>
            <div className="floor-checkin-options">
          {checkInActions.map((action) => (
                <button
                  key={action.value}
                  type="button"
                  disabled={!data.canCheckIn}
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
              {data.state === 'want_to_talk' ? 'Avisei a sua mentoria. Alguém vai te procurar.' : 'Obrigada por compartilhar. Você pode mudar sua resposta quando quiser.'}
            </p>
          )}
          {isSaving && <p className="mt-3 text-xs text-muted-foreground" role="status" aria-live="polite" data-testid="floor-today-saving">Salvando seu ritmo de hoje…</p>}
          {saveFailure && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2" role="alert" data-testid="floor-today-save-error">
              <p className="text-xs text-muted-foreground">Não conseguimos confirmar a atualização. Seu último toque continua aqui.</p>
              <button type="button" data-testid="floor-today-save-retry" onClick={retrySave}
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
