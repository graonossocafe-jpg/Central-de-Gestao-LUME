import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Bell, BellOff, CalendarClock, LoaderCircle, RotateCcw, Sparkles, X } from 'lucide-react';
import {
  getListLuaApproachesQueryKey,
  getListLuaEpisodesQueryKey,
  getListLuaMemoriesQueryKey,
  useAnswerLuaApproach,
  useListLuaApproaches,
  useSetLuaApproachSettings,
  type LuaApproach,
  type LuaApproachSettings,
} from '@workspace/api-client-react';
import { openLua } from '@/lib/lua-bus';
import { currentPushSubscription, disablePush, enablePush, pushSupport } from '@/lib/lua-push';

const KIND_ICON = { checkin: Sparkles, agenda: CalendarClock, retomada: RotateCcw } as const;

/** One approach from the Lua: what she came to ask, answered with a tap. */
function ApproachCard({ approach, highlighted }: { approach: LuaApproach; highlighted: boolean }) {
  const qc = useQueryClient();
  const answer = useAnswerLuaApproach();
  const [reply, setReply] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const Icon = KIND_ICON[approach.kind];

  const send = (action: string) => {
    setError(null);
    void answer.mutateAsync({ id: approach.id, data: { action } }).then((result) => {
      if (result.openLua) openLua({ prompt: result.openLua.prompt, taskId: result.openLua.taskId ?? undefined, send: true, mode: 'conversa' });
      if (result.message) setReply(result.message);
      const refresh = () => {
        void qc.invalidateQueries({ queryKey: getListLuaApproachesQueryKey() });
        void qc.invalidateQueries({ queryKey: getListLuaEpisodesQueryKey() });
        void qc.invalidateQueries({ queryKey: getListLuaMemoriesQueryKey() });
      };
      // A short answer from the Lua stays a moment before the card leaves.
      if (result.message) window.setTimeout(refresh, 2600); else refresh();
    }).catch(() => setError('Não consegui registrar agora. Tenta de novo?'));
  };

  return <article className={`lua-approach${highlighted ? ' is-highlighted' : ''}`} data-testid={`lua-approach-${approach.kind}`} id={`abordagem-${approach.id}`}>
    <div className="lua-approach-head">
      <span className="lua-document-icon"><Icon className="h-4 w-4" aria-hidden="true" /></span>
      <span className="min-w-0 flex-1">
        <span className="lua-document-kind">Lua · {approach.title}</span>
        <span className="mt-1 block text-[15px] leading-snug text-foreground">{reply ?? approach.text}</span>
      </span>
      {!reply && <button type="button" className="lua-icon-button" aria-label="Dispensar" disabled={answer.isPending} onClick={() => send('dispensar')}><X className="h-4 w-4" /></button>}
    </div>
    {!reply && <div className="lua-choices">
      {approach.actions.map((action) => <button key={action.id} type="button" disabled={answer.isPending}
        className={action.primary ? 'lua-choice lua-choice-primary' : 'lua-choice'} onClick={() => send(action.id)} data-testid={`button-approach-${action.id}`}>
        {action.label}
      </button>)}
    </div>}
    {!reply && <button type="button" className="lua-approach-off" disabled={answer.isPending} onClick={() => send('desligar')}>Não me chame para isso</button>}
    {error && <p className="mt-2 text-xs text-destructive" role="alert">{error}</p>}
  </article>;
}

/** The approaches waiting for an answer, on the home screen. Checked again every minute and when the app comes back. */
export function LuaApproachCards({ enabled }: { enabled: boolean }) {
  const approaches = useListLuaApproaches({ query: {
    queryKey: getListLuaApproachesQueryKey(), enabled, refetchInterval: 60_000, refetchOnWindowFocus: true, retry: false, staleTime: 20_000,
  } });
  const [highlight] = useState(() => new URLSearchParams(window.location.search).get('abordagem'));
  const items = approaches.data?.items ?? [];
  useEffect(() => {
    if (!highlight || !items.some((item) => item.id === highlight)) return;
    document.getElementById(`abordagem-${highlight}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [highlight, items]);
  if (!enabled || !items.length) return null;
  return <section className="lua-approaches" aria-label="A Lua veio falar com você" data-testid="lua-approaches">
    {items.map((item) => <ApproachCard key={item.id} approach={item} highlighted={item.id === highlight} />)}
  </section>;
}

const KINDS: Array<{ key: keyof LuaApproachSettings; title: string; text: string }> = [
  { key: 'checkin', title: 'Voltar no horário combinado', text: 'Quando vocês combinam um horário, a Lua aparece perguntando se você começou.' },
  { key: 'agenda', title: 'Compromisso chegando', text: 'Umas duas horas antes de uma reunião do seu Google Agenda, ela oferece preparar a pauta.' },
  { key: 'retomada', title: 'Retomar sem culpa', text: 'Quando algo ficou parado há dias, ela convida a voltar com 2 minutos. No máximo uma vez por dia.' },
];

/** "Avisos da Lua" in Configurações: each kind on or off, and notices in this browser. */
export function LuaNoticesPanel() {
  const qc = useQueryClient();
  const approaches = useListLuaApproaches({ query: { queryKey: getListLuaApproachesQueryKey(), retry: false } });
  const save = useSetLuaApproachSettings();
  const [here, setHere] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const support = pushSupport();
  const push = approaches.data?.push;

  useEffect(() => { void currentPushSubscription().then((subscription) => setHere(Boolean(subscription))).catch(() => setHere(false)); }, []);

  const toggle = (key: keyof LuaApproachSettings, value: boolean) => {
    setMessage(null);
    void save.mutateAsync({ data: { [key]: value } })
      .then(() => qc.invalidateQueries({ queryKey: getListLuaApproachesQueryKey() }))
      .catch(() => setMessage('Não consegui salvar agora. Tenta de novo.'));
  };

  const turnOnHere = async () => {
    if (!push?.publicKey) return;
    setBusy(true); setMessage(null);
    try {
      const ok = await enablePush(push.publicKey);
      setHere(ok);
      setMessage(ok ? 'Pronto. Neste aparelho a Lua avisa com uma frase curta, sem mostrar o que vocês combinaram.' : 'Os avisos não foram permitidos. Dá para mudar nas configurações do navegador.');
      void qc.invalidateQueries({ queryKey: getListLuaApproachesQueryKey() });
    } catch {
      setMessage('Não consegui ligar os avisos neste navegador.');
    } finally {
      setBusy(false);
    }
  };

  const turnOffHere = async () => {
    setBusy(true); setMessage(null);
    await disablePush();
    setHere(false); setBusy(false);
    void qc.invalidateQueries({ queryKey: getListLuaApproachesQueryKey() });
  };

  if (approaches.isLoading) return <p className="mt-4 flex items-center gap-2 text-sm text-muted-foreground"><LoaderCircle className="h-4 w-4 animate-spin" />Abrindo…</p>;
  if (approaches.isError || !approaches.data) return <p role="alert" className="mt-4 text-sm text-destructive">Não consegui abrir os avisos agora.</p>;
  const settings = approaches.data.settings;

  return <div className="lua-notices" data-testid="lua-notices">
    {KINDS.map((kind) => <label key={kind.key} className="lua-episode-switch">
      <span className="min-w-0">
        <span className="block text-sm font-medium">{kind.title}</span>
        <span className="block text-xs leading-relaxed text-muted-foreground">{kind.text}</span>
      </span>
      <input type="checkbox" role="switch" className="lua-switch" checked={settings[kind.key]} disabled={save.isPending}
        onChange={(event) => toggle(kind.key, event.target.checked)} data-testid={`switch-approach-${kind.key}`} />
    </label>)}
    <p className="mt-3 text-xs leading-relaxed text-muted-foreground">A Lua chega no máximo duas vezes por dia por conta própria, nunca de madrugada, e não aparece cobrando quando o dia está pesado.</p>

    <div className="lua-notices-device">
      <p className="flex items-center gap-1.5 text-sm font-medium">{here ? <Bell className="h-4 w-4 text-amber" aria-hidden="true" /> : <BellOff className="h-4 w-4 text-muted-foreground" aria-hidden="true" />}Avisos neste aparelho</p>
      {!push?.configured ? <p className="mt-1 text-xs text-muted-foreground">Os avisos fora do app ainda não foram ativados pela equipe. Dentro da Central a Lua aparece normalmente.</p>
        : support === 'iphone_tela_inicial' ? <p className="mt-1 text-xs leading-relaxed text-muted-foreground">No iPhone, os avisos funcionam com a Central na Tela de Início: toque em Compartilhar, depois em "Adicionar à Tela de Início", abra a Central por lá e volte aqui.</p>
          : support === 'sem_suporte' ? <p className="mt-1 text-xs text-muted-foreground">Este navegador não recebe avisos. Dentro da Central a Lua aparece normalmente.</p>
            : support === 'bloqueado' ? <p className="mt-1 text-xs text-muted-foreground">Os avisos estão bloqueados para a Central nas configurações deste navegador.</p>
              : here ? <div className="mt-2 flex flex-wrap items-center gap-3"><span className="text-xs text-muted-foreground">Ligados. O aviso só diz que a Lua quer falar, nunca o conteúdo.</span><button type="button" className="lua-text-button" disabled={busy} onClick={() => void turnOffHere()}>Desligar aqui</button></div>
                : <div className="mt-2"><button type="button" className="lua-document-download" disabled={busy || here === null} onClick={() => void turnOnHere()} data-testid="button-enable-push"><Bell className="h-3.5 w-3.5" aria-hidden="true" />{busy ? 'Ligando…' : 'Avisar neste aparelho'}</button></div>}
    </div>
    {message && <p className="mt-2 text-xs text-muted-foreground" role="status">{message}</p>}
  </div>;
}
