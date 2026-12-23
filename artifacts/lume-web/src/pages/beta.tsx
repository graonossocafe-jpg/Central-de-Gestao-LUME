import { useState } from 'react';
import { ArrowDown, ArrowUp, Minus } from 'lucide-react';
import {
  getGetAiCostSummaryQueryKey,
  getGetBetaDashboardQueryKey,
  getGetExecutionSummaryQueryKey,
  getGetSchedulerHealthQueryKey,
  useGetBetaDashboard,
  useGetMe,
  type BetaDashboard,
  type BetaPeriodMetrics,
} from '@workspace/api-client-react';
import { EmptyState, ErrorState, PageHeader, Section } from '@/components/lume-ui';
import { Skeleton } from '@/components/ui/skeleton';
import { AiCostsSection } from '@/components/ai-costs';
import { BetaPanel } from '@/components/beta-panel';
import { ExecutionSection } from '@/components/execution-summary';
import { SchedulerHealthSection } from '@/components/scheduler-health';

type Period = '7d' | '28d' | 'since_beta';
type MetricKey = keyof BetaPeriodMetrics;
type MetricFormat = 'count' | 'percent' | 'days' | 'minutes' | 'milliseconds';

const periodOptions: { value: Period; label: string }[] = [
  { value: '7d', label: '7 dias' },
  { value: '28d', label: '28 dias' },
  { value: 'since_beta', label: 'Desde o beta' },
];

const numberFormat = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });

function validNumber(value: unknown, format: MetricFormat): value is number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return false;
  return format !== 'percent' || value <= 100;
}

function metricText(value: unknown, format: MetricFormat): string {
  if (!validNumber(value, format)) return 'Dados insuficientes';
  if (format === 'percent') return `${numberFormat.format(value)}%`;
  if (format === 'days') return `${numberFormat.format(value)} dias`;
  if (format === 'minutes') return `${numberFormat.format(value)} min`;
  if (format === 'milliseconds') return `${numberFormat.format(value / 1000)} s`;
  return numberFormat.format(value);
}

const latencyStageNames: Record<string, string> = {
  text_context_total: 'Texto · montagem total do contexto',
  text_context_tasks: 'Texto · tarefas',
  text_context_board: 'Texto · quadro',
  text_context_selected_task: 'Texto · tarefa selecionada',
  text_context_images: 'Texto · imagens',
  text_context_person: 'Texto · contexto da pessoa',
  text_context_memories: 'Texto · memórias',
  text_context_method: 'Texto · metodologia',
  text_context_checklist: 'Texto · checklist',
  text_context_today: 'Texto · contexto do dia',
  text_context_episodes: 'Texto · episódios',
  text_care_classifier: 'Texto · classificador de cuidado',
  text_care_write_wait: 'Texto · espera antes de escrita',
  text_first_delta: 'Texto · primeiras palavras',
  text_total_response: 'Texto · resposta total',
  voice_transcription: 'Voz · transcrição',
  voice_first_audio: 'Voz · primeiro áudio',
  voice_turn_total: 'Voz · turno total',
  voice_care_write_wait: 'Voz · espera antes de escrita',
  dictation_transcription: 'Ditado · transcrição do arquivo',
};

function latencyStageLabel(metricName: string): string {
  if (latencyStageNames[metricName]) return latencyStageNames[metricName]!;
  const textTool = /^text_tool_(.+)_round_(\d+)$/u.exec(metricName);
  if (textTool) return `Texto · ferramenta ${textTool[1]} · rodada ${textTool[2]}`;
  const voiceTool = /^voice_tool_(.+)$/u.exec(metricName);
  if (voiceTool) return `Voz · ferramenta ${voiceTool[1]}`;
  return metricName.replaceAll('_', ' ');
}

function validDate(value: unknown): value is string {
  return typeof value === 'string'
    && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(`${value}T12:00:00Z`));
}

function formatDate(value: unknown): string | null {
  if (!validDate(value)) return null;
  return new Intl.DateTimeFormat('pt-BR', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${value}T12:00:00Z`));
}

function periodRange(start: unknown, end: unknown): string | null {
  const from = formatDate(start);
  const to = formatDate(end);
  return from && to ? `${from} — ${to}` : null;
}

function isMetrics(value: unknown): value is BetaPeriodMetrics {
  return typeof value === 'object' && value !== null;
}

function Comparison({ current, previous, format }: { current: unknown; previous: unknown; format: MetricFormat }) {
  if (!validNumber(current, format) || !validNumber(previous, format)) {
    return <span className="text-[11px] text-muted-foreground">Sem comparação disponível</span>;
  }

  const delta = current - previous;
  const deltaText = format === 'percent'
    ? `${numberFormat.format(Math.abs(delta))} p.p.`
    : format === 'milliseconds'
      ? `${numberFormat.format(Math.abs(delta) / 1000)} s`
      : numberFormat.format(Math.abs(delta));
  const direction = delta > 0 ? 'acima' : delta < 0 ? 'abaixo' : 'igual';

  return (
    <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground" data-testid="text-beta-comparison">
      {delta > 0 ? <ArrowUp className="h-3 w-3" aria-hidden="true" /> : delta < 0 ? <ArrowDown className="h-3 w-3" aria-hidden="true" /> : <Minus className="h-3 w-3" aria-hidden="true" />}
      {delta === 0 ? 'Mesmo valor' : `${deltaText} ${direction}`}
    </span>
  );
}

function MetricCard({
  label,
  current,
  previous,
  format = 'count',
  comparison,
  detail,
  featured = false,
}: {
  label: string;
  current: unknown;
  previous?: unknown;
  format?: MetricFormat;
  comparison: boolean;
  detail?: string;
  featured?: boolean;
}) {
  const value = metricText(current, format);
  return (
    <article className={`lift rounded-2xl border p-4 transition-transform sm:p-5 ${featured ? 'border-[hsl(var(--amber)/.5)] bg-[linear-gradient(145deg,hsl(24_13%_18%),hsl(24_9%_12%))]' : 'border-border/80 bg-[linear-gradient(145deg,hsl(24_10%_15%),hsl(24_8%_11%))]'}`} data-testid={`card-beta-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}>
      <p className="text-xs font-medium leading-relaxed text-muted-foreground">{label}</p>
      <p className={`mt-2 font-display leading-none tabular-nums ${featured ? 'text-[36px] sm:text-[42px]' : 'text-[30px] sm:text-[34px]'} ${value === 'Dados insuficientes' ? 'text-muted-foreground' : 'text-foreground'}`} data-testid={`value-beta-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}>
        {value}
      </p>
      <div className="mt-3 flex min-h-4 flex-wrap items-center gap-x-2 gap-y-1">
        {comparison && <Comparison current={current} previous={previous} format={format} />}
        {detail && <span className="text-[11px] text-muted-foreground">{detail}</span>}
      </div>
    </article>
  );
}

function BetaSkeleton() {
  return (
    <div className="space-y-5" role="status" aria-live="polite" aria-busy="true" data-testid="state-beta-loading">
      <div className="space-y-3 border-b border-border/70 pb-6">
        <Skeleton className="h-3 w-40 bg-secondary/70" />
        <Skeleton className="h-11 w-64 max-w-full bg-secondary/70" />
        <Skeleton className="h-4 w-80 max-w-full bg-secondary/60" />
      </div>
      <Skeleton className="h-24 w-full rounded-2xl bg-secondary/60" />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 8 }, (_, index) => <Skeleton key={index} className="h-32 rounded-2xl bg-secondary/60" />)}
      </div>
      <span className="sr-only">Carregando dados agregados do beta.</span>
    </div>
  );
}

function SuggestionsBlock({
  title,
  metrics,
  previous,
  comparison,
}: {
  title: string;
  metrics: BetaPeriodMetrics['lighterSuggestions'];
  previous?: BetaPeriodMetrics['lighterSuggestions'];
  comparison: boolean;
}) {
  const valid = typeof metrics === 'object' && metrics !== null
    && validNumber(metrics.total, 'count')
    && validNumber(metrics.accepted, 'count')
    && validNumber(metrics.declined, 'count')
    && (metrics.acceptancePercent === null || validNumber(metrics.acceptancePercent, 'percent'))
    && (metrics.declinePercent === null || validNumber(metrics.declinePercent, 'percent'));
  return (
    <div className="rounded-xl border border-border/70 bg-background/25 p-3.5">
      <h3 className="text-sm font-semibold">{title}</h3>
      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
        {title === 'Mais leve' ? 'Sugestões para reduzir ou simplificar o piso.' : 'Sugestões de um próximo passo para o piso.'}
      </p>
      {valid ? (
        <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div><dt className="text-[11px] text-muted-foreground">Total</dt><dd className="mt-1 font-mono text-sm tabular-nums">{metricText(metrics.total, 'count')}</dd>{comparison && <Comparison current={metrics.total} previous={previous?.total} format="count" />}</div>
          <div><dt className="text-[11px] text-muted-foreground">Aceitas</dt><dd className="mt-1 font-mono text-sm tabular-nums">{metricText(metrics.accepted, 'count')}</dd>{comparison && <Comparison current={metrics.accepted} previous={previous?.accepted} format="count" />}</div>
          <div><dt className="text-[11px] text-muted-foreground">Recusadas</dt><dd className="mt-1 font-mono text-sm tabular-nums">{metricText(metrics.declined, 'count')}</dd>{comparison && <Comparison current={metrics.declined} previous={previous?.declined} format="count" />}</div>
          <div><dt className="text-[11px] text-muted-foreground">Taxa de aceitação</dt><dd className="mt-1 font-mono text-sm tabular-nums">{metricText(metrics.acceptancePercent, 'percent')}</dd>{comparison && <Comparison current={metrics.acceptancePercent} previous={previous?.acceptancePercent} format="percent" />}</div>
          <div><dt className="text-[11px] text-muted-foreground">Taxa de recusa</dt><dd className="mt-1 font-mono text-sm tabular-nums">{metricText(metrics.declinePercent, 'percent')}</dd>{comparison && <Comparison current={metrics.declinePercent} previous={previous?.declinePercent} format="percent" />}</div>
        </dl>
      ) : <p className="mt-3 text-sm text-muted-foreground">Dados insuficientes</p>}
    </div>
  );
}

function DashboardContent({ data, period, onPeriodChange }: { data: BetaDashboard; period: Period; onPeriodChange: (value: Period) => void }) {
  const current = data.current;
  const previous = isMetrics(data.previous) ? data.previous : null;
  const compare = data.comparisonAvailable === true && previous !== null;
  const dateRange = periodRange(data.startDate, data.endDate);
  const betaStart = formatDate(data.betaStartDate);
  const previousRange = periodRange(data.previousStartDate, data.previousEndDate);
  const betaHasStarted = validDate(data.endDate) && validDate(data.betaStartDate) && data.endDate >= data.betaStartDate;

  const coreMetrics: { label: string; key: MetricKey; format?: MetricFormat; detail?: string }[] = [
    { label: 'Retornos', key: 'returns', detail: 'Piso concluído depois de um intervalo sem conclusão.' },
    { label: 'Intervalo médio até o retorno', key: 'averageReturnDays', format: 'days', detail: 'Média dos dias sem conclusão antes de cada retorno.' },
    { label: 'Participantes ativos', key: 'activeParticipants', detail: 'Matrícula vigente na Jornada e piso definido com item ativo.' },
    { label: 'Dias possíveis', key: 'possibleDays', detail: 'Dias elegíveis conforme matrícula e início do piso.' },
    { label: 'Check-ins registrados', key: 'daysWithCheckin', detail: 'Dias possíveis com um check-in registrado.' },
    { label: 'Check-ins sobre dias possíveis', key: 'checkinPercent', format: 'percent', detail: 'Dias com check-in divididos pelos dias possíveis.' },
    { label: 'Dias com piso concluído', key: 'daysWithFloorCompleted', detail: 'Dias em que todos os itens ativos do piso foram cumpridos.' },
    { label: 'Conclusão do piso', key: 'floorCompletedPercent', format: 'percent', detail: 'Dias com piso concluído divididos pelos dias possíveis.' },
  ];
  const supportMetrics: { label: string; key: MetricKey; format?: MetricFormat; detail?: string }[] = [
    { label: 'Mensagens de acompanhamento', key: 'friendMessages', detail: 'Mensagens diárias preparadas para participantes ativos.' },
    { label: 'Mensagens respondidas', key: 'friendMessagesResponded', detail: 'Mensagens com uma resposta rápida registrada.' },
    { label: 'Taxa de resposta', key: 'friendMessageResponsePercent', format: 'percent', detail: 'Mensagens respondidas divididas pelo total.' },
    { label: 'Respostas: deu certo', key: 'friendResponseDone', detail: 'Resposta rápida “Deu certo”.' },
    { label: 'Respostas: ainda não', key: 'friendResponseNotYet', detail: 'Resposta rápida “Ainda não”.' },
    { label: 'Respostas: quero conversar', key: 'friendResponseWantToTalk', detail: 'Resposta rápida na mensagem de acompanhamento.' },
    { label: 'Pedidos de conversa', key: 'wantToTalkRequests', detail: 'Pedidos no check-in ou na mensagem da Lua.' },
    { label: 'Check-ins difíceis', key: 'difficultCheckins', detail: 'Check-ins marcados como “Foi difícil”.' },
  ];
  const careMetrics: { label: string; key: MetricKey; format?: MetricFormat; detail?: string }[] = [
    { label: 'Pedidos de suporte', key: 'totalSupportRequests', detail: 'Pedidos de conversa mais check-ins difíceis.' },
    { label: 'Alertas de cuidado urgente', key: 'urgentCareAlerts', detail: 'Alertas urgentes registrados no período.' },
    { label: 'Tempo mediano até acolhimento', key: 'careClaimMedianMinutes', format: 'minutes', detail: 'Mediana entre criação e alguém assumir o alerta.' },
    { label: 'Maior tempo até acolhimento', key: 'careClaimMaxMinutes', format: 'minutes', detail: 'Maior intervalo entre criação e alguém assumir.' },
  ];
  const luaMetrics: { label: string; key: MetricKey; detail: string; format?: MetricFormat }[] = [
    { label: 'Conversas iniciadas com Lua', key: 'luaConversationsStarted', detail: 'Conversas únicas iniciadas no período.' },
    { label: 'Propostas de tarefa confirmadas', key: 'luaTaskProposalsConfirmed', detail: 'Propostas que a pessoa confirmou.' },
    { label: 'Propostas de tarefa canceladas', key: 'luaTaskProposalsCancelled', detail: 'Propostas que a pessoa cancelou.' },
    { label: 'Ligações com Lua', key: 'voiceCalls', detail: 'Ligações de voz encerradas no período.' },
    { label: 'Minutos de voz', key: 'voiceMinutes', detail: 'Duração agregada das ligações, em minutos.', format: 'minutes' },
  ];

  const latencyMetrics: { label: string; key: 'chatFirstText' | 'voiceFirstSpeech' | 'actionCompleted'; detail: string }[] = [
    { label: 'Primeira palavra no chat', key: 'chatFirstText', detail: 'Do envio da mensagem até o primeiro texto da Lua.' },
    { label: 'Primeira fala na ligação', key: 'voiceFirstSpeech', detail: 'Do fim da sua fala até a Lua começar a responder.' },
    { label: 'Ação concluída', key: 'actionCompleted', detail: 'Tempo para criar ou concluir o que você pediu.' },
  ];

  const renderMetric = (item: { label: string; key: MetricKey; format?: MetricFormat; detail?: string }) => (
    <MetricCard
      key={item.key}
      label={item.label}
      current={current[item.key]}
      previous={previous?.[item.key]}
      format={item.format}
      comparison={compare}
      detail={item.detail}
      featured={item.key === 'returns' || item.key === 'averageReturnDays'}
    />
  );

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Central LUME · leitura agregada"
        title="Beta Piso e Retorno"
        lead="Uma visão de tendências do ciclo, sem identificação de participantes."
      >
        <div className="flex flex-wrap gap-1 rounded-xl border border-border/80 bg-card/60 p-1" role="group" aria-label="Período do painel">
          {periodOptions.map((option) => (
            <button key={option.value} type="button" onClick={() => onPeriodChange(option.value)} data-testid={`button-beta-period-${option.value}`} aria-pressed={period === option.value} className={`min-h-10 rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${period === option.value ? 'bg-[hsl(var(--amber)/.13)] text-amber' : 'text-muted-foreground hover:bg-secondary/70 hover:text-foreground'}`}>
              {option.label}
            </button>
          ))}
        </div>
      </PageHeader>

      <BetaPanel title="Da intenção à ação" path={getGetExecutionSummaryQueryKey()[0]}>
        <ExecutionSection period={period} />
      </BetaPanel>

      <BetaPanel title="Custo da IA" path={getGetAiCostSummaryQueryKey()[0]}>
        <AiCostsSection />
      </BetaPanel>

      <div className="panel flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5" data-testid="text-beta-period-context">
        <div>
          <p className="eyebrow">Janela observada</p>
          <p className="mt-1 text-sm font-semibold">{betaHasStarted ? dateRange ?? 'Período indisponível' : betaStart ? `O beta começa em ${betaStart}.` : 'Período indisponível'}</p>
          <p className="mt-1 text-xs text-muted-foreground">{betaStart ? `Beta iniciado em ${betaStart}.` : 'Data de início do beta indisponível.'}</p>
        </div>
        <div className="max-w-md border-l-2 border-[hsl(var(--amber)/.45)] pl-3 text-sm leading-relaxed text-muted-foreground">
          {compare
            ? `Comparação com o período anterior${previousRange ? ` (${previousRange})` : ''}. As setas indicam variação, sem atribuir avaliação.`
            : 'A comparação aparece quando há um período anterior disponível.'}
        </div>
      </div>

      <Section title="Ritmo do ciclo" aside={<span className="eyebrow">piso · retorno</span>}>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{coreMetrics.map(renderMetric)}</div>
      </Section>

      <Section title="Acompanhamento" aside={<span className="eyebrow">respostas agregadas</span>}>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{supportMetrics.map(renderMetric)}</div>
      </Section>

      <div className="grid gap-5 xl:grid-cols-[1.2fr_.8fr]">
        <Section title="Ajustes de piso" aside={<span className="eyebrow">sugestões</span>}>
          <div className="grid gap-3 sm:grid-cols-2">
            <MetricCard label="Sugestões de ajuste" current={current.floorSuggestions} previous={previous?.floorSuggestions} comparison={compare} />
            <MetricCard label="Sugestões aceitas" current={current.floorSuggestionsAccepted} previous={previous?.floorSuggestionsAccepted} comparison={compare} />
            <MetricCard label="Sugestões recusadas" current={current.floorSuggestionsDeclined} previous={previous?.floorSuggestionsDeclined} comparison={compare} />
            <MetricCard label="Taxa de aceitação" current={current.floorSuggestionAcceptancePercent} previous={previous?.floorSuggestionAcceptancePercent} format="percent" comparison={compare} />
            <MetricCard label="Taxa de recusa" current={current.floorSuggestionDeclinePercent} previous={previous?.floorSuggestionDeclinePercent} format="percent" comparison={compare} />
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <SuggestionsBlock title="Mais leve" metrics={current.lighterSuggestions} previous={previous?.lighterSuggestions} comparison={compare} />
            <SuggestionsBlock title="Próximo passo" metrics={current.nextStepSuggestions} previous={previous?.nextStepSuggestions} comparison={compare} />
          </div>
        </Section>
        <Section title="Cuidado e suporte">
          <div className="grid gap-3 sm:grid-cols-2">{careMetrics.map(renderMetric)}</div>
        </Section>
      </div>

      <Section title="Uso da Lua" aside={<span className="eyebrow">totais do período</span>}>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{luaMetrics.map(renderMetric)}</div>
      </Section>

      <Section title="Velocidade da Lua" aside={<span className="eyebrow">média · 90% das vezes até</span>}>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {latencyMetrics.flatMap((item) => [
            <MetricCard
              key={`${item.key}-avg`}
              label={`${item.label} · média`}
              current={current.luaLatency?.[item.key]?.averageMs}
              previous={previous?.luaLatency?.[item.key]?.averageMs}
              format="milliseconds"
              comparison={compare}
              detail={item.detail}
            />,
            <MetricCard
              key={`${item.key}-p90`}
              label={`${item.label} · 90% das vezes até`}
              current={current.luaLatency?.[item.key]?.p90Ms}
              previous={previous?.luaLatency?.[item.key]?.p90Ms}
              format="milliseconds"
              comparison={compare}
              detail="Os casos mais lentos ficam acima deste tempo."
            />,
          ])}
        </div>
        {current.luaLatencyStages.length > 0 && (
          <details className="mt-4 rounded-xl border border-border/70">
            <summary className="cursor-pointer px-3 py-3 text-sm text-muted-foreground">Ver o tempo de cada etapa (detalhe técnico)</summary>
            <div className="overflow-x-auto border-t border-border/60">
            <table className="w-full min-w-[620px] text-left text-sm">
              <thead className="bg-card/70 text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">Etapa</th>
                  <th className="px-3 py-2 font-medium">Metade das vezes até</th>
                  <th className="px-3 py-2 font-medium">90% das vezes até</th>
                  <th className="px-3 py-2 text-right font-medium">Amostras</th>
                </tr>
              </thead>
              <tbody>
                {current.luaLatencyStages.map((stage) => (
                  <tr key={stage.metricName} className="border-t border-border/60">
                    <th className="px-3 py-2 font-normal">{latencyStageLabel(stage.metricName)}</th>
                    <td className="px-3 py-2 font-mono tabular-nums">{metricText(stage.p50Ms, 'milliseconds')}</td>
                    <td className="px-3 py-2 font-mono tabular-nums">{metricText(stage.p90Ms, 'milliseconds')}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{numberFormat.format(stage.samples)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </details>
        )}
      </Section>

      <BetaPanel title="Saúde do agendador" path={getGetSchedulerHealthQueryKey()[0]}>
        <SchedulerHealthSection />
      </BetaPanel>

      <p className="px-1 pb-2 text-xs leading-relaxed text-muted-foreground" data-testid="text-beta-privacy-note">
        Esta tela apresenta somente totais agregados. Não exibe nomes, identificadores, textos, compromissos, mensagens, imagens ou conteúdo de conversas.
      </p>
    </div>
  );
}

export default function BetaPage() {
  const [period, setPeriod] = useState<Period>('28d');
  const me = useGetMe();
  const authorized = ['admin', 'operational'].includes(me.data?.role ?? '');
  const dashboard = useGetBetaDashboard(
    { period },
    { query: { enabled: authorized, queryKey: getGetBetaDashboardQueryKey({ period }) } },
  );

  if (me.isLoading) return <BetaSkeleton />;
  if (me.isError || !me.data) return <ErrorState message="Não foi possível confirmar o acesso à Central." onRetry={() => void me.refetch()} />;
  if (!authorized) {
    return (
      <div className="space-y-5">
        <PageHeader eyebrow="Central LUME" title="Beta Piso e Retorno" />
        <EmptyState title="Visão restrita à equipe de operação">
          Este painel apresenta apenas indicadores agregados para pessoas autorizadas.
        </EmptyState>
      </div>
    );
  }
  if (dashboard.isLoading) return <BetaSkeleton />;
  if (dashboard.isError || !dashboard.data) return <ErrorState onRetry={() => void dashboard.refetch()} />;

  if (!isMetrics(dashboard.data.current)) {
    return <ErrorState message="Os indicadores deste período não estão disponíveis em um formato válido." onRetry={() => void dashboard.refetch()} />;
  }

  return <DashboardContent data={dashboard.data} period={period} onPeriodChange={setPeriod} />;
}
