/**
 * Finalidade → fornecedor e modelo. É o único lugar que decide qual modelo
 * atende cada uso da Lua. Para trocar o modelo de uma finalidade sem mexer no
 * código, defina LUME_AI_MODEL_<FINALIDADE> (ex.: LUME_AI_MODEL_CUIDADO).
 *
 * O que é nosso (alma, método, memória, ferramentas, validação Zod) não passa
 * por aqui e não muda quando o fornecedor muda.
 */
export const AI_TEXT_PURPOSES = [
  "conversa",
  "rapido",
  "cuidado",
  "mensagem_amigo",
  "sugestao_piso",
  "resumo_voz",
  "pesquisa_voz",
  "mentoria",
] as const;
export const AI_PURPOSES = [...AI_TEXT_PURPOSES, "voz", "voz_escuta", "ditado"] as const;

export type AiTextPurpose = typeof AI_TEXT_PURPOSES[number];
export type AiPurpose = typeof AI_PURPOSES[number];
/** "composio" and "parallel" only search pages (decision 015); every model is OpenAI's. */
export type AiProvider = "openai" | "composio" | "parallel";

/** What the Lua thinks and writes with. Sol since 22/12/2026: a quarter of Astra's price (decision 010). */
export const LUME_AI_MAIN_MODEL = "gpt-6.2-sol";
/** Mentoring stays on Astra: it is a few cents a week, and it was there that no agreement went to the wrong person. */
export const LUME_AI_MENTORIA_MODEL = "gpt-6.2-astra";
export const LUME_AI_FAST_MODEL_DEFAULT = "gpt-6-luna";

type PurposeConfig = { provider: AiProvider; model: string; maxOutputTokens: number };

function fastModel() {
  return process.env.LUME_LUA_FAST_MODEL?.trim() || LUME_AI_FAST_MODEL_DEFAULT;
}

const DEFAULTS: Record<AiTextPurpose, () => PurposeConfig> = {
  conversa: () => ({ provider: "openai", model: LUME_AI_MAIN_MODEL, maxOutputTokens: 1800 }),
  rapido: () => ({ provider: "openai", model: fastModel(), maxOutputTokens: 400 }),
  cuidado: () => ({ provider: "openai", model: fastModel(), maxOutputTokens: 40 }),
  mensagem_amigo: () => ({ provider: "openai", model: LUME_AI_MAIN_MODEL, maxOutputTokens: 180 }),
  sugestao_piso: () => ({ provider: "openai", model: LUME_AI_MAIN_MODEL, maxOutputTokens: 300 }),
  resumo_voz: () => ({ provider: "openai", model: LUME_AI_MAIN_MODEL, maxOutputTokens: 150 }),
  pesquisa_voz: () => ({ provider: "openai", model: fastModel(), maxOutputTokens: 500 }),
  mentoria: () => ({ provider: "openai", model: LUME_AI_MENTORIA_MODEL, maxOutputTokens: 2000 }),
};

const MODEL_NAME = /^[A-Za-z0-9._:-]{2,80}$/;

export function aiConfigFor(purpose: AiTextPurpose): PurposeConfig {
  const base = DEFAULTS[purpose]();
  const override = process.env[`LUME_AI_MODEL_${purpose.toUpperCase()}`]?.trim();
  return override && MODEL_NAME.test(override) ? { ...base, model: override } : base;
}

export function isAiPurpose(value: string): value is AiPurpose {
  return (AI_PURPOSES as readonly string[]).includes(value);
}
