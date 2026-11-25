import { useState } from 'react';
import { useGetParticipantAttention, getGetParticipantAttentionQueryKey, useSetParticipantAttention } from '@workspace/api-client-react';
import { Flame } from '@/components/lume-ui';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useMutationFeedback, uuid } from '@/lib/lume';
import { cn } from '@/lib/utils';

export const WHATSAPP_NOTE = 'WhatsApp: configuração pendente. Alertas ativos apenas dentro da Central.';

/** Status-only candle for lists (no nested interactive element inside row links). */
export function CandleMark({ needsAttention = false }: { needsAttention?: boolean }) {
  return <span className="inline-flex shrink-0 items-center gap-1 text-[10px]" title={needsAttention ? 'Vela apagada · precisa de atenção' : 'Vela acesa'}>
    <Flame lit={!needsAttention} className={cn('h-4 w-4', needsAttention && 'opacity-40 grayscale')} />
    {needsAttention && <span>Precisa de atenção</span>}
  </span>;
}

export function AttentionCandle({ participantId }: { participantId: string }) {
  const fb = useMutationFeedback();
  const { data } = useGetParticipantAttention(participantId, { query: { queryKey: getGetParticipantAttentionQueryKey(participantId) } });
  const set = useSetParticipantAttention();
  const [requestId, setRequestId] = useState(uuid);
  if (!data) return null;
  const on = !data.needsAttention;
  const label = on ? 'Vela acesa' : 'Precisa de atenção';
  const toggle = () => set.mutate({ id: participantId, data: { needsAttention: on, version: data.version, requestId } }, {
    onSuccess: (r) => { setRequestId(uuid()); fb.done(r.needsAttention ? 'Vela apagada · precisa de atenção' : 'Vela acesa', WHATSAPP_NOTE); },
    onError: fb.fail,
  });
  if (!data.canManage) return <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Flame lit={on} className={cn('h-5 w-5', !on && 'opacity-40 grayscale')} />{label}</span>;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" aria-pressed={on} onClick={toggle} disabled={set.isPending} data-testid="button-attention"
          className={cn('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-sans text-xs transition-colors disabled:opacity-60',
            on ? 'border-[hsl(var(--ember)/.6)] bg-[hsl(var(--ember)/.1)] text-amber' : 'border-border text-muted-foreground hover:text-foreground')}>
          <Flame lit={on} className={cn('h-4 w-4', !on && 'opacity-40 grayscale')} />{set.isPending ? 'Salvando…' : label}
        </button>
      </TooltipTrigger>
      <TooltipContent>{on ? 'Apagar a vela sinaliza que precisa de atenção e avisa os mentores. ' : 'Acender a vela retira o sinal de atenção. '}{WHATSAPP_NOTE}</TooltipContent>
    </Tooltip>
  );
}
