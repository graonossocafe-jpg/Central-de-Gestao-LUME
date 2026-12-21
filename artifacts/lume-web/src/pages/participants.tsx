import { useState } from 'react';
import { Link, useLocation } from 'wouter';
import { Plus, Search } from 'lucide-react';
import { useGetMe, useListParticipants, getListParticipantsQueryKey } from '@workspace/api-client-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorState, Initials, ListSkeleton, PageHeader, Pill, ProductBadge } from '@/components/lume-ui';
import { ParticipantCreateDialog, Sel } from '@/components/dialogs';
import { useMode, isStaff, PARTICIPANT_STATUS, PRODUCT_LABEL, fAgo } from '@/lib/lume';
import { NoAccess } from '@/pages/states';
import { CandleMark } from '@/components/follow-up/attention-candle';
import { MentoriaCombinados } from '@/components/mentoria-combinados';

export default function Participants() {
  const { base, demo } = useMode();
  const [, setLocation] = useLocation();
  const { data: me } = useGetMe();
  const [search, setSearch] = useState('');
  const [product, setProduct] = useState('all');
  const [status, setStatus] = useState('all');
  const [creating, setCreating] = useState(false);
  const params = { ...(search.trim() ? { search: search.trim() } : {}), ...(product !== 'all' ? { product } : {}), ...(status !== 'all' ? { status } : {}) };
  const staff = isStaff(me);
  const { data, isLoading, isError, refetch } = useListParticipants(params, { query: { enabled: staff, queryKey: getListParticipantsQueryKey(params) } });
  if (me && !staff) return <NoAccess />;
  const canCreate = me?.role === 'admin' || me?.role === 'operational';

  return (
    <div>
      <PageHeader eyebrow="Pessoas acompanhadas" title="Iluminados" lead="Cada nome aqui é uma promessa em andamento.">
        {canCreate && <Button data-testid="button-new-participant" onClick={() => setCreating(true)}><Plus className="mr-1.5 h-4 w-4" />Novo iluminado</Button>}
      </PageHeader>
      {!demo && (me?.role === 'admin' || me?.role === 'mentor') && <MentoriaCombinados />}
      <div className="rise mb-4 grid gap-2 sm:grid-cols-[1fr_180px_180px]">
        <div className="relative"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input data-testid="input-search-participants" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar por nome ou e-mail" className="bg-card pl-9" /></div>
        <Sel testId="select-filter-product" value={product} onChange={setProduct} options={{ all: 'Todos os produtos', ...PRODUCT_LABEL }} />
        <Sel testId="select-filter-status" value={status} onChange={setStatus} options={{ all: 'Todos os status', ...PARTICIPANT_STATUS }} />
      </div>
      {isLoading ? <ListSkeleton rows={6} /> : isError ? <ErrorState onRetry={() => refetch()} /> : !data?.length ? (
        <EmptyState title={Object.keys(params).length ? 'Nada com estes filtros' : 'Nenhum iluminado ainda'} action={canCreate && !Object.keys(params).length ? <Button onClick={() => setCreating(true)}>Registrar o primeiro</Button> : undefined}>
          {Object.keys(params).length ? 'Ajuste a busca ou os filtros.' : 'Quando alguém entrar na Central, aparece aqui como pendente.'}
        </EmptyState>
      ) : (
        <div className="panel overflow-hidden">
          <div className="hidden grid-cols-[2fr_1fr_1fr_1.2fr_1fr] gap-4 border-b border-border px-5 py-2.5 md:grid">
            {['Nome', 'Produto', 'Status', 'Benefícios', 'Último contato'].map((h) => <div key={h} className="eyebrow">{h}</div>)}
          </div>
          <ul>
            {data.map((p, i) => (
              <li key={p.id} className="rise" style={{ animationDelay: `${Math.min(i, 12) * 25}ms` }}>
                <Link href={`${base}/iluminados/${p.id}`} data-testid={`row-participant-${p.id}`} className="grid grid-cols-[1fr_auto] items-center gap-3 border-b border-border/60 px-4 py-3 transition-colors hover:bg-secondary/40 md:grid-cols-[2fr_1fr_1fr_1.2fr_1fr] md:gap-4 md:px-5">
                  <div className="flex min-w-0 items-center gap-3">
                    <Initials name={p.name} initials={p.initials} color={p.color} />
                    <div className="min-w-0"><div className="flex flex-wrap items-center gap-1.5 text-sm font-medium">{p.name}<CandleMark needsAttention={p.needsAttention} /></div><div className="truncate text-xs text-muted-foreground">{p.email}</div></div>
                  </div>
                  <div className="flex items-center gap-1.5"><ProductBadge id={p.confirmedProductId ?? p.productId} />{!p.confirmedProductId && <span className="hidden text-[10px] text-muted-foreground md:inline">informado</span>}</div>
                  <div className="hidden md:block"><Pill tone={p.status === 'active' ? 'ok' : p.status === 'pending' ? 'amber' : 'muted'}>{PARTICIPANT_STATUS[p.status]}</Pill></div>
                  <div className="hidden items-center gap-2 md:flex">
                    {p.sessionEnrollmentId && (p.sessionEnrollmentProductId === 'circulo' || p.sessionEnrollmentProductId === 'black') ? <>
                      <div className="h-1.5 w-20 overflow-hidden rounded-full bg-secondary"><div className="h-full bg-[hsl(var(--gold))]" style={{ width: `${p.sessionsTotal ? (p.sessionsDone / p.sessionsTotal) * 100 : 0}%` }} /></div>
                      <span className="font-mono text-xs tabular-nums text-muted-foreground">{p.sessionsDone}/{p.sessionsTotal}</span>
                    </> : p.welcomeMeetingStatus ? <span className="text-xs text-muted-foreground">{p.welcomeMeetingStatus === 'available' ? 'Boas-vindas disponível' : p.welcomeMeetingStatus === 'scheduled' ? 'Boas-vindas agendado' : 'Boas-vindas realizado'}</span> : <span className="text-xs text-muted-foreground">—</span>}
                  </div>
                  <div className="hidden text-xs text-muted-foreground md:block">{p.lastContact ? fAgo(p.lastContact) : 'sem registro'}</div>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
      <ParticipantCreateDialog open={creating} onOpenChange={setCreating} onCreated={(p) => setLocation(`${base}/iluminados/${p.id}`)} />
    </div>
  );
}
