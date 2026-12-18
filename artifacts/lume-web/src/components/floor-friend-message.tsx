import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  getGetParticipantFloorDailyMessageQueryKey,
  getGetParticipantFloorTodayQueryKey,
  getListLumeNotificationsQueryKey,
  useGetLuaStatus,
  useGetParticipantFloorDailyMessage,
  usePrepareParticipantFloorDailyMessage,
  useRespondToParticipantFloorDailyMessage,
  type FloorDailyMessage,
} from '@workspace/api-client-react';
import { floorDailyMessage } from '@workspace/api-client-react';

type Props = {
  participantId: string;
  date: string;
  returnMessage?: string;
};

const replyText = {
  done: 'Que bom saber. Obrigada por me contar.',
  not_yet: 'Tudo bem. Ainda tem semana pela frente.',
  want_to_talk: 'Avisei a sua mentoria. Alguém vai te procurar.',
} as const;

export function FloorFriendMessage({ participantId, date, returnMessage }: Props) {
  const queryClient = useQueryClient();
  const queryKey = getGetParticipantFloorDailyMessageQueryKey(participantId);
  const [displayMessage, setDisplayMessage] = useState(() => floorDailyMessage(date));
  const [reply, setReply] = useState<keyof typeof replyText | null>(null);
  const [replyError, setReplyError] = useState(false);
  const [failedResponse, setFailedResponse] = useState<keyof typeof replyText | null>(null);
  const [fading, setFading] = useState(false);
  const preparedDate = useRef<string | null>(null);
  const { data } = useGetParticipantFloorDailyMessage(participantId, {
    query: { enabled: Boolean(participantId), queryKey, staleTime: 24 * 60 * 60 * 1000 },
  });
  const luaStatus = useGetLuaStatus({ query: { retry: false } });
  const prepare = usePrepareParticipantFloorDailyMessage();
  const respond = useRespondToParticipantFloorDailyMessage();

  useEffect(() => {
    if (!data) return;
    if (data.shouldPrepare && preparedDate.current !== data.date) {
      preparedDate.current = data.date;
      prepare.mutate({ id: participantId }, {
        onSuccess: (result) => queryClient.setQueryData(queryKey, result),
      });
    }
    setReply(data.response);
    if (data.message) {
      setFading(true);
      const timer = window.setTimeout(() => {
        setDisplayMessage(returnMessage ?? data.message ?? floorDailyMessage(date));
        requestAnimationFrame(() => setFading(false));
      }, 100);
      return () => window.clearTimeout(timer);
    }
    setDisplayMessage(returnMessage ?? floorDailyMessage(date));
    return undefined;
  }, [data, date, participantId, prepare, queryKey, queryClient, returnMessage]);

  const submitReply = (response: keyof typeof replyText, retry = false) => {
    if (!data?.id || data.id === 'pending' || data.id === 'paused' || (data.response && !retry)) return;
    const previous = queryClient.getQueryData<FloorDailyMessage>(queryKey);
    setReply(response);
    setReplyError(false);
    setFailedResponse(null);
    queryClient.setQueryData<FloorDailyMessage>(queryKey, (current) => current ? { ...current, response } : current);
    if (response === 'want_to_talk') {
      const todayKey = getGetParticipantFloorTodayQueryKey(participantId);
      queryClient.setQueryData(todayKey, (current: any) => current ? { ...current, state: 'want_to_talk', version: current.version + 1 } : current);
    }
    respond.mutate({ id: participantId, messageId: data.id, data: { response } }, {
      onSuccess: (result) => {
        queryClient.setQueryData(queryKey, result.message);
        if (response === 'want_to_talk') {
          void queryClient.invalidateQueries({ queryKey: getGetParticipantFloorTodayQueryKey(participantId) });
          void queryClient.invalidateQueries({ queryKey: getListLumeNotificationsQueryKey() });
        }
      },
      onError: () => {
        queryClient.setQueryData(queryKey, previous);
        setReply(previous?.response ?? null);
        setFailedResponse(response);
        setReplyError(true);
      },
    });
  };

  const currentMessage = returnMessage ?? displayMessage;
  const showControls = data?.message !== null && Boolean(data?.id && data.id !== 'pending' && data.id !== 'paused');
  return (
    <div className="mt-3 max-w-xl" aria-live="polite" data-testid="floor-friend-message">
      <p className={`text-sm leading-relaxed text-muted-foreground transition-opacity duration-200 motion-reduce:transition-none ${fading ? 'opacity-50' : 'opacity-100'}`} data-testid={returnMessage ? 'floor-return-celebration' : 'floor-daily-message'}>
        {currentMessage}
      </p>
      {showControls && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {reply
            ? <p className="text-xs text-muted-foreground" role="status">{replyError ? 'Não consegui enviar agora. Tente de novo.' : replyText[reply]}</p>
            : <>
              <button type="button" onClick={() => submitReply('done')} className="min-h-10 rounded-full border border-border px-3 text-xs font-medium transition-colors hover:border-[hsl(var(--amber)/.45)] hover:bg-secondary/50">Deu certo</button>
              <button type="button" onClick={() => submitReply('not_yet')} className="min-h-10 rounded-full border border-border px-3 text-xs font-medium transition-colors hover:border-[hsl(var(--amber)/.45)] hover:bg-secondary/50">Ainda não</button>
              <button type="button" onClick={() => submitReply('want_to_talk')} className="min-h-10 rounded-full border border-border px-3 text-xs font-medium transition-colors hover:border-[hsl(var(--amber)/.45)] hover:bg-secondary/50">Quero conversar</button>
              {luaStatus.data?.enabled && <button
                type="button"
                className="min-h-10 px-2 text-xs text-amber underline-offset-4 hover:underline"
                onClick={() => window.dispatchEvent(new CustomEvent('lume:open-lua-context', {
                  detail: { prompt: `A mensagem que recebi foi: “${currentMessage}”. Quero responder com minhas palavras.` },
                }))}
              >Responder com minhas palavras</button>}
            </>}
        </div>
      )}
      {replyError && failedResponse && <button type="button" onClick={() => submitReply(failedResponse, true)} className="mt-1 min-h-9 text-xs text-amber underline underline-offset-4">Tentar novamente</button>}
    </div>
  );
}
