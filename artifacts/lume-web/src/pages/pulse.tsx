import { Link } from 'wouter';
import { ArrowUpRight } from 'lucide-react';
import { useGetDashboard, useGetMe, useListParticipants, useListTasks, getListParticipantsQueryKey, getListTasksQueryKey } from '@workspace/api-client-react';
import { ErrorState, Initials, ListSkeleton, PageHeader, ProductBadge, Section, Stat } from '@/components/lume-ui';
import { NoAccess } from '@/pages/states';
import { useMode, isStaff, isOverdue, PARTICIPANT_STATUS, TASK_STATUS, TASK_ORDER, fAgo } from '@/lib/lume';
import { taskAgendaValue } from '@/lib/task-agenda';

export default function Pulse() {
  const { base } = useMode();
  const { data: me } = useGetMe();
  const staff = isStaff(me);
  const dash = useGetDashboard();
  const people = useListParticipants(undefined, { query: { enabled: staff, queryKey: getListParticipantsQueryKey() } });
  const tasks = useListTasks(undefined, { query: { enabled: staff, queryKey: getListTasksQueryKey() } });
  if (me && !staff) return <NoAccess />;
  if (dash.isLoading || people.isLoading || tasks.isLoading) return <ListSkeleton rows={6} />;
  if (dash.isError || !dash.data) return <ErrorState onRetry={() => dash.refetch()} />;
  const d = dash.data;
  const ps = people.data ?? [];
  const ts = tasks.data ?? [];
  const byStatus = Object.keys(PARTICIPANT_STATUS).map((s) => [s, ps.filter((p) => p.status === s).length] as const);
  const unconfirmed = ps.filter((p) => !p.confirmedProductId);
  const overdue = ts.filter((t) => isOverdue(taskAgendaValue(t).date || null, t.status, t.completed));

  return (
    <div>
      <PageHeader eyebrow="Pulso operacional" title="Pulse" lead="Contagens reais do que está registrado. Sem nota de ascensão nem índice inventado: só o que a operação consegue comprovar." />
      <div className="rise grid grid-cols-2 gap-3 lg:grid-cols-4">
        {byStatus.map(([s, n]) => <Stat key={s} label={PARTICIPANT_STATUS[s]} value={n} tone={s === 'pending' ? 'ember' : undefined} />)}
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Section title="Tarefas por coluna">
          <div className="space-y-2.5">
            {TASK_ORDER.map((s) => { const n = ts.filter((t) => t.status === s).length; return (
              <div key={s} className="flex items-center gap-3 text-sm"><span className="w-32 text-muted-foreground">{TASK_STATUS[s]}</span>
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-secondary"><div className="h-full bg-[hsl(var(--amber))]" style={{ width: `${ts.length ? (n / ts.length) * 100 : 0}%` }} /></div>
                <span className="w-8 text-right font-mono text-xs tabular-nums">{n}</span></div>); })}
          </div>
          <div className="mt-4 text-xs text-muted-foreground">{overdue.length} com Agenda vencida · {d.openTasks} abertas</div>
        </Section>
        <Section title="Encontros">
          <div className="grid grid-cols-2 gap-3"><Stat label="Nesta semana" value={d.meetingsThisWeek} /><Stat label="Realizados" value={d.completedMeetings} tone="gold" /></div>
          <Link href={`${base}/agenda`} className="mt-3 inline-flex items-center gap-1 text-xs text-amber">Abrir agenda <ArrowUpRight className="h-3.5 w-3.5" /></Link>
        </Section>
        <Section title={`Produto sem confirmação · ${unconfirmed.length}`}>
          {unconfirmed.length === 0 ? <p className="text-sm text-muted-foreground">Todos os produtos informados foram confirmados.</p> : (
            <ul className="space-y-1">{unconfirmed.slice(0, 8).map((p) => (
              <li key={p.id}><Link href={`${base}/iluminados/${p.id}`} className="flex items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-secondary/50"><Initials name={p.name} initials={p.initials} color={p.color} size={28} /><span className="flex-1 truncate text-sm">{p.name}</span><ProductBadge id={p.productId} /></Link></li>
            ))}</ul>
          )}
        </Section>
        <Section title={`Sem contato recente · ${d.needsContact}`}>
          {d.attention.length === 0 ? <p className="text-sm text-muted-foreground">Ninguém pendente de contato.</p> : (
            <ul className="space-y-1">{d.attention.map((p) => (
              <li key={p.id}><Link href={`${base}/iluminados/${p.id}`} className="flex items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-secondary/50"><Initials name={p.name} initials={p.initials} color={p.color} size={28} /><span className="flex-1 truncate text-sm">{p.name}</span><span className="text-xs text-muted-foreground">{p.lastContact ? fAgo(p.lastContact) : 'nunca'}</span></Link></li>
            ))}</ul>
          )}
        </Section>
      </div>
    </div>
  );
}
