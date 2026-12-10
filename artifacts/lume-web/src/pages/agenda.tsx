import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarDays, CalendarOff, Loader2, MoreHorizontal, Plus, RefreshCw, Unlink } from 'lucide-react';
import { format, parseISO, isAfter, startOfDay } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import {
  useDisconnectGoogleCalendar, useGetGoogleCalendarStatus, useGetMe, useListMeetings,
  useStartGoogleCalendarOAuth, useSyncGoogleCalendar, useSyncMeetingToGoogleCalendar,
  getGetGoogleCalendarStatusQueryKey, getListMeetingsQueryKey, type Meeting, type MeetingUpdateStatus,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { EmptyState, ErrorState, ListSkeleton, PageHeader, Pill } from '@/components/lume-ui';
import { MeetingDialog, MeetingUpdateDialog, useMeetingStatus, type MeetingUpdateKind } from '@/components/dialogs';
import { useMode, isStaff, MEETING_STATUS, MEETING_TYPE } from '@/lib/lume';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';

const tone = (s: string) => (s === 'completed' ? 'ok' : s === 'cancelled' || s === 'absent' ? 'danger' : s === 'rescheduled' ? 'amber' : 'muted') as 'ok' | 'danger' | 'amber' | 'muted';

export function MeetingRow({ meeting: m, canManage, calendarConnected = false }: { meeting: Meeting; canManage: boolean; calendarConnected?: boolean }) {
  const { base } = useMode();
  const setStatus = useMeetingStatus();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const syncMeeting = useSyncMeetingToGoogleCalendar({
    mutation: {
      onSuccess: () => {
        void queryClient.invalidateQueries({ queryKey: getListMeetingsQueryKey() });
        void queryClient.invalidateQueries({ queryKey: getGetGoogleCalendarStatusQueryKey() });
        toast({ title: 'Encontro sincronizado', description: 'O convite foi enviado ao participante.' });
      },
      onError: () => toast({ title: 'Não foi possível sincronizar', description: 'Confira a conexão Google e o e-mail do participante.', variant: 'destructive' }),
    },
  });
  const [kind, setKind] = useState<MeetingUpdateKind | null>(null);
  const d = parseISO(m.startsAt);
  return (
    <div className="panel flex items-start gap-4 p-3.5" data-testid={`row-meeting-${m.id}`}>
      <div className="w-14 shrink-0 text-center">
        <div className="font-display text-2xl leading-none">{format(d, 'HH:mm')}</div>
        <div className="mt-1 font-mono text-[10px] text-muted-foreground">{m.duration} min</div>
      </div>
      <div className="min-w-0 flex-1 border-l border-border pl-4">
        <div className="flex flex-wrap items-center gap-1.5"><Pill tone={tone(m.status)}>{MEETING_STATUS[m.status] ?? m.status}</Pill><Pill>{MEETING_TYPE[m.type] ?? m.type}</Pill>{m.type === 'onboarding' && <span className="text-[10.5px] text-muted-foreground">não consome as 12</span>}{canManage && m.googleCalendarStatus === 'synced' && <Pill tone="ok">Google sincronizado</Pill>}{canManage && (m.googleCalendarStatus === 'error' || m.googleCalendarStatus === 'conflict') && <Pill tone="amber">Atenção Google</Pill>}</div>
        <div className="mt-1.5 text-sm font-medium">{m.title}</div>
        <div className="mt-0.5 text-xs text-muted-foreground"><Link href={`${base}/iluminados/${m.participantId}`} className="hover:text-amber">{m.participantName}</Link>{m.mentor && ` · com ${m.mentor}`}</div>
        {m.summary && <p className="mt-2 line-clamp-3 rounded-lg bg-secondary/50 p-2 text-xs text-foreground/80">{m.summary}</p>}
        {canManage && m.googleCalendarError && <p data-testid={`status-google-error-${m.id}`} className="mt-2 text-xs text-amber">{m.googleCalendarError}</p>}
      </div>
      {canManage && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild><button data-testid={`button-meeting-menu-${m.id}`} className="rounded-md p-1 text-muted-foreground hover:bg-secondary" aria-label="Ações"><MoreHorizontal className="h-4 w-4" /></button></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
             {(['completed', 'absent', 'cancelled', 'scheduled'] as MeetingUpdateStatus[]).filter((s) => s !== m.status && !((m.type === 'individual' || m.type === 'welcome_individual') && m.status === 'completed')).map((s) => (
              <DropdownMenuItem key={s} data-testid={`menu-status-${s}-${m.id}`} onClick={() => (s === 'completed' && (m.type === 'individual' || m.type === 'welcome_individual') ? setKind('complete') : setStatus(m, s))}>Marcar {MEETING_STATUS[s].toLowerCase()}</DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => setKind('reschedule')}>{m.status === 'completed' ? 'Editar nome, data e duração' : 'Remarcar'}</DropdownMenuItem>
            <DropdownMenuItem onClick={() => setKind('summary')}>{m.summary ? 'Editar resumo' : 'Escrever resumo'}</DropdownMenuItem>
            {calendarConnected && m.googleCalendarStatus !== 'synced' && m.status !== 'cancelled' && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem data-testid={`button-google-sync-meeting-${m.id}`} disabled={syncMeeting.isPending} onClick={() => syncMeeting.mutate({ id: m.id })}>
                  {m.googleCalendarStatus === 'error' ? 'Tentar sincronizar novamente' : 'Adicionar ao Google e enviar convite'}
                </DropdownMenuItem>
              </>
            )}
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
  const { data: googleStatus } = useGetGoogleCalendarStatus({ query: { enabled: staff, queryKey: getGetGoogleCalendarStatusQueryKey() } });
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const automaticSyncStarted = useRef(false);
  const syncInProgress = useRef(false);
  const startOAuth = useStartGoogleCalendarOAuth({
    mutation: {
      onSuccess: ({ authorizationUrl }) => window.location.assign(authorizationUrl),
      onError: () => toast({ title: 'Não foi possível iniciar a conexão', description: 'Confira a configuração Google e tente novamente.', variant: 'destructive' }),
    },
  });
  const syncGoogle = useSyncGoogleCalendar({
    mutation: {
      onSuccess: (result) => {
        void queryClient.invalidateQueries({ queryKey: getListMeetingsQueryKey() });
        void queryClient.invalidateQueries({ queryKey: getGetGoogleCalendarStatusQueryKey() });
        const changes = result.updatedFromGoogle + result.createdInGoogle + result.updatedInGoogle + result.cancellations + result.conflicts + result.errors;
        if (changes > 0) toast({ title: 'Agenda sincronizada', description: `${result.updatedFromGoogle} atualização(ões) recebida(s), ${result.createdInGoogle} encontro(s) criado(s), ${result.cancellations} cancelamento(s), ${result.conflicts} conflito(s) e ${result.errors} erro(s).` });
      },
      onError: () => toast({ title: 'Falha na sincronização', description: 'Reconecte sua conta Google ou tente novamente.', variant: 'destructive' }),
    },
  });
  const disconnectGoogle = useDisconnectGoogleCalendar({
    mutation: {
      onSuccess: () => {
        void queryClient.invalidateQueries({ queryKey: getGetGoogleCalendarStatusQueryKey() });
        void queryClient.invalidateQueries({ queryKey: getListMeetingsQueryKey() });
        toast({ title: 'Google Agenda desconectado', description: 'Os eventos existentes foram mantidos no Google.' });
      },
      onError: () => toast({ title: 'Não foi possível desconectar', description: 'O Google não confirmou a revogação. Tente novamente.', variant: 'destructive' }),
    },
  });
  const runSync = () => {
    if (syncInProgress.current) return;
    syncInProgress.current = true;
    syncGoogle.mutate(undefined, { onSettled: () => { syncInProgress.current = false; } });
  };
  const [filter, setFilter] = useState<'next' | 'past' | 'all'>('next');
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (!staff || !googleStatus?.connected) {
      automaticSyncStarted.current = false;
      return;
    }
    if (!automaticSyncStarted.current) {
      automaticSyncStarted.current = true;
      runSync();
    }
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') runSync();
    }, 5 * 60_000);
    return () => window.clearInterval(interval);
  }, [staff, googleStatus?.connected]);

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
      {staff && googleStatus && (
        <div className="rise mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card/60 px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            {googleStatus.connected ? <CalendarDays className="h-4 w-4 shrink-0 text-amber" /> : <CalendarOff className="h-4 w-4 shrink-0 text-amber" />}
            <div className="min-w-0">
              <p data-testid="status-google-calendar" className="text-xs font-medium text-foreground">
                Google Agenda · {googleStatus.connected ? `conectado como ${googleStatus.email}` : 'não conectado'}
              </p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                {googleStatus.connected
                  ? 'Encontros criados por você vão para sua agenda; alterações do Google são aplicadas automaticamente enquanto esta página estiver aberta. Apenas encontros LUME são conciliados.'
                  : googleStatus.configured
                    ? 'Conecte sua conta para sincronizar encontros e enviar convites aos participantes.'
                    : 'A conexão requer credenciais OAuth do Google antes de poder ser ativada.'}
                {googleStatus.lastSyncedAt && ` Última sincronização: ${format(parseISO(googleStatus.lastSyncedAt), 'd MMM, HH:mm', { locale: ptBR })}.`}
                {googleStatus.pendingMeetings > 0 && ` ${googleStatus.pendingMeetings} encontro(s) aguardando sincronização.`}
                {googleStatus.failedMeetings > 0 && ` ${googleStatus.failedMeetings} encontro(s) precisam de atenção.`}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {googleStatus.connected ? (
              <>
                <Button data-testid="button-google-sync" variant="outline" size="sm" disabled={syncGoogle.isPending} onClick={runSync}>
                  {syncGoogle.isPending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-1.5 h-4 w-4" />}
                  Sincronizar
                </Button>
                <Button data-testid="button-google-disconnect" variant="ghost" size="sm" disabled={disconnectGoogle.isPending} onClick={() => {
                  if (window.confirm('Desconectar o Google Agenda? Os eventos existentes permanecem no Google, mas deixam de sincronizar.')) disconnectGoogle.mutate(undefined);
                }}>
                  <Unlink className="mr-1.5 h-4 w-4" />Desconectar
                </Button>
              </>
            ) : (
              <Button data-testid="button-google-connect" size="sm" disabled={!googleStatus.configured || startOAuth.isPending} onClick={() => startOAuth.mutate(undefined)}>
                {startOAuth.isPending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <CalendarDays className="mr-1.5 h-4 w-4" />}
                Conectar Google Agenda
              </Button>
            )}
          </div>
        </div>
      )}
      {isLoading ? <ListSkeleton rows={5} /> : isError ? <ErrorState onRetry={() => refetch()} /> : groups.length === 0 ? (
        <EmptyState title={filter === 'past' ? 'Nenhum encontro anterior' : 'Nenhum encontro à frente'}>{staff ? 'Agende a partir daqui ou do registro do iluminado.' : 'Sua equipe marca os encontros com você.'}</EmptyState>
      ) : (
        <div className="space-y-6">
          {groups.map(([day, list]) => (
            <section key={day} className="rise">
              <div className="mb-2 flex items-baseline gap-3"><h2 className="font-display text-xl capitalize">{format(parseISO(day), "EEEE, d 'de' MMMM", { locale: ptBR })}</h2><span className="font-mono text-[11px] text-muted-foreground">{list.length}</span></div>
              <div className="space-y-2">{list.map((m) => <MeetingRow key={m.id} meeting={m} canManage={staff} calendarConnected={Boolean(googleStatus?.connected)} />)}</div>
            </section>
          ))}
        </div>
      )}
      <MeetingDialog open={creating} onOpenChange={setCreating} />
    </div>
  );
}
