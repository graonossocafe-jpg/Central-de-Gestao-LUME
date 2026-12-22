import { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { getGetAiCostSummaryQueryKey, useGetAiCostSummary, type AiCostSummary } from '@workspace/api-client-react';
import { Section } from '@/components/lume-ui';
import { AiEconomy } from '@/components/ai-economy';
import { AiModels } from '@/components/ai-models';
import { Skeleton } from '@/components/ui/skeleton';
import { modelLabel, PURPOSE_LABEL, usd } from '@/lib/ai-labels';

type CostPeriod = '7d' | '28d' | 'month';

const periods: { value: CostPeriod; label: string }[] = [
  { value: '7d', label: '7 dias' },
  { value: '28d', label: '28 dias' },
  { value: 'month', label: 'Este mês' },
];

const KIND_LABEL: Record<AiCostSummary['byKind'][number]['kind'], string> = {
  entrada_nova: 'O que a Lua lê pela primeira vez',
  cache_lido: 'O que ela relê com desconto',
  cache_escrito: 'Guardar para reler com desconto',
  resposta: 'O que ela pensa e escreve',
  audio_ouvido: 'O que ela ouve',
  audio_falado: 'O que ela fala',
  ferramentas: 'Buscas na internet',
};
const PART_LABEL: Record<string, string> = {
  instrucoes: 'Personalidade, regras e método',
  ferramentas: 'Lista do que ela sabe fazer',
  contexto: 'Seu dia, tarefas e lembranças',
  historico: 'Conversa anterior',
  mensagem: 'A mensagem da pessoa',
};

const countFormat = new Intl.NumberFormat('pt-BR');
const percentFormat = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
const percentText = (value: number) => value > 0 && value < 1 ? 'menos de 1%' : `${percentFormat.format(value)}%`;
const seconds = (value: number | null) => value == null ? '—' : `${new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 }).format(value / 1000)} s`;

function Stat({ label, value, detail, tone }: { label: string; value: string; detail?: string; tone?: 'alert' }) {
  return (
    <article className={`rounded-2xl border p-4 ${tone === 'alert' ? 'border-[hsl(var(--destructive)/.55)] bg-[hsl(var(--destructive)/.08)]' : 'border-border/80 bg-[linear-gradient(145deg,hsl(24_10%_15%),hsl(24_8%_11%))]'}`}>
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="mt-2 font-display text-[28px] leading-none tabular-nums">{value}</p>
      {detail && <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">{detail}</p>}
    </article>
  );
}

function Bars({ title, rows, note, empty, testId }: {
  title: string;
  rows: { key: string; label: string; share: number; value: string; detail?: string }[];
  note?: string;
  empty: string;
  testId: string;
}) {
  return (
    <div className="min-w-0 rounded-xl border border-border/70 bg-background/25 p-3.5">
      <h3 className="text-sm font-semibold">{title}</h3>
      {rows.length ? (
        <ul className="mt-3 space-y-3" data-testid={testId}>
          {rows.map((row) => (
            <li key={row.key}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span>{row.label}</span>
                <span className="shrink-0 tabular-nums">{row.value}</span>
              </div>
              <div className="mt-1 h-2 rounded-r bg-secondary/60" aria-hidden="true">
                <div className="h-full rounded-r bg-[hsl(var(--amber)/.8)]" style={{ width: `${Math.max(row.share, 0.5)}%` }} />
              </div>
              {row.detail && <p className="mt-0.5 text-[11px] text-muted-foreground">{row.detail}</p>}
            </li>
          ))}
        </ul>
      ) : <p className="mt-2 text-sm text-muted-foreground">{empty}</p>}
      {note && <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">{note}</p>}
    </div>
  );
}

function Comparison({ data }: { data: AiCostSummary }) {
  return (
    <div className="min-w-0 rounded-xl border border-border/70 bg-background/25 p-3.5">
      <h3 className="text-sm font-semibold">Modelos lado a lado</h3>
      {data.comparison.length ? (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[34rem] text-sm" data-testid="table-ai-comparison">
            <thead>
              <tr className="text-[11px] text-muted-foreground">
                <th scope="col" className="py-1 text-left font-medium">Uso</th>
                <th scope="col" className="py-1 pl-3 text-left font-medium">Modelo</th>
                {['Vezes', 'Custo médio', 'Tempo comum', 'Mais lentas', 'Falhas', 'Total'].map((label) => <th key={label} scope="col" className="py-1 pl-3 text-right font-medium">{label}</th>)}
              </tr>
            </thead>
            <tbody>
              {data.comparison.map((row) => (
                <tr key={`${row.purpose}:${row.model}`} className="border-t border-border/50">
                  <th scope="row" className="py-1.5 text-left font-normal">{PURPOSE_LABEL[row.purpose] ?? row.purpose}</th>
                  <td className="py-1.5 pl-3">{modelLabel(row.model)}{data.unknownPriceModels.includes(row.model) && <span className="ml-1 text-[11px] text-muted-foreground">(sem preço, estimado alto)</span>}</td>
                  {[countFormat.format(row.uses), usd(row.averageUsd), seconds(row.medianMs), seconds(row.p90Ms), countFormat.format(row.failedCalls), usd(row.totalUsd)].map((value, index) => (
                    <td key={index} className="whitespace-nowrap py-1.5 pl-3 text-right tabular-nums">{value}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="mt-2 text-sm text-muted-foreground">Nenhuma chamada à IA no período.</p>}
      <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
        Na conversa e no comando rápido, “vezes” são mensagens; na ligação, cada fala da Lua. “Tempo comum” é o de metade das vezes; “mais lentas”, o de 1 em cada 10. Com poucas vezes, ainda não dá para concluir.
      </p>
    </div>
  );
}

function PersonCap({ cap }: { cap: AiCostSummary['personCap'] }) {
  const near = cap.withoutVoice > 0;
  const people = (count: number) => `${countFormat.format(count)} ${count === 1 ? 'pessoa' : 'pessoas'}`;
  return (
    <div className="rounded-xl border border-border/70 bg-background/25 p-3.5" data-testid="ai-person-cap">
      <h3 className="text-sm font-semibold">Trava por Iluminado: {usd(cap.limitUsd)} por mês</h3>
      <p className="mt-2 text-sm">
        {cap.highestUsd == null ? 'Nenhum Iluminado usou a Lua neste mês.' : <>Quem mais usou neste mês está em <strong className="tabular-nums">{usd(cap.highestUsd)}</strong>.</>}
        {near && <strong className="text-amber"> {people(cap.withoutVoice)} sem ligação até o dia 1º{cap.inSaver > 0 && `, ${cap.inSaver === cap.withoutVoice ? 'já' : `${people(cap.inSaver)} já`} no modelo mais barato`}.</strong>}
      </p>
      <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
        Em {usd(cap.voiceStopsUsd)}, a ligação para até o dia 1º. Em {usd(cap.saverStartsUsd)}, a conversa passa para o modelo mais barato e a Lua continua respondendo. A verificação de cuidado nunca para. A equipe fica fora da trava.
      </p>
    </div>
  );
}

function CostContent({ data }: { data: AiCostSummary }) {
  const maxDay = Math.max(0, ...data.byDay.map((day) => day.costUsd));
  const share = (value: number) => data.totalUsd > 0 ? Math.min(100, (value / data.totalUsd) * 100) : 0;
  const money = (value: number) => `${usd(value)} · ${percentText(share(value))}`;
  return (
    <div className="space-y-3">
      {data.alertTriggered && (
        <div className="flex items-start gap-2 rounded-xl border border-[hsl(var(--destructive)/.55)] bg-[hsl(var(--destructive)/.08)] p-3 text-sm" role="alert" data-testid="alert-ai-cost">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
          A projeção do mês ({usd(data.projectedMonthUsd)}) passou do limite de alerta ({usd(data.alertUsd)}).
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <Stat label="Custo no período" value={usd(data.totalUsd)} detail={`${countFormat.format(data.calls)} chamadas à IA · ${countFormat.format(data.failedCalls)} com erro`} />
        <Stat label="Por mensagem" value={usd(data.perMessageUsd)} detail={data.messages ? `Média de ${countFormat.format(data.messages)} mensagens, com a verificação de cuidado.` : 'Começa a contar nas próximas mensagens.'} />
        <Stat label="Por conversa" value={usd(data.perConversationUsd)} detail={data.conversations ? `Média de ${countFormat.format(data.conversations)} conversas por escrito.` : 'Começa a contar nas próximas conversas.'} />
        <Stat label="Por pessoa por dia" value={usd(data.perPersonPerDayUsd)} detail={`Maior dia de uma pessoa: ${usd(data.maxPersonDayUsd)} · pessoas: ${countFormat.format(data.people)}`} />
        <Stat label="Projeção do mês" value={usd(data.projectedMonthUsd)} detail="Média diária do período × dias do mês." tone={data.alertTriggered ? 'alert' : undefined} />
        <Stat label="Limite de alerta" value={data.alertUsd == null ? 'Não definido' : usd(data.alertUsd)} detail="Definido em LUME_AI_COST_ALERT_USD nos Secrets." />
      </div>

      {data.personCap && <PersonCap cap={data.personCap} />}

      <div className="grid gap-3 xl:grid-cols-3">
        <Bars
          title="Onde o dinheiro é gasto"
          testId="bars-ai-purpose"
          empty="Nenhuma chamada à IA no período."
          rows={data.byPurpose.map((item) => ({
            key: item.purpose, label: PURPOSE_LABEL[item.purpose] ?? item.purpose, share: share(item.costUsd), value: money(item.costUsd),
            detail: `${countFormat.format(item.calls)} chamadas · ${countFormat.format(item.inputTokens)} tokens lidos · ${countFormat.format(item.outputTokens)} escritos`,
          }))}
        />
        <Bars
          title="Com o que os tokens são gastos"
          testId="bars-ai-kind"
          empty="Nenhuma chamada à IA no período."
          rows={data.byKind.map((item) => ({ key: item.kind, label: KIND_LABEL[item.kind], share: share(item.costUsd), value: money(item.costUsd) }))}
        />
        <Bars
          title="O que a Lua lê antes de responder"
          testId="bars-ai-parts"
          empty="Começa a contar nas próximas mensagens."
          rows={data.readParts.map((item) => ({ key: item.part, label: PART_LABEL[item.part] ?? item.part, share: item.percent, value: percentText(item.percent) }))}
          note={data.readParts.length ? 'Pelo tamanho do texto na primeira chamada de cada mensagem. Fotos não entram.' : undefined}
        />
      </div>

      <AiEconomy />
      <Comparison data={data} />
      <AiModels simulations={data.simulations} />

      {data.byDay.length > 0 && (
        <div className="rounded-xl border border-border/70 bg-background/25 p-3.5">
          <h3 className="text-sm font-semibold">Custo por dia</h3>
          <p className="mt-1 text-[11px] text-muted-foreground">Dia mais caro: {usd(maxDay)}</p>
          <ul className="mt-2 flex h-20 items-end gap-1" aria-label="Custo estimado por dia no período">
            {data.byDay.map((day) => (
              <li key={day.date} title={`${day.date.split('-').reverse().slice(0, 2).join('/')}: ${usd(day.costUsd)} · ${day.calls} chamadas`} className="h-full max-w-10 flex-1 content-end">
                <span className="sr-only">{day.date}: {usd(day.costUsd)}</span>
                <div className="rounded-t bg-[hsl(var(--amber)/.8)]" style={{ height: `${maxDay > 0 ? Math.max(4, (day.costUsd / maxDay) * 100) : 4}%` }} />
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-[11px] leading-relaxed text-muted-foreground">
        Valores <strong>estimados</strong> pela tabela de preços {data.priceVersion}; a fatura da OpenAI é a referência. Só contadores: nenhuma conversa, nome ou texto é guardado.
      </p>
    </div>
  );
}

/** Right after publishing, the previous server can still answer for a moment, without the newer fields. */
function isCurrentAnswer(data: Partial<AiCostSummary>) {
  return [data.byKind, data.readParts, data.comparison, data.simulations].every(Array.isArray);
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
          : isCurrentAnswer(costs.data)
            ? <CostContent data={costs.data} />
            : (
              <div role="status" data-testid="ai-cost-updating">
                <p className="text-sm text-muted-foreground">A Central está terminando de atualizar. Tente de novo em um minuto.</p>
                <button type="button" disabled={costs.isFetching} onClick={() => void costs.refetch()} className="mt-3 min-h-10 rounded-lg border border-border px-3 text-xs font-semibold hover:bg-secondary/60 disabled:opacity-45">
                  {costs.isFetching ? 'Buscando…' : 'Tentar de novo'}
                </button>
              </div>
            )}
    </Section>
  );
}
