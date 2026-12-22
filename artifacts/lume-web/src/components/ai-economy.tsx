import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  getGetAiEconomyQueryKey, useGetAiEconomy, useSetAiEconomy, type AiEconomySettings, type SetAiEconomyInput,
} from '@workspace/api-client-react';
import { usd } from '@/lib/ai-labels';

type Mode = SetAiEconomyInput['mode'];

const MODES: { value: Mode; label: string; hint: string }[] = [
  { value: 'automatico', label: 'Automático', hint: 'Fica ligada. Se a OpenAI recusar várias mensagens seguidas, se houver falhas, se a Lua ficar lenta ou se o desconto não vier, a Central desliga sozinha e avisa você.' },
  { value: 'ligado', label: 'Sempre ligada', hint: 'A Central não desliga sozinha. Uma mensagem recusada ainda é respondida do jeito de antes.' },
  { value: 'desligado', label: 'Desligada', hint: 'A Lua responde exatamente como antes, pelo preço de antes.' },
];
const REASON: Record<string, string> = {
  recusas: 'a OpenAI recusou 5 mensagens seguidas nesse formato. Todas foram respondidas do jeito de antes.',
  falhas: 'metade das últimas 10 chamadas falhou.',
  lentidao: 'as respostas ficaram bem mais lentas do que antes.',
  sem_desconto: 'o desconto da OpenAI não estava vindo.',
};
const SIGNAL: Record<string, string> = {
  propostas: 'Propostas da Lua que as pessoas confirmam',
  combinados: 'Combinados que as pessoas fazem, no todo ou em parte',
};
const when = (value: string) => new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }).format(new Date(value));
const modeLabel = (mode: string) => MODES.find((item) => item.value === mode)?.label ?? mode;
const messages = (count: number) => `${count} ${count === 1 ? 'mensagem' : 'mensagens'}`;

function Status({ data }: { data: AiEconomySettings }) {
  if (data.pausedReason) {
    return (
      <p role="alert" data-testid="ai-economy-paused" className="mt-3 rounded-lg border border-[hsl(var(--amber)/.4)] p-2.5 text-sm">
        A Central desligou a economia{data.changedAt ? ` em ${when(data.changedAt)}` : ''}: {REASON[data.pausedReason] ?? 'algo saiu do esperado.'} A Lua continua respondendo normalmente.
      </p>
    );
  }
  return <p className="mt-3 text-sm" data-testid="ai-economy-status">{data.active ? <>A economia está <strong className="text-amber">ligada</strong>.</> : <>A economia está <strong>desligada</strong>.</>}</p>;
}

function Refused({ count }: { count: number }) {
  if (!count) return null;
  return <p className="mt-2 text-xs text-amber" data-testid="ai-economy-refused">A OpenAI recusou {messages(count)} nesse formato nos últimos 28 dias. {count === 1 ? 'Ela foi respondida' : 'Elas foram respondidas'} do jeito de antes.</p>;
}

function Result({ data }: { data: AiEconomySettings }) {
  const { before, now } = data;
  if (now.usd == null) return <p className="mt-2 text-xs text-muted-foreground">O resultado aparece depois das próximas mensagens.</p>;
  const cut = before.usd ? Math.round((1 - now.usd / before.usd) * 100) : null;
  return (
    <div className="mt-2 text-sm" data-testid="ai-economy-result">
      <p>
        Por mensagem: {before.usd != null && <><span className="tabular-nums">{usd(before.usd)}</span> do jeito de antes, </>}
        <strong className="tabular-nums">{usd(now.usd)}</strong> com a economia
        {cut != null && (cut > 0 ? ` (${cut}% mais barato)` : ' (ainda sem ganho)')}.
      </p>
      <p className="mt-1 text-[11px] text-muted-foreground">
        Últimos 28 dias: {messages(now.messages)} com a economia{before.usd != null && ` e ${messages(before.messages)} sem ela`}.
        {data.discountedPercent != null && ` ${data.discountedPercent}% do que a Lua leu veio com desconto.`}
        {now.messages < 20 && ' Com poucas mensagens, ainda não dá para concluir.'}
      </p>
    </div>
  );
}

function Signals({ data }: { data: AiEconomySettings }) {
  if (!data.signals.length) return null;
  return (
    <div className="mt-3 border-t border-border/50 pt-3">
      <h4 className="text-xs font-semibold">A Lua mudou de jeito?</h4>
      <ul className="mt-1.5 space-y-1 text-xs text-muted-foreground" data-testid="ai-economy-signals">
        {data.signals.map((item) => {
          const known = item.beforePercent != null && item.nowPercent != null;
          const fell = known && item.beforePercent! - item.nowPercent! >= 15;
          return (
            <li key={item.key}>
              {SIGNAL[item.key]}: {known
                ? <strong className={fell ? 'text-amber' : 'text-foreground'}>{item.beforePercent}% antes, {item.nowPercent}% agora{fell ? ' · vale olhar' : ''}</strong>
                : 'ainda são poucos dados para comparar'}
            </li>
          );
        })}
      </ul>
      <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">Isto nunca desliga nada sozinho: com poucas pessoas, uma semana difícil já muda o número. Quem decide é você.</p>
    </div>
  );
}

export function AiEconomy() {
  const qc = useQueryClient();
  const settings = useGetAiEconomy({ query: { queryKey: getGetAiEconomyQueryKey() } });
  const [failed, setFailed] = useState(false);
  const change = useSetAiEconomy({
    mutation: {
      onSuccess: (updated) => { qc.setQueryData(getGetAiEconomyQueryKey(), updated); void qc.invalidateQueries({ queryKey: ['/api/lume/notifications'] }); },
      onError: () => setFailed(true),
    },
  });
  if (settings.isLoading) return null;
  if (settings.isError || !settings.data) return <p className="text-sm text-muted-foreground">Não foi possível carregar a economia da Lua agora.</p>;
  const data = settings.data;
  const choose = (mode: Mode) => { setFailed(false); change.mutate({ data: { mode } }); };
  return (
    <div className="rounded-xl border border-border/70 bg-background/25 p-3.5" data-testid="ai-economy">
      <h3 className="text-sm font-semibold">Economia da Lua</h3>
      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
        A OpenAI guarda o que a Lua lê sempre igual, como a personalidade e as regras, e cobra menos para ler de novo. O modelo e os textos são os mesmos. Vale para a conversa por escrito.
      </p>
      <Status data={data} />
      {data.canChange ? (
        <>
          <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Economia da Lua">
            {MODES.map((item) => (
              <button
                key={item.value}
                type="button"
                disabled={change.isPending}
                aria-pressed={data.mode === item.value}
                data-testid={`button-ai-economy-${item.value}`}
                onClick={() => { if (data.mode !== item.value || data.pausedReason) choose(item.value); }}
                className={`min-h-10 rounded-lg border px-3 text-xs font-semibold disabled:opacity-45 ${data.mode === item.value ? 'border-[hsl(var(--amber)/.5)] bg-[hsl(var(--amber)/.13)] text-amber' : 'border-border hover:bg-secondary/60'}`}
              >
                {item.value === 'automatico' && data.pausedReason ? 'Ligar de novo no automático' : item.label}
              </button>
            ))}
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">{MODES.find((item) => item.value === data.mode)?.hint} A troca vale a partir da próxima mensagem, sem publicar.</p>
        </>
      ) : <p className="mt-2 text-xs text-muted-foreground">Só a conta dona da Central muda isto.</p>}
      {failed && <p role="alert" className="mt-2 text-sm text-destructive">Não consegui trocar agora. Nada mudou; tente de novo.</p>}
      <Result data={data} />
      <Refused count={data.refused} />
      <Signals data={data} />
      {data.changes.length > 0 && (
        <details className="mt-3 text-xs text-muted-foreground">
          <summary className="cursor-pointer py-1 font-semibold">Últimas mudanças</summary>
          <ul className="mt-1 space-y-1">
            {data.changes.map((item) => (
              <li key={item.changedAt}>{when(item.changedAt)} · {item.pausedReason ? `A Central desligou: ${REASON[item.pausedReason] ?? 'algo saiu do esperado.'}` : modeLabel(item.mode)}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
