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
  /** A card the person opened: the Lua reads it (title, description) for this conversation. */
  taskId?: string;
};

export function openLua(detail: OpenLuaDetail = {}) {
  window.dispatchEvent(new CustomEvent<OpenLuaDetail>('lume:open-lua-context', { detail }));
}

/** Tapping Início while already home tucks the conversation away and shows the clean home again. */
export function resetLuaHome() {
  window.dispatchEvent(new CustomEvent('lume:home-reset'));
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

/** The home page offers a slot where the Lua talks inline, like a chat on the main screen. */
let homeSlot: HTMLElement | null = null;
const slotListeners = new Set<() => void>();
export function setLuaHomeSlot(element: HTMLElement | null) {
  if (homeSlot === element) return;
  homeSlot = element;
  for (const listener of slotListeners) listener();
}
export function useLuaHomeSlot(): HTMLElement | null {
  return useSyncExternalStore(
    (listener) => { slotListeners.add(listener); return () => { slotListeners.delete(listener); }; },
    () => homeSlot,
    () => null,
  );
}

/** Whether a conversation is going on inline at home (the hero then gets compact), and whether it is a care moment. */
export type HomeConversation = { active: boolean; care: boolean };
let homeConversation: HomeConversation = { active: false, care: false };
const conversationListeners = new Set<() => void>();
export function setLuaHomeConversation(next: HomeConversation) {
  if (homeConversation.active === next.active && homeConversation.care === next.care) return;
  homeConversation = next;
  for (const listener of conversationListeners) listener();
}
export function useLuaHomeConversation(): HomeConversation {
  return useSyncExternalStore(
    (listener) => { conversationListeners.add(listener); return () => { conversationListeners.delete(listener); }; },
    () => homeConversation,
    () => homeConversation,
  );
}
