import { useQueryClient } from '@tanstack/react-query';
import {
  getGetParticipantFloorMessagePreferenceQueryKey,
  useGetParticipantFloorMessagePreference,
  useUpdateParticipantFloorMessagePreference,
} from '@workspace/api-client-react';
import { useState } from 'react';

const choices = [
  { mode: 'daily' as const, label: 'Todos os dias' },
  { mode: 'weekdays' as const, label: 'Só em dias úteis' },
  { mode: 'pause_7_days' as const, label: 'Pausar por 7 dias' },
];

export function FloorMessagePreferences({ participantId }: { participantId: string }) {
  const client = useQueryClient();
  const queryKey = getGetParticipantFloorMessagePreferenceQueryKey(participantId);
  const { data, isLoading, isError, refetch } = useGetParticipantFloorMessagePreference(participantId, {
    query: { enabled: Boolean(participantId), queryKey },
  });
  const update = useUpdateParticipantFloorMessagePreference();
  const [saving, setSaving] = useState(false);

  const choose = (mode: typeof choices[number]['mode']) => {
    const previous = client.getQueryData(queryKey);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
    const pauseUntil = mode === 'pause_7_days'
      ? (() => { const date = new Date(`${today}T00:00:00.000Z`); date.setUTCDate(date.getUTCDate() + 7); return date.toISOString().slice(0, 10); })()
      : null;
    client.setQueryData(queryKey, {
      participantId,
      mode: mode === 'pause_7_days' ? 'paused' : mode,
      pausedUntil: pauseUntil,
    });
    setSaving(true);
    update.mutate({ id: participantId, data: { mode } }, {
      onSuccess: (result) => client.setQueryData(queryKey, result),
      onError: () => client.setQueryData(queryKey, previous),
      onSettled: () => setSaving(false),
    });
  };

  return (
    <section className="panel p-5" aria-label="Preferência das mensagens da Lua">
      <h2 className="font-display text-lg">Mensagens da Lua</h2>
      <p className="mt-1 text-sm text-muted-foreground">Você escolhe quando quer receber um recado por aqui.</p>
      {isLoading ? <div className="mt-4 h-10 animate-pulse rounded-lg bg-secondary/60 motion-reduce:animate-none" aria-label="Carregando preferência" />
        : isError || !data ? <button type="button" onClick={() => refetch()} className="mt-3 min-h-10 text-sm text-amber">Não foi possível carregar. Tentar de novo.</button>
        : <div className="mt-4 flex flex-wrap gap-2">
          {choices.map((choice) => {
            const selected = choice.mode === 'pause_7_days' ? data.mode === 'paused' : data.mode === choice.mode;
            return <button
              key={choice.mode}
              type="button"
              aria-pressed={selected}
              onClick={() => choose(choice.mode)}
              className={`min-h-11 rounded-xl border px-3 text-sm transition-colors motion-reduce:transition-none ${selected ? 'border-[hsl(var(--amber)/.55)] bg-[hsl(var(--amber)/.08)] text-amber' : 'border-border hover:bg-secondary/60'}`}
            >{choice.label}</button>;
          })}
        </div>}
      {saving && <p className="mt-2 text-xs text-muted-foreground" role="status" aria-live="polite">Salvando sua preferência…</p>}
      {data?.mode === 'paused' && data.pausedUntil && <p className="mt-2 text-xs text-muted-foreground">Pausa até {new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: 'numeric', month: 'long' }).format(new Date(`${data.pausedUntil}T12:00:00-03:00`))}.</p>}
      {update.isError && <p className="mt-2 text-xs text-destructive" role="alert">Não foi possível salvar. Escolha novamente para tentar.</p>}
    </section>
  );
}
