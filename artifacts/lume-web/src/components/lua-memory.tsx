import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Bell, BookHeart, Footprints, LoaderCircle, MessageCircle, Phone, Trash2, X } from 'lucide-react';
import {
  getListLuaMemoriesQueryKey,
  useClearLuaMemories,
  useDeleteLuaMemory,
  useListLuaMemories,
} from '@workspace/api-client-react';
import { LuaEpisodesPanel } from '@/components/lua-episodes';
import { LuaNoticesPanel } from '@/components/lua-approaches';

const dayLabel = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short', timeZone: 'America/Sao_Paulo' });

/** "O que a Lua lembra": the person's own notebook, where every memory can be read and erased. */
export function LuaMemoryDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const memories = useListLuaMemories({ query: { queryKey: getListLuaMemoriesQueryKey() } });
  const removeOne = useDeleteLuaMemory();
  const removeAll = useClearLuaMemories();
  const [confirmAll, setConfirmAll] = useState(false);
  const [tab, setTab] = useState<'lembrancas' | 'jeito' | 'avisos'>('lembrancas');
  const [error, setError] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const items = memories.data?.items ?? [];

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const refresh = () => qc.invalidateQueries({ queryKey: getListLuaMemoriesQueryKey() });

  return createPortal(
    <div className="lua-memory-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="lua-memory" role="dialog" aria-modal="true" aria-labelledby="lua-memory-title" data-testid="dialog-lua-memory">
        <header className="flex items-start justify-between gap-3">
          <div>
            <p className="lua-kicker flex items-center gap-1.5"><BookHeart className="h-3.5 w-3.5" aria-hidden="true" />Caderno da Lua</p>
            <h2 id="lua-memory-title" className="font-display mt-1 text-2xl leading-tight">{tab === 'lembrancas' ? 'O que a Lua lembra' : tab === 'jeito' ? 'Seu jeito que funciona' : 'Quando a Lua vem até você'}</h2>
            <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
              {tab === 'lembrancas'
                ? 'O que ela guarda das suas conversas para continuar de onde vocês pararam, inclusive o que você contar da sua saúde. Só você vê. Apague o que quiser, quando quiser.'
                : tab === 'jeito'
                  ? 'O que você combinou de fazer, o jeito que tentou e como foi. A Lua usa isso para lembrar o que dá certo pra você. Só você vê, corrige e apaga.'
                  : 'Escolha em que momentos a Lua pode puxar conversa. Desligar vale na hora.'}
            </p>
          </div>
          <button ref={closeRef} type="button" aria-label="Fechar" onClick={onClose} className="lua-icon-button"><X className="h-4 w-4" /></button>
        </header>

        <div className="lua-memory-tabs" role="tablist" aria-label="Caderno da Lua">
          <button type="button" role="tab" aria-selected={tab === 'lembrancas'} className="lua-memory-tab" onClick={() => setTab('lembrancas')} data-testid="tab-lua-memories"><BookHeart className="h-3.5 w-3.5" aria-hidden="true" />Lembranças</button>
          <button type="button" role="tab" aria-selected={tab === 'jeito'} className="lua-memory-tab" onClick={() => setTab('jeito')} data-testid="tab-lua-episodes"><Footprints className="h-3.5 w-3.5" aria-hidden="true" />Seu jeito que funciona</button>
          <button type="button" role="tab" aria-selected={tab === 'avisos'} className="lua-memory-tab" onClick={() => setTab('avisos')} data-testid="tab-lua-notices"><Bell className="h-3.5 w-3.5" aria-hidden="true" />Avisos</button>
        </div>

        {tab === 'avisos' ? <LuaNoticesPanel /> : tab === 'jeito' ? <LuaEpisodesPanel /> : <>
        <div className="lua-memory-list">
          {memories.isLoading && <p className="flex items-center gap-2 text-sm text-muted-foreground"><LoaderCircle className="h-4 w-4 animate-spin" />Abrindo o caderno…</p>}
          {memories.isError && <p role="alert" className="text-sm text-destructive">Não consegui abrir o caderno agora. Tente de novo em instantes.</p>}
          {!memories.isLoading && !memories.isError && items.length === 0 && (
            <p className="lua-memory-empty">Ainda não há lembranças. Conforme vocês conversarem, a Lua guarda aqui o que importa: o que funciona para você, quem é importante, o que vocês combinaram.</p>
          )}
          {items.map((item) => (
            <article key={item.id} className="lua-memory-item" data-testid={`lua-memory-${item.id}`}>
              <div className="min-w-0 flex-1">
                <p className="text-sm leading-relaxed text-foreground">{item.text}</p>
                <p className="mt-1 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  {item.source === 'voz' ? <Phone className="h-3 w-3" aria-hidden="true" /> : <MessageCircle className="h-3 w-3" aria-hidden="true" />}
                  {item.kind === 'resumo' ? 'Conversa' : item.kind === 'conquista' ? 'Conquista' : 'Sobre você'} · {dayLabel.format(new Date(item.createdAt))}
                </p>
              </div>
              <button
                type="button"
                className="lua-memory-delete"
                aria-label={`Apagar a lembrança: ${item.text}`}
                disabled={removeOne.isPending}
                onClick={() => {
                  setError(null);
                  void removeOne.mutateAsync({ id: item.id }).then(refresh).catch(() => setError('Não consegui apagar agora. Tente de novo.'));
                }}
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </article>
          ))}
        </div>

        {error && <p role="alert" className="mt-3 text-xs text-destructive">{error}</p>}
        {items.length > 0 && (
          <footer className="mt-4 flex items-center justify-between gap-3 border-t border-border/60 pt-3">
            <p className="text-[11px] text-muted-foreground">{items.length} {items.length === 1 ? 'lembrança' : 'lembranças'}</p>
            {confirmAll ? (
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground">Apagar todas?</span>
                <button type="button" className="lua-text-button" onClick={() => setConfirmAll(false)}>Cancelar</button>
                <button
                  type="button"
                  className="rounded-full bg-destructive/90 px-3 py-1.5 text-xs font-semibold text-destructive-foreground disabled:opacity-60"
                  disabled={removeAll.isPending}
                  onClick={() => {
                    setError(null);
                    void removeAll.mutateAsync().then(() => { setConfirmAll(false); return refresh(); })
                      .catch(() => setError('Não consegui apagar agora. Tente de novo.'));
                  }}
                  data-testid="button-lua-memory-clear"
                >
                  {removeAll.isPending ? 'Apagando…' : 'Apagar todas'}
                </button>
              </div>
            ) : (
              <button type="button" className="lua-text-button" onClick={() => setConfirmAll(true)}>Apagar todas</button>
            )}
          </footer>
        )}
        </>}
      </section>
    </div>,
    document.body,
  );
}
