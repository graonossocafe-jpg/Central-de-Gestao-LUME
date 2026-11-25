import { useMemo, useState } from 'react';
import { Link } from 'wouter';
import { CalendarOff, MoreHorizontal, Plus } from 'lucide-react';
import { format, parseISO, isAfter, startOfDay } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { useGetMe, useGetSettings, useListMeetings, getGetSettingsQueryKey, type Meeting, type MeetingUpdateStatus } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { EmptyState, ErrorState, ListSkeleton, PageHeader, Pill } from '@/components/lume-ui';
import { MeetingDialog, MeetingUpdateDialog, useMeetingStatus, type MeetingUpdateKind } from '@/components/dialogs';
import { useMode, isStaff, MEETING_STATUS, MEETING_TYPE } from '@/lib/lume';
import { cn } from '@/lib/utils';

const tone = (s: string) => (s === 'completed' ? 'ok' : s === 'cancelled' || s === 'absent' ? 'danger' : s === 'rescheduled' ? 'amber' : 'muted') as 'ok' | 'danger' | 'amber' | 'muted';

export function MeetingRow({ meeting: m, canManage }: { meeting: Meeting; canManage: boolean }) {
  const { base } = useMode();
  const setStatus = useMeetingStatus();
  const [kind, setKind] = useState<MeetingUpdateKind | null>(null);
  const d = parseISO(m.startsAt);
  return (
    <div className="panel flex items-start gap-4 p-3.5" data-testid={`row-meeting-${m.id}`}>
      <div className="w-14 shrink-0 text-center">
        <div className="font-display text-2xl leading-none">{format(d, 'HH:mm')}</div>
        <div className="mt-1 font-mono text-[10px] text-muted-foreground">{m.duration} min</div>
      </div>
      <div className="min-w-0 flex-1 border-l border-border pl-4">
        <div className="flex flex-wrap items-center gap-1.5"><Pill tone={tone(m.status)}>{MEETING_STATUS[m.status] ?? m.status}</Pill><Pill>{MEETING_TYPE[m.type] ?? m.type}</Pill>{m.type === 'onboarding' && <span className="text-[10.5px] text-muted-foreground">não consome as 12</span>}</div>
        <div className="mt-1.5 text-sm font-medium">{m.title}</div>
        <div className="mt-0.5 text-xs text-muted-foreground"><Link href={`${base}/iluminados/${m.participantId}`} className="hover:text-amber">{m.participantName}</Link>{m.mentor && ` · com ${m.mentor}`}</div>
        {m.summary && <p className="mt-2 line-clamp-3 rounded-lg bg-secondary/50 p-2 text-xs text-foreground/80">{m.summary}</p>}
      </div>
      {canManage && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild><button data-testid={`button-meeting-menu-${m.id}`} className="rounded-md p-1 text-muted-foreground hover:bg-secondary" aria-label="Ações"><MoreHorizontal className="h-4 w-4" /></button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {(['completed', 'absent', 'cancelled', 'scheduled'] as MeetingUpdateStatus[]).filter((s) => s !== m.status && !(m.type === 'individual' && m.status === 'completed')).map((s) => (
              <DropdownMenuItem key={s} data-testid={`menu-status-${s}-${m.id}`} onClick={() => (s === 'completed' && m.type === 'individual' ? setKind('complete') : setStatus(m, s))}>Marcar {MEETING_STATUS[s].toLowerCase()}</DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => setKind('reschedule')}>{m.status === 'completed' ? 'Editar nome, data e duração' : 'Remarcar'}</DropdownMenuItem>
            <DropdownMenuItem onClick={() => setKind('summary')}>{m.summary ? 'Editar resumo' : 'Escrever resumo'}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <MeetingUpdateDialog meeting={kind ? m : null} kind={kind} onClose={() => setKind(null)} />
    </div>
  );
}

export default function Agenda() {
  const { data: me } = useGetMe();
  const staff = isStaff(me);
  const { data, isLoading, isError, refetch } = useListMeetings();
  const { data: settings } = useGetSettings({ query: { enabled: staff, queryKey: getGetSettingsQueryKey() } });
  const [filter, setFilter] = useState<'next' | 'past' | 'all'>('next');
  const [creating, setCreating] = useState(false);

  const groups = useMemo(() => {
    const today = startOfDay(new Date());
    const list = (data ?? []).filter((m) => filter === 'all' ? true : filter === 'next' ? !isAfter(today, parseISO(m.startsAt)) : isAfter(today, parseISO(m.startsAt)))
      .sort((a, b) => (filter === 'past' ? b.startsAt.localeCompare(a.startsAt) : a.startsAt.localeCompare(b.startsAt)));
    const map = new Map<string, Meeting[]>();
    list.forEach((m) => { const k = m.startsAt.slice(0, 10); map.set(k, [...(map.get(k) ?? []), m]); });
    return [...map.entries()];
  }, [data, filter]);

  return (
    <div>
      <PageHeader eyebrow="Agenda central" title="Encontros" lead="Status, remarcações e resumos num só lugar. Cancelamento e ausência não são contados como sessão automaticamente.">
        <div className="flex rounded-full border border-border p-0.5">
          {([['next', 'Próximos'], ['past', 'Anteriores'], ['all', 'Todos']] as const).map(([k, l]) => (
            <button key={k} data-testid={`filter-${k}`} onClick={() => setFilter(k)} className={cn('rounded-full px-3 py-1 text-xs', filter === k ? 'bg-secondary text-foreground' : 'text-muted-foreground')}>{l}</button>
          ))}
        </div>
        {staff && <Button data-testid="button-new-meeting" onClick={() => setCreating(true)}><Plus className="mr-1.5 h-4 w-4" />Novo encontro</Button>}
      </PageHeader>
      {staff && settings && (
        <div className="rise mb-4 flex items-center gap-3 rounded-xl border border-border bg-card/60 px-4 py-2.5 text-xs text-muted-foreground">
          <CalendarOff className="h-4 w-4 text-amber" />
          Google Agenda: <span className="text-foreground">{settings.googleCalendarStatus === 'connected' ? 'conectado' : 'desconectado'}</span>. Os encontros vivem apenas na Central por enquanto; nenhum convite é enviado.
        </div>
      )}
      {isLoading ? <ListSkeleton rows={5} /> : isError ? <ErrorState onRetry={() => refetch()} /> : groups.length === 0 ? (
        <EmptyState title={filter === 'past' ? 'Nenhum encontro anterior' : 'Nenhum encontro à frente'}>{staff ? 'Agende a partir daqui ou do registro do iluminado.' : 'Sua equipe marca os encontros com você.'}</EmptyState>
      ) : (
        <div className="space-y-6">
          {groups.map(([day, list]) => (
            <section key={day} className="rise">
              <div className="mb-2 flex items-baseline gap-3"><h2 className="font-display text-xl capitalize">{format(parseISO(day), "EEEE, d 'de' MMMM", { locale: ptBR })}</h2><span className="font-mono text-[11px] text-muted-foreground">{list.length}</span></div>
              <div className="space-y-2">{list.map((m) => <MeetingRow key={m.id} meeting={m} canManage={staff} />)}</div>
            </section>
          ))}
        </div>
      )}
      <MeetingDialog open={creating} onOpenChange={setCreating} />
    </div>
  );
}
