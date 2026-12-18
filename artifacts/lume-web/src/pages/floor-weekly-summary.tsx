import { useRef, useState } from 'react';
import { Link } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import {
  getGetWeeklyFloorSummaryQueryKey,
  useGetMe,
  useGetWeeklyFloorSummary,
  useSetParticipantWeeklyFloorCommitment,
  type FloorWeeklyCommitment,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState, PageHeader, Section } from '@/components/lume-ui';
import { useMode } from '@/lib/lume';

function CommitmentEditor({ participantId, commitment }: { participantId: string; commitment: FloorWeeklyCommitment | null }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(commitment?.text ?? '');
  const [error, setError] = useState<string | null>(null);
  const savingRef = useRef(false);
  const client = useSetParticipantWeeklyFloorCommitment();
  const queryClient = useQueryClient();

  const save = () => {
    const value = text.trim();
    if (value.length < 2 || savingRef.current) return;
    savingRef.current = true;
    setError(null);
    client.mutate({ id: participantId, data: { version: commitment?.version ?? 0, text: value } }, {
      onSuccess: () => {
        setEditing(false);
        void queryClient.invalidateQueries({ queryKey: getGetWeeklyFloorSummaryQueryKey() });
      },
      onError: () => setError('Não foi possível salvar agora. Confira a conexão e tente novamente.'),
      onSettled: () => { savingRef.current = false; },
    });
  };

  if (!editing) return (
    <div className="mt-3 rounded-xl border border-border bg-background/30 p-3">
      {commitment ? <>
        <p className="text-sm leading-relaxed">{commitment.text}</p>
        <p className="mt-1 text-xs text-muted-foreground">Registrado por {commitment.authorName}</p>
      </> : <p className="text-sm text-muted-foreground">Na segunda a gente combina o seu.</p>}
      <button type="button" className="mt-2 min-h-10 text-xs font-semibold text-amber hover:underline" onClick={() => setEditing(true)}>
        {commitment ? 'Editar compromisso' : 'Registrar compromisso'}
      </button>
    </div>
  );
  return <div className="mt-3 space-y-2">
    <Input aria-label="Compromisso desta semana" value={text} maxLength={160} placeholder="Um passo possível para esta semana" onChange={(event) => setText(event.target.value)} />
    <div className="flex flex-wrap gap-2">
      <Button type="button" className="min-h-10" variant="secondary" disabled={text.trim().length < 2} onClick={save}>
        {client.isPending ? 'Salvando…' : 'Salvar compromisso'}
      </Button>
      <Button type="button" variant="ghost" className="min-h-10" onClick={() => { setEditing(false); setText(commitment?.text ?? ''); setError(null); }}>Cancelar</Button>
    </div>
    {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
  </div>;
}

const actionLabel = (action: string) => action === 'mais_leve' ? 'Mais leve' : 'Próximo passo';
const responseLabel = (status: string) => ({
  pending: 'Aguardando a escolha da pessoa',
  accepted: 'Aceita',
  declined: 'Preferiu manter como estava',
  stale: 'Deixou de ser atual após uma mudança no piso',
}[status] ?? 'Sem resposta');

function formatSaoPauloDate(value: string) {
  const [year, month, day] = value.slice(0, 10).split('-').map(Number);
  return new Intl.DateTimeFormat('pt-BR', {
    day: 'numeric',
    month: 'short',
    timeZone: 'America/Sao_Paulo',
  }).format(new Date(Date.UTC(year, month - 1, day, 12)));
}

export default function FloorWeeklySummaryPage() {
  const { base } = useMode();
  const me = useGetMe();
  const query = useGetWeeklyFloorSummary({ query: { enabled: ['admin', 'operational', 'mentor'].includes(me.data?.role ?? '') } });
  if (!['admin', 'operational', 'mentor'].includes(me.data?.role ?? '')) {
    return <div className="space-y-5"><PageHeader eyebrow="Jornada de Ascensão" title="Piso da semana" /><EmptyState title="Esta visão é para a equipe autorizada">A mentoria vê somente as pessoas atualmente atribuídas.</EmptyState></div>;
  }
  if (query.isLoading) return <div className="space-y-4"><Skeleton className="h-14 w-2/3 bg-secondary/70" /><Skeleton className="h-48 bg-secondary/60" /><Skeleton className="h-48 bg-secondary/60" /></div>;
  if (query.isError || !query.data) return <ErrorState onRetry={() => void query.refetch()} />;
  const { participants } = query.data;
  return <div className="space-y-5">
    <PageHeader eyebrow="Jornada de Ascensão · calculado agora" title="Piso da semana"
      lead={`Últimos 7 dias a partir de ${formatSaoPauloDate(query.data.lastSevenStart)} · semana de ${formatSaoPauloDate(query.data.weekStart)}.`}>
      <Link href={`${base}/iluminados`} className="inline-flex min-h-11 items-center rounded-xl border border-border px-4 text-sm font-semibold hover:bg-secondary">Abrir Iluminados</Link>
    </PageHeader>
    <Section title="Acompanhamento">
      <p className="mb-4 text-sm text-muted-foreground">Números e combinados para preparar o encontro, sem rótulos.</p>
      {participants.length === 0 ? <EmptyState title="Nenhuma Jornada vigente nesta visão">Os dados aparecem quando há uma matrícula ativa e acesso autorizado.</EmptyState> : (
        <div className="grid gap-3 xl:grid-cols-2">
          {participants.map((person) => (
            <article key={person.participantId} className="panel p-4 sm:p-5" data-testid={`floor-weekly-person-${person.participantId}`}>
              <h2 className="font-display text-xl">{person.name}</h2>
              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Metric label="Piso cumprido" value={`${person.daysCompleted}/7 dias`} />
                <Metric label="Retornos nesta semana" value={person.returnsThisWeek} />
                <Metric label="Foi difícil" value={person.difficultCount} />
                <Metric label="Quero conversar" value={person.wantToTalkCount} />
              </div>
              <div className="mt-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Seu compromisso desta semana</p>
                <CommitmentEditor key={`${person.participantId}-${person.commitment?.version ?? 0}`} participantId={person.participantId} commitment={person.commitment} />
              </div>
              <div className="mt-4 border-t border-border pt-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Última sugestão de ajuste do piso</p>
                {person.lastSuggestion ? <>
                  <p className="mt-2 text-sm">{actionLabel(person.lastSuggestion.action)} · {responseLabel(person.lastSuggestion.status)}</p>
                  <p className="mt-1 text-sm text-muted-foreground">{person.lastSuggestion.message}</p>
                  <ul className="mt-2 list-inside list-disc text-sm">{person.lastSuggestion.items.map((item, index) => <li key={`${item.pillar}-${index}`}>{item.text}</li>)}</ul>
                </> : <p className="mt-2 text-sm text-muted-foreground">Nenhuma sugestão recente.</p>}
              </div>
            </article>
          ))}
        </div>
      )}
    </Section>
  </div>;
}

function Metric({ label, value }: { label: string; value: string | number }) {
  return <div className="rounded-xl border border-border/75 bg-background/25 p-3">
    <p className="text-[11px] leading-snug text-muted-foreground">{label}</p>
    <p className="mt-1 font-semibold">{value}</p>
  </div>;
}
