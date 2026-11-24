import { useState } from 'react';
import { useGetGame, getGetGameQueryKey, type GetGamePeriod } from '@workspace/api-client-react';
import { EmptyState, ErrorState, Initials, ListSkeleton, PageHeader, Pill, ProductBadge, Section } from '@/components/lume-ui';
import { cn } from '@/lib/utils';

const PERIODS: Record<GetGamePeriod, string> = { monthly: 'Mensal', yearly: 'Anual', perpetual: 'Perpétuo' };

export default function Game() {
  const [period, setPeriod] = useState<GetGamePeriod>('monthly');
  const params = { period };
  const { data, isLoading, isError, refetch } = useGetGame(params, { query: { queryKey: getGetGameQueryKey(params) } });
  return (
    <div>
      <PageHeader eyebrow="Somente leitura nesta fase" title="Game LUME" lead="Regras e rankings como estão registrados. A pontuação histórica ainda depende de migração; nenhuma pontuação foi inventada.">
        <div className="flex rounded-full border border-border p-0.5">
          {(Object.keys(PERIODS) as GetGamePeriod[]).map((k) => (
            <button key={k} data-testid={`period-${k}`} onClick={() => setPeriod(k)} className={cn('rounded-full px-3 py-1 text-xs', period === k ? 'bg-secondary text-foreground' : 'text-muted-foreground')}>{PERIODS[k]}</button>
          ))}
        </div>
      </PageHeader>
      {isLoading ? <ListSkeleton rows={5} /> : isError || !data ? <ErrorState onRetry={() => refetch()} /> : (
        <>
          <div className="rise mb-4 rounded-xl border border-[hsl(var(--amber)/.3)] bg-[hsl(var(--amber)/.05)] px-4 py-3 text-sm">
            <span className="text-amber">Migração:</span> {data.migrationStatus} <span className="text-muted-foreground">· referência {data.reference}</span>
          </div>
          <div className="grid gap-4 lg:grid-cols-5">
            <Section title={`Ranking ${PERIODS[period].toLowerCase()}`} className="lg:col-span-2">
              {data.ranking.length === 0 ? <EmptyState title="Ranking ainda vazio">Os pontos aparecem quando a migração das pontuações for concluída e validada.</EmptyState> : (
                <ol className="space-y-1.5">{data.ranking.map((r) => (
                  <li key={r.participantId} className="flex items-center gap-3 rounded-lg px-2 py-2"><span className="font-display w-6 text-xl text-gold">{r.position}</span><Initials name={r.name} size={30} /><span className="flex-1 truncate text-sm">{r.name}</span><ProductBadge id={r.productId} /><span className="font-mono text-sm tabular-nums">{r.points}</span></li>
                ))}</ol>
              )}
            </Section>
            <Section title="Regras" className="lg:col-span-3">
              {data.rules.length === 0 ? <EmptyState title="Regras não publicadas" /> : (
                <ul className="divide-y divide-border">{data.rules.map((r) => (
                  <li key={r.id} className="flex gap-4 py-3"><div className="font-display w-14 shrink-0 text-2xl tabular-nums text-amber">+{r.points}</div>
                    <div className="min-w-0"><div className="flex flex-wrap items-center gap-2 text-sm font-medium">{r.title}<Pill>{r.status}</Pill></div><p className="mt-0.5 text-xs text-muted-foreground">{r.description}</p></div></li>
                ))}</ul>
              )}
            </Section>
          </div>
        </>
      )}
    </div>
  );
}
