import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { LoaderCircle, MessageCircle, Trash2 } from 'lucide-react';
import {
  getListLuaEpisodesQueryKey,
  getListLuaMemoriesQueryKey,
  useClearLuaEpisodes,
  useDeleteLuaEpisode,
  useListLuaEpisodes,
  useSetLuaEpisodeSettings,
  useUpdateLuaEpisode,
  type LuaEpisode,
  type LuaEpisodeState,
} from '@workspace/api-client-react';

const dayLabel = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short', timeZone: 'America/Sao_Paulo' });

/** Plain words for each state. "Sem notícia" is never a failure: the person may have done it elsewhere. */
export const EPISODE_STATE_LABEL: Record<LuaEpisodeState, string> = {
  planejada: 'Combinado',
  iniciada: 'Começou',
  realizada: 'Feito',
  parcial: 'Fez uma parte',
  nao_realizada: 'Não rolou',
  pausada: 'Pausado',
  sem_informacao: 'Sem notícia',
};

const CORRECTIONS: LuaEpisodeState[] = ['realizada', 'parcial', 'iniciada', 'nao_realizada', 'planejada'];

function EpisodeItem({ episode, onChanged }: { episode: LuaEpisode; onChanged: () => void }) {
  const update = useUpdateLuaEpisode();
  const remove = useDeleteLuaEpisode();
  const [error, setError] = useState<string | null>(null);
  const how = episode.confirmedBy === 'central' ? ' · a Central viu' : '';
  return <article className="lua-memory-item" data-testid={`lua-episode-${episode.id}`}>
    <div className="min-w-0 flex-1">
      <p className="text-sm font-medium leading-snug text-foreground">{episode.intention}</p>
      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">Passo: {episode.nextStep}</p>
      {episode.strategyName && <p className="mt-0.5 text-xs text-muted-foreground">Jeito: {episode.strategyName}</p>}
      {episode.outcome && <p className="mt-0.5 text-xs text-foreground/80">“{episode.outcome}”</p>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className={`lua-episode-state lua-episode-${episode.state}`}>{EPISODE_STATE_LABEL[episode.state]}</span>
        <span className="text-[11px] text-muted-foreground">{dayLabel.format(new Date(episode.createdAt))}{how}</span>
        <label className="sr-only" htmlFor={`episode-state-${episode.id}`}>Corrigir como foi</label>
        <select
          id={`episode-state-${episode.id}`}
          className="lua-episode-correct"
          value=""
          disabled={update.isPending}
          onChange={(event) => {
            const state = event.target.value as LuaEpisodeState;
            if (!state) return;
            setError(null);
            void update.mutateAsync({ id: episode.id, data: { state } }).then(onChanged)
              .catch(() => setError('Não consegui corrigir agora.'));
          }}
        >
          <option value="">Corrigir…</option>
          {CORRECTIONS.filter((state) => state !== episode.state).map((state) => <option key={state} value={state}>{EPISODE_STATE_LABEL[state]}</option>)}
        </select>
      </div>
      {error && <p role="alert" className="mt-1 text-xs text-destructive">{error}</p>}
    </div>
    <button
      type="button"
      className="lua-memory-delete"
      aria-label={`Apagar: ${episode.intention}`}
      disabled={remove.isPending}
      onClick={() => {
        setError(null);
        void remove.mutateAsync({ id: episode.id }).then(onChanged).catch(() => setError('Não consegui apagar agora.'));
      }}
    >
      <Trash2 className="h-4 w-4" />
    </button>
  </article>;
}

/** "Seu jeito que funciona": the person's own episodes, the switch for recording them, and erase. */
export function LuaEpisodesPanel() {
  const qc = useQueryClient();
  const episodes = useListLuaEpisodes({ query: { queryKey: getListLuaEpisodesQueryKey() } });
  const settings = useSetLuaEpisodeSettings();
  const clear = useClearLuaEpisodes();
  const [confirmAll, setConfirmAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const items = episodes.data?.items ?? [];
  const enabled = episodes.data?.enabled ?? true;
  const refresh = () => Promise.all([
    qc.invalidateQueries({ queryKey: getListLuaEpisodesQueryKey() }),
    qc.invalidateQueries({ queryKey: getListLuaMemoriesQueryKey() }),
  ]);
  const done = items.filter((item) => item.state === 'realizada' || item.state === 'parcial').length;

  return <>
    <label className="lua-episode-switch">
      <span className="min-w-0">
        <span className="block text-sm font-medium">Registrar o que funciona pra mim</span>
        <span className="block text-xs leading-relaxed text-muted-foreground">
          {enabled
            ? 'Ligado. Quando você combina um passo com a Lua, ela anota a intenção, o jeito e como foi. A equipe vê só números somados do grupo.'
            : 'Desligado. A Lua ajuda do mesmo jeito, só não anota nem consulta esse histórico.'}
        </span>
      </span>
      <input
        type="checkbox"
        role="switch"
        className="lua-switch"
        checked={enabled}
        disabled={settings.isPending || episodes.isLoading}
        onChange={(event) => {
          setError(null);
          void settings.mutateAsync({ data: { enabled: event.target.checked } }).then(refresh)
            .catch(() => setError('Não consegui mudar agora. Tente de novo.'));
        }}
        data-testid="switch-lua-episodes"
      />
    </label>

    <div className="lua-memory-list">
      {episodes.isLoading && <p className="flex items-center gap-2 text-sm text-muted-foreground"><LoaderCircle className="h-4 w-4 animate-spin" />Abrindo…</p>}
      {episodes.isError && <p role="alert" className="text-sm text-destructive">Não consegui abrir agora. Tente de novo em instantes.</p>}
      {!episodes.isLoading && !episodes.isError && items.length === 0 && (
        <p className="lua-memory-empty"><MessageCircle className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />Ainda vazio. Quando você e a Lua combinarem um próximo passo, ele aparece aqui, com o jeito que você tentou e como foi.</p>
      )}
      {items.map((episode) => <EpisodeItem key={episode.id} episode={episode} onChanged={() => { void refresh(); }} />)}
    </div>

    {error && <p role="alert" className="mt-3 text-xs text-destructive">{error}</p>}
    {items.length > 0 && (
      <footer className="mt-4 flex items-center justify-between gap-3 border-t border-border/60 pt-3">
        <p className="text-[11px] text-muted-foreground">{items.length} {items.length === 1 ? 'combinado' : 'combinados'} · {done} com avanço</p>
        {confirmAll ? (
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">Apagar todos?</span>
            <button type="button" className="lua-text-button" onClick={() => setConfirmAll(false)}>Cancelar</button>
            <button
              type="button"
              className="rounded-full bg-destructive/90 px-3 py-1.5 text-xs font-semibold text-destructive-foreground disabled:opacity-60"
              disabled={clear.isPending}
              onClick={() => {
                setError(null);
                void clear.mutateAsync().then(() => { setConfirmAll(false); return refresh(); })
                  .catch(() => setError('Não consegui apagar agora. Tente de novo.'));
              }}
              data-testid="button-lua-episodes-clear"
            >
              {clear.isPending ? 'Apagando…' : 'Apagar todos'}
            </button>
          </div>
        ) : (
          <button type="button" className="lua-text-button" onClick={() => setConfirmAll(true)}>Apagar todos</button>
        )}
      </footer>
    )}
  </>;
}
