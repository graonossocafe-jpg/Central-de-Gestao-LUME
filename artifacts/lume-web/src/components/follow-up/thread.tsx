import { useEffect, useMemo, useRef, useState } from 'react';
import { MessagesSquare } from 'lucide-react';
import { useListParticipantMessages, getListParticipantMessagesQueryKey, listParticipantMessages, type ParticipantMessage } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/lume-ui';
import { errMsg } from '@/lib/lume';
import type { Channel } from '@/lib/follow-up';
import { MessageBubble } from './message-bubble';
import { Composer } from './composer';

/** One conversation channel. Mount with key={participantId+channel} so paging resets. */
export function Thread({ participantId, channel, active, viewerId }: { participantId: string; channel: Channel; active: boolean; viewerId: string }) {
  const latest = useListParticipantMessages(participantId, channel, 'latest', {
    query: { queryKey: getListParticipantMessagesQueryKey(participantId, channel, 'latest'), refetchInterval: active ? 10_000 : false, enabled: !!participantId },
  });
  const [older, setOlder] = useState<ParticipantMessage[]>([]);
  const [observed, setObserved] = useState<ParticipantMessage[]>([]);
  const [sent, setSent] = useState<ParticipantMessage[]>([]);
  const [cursor, setCursor] = useState<string | null | undefined>(undefined);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderErr, setOlderErr] = useState<string | null>(null);
  const [quote, setQuote] = useState<ParticipantMessage | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  // The latest 30-message window moves on every poll. Keep messages already
  // shown so polling never removes the boundary between it and older pages.
  useEffect(() => {
    if (!latest.data) return;
    setObserved(previous => {
      const seen = new Map(previous.map(message => [message.id, message]));
      latest.data.messages.forEach(message => seen.set(message.id, message));
      return [...seen.values()];
    });
  }, [latest.data]);

  const nextCursor = cursor === undefined ? latest.data?.nextCursor ?? null : cursor;
  const messages = useMemo(() => {
    const map = new Map<string, ParticipantMessage>();
    [...older, ...observed, ...(latest.data?.messages ?? []), ...sent].forEach((m) => map.set(m.id, m));
    return [...map.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }, [older, observed, latest.data, sent]);
  const lastId = messages[messages.length - 1]?.id;
  useEffect(() => { if (active && older.length === 0) endRef.current?.scrollIntoView({ block: 'nearest' }); }, [lastId, active, older.length]);

  const loadOlder = async () => {
    if (!nextCursor) return;
    setLoadingOlder(true); setOlderErr(null);
    try {
      const r = await listParticipantMessages(participantId, channel, nextCursor);
      setOlder((s) => [...r.messages, ...s]);
      setCursor(r.nextCursor);
    } catch (e) { setOlderErr(errMsg(e)); } finally { setLoadingOlder(false); }
  };

  return (
    <div className="panel flex min-h-[420px] flex-col overflow-hidden">
      <div className="max-h-[60dvh] flex-1 overflow-y-auto px-3 py-4 md:px-5" aria-live="polite" aria-relevant="additions">
        {latest.isLoading ? (
          <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className={`h-16 w-2/3 rounded-2xl bg-secondary/70 ${i % 2 ? 'ml-auto' : ''}`} />)}</div>
        ) : latest.isError ? <ErrorState onRetry={() => latest.refetch()} message="Não foi possível carregar a conversa." /> : (
          <>
            {nextCursor && (
              <div className="mb-3 text-center">
                <Button size="sm" variant="ghost" onClick={loadOlder} disabled={loadingOlder} data-testid={`button-older-${channel}`}>{loadingOlder ? 'Carregando…' : 'Mensagens anteriores'}</Button>
                {olderErr && <p role="alert" className="text-xs text-destructive">{olderErr}</p>}
              </div>
            )}
            {messages.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-center">
                <MessagesSquare className="h-8 w-8 text-amber/70" />
                <p className="font-display mt-3 text-lg">Nada dito ainda</p>
                <p className="mt-1 max-w-xs text-xs text-muted-foreground">{channel === 'mentors' ? 'Combine aqui o que fica só entre a mentoria.' : 'A primeira palavra costuma ser a mais difícil. Comece simples.'}</p>
              </div>
            ) : (
              <ul className="space-y-3">{messages.map((m) => <MessageBubble key={m.id} m={m} mine={m.authorId === viewerId} onQuote={setQuote} />)}</ul>
            )}
            <div ref={endRef} />
          </>
        )}
      </div>
      <Composer participantId={participantId} channel={channel} quote={quote} onClearQuote={() => setQuote(null)}
        onSent={(m) => { setSent((s) => [...s, m]); void latest.refetch(); }} />
    </div>
  );
}
