import { useState } from 'react';
import {
  getGetExecutionSummaryQueryKey,
  useGetExecutionSummary,
  type ExecutionSummary,
  type ExecutionTotals,
} from '@workspace/api-client-react';
import { Section } from '@/components/lume-ui';
import { Skeleton } from '@/components/ui/skeleton';

type Period = '7d' | '28d' | 'since_beta';
type Who = 'grupo' | 'eu';

const whoOptions: { value: Who; label: string }[] = [
  { value: 'grupo', label: 'Grupo' },
  { value: 'eu', label: 'Só eu' },
];
const APPROACH_LABEL = {
  checkin: 'Hora combinada',
  agenda: 'Compromisso',
  retomada: 'Retomada',
} as const;

const number = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
const plural = (value: number, one: string, many: string) => `${number.format(value)} ${value === 1 ? one : many}`;
const day = (value: string) => new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${value}T12:00:00Z`));

function duration(minutes: number) {
  if (minutes < 60) return plural(minutes, 'minuto', 'minutos');
  if (minutes < 48 * 60) return `${number.format(minutes / 60)} h`;
  return `${number.format(minutes / 1440)} dias`;
}

function change(now: number | null, before: number | null | undefined) {
  if (now == null || before == null) return null;
  const delta = Math.round((now - before) * 10) / 10;
  if (delta === 0) return 'igual ao período anterior';
  return `${number.format(Math.abs(delta))} p.p. ${delta > 0 ? 'acima' : 'abaixo'} do período anterior`;
}

function Funnel({ data, previous }: { data: ExecutionTotals; previous: ExecutionTotals | null }) {
  const steps = [
    { label: 'Combinou', count: data.intentions, percent: 100, note: null },
    { label: 'Começou', count: data.started, percent: data.startedPercent, note: change(data.startedPercent, previous?.startedPercent) },
    { label: 'Terminou', count: data.finished, percent: data.finishedPercent, note: change(data.finishedPercent, previous?.finishedPercent) },
  ];
  return (
    <ol className="space-y-4" data-testid="execution-funnel">
      {steps.map((step, index) => (
        <li key={step.label}>
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <span className="text-sm font-semibold">{step.label}</span>
            <span className="text-sm">
              {index > 0 && step.percent != null && <strong className="mr-2 text-xl">{number.format(step.percent)}%</strong>}
              <span className="text-muted-foreground">{plural(step.count, 'vez', 'vezes')}</span>
            </span>
          </div>
          <div className="mt-1.5 h-3 rounded-r bg-secondary/60" aria-hidden="true">
            <div className="h-full rounded-r bg-[hsl(var(--amber)/.8)]" style={{ width: `${step.percent ?? 0}%` }} />
          </div>
          {step.note && <p className="mt-1 text-[11px] text-muted-foreground">{step.note}</p>}
        </li>
      ))}
    </ol>
  );
}

function Destinations({ data }: { data: ExecutionTotals }) {
  const rows = [
    { label: 'Terminou', value: data.finished },
    { label: 'Fez uma parte', value: data.partial },
    { label: 'Começou e segue aberto', value: data.inProgress },
    { label: 'Contou que não fez', value: data.notDone },
    { label: 'Ainda sem notícia', value: data.noNews },
  ];
  return (
    <div>
      <h3 className="text-sm font-semibold">Como cada combinado está agora</h3>
      <dl className="mt-2 text-sm">
        {rows.map((row) => (
          <div key={row.label} className="flex justify-between gap-3 border-t border-border/50 py-1.5">
            <dt>{row.label}</dt>
            <dd className="tabular-nums">{number.format(row.value)}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
        {data.medianMinutesToStart != null && `Quando a pessoa avisa que começou, metade das vezes é em até ${duration(data.medianMinutesToStart)}. `}
        {data.confirmedByCentral > 0 && `${plural(data.confirmedByCentral, 'término veio', 'términos vieram')} da tarefa concluída no quadro. `}
        “Sem notícia” não quer dizer que a pessoa não fez.
      </p>
    </div>
  );
}

function Table({ title, head, rows, note, testId }: { title: string; head: string[]; rows: (string | number)[][]; note?: string; testId: string }) {
  return (
    <div className="min-w-0 rounded-xl border border-border/70 bg-background/25 p-3.5">
      <h3 className="text-sm font-semibold">{title}</h3>
      {rows.length ? (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-sm" data-testid={testId}>
            <thead><tr className="text-[11px] text-muted-foreground">{head.map((label, index) => <th key={label} scope="col" className={`py-1 align-bottom font-medium ${index ? 'pl-3 text-right' : 'text-left'}`}>{label}</th>)}</tr></thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row[0]} className="border-t border-border/50">
                  {row.map((cell, index) => index
                    ? <td key={head[index]} className="py-1.5 pl-3 text-right tabular-nums">{cell}</td>
                    : <th key={head[index]} scope="row" className="py-1.5 text-left font-normal">{cell}</th>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="mt-2 text-sm text-muted-foreground">Ainda sem dados suficientes neste período.</p>}
      {note && <p className="mt-2 text-[11px] text-muted-foreground">{note}</p>}
    </div>
  );
}

function EmptyMessage({ data }: { data: ExecutionSummary }) {
  const text = data.who === 'eu'
    ? 'Você ainda não combinou nenhum passo com a Lua neste período. Diga a ela algo que quer fazer hoje e volte aqui.'
    : data.days === 0
      ? `Os números do grupo começam em ${day(data.groupStartDate)}. Até lá, use “Só eu” para ver o painel com os seus próprios combinados.`
      : `Os números do grupo aparecem quando pelo menos ${data.minPeople} pessoas combinarem algo com a Lua. Até agora: ${data.people}. É para ninguém ser identificado.`;
  return <p className="text-sm leading-relaxed text-muted-foreground" data-testid="execution-empty">{text}</p>;
}

export function ExecutionContent({ data }: { data: ExecutionSummary }) {
  const turnedOff = data.approaches.reduce((sum, item) => sum + item.turnedOff, 0);
  const unanswered = data.approaches.reduce((sum, item) => sum + item.unanswered, 0);
  return (
    <div className="space-y-5">
      {data.current ? (
        <div className="grid gap-6 xl:grid-cols-[1.3fr_1fr]">
          <Funnel data={data.current} previous={data.previous} />
          <Destinations data={data.current} />
        </div>
      ) : <EmptyMessage data={data} />}
      {(data.current || data.approaches.length > 0) && (
        <div className="grid gap-3 xl:grid-cols-2">
          <Table
            title="Estratégias usadas"
            testId="table-execution-strategies"
            head={['Estratégia', 'Usada', 'Começou', 'Terminou']}
            rows={data.strategies.map((item) => [item.name, item.intentions, item.started, item.finished])}
            note={data.strategiesHidden > 0 ? `${plural(data.strategiesHidden, 'estratégia usada', 'estratégias usadas')} por menos de ${data.minPeople} pessoas não ${data.strategiesHidden === 1 ? 'aparece' : 'aparecem'} aqui.` : undefined}
          />
          <Table
            title="Quando a Lua chamou"
            testId="table-execution-approaches"
            head={['Motivo', 'Vezes', 'Aceitou', 'Adiou', 'Recusou']}
            rows={data.approaches.map((item) => [APPROACH_LABEL[item.kind], item.delivered, item.accepted, item.postponed, item.dismissed + item.turnedOff])}
            note={[
              unanswered > 0 && `${plural(unanswered, 'chamado ficou', 'chamados ficaram')} sem resposta.`,
              turnedOff > 0 && `${plural(turnedOff, 'recusa foi', 'recusas foram')} para desligar esse tipo de chamado.`,
            ].filter(Boolean).join(' ') || undefined}
          />
        </div>
      )}
      <p className="text-[11px] leading-relaxed text-muted-foreground">
        Conta o que foi combinado com a Lua e registrado em “Seu jeito que funciona”. Só números: nenhum texto, nome ou tarefa aparece aqui. Quem desligou esse registro não entra na conta.
      </p>
    </div>
  );
}

export function ExecutionSection({ period }: { period: Period }) {
  const [who, setWho] = useState<Who>('grupo');
  const summary = useGetExecutionSummary({ period, who }, { query: { queryKey: getGetExecutionSummaryQueryKey({ period, who }) } });
  return (
    <Section
      title="Da intenção à ação"
      aside={(
        <div className="flex gap-1 rounded-xl border border-border/80 bg-card/60 p-1" role="group" aria-label="De quem são os números">
          {whoOptions.map((option) => (
            <button key={option.value} type="button" onClick={() => setWho(option.value)} aria-pressed={who === option.value} data-testid={`button-execution-who-${option.value}`} className={`min-h-9 rounded-lg px-2.5 text-xs font-semibold ${who === option.value ? 'bg-[hsl(var(--amber)/.13)] text-amber' : 'text-muted-foreground hover:text-foreground'}`}>
              {option.label}
            </button>
          ))}
        </div>
      )}
    >
      <p className="mb-4 text-sm text-muted-foreground">
        De tudo que foi combinado com a Lua{summary.data && summary.data.days > 0 ? ` entre ${day(summary.data.startDate)} e ${day(summary.data.endDate)}` : ''}, quanto começou e quanto terminou.
      </p>
      {summary.isLoading
        ? <Skeleton className="h-40 w-full rounded-2xl bg-secondary/60" />
        : summary.isError || !summary.data
          ? <p className="text-sm text-muted-foreground">Não foi possível carregar estes números agora.</p>
          : <ExecutionContent data={summary.data} />}
    </Section>
  );
}
