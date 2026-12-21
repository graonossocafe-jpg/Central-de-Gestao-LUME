import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, CircleAlert, Clock } from 'lucide-react';
import {
  getGetSchedulerHealthQueryKey,
  useCancelSchedulerTest,
  useGetSchedulerHealth,
  useStartSchedulerTest,
  type SchedulerHealth,
  type SchedulerRunSummary,
} from '@workspace/api-client-react';
import { Section } from '@/components/lume-ui';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/hooks/use-toast';

type HealthPeriod = 'proof' | '24h' | '7d';
const periods: { value: HealthPeriod; label: string }[] = [
  { value: 'proof', label: 'Prova (25/12–01/01)' },
  { value: '24h', label: '24 h' },
  { value: '7d', label: '7 dias' },
];

const numberFormat = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
const timeFormat = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

function seconds(ms: number | null | undefined) {
  if (typeof ms !== 'number') return '—';
  return ms < 60_000 ? `${numberFormat.format(ms / 1000)} s` : `${numberFormat.format(ms / 60_000)} min`;
}

function percent(value: number | null | undefined) {
  return typeof value === 'number' ? `${numberFormat.format(value)}%` : '—';
}

function RunBlock({ title, detail, summary }: { title: string; detail: string; summary: SchedulerRunSummary }) {
  return (
    <div className="rounded-xl border border-border/70 bg-background/25 p-3.5">
      <h3 className="text-sm font-semibold">{title}</h3>
      <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
      <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div><dt className="text-[11px] text-muted-foreground">No horário (até 5 min)</dt><dd className="mt-1 font-display text-2xl tabular-nums">{percent(summary.onTimePercent)}</dd></div>
        <div><dt className="text-[11px] text-muted-foreground">Executados</dt><dd className="mt-1 font-mono text-sm tabular-nums">{summary.executed}{summary.expected != null ? ` de ${summary.expected}` : ''}</dd></div>
        <div><dt className="text-[11px] text-muted-foreground">Duplicados</dt><dd className={`mt-1 font-mono text-sm tabular-nums ${summary.duplicates > 0 ? 'text-destructive' : ''}`}>{summary.duplicates}</dd></div>
        <div><dt className="text-[11px] text-muted-foreground">Atraso mediano · máximo</dt><dd className="mt-1 font-mono text-sm tabular-nums">{seconds(summary.medianDelayMs)} · {seconds(summary.maxDelayMs)}</dd></div>
        {summary.missing != null && <div><dt className="text-[11px] text-muted-foreground">Faltando</dt><dd className="mt-1 font-mono text-sm tabular-nums">{summary.missing}</dd></div>}
        <div><dt className="text-[11px] text-muted-foreground">Novas tentativas</dt><dd className="mt-1 font-mono text-sm tabular-nums">{summary.retried}</dd></div>
        <div><dt className="text-[11px] text-muted-foreground">Falhas</dt><dd className="mt-1 font-mono text-sm tabular-nums">{summary.failed}</dd></div>
        <div><dt className="text-[11px] text-muted-foreground">Canceladas</dt><dd className="mt-1 font-mono text-sm tabular-nums">{summary.cancelled}</dd></div>
      </dl>
    </div>
  );
}

const statusLabel: Record<string, string> = { agendado: 'Aguardando', entregue: 'Chegou', cancelado: 'Cancelado', ignorado: 'Ignorado' };

function HealthContent({ data, period }: { data: SchedulerHealth; period: HealthPeriod }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const refresh = () => void queryClient.invalidateQueries({ queryKey: getGetSchedulerHealthQueryKey({ period }) });
  const start = useStartSchedulerTest({
    mutation: {
      onSuccess: (result) => { refresh(); toast({ title: 'Teste agendado', description: `Previsto para ${timeFormat.format(new Date(result.scheduledFor))}.` }); },
      onError: () => toast({ title: 'Não foi possível agendar', description: 'Confira as chaves do Inngest nos Secrets.', variant: 'destructive' }),
    },
  });
  const cancel = useCancelSchedulerTest({ mutation: { onSuccess: refresh } });
  const proofStarted = period !== 'proof' || new Date(data.to) > new Date(data.from);

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-3 rounded-xl border border-border/70 bg-background/25 p-3.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-2 text-sm">
          {!data.configured
            ? <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber" aria-hidden="true" />
            : data.passing ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[hsl(var(--ok,142_50%_45%))]" aria-hidden="true" />
              : <Clock className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
          <div>
            <p className="font-semibold" data-testid="text-scheduler-status">
              {!data.configured ? (data.disabledReason === 'ambiente_de_trabalho' ? 'Agendador desligado no ambiente de trabalho' : 'Agendador não configurado')
                : !proofStarted ? 'A prova começa em 25/12'
                  : data.passing ? 'Dentro do critério: ≥99% no horário e zero duplicados'
                    : 'Ainda fora do critério (≥99% no horário e zero duplicados)'}
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {data.configured
                ? `Último batimento: ${data.lastHeartbeatAt ? timeFormat.format(new Date(data.lastHeartbeatAt)) : 'nenhum ainda'} · ${data.executionsThisMonth} execuções no mês (plano grátis: 50 mil)`
                : data.disabledReason === 'ambiente_de_trabalho'
                  ? 'Ele funciona só na versão publicada (central-de-gestao-lume.replit.app). Teste por lá.'
                  : `Chave de eventos: ${data.eventKeyPresent ? 'ok' : 'faltando'} · Chave de assinatura: ${data.signingKeyPresent ? 'ok' : 'faltando'}`}
            </p>
          </div>
        </div>
        <div className="flex gap-2">
          {[2, 10].map((minutes) => (
            <button key={minutes} type="button" disabled={!data.configured || start.isPending} onClick={() => start.mutate({ data: { minutes } })} className="min-h-10 rounded-lg border border-border/80 px-3 text-xs font-semibold hover:bg-secondary/70 disabled:opacity-50" data-testid={`button-scheduler-test-${minutes}`}>
              Testar em {minutes} min
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-3 xl:grid-cols-2">
        <RunBlock title="Batimento" detail="A cada 5 min das 7h às 23h durante a prova; depois, a cada 15 min." summary={data.heartbeat} />
        <RunBlock title="Abordagens no horário combinado" detail="Check-ins e testes: cada um deveria chegar uma vez, no minuto certo." summary={data.deliveries} />
      </div>

      {data.tests.length > 0 && (
        <div className="rounded-xl border border-border/70 bg-background/25 p-3.5">
          <h3 className="text-sm font-semibold">Seus testes</h3>
          <ul className="mt-2 space-y-1.5 text-sm">
            {data.tests.map((item) => (
              <li key={item.targetId} className="flex items-center justify-between gap-3 border-t border-border/50 pt-1.5">
                <span>{timeFormat.format(new Date(item.scheduledFor))} · <span className="text-muted-foreground">{statusLabel[item.status] ?? item.status}</span>{item.delayMs != null && <span className="text-muted-foreground"> · atraso {seconds(item.delayMs)}</span>}</span>
                {item.status === 'agendado' && (
                  <button type="button" onClick={() => cancel.mutate({ targetId: item.targetId })} className="text-xs font-semibold text-muted-foreground hover:text-foreground">Cancelar</button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-[11px] leading-relaxed text-muted-foreground">Ao Inngest vão só identificadores e horários; nenhum nome, texto ou conversa.</p>
    </div>
  );
}

export function SchedulerHealthSection() {
  const [period, setPeriod] = useState<HealthPeriod>('proof');
  const health = useGetSchedulerHealth({ period }, { query: { queryKey: getGetSchedulerHealthQueryKey({ period }), refetchInterval: 60_000 } });
  return (
    <Section
      title="Saúde do agendador"
      aside={(
        <div className="flex gap-1 rounded-xl border border-border/80 bg-card/60 p-1" role="group" aria-label="Período da saúde do agendador">
          {periods.map((option) => (
            <button key={option.value} type="button" onClick={() => setPeriod(option.value)} aria-pressed={period === option.value} className={`min-h-9 rounded-lg px-2.5 text-xs font-semibold ${period === option.value ? 'bg-[hsl(var(--amber)/.13)] text-amber' : 'text-muted-foreground hover:text-foreground'}`}>
              {option.label}
            </button>
          ))}
        </div>
      )}
    >
      {health.isLoading
        ? <Skeleton className="h-40 w-full rounded-2xl bg-secondary/60" />
        : health.isError || !health.data
          ? <p className="text-sm text-muted-foreground">Não foi possível carregar a saúde do agendador agora.</p>
          : <HealthContent data={health.data} period={period} />}
    </Section>
  );
}
