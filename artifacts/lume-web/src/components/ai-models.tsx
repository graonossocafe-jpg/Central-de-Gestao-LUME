import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  getGetAiModelsQueryKey,
  useGetAiModels,
  useSetAiModel,
  type AiCostSummary,
  type AiModelSettings,
  type SetAiModelInput,
} from '@workspace/api-client-react';
import { modelLabel, PURPOSE_LABEL, usd } from '@/lib/ai-labels';

type Use = AiModelSettings['purposes'][number];
type Simulation = AiCostSummary['simulations'][number];

const price = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'USD' });
const when = (value: string) => new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }).format(new Date(value));
const buttonClass = 'min-h-10 rounded-lg border border-border px-3 text-xs font-semibold hover:bg-secondary/60 disabled:cursor-not-allowed disabled:opacity-45';

function UseRow({ use, simulation, canChange, busy, onChange }: {
  use: Use;
  simulation?: Simulation;
  canChange: boolean;
  busy: boolean;
  onChange: (change: SetAiModelInput) => void;
}) {
  const [picked, setPicked] = useState(use.mine ?? use.everyone);
  const [confirming, setConfirming] = useState(false);
  const name = PURPOSE_LABEL[use.purpose] ?? use.purpose;
  const simulated = simulation?.options.find((option) => option.model === picked);
  const option = use.options.find((item) => item.model === picked);
  return (
    <li className="border-t border-border/50 py-3.5" data-testid={`ai-model-${use.purpose}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span className="text-sm font-semibold">{name}</span>
        <span className="text-xs text-muted-foreground">
          Para todos: <strong className="text-foreground">{modelLabel(use.everyone)}</strong>
          {use.mine && <> · Na sua conta: <strong className="text-amber">{modelLabel(use.mine)} (teste)</strong></>}
        </span>
      </div>
      {canChange && (
        <>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <select
              value={picked}
              disabled={busy}
              onChange={(event) => { setPicked(event.target.value); setConfirming(false); }}
              aria-label={`Modelo para ${name}`}
              className="min-h-10 rounded-lg border border-border bg-background px-2.5 text-sm"
            >
              {use.options.map((item) => <option key={item.model} value={item.model}>{item.label}{item.model === use.defaultModel ? ' (padrão)' : ''}</option>)}
            </select>
            {use.testable && (
              <button type="button" className={buttonClass} disabled={busy || picked === (use.mine ?? use.everyone)} onClick={() => onChange({ purpose: use.purpose, audience: 'eu', model: picked })}>
                Testar só comigo
              </button>
            )}
            <button type="button" className={buttonClass} disabled={busy || picked === use.everyone} onClick={() => setConfirming(true)}>
              Usar para todos
            </button>
            {use.mine && (
              <button type="button" className={buttonClass} disabled={busy} onClick={() => onChange({ purpose: use.purpose, audience: 'eu', model: null })}>
                Encerrar meu teste
              </button>
            )}
          </div>
          {confirming && (
            <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-[hsl(var(--amber)/.4)] p-2.5 text-sm" role="alert">
              <span className="mr-auto">Trocar para {modelLabel(picked)} na conta de todos os Iluminados?</span>
              <button type="button" className={buttonClass} disabled={busy} onClick={() => { setConfirming(false); onChange({ purpose: use.purpose, audience: 'todos', model: picked === use.defaultModel ? null : picked }); }}>Trocar para todos</button>
              <button type="button" className={buttonClass} onClick={() => setConfirming(false)}>Cancelar</button>
            </div>
          )}
          {option && (
            <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
              {price.format(option.inputUsd)} por milhão de tokens {use.purpose === 'voz' ? 'ouvidos' : 'lidos'} e {price.format(option.outputUsd)} por milhão {use.purpose === 'voz' ? 'falados' : 'escritos'}.
              {simulation && simulated && ` O uso deste período, com os mesmos tokens, custaria ${usd(simulated.costUsd)}; custou ${usd(simulation.currentUsd)}.`}
            </p>
          )}
        </>
      )}
    </li>
  );
}

export function AiModels({ simulations }: { simulations: AiCostSummary['simulations'] }) {
  const qc = useQueryClient();
  const settings = useGetAiModels({ query: { queryKey: getGetAiModelsQueryKey() } });
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const change = useSetAiModel({
    mutation: {
      onSuccess: (updated, { data }) => {
        qc.setQueryData(getGetAiModelsQueryKey(), updated);
        const now = updated.purposes.find((item) => item.purpose === data.purpose);
        const name = PURPOSE_LABEL[data.purpose] ?? data.purpose;
        setMessage({
          text: data.audience === 'todos'
            ? `Pronto. ${name} usa ${modelLabel(now?.everyone ?? '')} para todos.`
            : data.model ? `Pronto. ${name} usa ${modelLabel(data.model)} só na sua conta.` : `Teste encerrado. ${name} voltou ao modelo de todos.`,
        });
      },
      onError: () => setMessage({ text: 'Não consegui trocar agora. Nada mudou; tente de novo.', error: true }),
    },
  });
  if (settings.isLoading) return null;
  if (settings.isError || !settings.data) return <p className="text-sm text-muted-foreground">Não foi possível carregar os modelos agora.</p>;
  const data = settings.data;
  return (
    <div className="rounded-xl border border-border/70 bg-background/25 p-3.5" data-testid="ai-models">
      <h3 className="text-sm font-semibold">Trocar o modelo da Lua</h3>
      <p className="mb-3 mt-1 text-xs leading-relaxed text-muted-foreground">
        {data.canChange
          ? 'Vale em até um minuto, sem publicar. Teste primeiro na sua conta. Se a OpenAI recusar o modelo escolhido numa resposta por escrito, a Lua responde com o padrão.'
          : 'Só a conta dona da Central troca o modelo.'}
      </p>
      {message && <p role={message.error ? 'alert' : 'status'} className={`mb-3 text-sm ${message.error ? 'text-destructive' : 'text-amber'}`}>{message.text}</p>}
      <ul>
        {data.purposes.map((use) => (
          <UseRow
            key={`${use.purpose}:${use.everyone}:${use.mine ?? ''}`}
            use={use}
            simulation={simulations.find((item) => item.purpose === use.purpose)}
            canChange={data.canChange}
            busy={change.isPending}
            onChange={(input) => { setMessage(null); change.mutate({ data: input }); }}
          />
        ))}
      </ul>
      <p className="border-t border-border/50 pt-3 text-[11px] leading-relaxed text-muted-foreground">
        A verificação de cuidado não troca por aqui: é ela que percebe quando alguém não está bem, e mudar exige um teste próprio. O ditado também fica no modelo atual.
      </p>
      {data.changes.length > 0 && (
        <details className="mt-3 text-xs text-muted-foreground">
          <summary className="cursor-pointer py-1 font-semibold">Últimas trocas</summary>
          <ul className="mt-1 space-y-1">
            {data.changes.map((item) => (
              <li key={`${item.changedAt}:${item.purpose}`}>
                {when(item.changedAt)} · {PURPOSE_LABEL[item.purpose] ?? item.purpose} · {item.audience === 'todos' ? 'para todos' : 'só na sua conta'} · {item.model ? modelLabel(item.model) : item.audience === 'todos' ? 'voltou ao padrão' : 'teste encerrado'}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
