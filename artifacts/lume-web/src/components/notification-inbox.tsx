import { Bell } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'wouter';
import { useGetMe, useListLumeNotifications, getListLumeNotificationsQueryKey, useReadLumeNotification, useClaimLumeCareIncident, type LumeNotification } from '@workspace/api-client-react';
import { useQueryClient } from '@tanstack/react-query';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Skeleton } from '@/components/ui/skeleton';
import { useMode, fDate } from '@/lib/lume';
import { cn } from '@/lib/utils';

function Row({ n, onRead, onOpen, onClaim, claimError }: { n: LumeNotification; onRead: (n: LumeNotification) => void; onOpen: () => void; onClaim: (n: LumeNotification) => void; claimError: boolean }) {
  const { base } = useMode();
  const inner = (
    <>
      <span className={cn('mt-1.5 h-2 w-2 shrink-0 rounded-full', n.readAt ? 'bg-transparent' : 'bg-[hsl(var(--ember))]')} aria-hidden />
      <span className="min-w-0"><span className={cn('block text-sm', !n.readAt && 'font-semibold')}>{n.title}</span>
        <span className="block font-mono text-[10px] text-muted-foreground">{fDate(n.createdAt, "dd/MM/yyyy '·' HH:mm")}{n.readAt ? ' · lida' : ' · nova'}</span></span>
    </>
  );
  const cls = 'flex w-full gap-2.5 rounded-lg px-2.5 py-2 text-left hover:bg-secondary/60';
  return (
    <li data-testid={`notification-${n.id}`} className={n.kind === 'care_urgent' ? 'mb-2 rounded-xl border border-[hsl(var(--ember)/.45)] bg-[hsl(var(--ember)/.06)] p-2' : ''}>
      {n.kind === 'care_urgent'
        ? <div>
          {n.participantId
            ? <Link href={`${base}/iluminados/${n.participantId}`} className={cls} onClick={() => onRead(n)}>{inner}</Link>
            : <button type="button" className={cls} onClick={() => onRead(n)}>{inner}</button>}
          {n.careStatus === 'open' ? <button
            type="button"
            onClick={() => onClaim(n)}
            className="ml-7 mt-1 min-h-10 rounded-lg bg-[hsl(var(--ember))] px-3 text-xs font-semibold text-primary-foreground hover:opacity-90"
            data-testid={`button-claim-care-${n.id}`}
          >{claimError ? 'Tente novamente' : 'Vi e vou falar com a pessoa'}</button>
            : <p className="ml-7 mt-1 text-[11px] text-muted-foreground">{n.claimedByName} assumiu{n.claimedAt ? ` · ${fDate(n.claimedAt, "dd/MM 'às' HH:mm")}` : ''}.</p>}
        </div>
        : n.kind === 'mentoria'
          ? <Link href={`${base}/iluminados`} className={cls} onClick={onOpen}>{inner}</Link>
        : n.kind === 'economia'
          ? <Link href={`${base}/beta`} className={cls} onClick={onOpen}>{inner}</Link>
        : n.participantId
          ? <Link href={`${base}/iluminados/${n.participantId}`} className={cls} onClick={() => onRead(n)}>{inner}</Link>
          : <button type="button" className={cls} onClick={() => onRead(n)}>{inner}</button>}
    </li>
  );
}

export function NotificationInbox({ compact }: { compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const { data: me } = useGetMe();
  const qc = useQueryClient();
  const allowed = me?.role === 'admin' || me?.role === 'mentor' || me?.role === 'operational' || me?.role === 'participant';
  const { data, isLoading, isError, refetch } = useListLumeNotifications({ query: { enabled: allowed, refetchInterval: 60_000, queryKey: getListLumeNotificationsQueryKey() } });
  const read = useReadLumeNotification();
  const claim = useClaimLumeCareIncident();
  if (!allowed) return null;
  const unread = (data ?? []).filter((n) => !n.readAt).length;
  const onRead = (n: LumeNotification) => { if (!n.readAt) read.mutate({ id: n.id }, { onSuccess: () => qc.invalidateQueries({ queryKey: getListLumeNotificationsQueryKey() }) }); };
  const onClaim = (n: LumeNotification) => claim.mutate({ id: n.id }, {
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: getListLumeNotificationsQueryKey() });
      onRead(n);
    },
  });
  return (
    <Popover open={open} onOpenChange={(next) => {
      setOpen(next);
      if (next) void refetch();
    }}>
      <PopoverTrigger asChild>
        <button type="button" data-testid="button-notifications" aria-label={`Alertas${unread ? `, ${unread} não lidos` : ''}`}
          className={cn('relative flex items-center gap-3 rounded-xl px-3 py-2 text-sm text-muted-foreground hover:bg-sidebar-accent hover:text-foreground', compact && 'justify-center px-2')}>
          <Bell className="h-4 w-4 shrink-0" />{!compact && 'Alertas'}
          {unread > 0 && <span className="absolute left-5 top-1 min-w-[16px] rounded-full bg-[hsl(var(--ember))] px-1 text-center font-mono text-[9.5px] leading-4 text-primary-foreground">{unread > 99 ? '99+' : unread}</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" side="top" className="w-[min(92vw,360px)] border-border bg-popover p-2">
        <div className="px-2 pb-2 pt-1"><div className="font-display text-lg">Alertas</div>
          <p className="text-[11px] text-muted-foreground">Ativos dentro da Central. WhatsApp: configuração pendente, nada é enviado por lá.</p></div>
        <div className="max-h-[50dvh] overflow-y-auto">
          {isLoading ? <div className="space-y-2 p-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-10 bg-secondary/70" />)}</div>
            : isError ? <button type="button" onClick={() => refetch()} className="w-full p-4 text-center text-xs text-destructive">Falha ao carregar. Tentar de novo.</button>
            : !data?.length ? <p className="p-6 text-center text-xs text-muted-foreground">Tudo quieto por aqui.</p>
            : <ul>{data.map((n) => <Row key={n.id} n={n} onRead={onRead} onOpen={() => setOpen(false)} onClaim={onClaim} claimError={claim.isError && claim.variables?.id === n.id} />)}</ul>}
        </div>
      </PopoverContent>
    </Popover>
  );
}
