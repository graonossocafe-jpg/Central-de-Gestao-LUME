import { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { getGetAiCostSummaryQueryKey, useGetAiCostSummary, type AiCostSummary } from '@workspace/api-client-react';
import { Section } from '@/components/lume-ui';
import { Skeleton } from '@/components/ui/skeleton';

type CostPeriod = '7d' | '28d' | 'month';

const periods: { value: CostPeriod; label: string }[] = [
  { value: '7d', label: '7 dias' },
  { value: '28d', label: '28 dias' },
  { value: 'month', label: 'Este mês' },
];

const PURPOSE_LABEL: Record<string, string> = {
  conversa: 'Conversa',
  rapido: 'Comando rápido',
  cuidado: 'Classificador de cuidado',
  mensagem_amigo: 'Mensagem de acompanhamento',
  sugestao_piso: 'Sugestão de piso',
  resumo_voz: 'Resumo da ligação',
  mentoria: 'Combinados da mentoria',
  voz: 'Ligação de voz',
  ditado: 'Ditado',
};

const usdFormat = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const smallUsdFormat = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 4 });
const countFormat = new Intl.NumberFormat('pt-BR');

export function usd(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return value > 0 && value < 0.1 ? smallUsdFormat.format(value) : usdFormat.format(value);
}

function Stat({ label, value, detail, tone }: { label: string; value: string; detail?: string; tone?: 'alert' }) {
  return (
    <article className={`rounded-2xl border p-4 ${tone === 'alert' ? 'border-[hsl(var(--destructive)/.55)] bg-[hsl(var(--destructive)/.08)]' : 'border-border/80 bg-[linear-gradient(145deg,hsl(24_10%_15%),hsl(24_8%_11%))]'}`}>
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="mt-2 font-display text-[28px] leading-none tabular-nums">{value}</p>
      {detail && <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">{detail}</p>}
    </article>
  );
}

function CostContent({ data }: { data: AiCostSummary }) {
  const maxDay = Math.max(0, ...data.byDay.map((day) => day.costUsd));
  return (
    <div className="space-y-3">
      {data.alertTriggered && (
        <div className="flex items-start gap-2 rounded-xl border border-[hsl(var(--destructive)/.55)] bg-[hsl(var(--destructive)/.08)] p-3 text-sm" role="alert" data-testid="alert-ai-cost">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
          A projeção do mês ({usd(data.projectedMonthUsd)}) passou do limite de alerta ({usd(data.alertUsd)}).
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Custo no período" value={usd(data.totalUsd)} detail={`${countFormat.format(data.calls)} chamadas · ${countFormat.format(data.failedCalls)} com erro`} />
        <Stat label="Por pessoa por dia" value={usd(data.perPersonPerDayUsd)} detail={`Maior dia de uma pessoa: ${usd(data.maxPersonDayUsd)} · ${countFormat.format(data.people)} pessoas`} />
        <Stat label="Projeção do mês" value={usd(data.projectedMonthUsd)} detail="Média diária do período × dias do mês." tone={data.alertTriggered ? 'alert' : undefined} />
        <Stat label="Limite de alerta" value={data.alertUsd == null ? 'Não definido' : usd(data.alertUsd)} detail="Definido em LUME_AI_COST_ALERT_USD nos Secrets." />
      </div>

      <div className="grid gap-3 xl:grid-cols-2">
        <div className="rounded-xl border border-border/70 bg-background/25 p-3.5">
          <h3 className="text-sm font-semibold">Por finalidade</h3>
          {data.byPurpose.length ? (
            <table className="mt-2 w-full text-sm" data-testid="table-ai-cost-purpose">
              <thead><tr className="text-left text-[11px] text-muted-foreground"><th className="py-1 font-medium">Uso</th><th className="py-1 text-right font-medium">Chamadas</th><th className="py-1 text-right font-medium">Tokens (entrada · saída)</th><th className="py-1 text-right font-medium">Custo</th></tr></thead>
              <tbody>
                {data.byPurpose.map((item) => (
                  <tr key={item.purpose} className="border-t border-border/50">
                    <td className="py-1.5">{PURPOSE_LABEL[item.purpose] ?? item.purpose}</td>
                    <td className="py-1.5 text-right font-mono tabular-nums">{countFormat.format(item.calls)}</td>
                    <td className="py-1.5 text-right font-mono text-xs tabular-nums text-muted-foreground">{countFormat.format(item.inputTokens)} · {countFormat.format(item.outputTokens)}</td>
                    <td className="py-1.5 text-right font-mono tabular-nums">{usd(item.costUsd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className="mt-2 text-sm text-muted-foreground">Nenhuma chamada à IA no período.</p>}
        </div>

        <div className="rounded-xl border border-border/70 bg-background/25 p-3.5">
          <h3 className="text-sm font-semibold">Por fornecedor e modelo</h3>
          {data.byModel.length ? (
            <ul className="mt-2 space-y-1.5 text-sm">
              {data.byModel.map((item) => (
                <li key={`${item.provider}:${item.model}`} className="flex items-center justify-between gap-3 border-t border-border/50 pt-1.5">
                  <span><span className="text-muted-foreground">{item.provider} · </span>{item.model}{data.unknownPriceModels.includes(item.model) && <span className="ml-1 text-[11px] text-amber">(sem preço, estimado alto)</span>}</span>
                  <span className="font-mono tabular-nums">{countFormat.format(item.calls)} · {usd(item.costUsd)}</span>
                </li>
              ))}
            </ul>
          ) : <p className="mt-2 text-sm text-muted-foreground">Nenhuma chamada à IA no período.</p>}

          {data.byDay.length > 0 && (
            <div className="mt-4">
              <p className="text-[11px] text-muted-foreground">Custo por dia</p>
              <div className="mt-2 flex h-20 items-end gap-1" role="img" aria-label="Custo estimado por dia no período">
                {data.byDay.map((day) => (
                  <div key={day.date} title={`${day.date}: ${usd(day.costUsd)} · ${day.calls} chamadas`} className="flex-1 rounded-t bg-[hsl(var(--amber)/.6)]" style={{ height: `${maxDay > 0 ? Math.max(4, (day.costUsd / maxDay) * 100) : 4}%` }} />
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
      <p className="text-[11px] leading-relaxed text-muted-foreground">
        Valores <strong>estimados</strong> pela tabela de preços {data.priceVersion} (hipótese: conferir com a fatura da OpenAI). Só contadores de tokens e minutos; nenhuma conversa, nome ou texto é guardado.
      </p>
    </div>
  );
}

export function AiCostsSection() {
  const [period, setPeriod] = useState<CostPeriod>('month');
  const costs = useGetAiCostSummary({ period }, { query: { queryKey: getGetAiCostSummaryQueryKey({ period }) } });
  return (
    <Section
      title="Custo da IA"
      aside={(
        <div className="flex gap-1 rounded-xl border border-border/80 bg-card/60 p-1" role="group" aria-label="Período do custo">
          {periods.map((option) => (
            <button key={option.value} type="button" onClick={() => setPeriod(option.value)} aria-pressed={period === option.value} data-testid={`button-ai-cost-period-${option.value}`} className={`min-h-9 rounded-lg px-2.5 text-xs font-semibold ${period === option.value ? 'bg-[hsl(var(--amber)/.13)] text-amber' : 'text-muted-foreground hover:text-foreground'}`}>
              {option.label}
            </button>
          ))}
        </div>
      )}
    >
      {costs.isLoading
        ? <Skeleton className="h-40 w-full rounded-2xl bg-secondary/60" />
        : costs.isError || !costs.data
          ? <p className="text-sm text-muted-foreground">Não foi possível carregar os custos agora.</p>
          : <CostContent data={costs.data} />}
    </Section>
  );
}
