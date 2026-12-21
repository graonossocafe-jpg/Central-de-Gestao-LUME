/**
 * Experimento conversacional da Lua (decisão 006). Só a conta dona da Central escolhe a versão:
 * `?lua=B` ou `?lua=C` grava a escolha neste navegador e `?lua=A` volta à Lua atual.
 * O servidor confere a conta em toda mensagem; para qualquer outra conta, a escolha é ignorada.
 */
const KEY = 'lume.lua.variant';
let allowed = false;

export type LuaExperimentVariant = 'B' | 'C';

export function captureLuaVariantFromUrl() {
  try {
    const value = new URLSearchParams(window.location.search).get('lua')?.trim().toUpperCase();
    if (value === 'B' || value === 'C') localStorage.setItem(KEY, value);
    else if (value === 'A') localStorage.removeItem(KEY);
  } catch {
    // Private browsing can block storage; the Lua simply stays on the current version.
  }
}

/** Set from the server's Lua status: true only for the Central's owner account. */
export function setLuaExperimentAllowed(value: boolean) {
  allowed = value;
}

export function luaExperimentVariant(): LuaExperimentVariant | null {
  if (!allowed) return null;
  try {
    const value = localStorage.getItem(KEY);
    return value === 'B' || value === 'C' ? value : null;
  } catch {
    return null;
  }
}

export function luaMessageLabel() {
  const variant = luaExperimentVariant();
  return variant ? `Lua ${variant} · experimento` : 'Lua';
}
