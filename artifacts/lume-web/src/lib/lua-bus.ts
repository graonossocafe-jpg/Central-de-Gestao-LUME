import { useSyncExternalStore } from 'react';

/** What the Lua panel is doing when it opens: a plain chat, emptying the head, or the day summary. */
export type LuaMode = 'conversa' | 'esvaziar' | 'dia';

export type OpenLuaDetail = {
  prompt?: string;
  /** Send the prompt right away instead of only filling the composer. */
  send?: boolean;
  mode?: LuaMode;
  /** Start listening (speech to text) as soon as the panel opens. */
  listen?: boolean;
};

export function openLua(detail: OpenLuaDetail = {}) {
  window.dispatchEvent(new CustomEvent<OpenLuaDetail>('lume:open-lua-context', { detail }));
}

export function openInbox() {
  window.dispatchEvent(new CustomEvent('lume:open-inbox'));
}

/** The board open on screen, so the Lua knows that "aqui" means this board. */
export type BoardContext = { boardId: string; boardName: string } | null;

let boardContext: BoardContext = null;
const listeners = new Set<() => void>();

export function setLuaBoardContext(next: BoardContext) {
  if (boardContext?.boardId === next?.boardId && boardContext?.boardName === next?.boardName) return;
  boardContext = next;
  for (const listener of listeners) listener();
}

export function useLuaBoardContext(): BoardContext {
  return useSyncExternalStore(
    (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    () => boardContext,
    () => null,
  );
}
