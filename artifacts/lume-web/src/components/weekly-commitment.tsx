import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  getGetParticipantFloorTodayQueryKey,
  getGetWeeklyFloorSummaryQueryKey,
  useGetParticipantFloorToday,
  useSetParticipantWeeklyFloorCommitment,
  type ParticipantFloorToday,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';

export function WeeklyCommitment({ participantId }: { participantId: string }) {
  const client = useQueryClient();
  const queryKey = getGetParticipantFloorTodayQueryKey(participantId);
  const { data, isLoading, isError, refetch } = useGetParticipantFloorToday(participantId, {
    query: { enabled: Boolean(participantId), queryKey },
  });
  const save = useSetParticipantWeeklyFloorCommitment();
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const savingRef = useRef(false);
  const value = draft ?? data?.weeklyCommitment?.text ?? '';

  if (isLoading) return <section className="panel space-y-3 p-5" aria-label="Carregando o compromisso da semana">
    <Skeleton className="h-3 w-44 bg-secondary/70" />
    <Skeleton className="h-12 w-full bg-secondary/50" />
  </section>;
  if (isError || !data) return <section className="panel p-5" role="alert">
    <p className="font-medium">Seu compromisso continua aqui.</p>
    <button type="button" className="mt-2 min-h-10 text-sm text-amber" onClick={() => void refetch()}>Tentar carregar de novo</button>
  </section>;

  const submit = async () => {
    const text = value.trim();
    if (!data.canCheckIn || text.length < 2 || savingRef.current) return;
    savingRef.current = true;
    setError(null);
    try {
      const saved = await save.mutateAsync({
        id: participantId,
        data: { version: data.weeklyCommitment?.version ?? 0, text },
      });
      client.setQueryData<ParticipantFloorToday>(queryKey, (current) => current ? { ...current, weeklyCommitment: saved } : current);
      setDraft(null);
      void client.invalidateQueries({ queryKey: getGetWeeklyFloorSummaryQueryKey() });
    } catch {
      setError('Não conseguimos salvar agora. Seu texto ficou aqui; tente novamente.');
    } finally {
      savingRef.current = false;
    }
  };

  return (
    <section className="panel p-5 sm:p-6" aria-labelledby="weekly-commitment-heading" data-testid="weekly-commitment">
      <p className="eyebrow text-amber">Encontro de segunda</p>
      <h2 id="weekly-commitment-heading" className="font-display mt-1 text-xl">Seu compromisso desta semana</h2>
      {data.weeklyCommitment ? (
        <div className="mt-3 rounded-xl border border-border bg-background/30 p-3">
          <p className="text-sm leading-relaxed">{data.weeklyCommitment.text}</p>
          <p className="mt-1 text-xs text-muted-foreground">Combinado com {data.weeklyCommitment.authorName}</p>
        </div>
      ) : <p className="mt-2 text-sm text-muted-foreground">Na segunda a gente combina o seu.</p>}
      {data.canCheckIn && <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <Input value={value} maxLength={160} placeholder="Um passo que faz sentido para você" aria-label="Seu compromisso desta semana"
          onChange={(event) => setDraft(event.target.value)} data-testid="weekly-commitment-input" />
        <Button type="button" variant="secondary" className="min-h-11 shrink-0" onClick={() => void submit()}
          disabled={value.trim().length < 2} data-testid="weekly-commitment-save">
          {save.isPending ? 'Salvando…' : data.weeklyCommitment ? 'Atualizar compromisso' : 'Salvar compromisso'}
        </Button>
      </div>}
      {error && <p className="mt-2 text-xs text-destructive" role="alert">{error}</p>}
    </section>
  );
}
