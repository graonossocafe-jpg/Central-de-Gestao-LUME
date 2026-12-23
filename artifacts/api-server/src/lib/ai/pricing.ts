/**
 * Tabela de preços em US$ por 1 milhão de tokens (ou por minuto de áudio),
 * conferida na documentação oficial da OpenAI em 21/12/2026 (preço Standard,
 * contexto curto). O custo é calculado na leitura, então corrigir um preço
 * corrige o histórico. Ainda é estimativa: a fatura da OpenAI é a referência.
 */
export const AI_PRICE_VERSION = "2026-12-21-oficial";

export type AiModelPrice = {
  input: number;
  cachedInput: number;
  output: number;
  audioInput?: number;
  audioOutput?: number;
  perAudioMinute?: number;
};

const PRICES: Record<string, AiModelPrice> = {
  "gpt-6.2-astra": { input: 8, cachedInput: 0.4, output: 40 },
  "gpt-6.2-sol": { input: 2, cachedInput: 0.1, output: 10 },
  "gpt-6-luna": { input: 0.1, cachedInput: 0.01, output: 0.5 },
  "gpt-realtime-2.1": { input: 4, cachedInput: 0.4, output: 24, audioInput: 32, audioOutput: 64 },
  "gpt-realtime-2.1-mini": { input: 0.6, cachedInput: 0.06, output: 2.4, audioInput: 10, audioOutput: 20 },
  // Priced by audio minute only.
  "gpt-realtime-whisper": { input: 0, cachedInput: 0, output: 0, perAudioMinute: 0.017 },
  "gpt-transcribe": { input: 0, cachedInput: 0, output: 0, audioInput: 0, perAudioMinute: 0.0045 },
  // The search service of the call (decision 015): billed per search, in AI_TOOL_CALL_PRICES.
  "parallel-fast": { input: 0, cachedInput: 0, output: 0 },
  "gpt-4o-transcribe": { input: 2.5, cachedInput: 2.5, output: 10, audioInput: 6, perAudioMinute: 0.006 },
};

/** Cache writes cost more than plain input: 30 minutes 1.25×, 12 hours 2.5× the input price. */
export const CACHE_WRITE_MULTIPLIER = { ttl30m: 1.25, ttl12h: 2.5 } as const;

/** Billed per call: OpenAI's native tools (on top of the tokens they read) and the search service of the call. */
export const AI_TOOL_CALL_PRICES: Record<string, number> = {
  web_search: 0.01,
  file_search: 0.0025,
  parallel_search: 0.001,
};

/** Modelo sem preço conhecido usa o mais caro de texto: melhor superestimar. */
const UNKNOWN = PRICES["gpt-6.2-astra"]!;

export function aiPriceFor(model: string): { price: AiModelPrice; known: boolean } {
  const price = PRICES[model];
  return price ? { price, known: true } : { price: UNKNOWN, known: false };
}

export type AiUsageCounters = {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  audioInputTokens: number;
  audioOutputTokens: number;
  audioSeconds: number;
  /** Tokens written to the prompt cache, by retention. Old rows have none. */
  cacheWrite30mTokens?: number;
  cacheWrite12hTokens?: number;
  /** Calls of native tools (web_search, file_search...) made inside the response. */
  toolCalls?: Record<string, number> | null;
};

/** What each part of a call costs, so the panel can show where the money goes. */
export type AiCostKind =
  | "entrada_nova" | "cache_lido" | "cache_escrito" | "resposta" | "audio_ouvido" | "audio_falado" | "ferramentas";

export function aiCostParts(model: string, usage: AiUsageCounters): Record<AiCostKind, number> {
  const { price } = aiPriceFor(model);
  const write30m = usage.cacheWrite30mTokens ?? 0;
  const write12h = usage.cacheWrite12hTokens ?? 0;
  const textInput = Math.max(0, usage.inputTokens - usage.cachedInputTokens - usage.audioInputTokens - write30m - write12h);
  const textOutput = Math.max(0, usage.outputTokens - usage.audioOutputTokens);
  const million = (value: number) => value / 1_000_000;
  const minutes = usage.audioSeconds > 0 && price.perAudioMinute && (usage.inputTokens === 0 || price.input === 0)
    ? (usage.audioSeconds / 60) * price.perAudioMinute
    : 0;
  let tools = 0;
  for (const [tool, calls] of Object.entries(usage.toolCalls ?? {})) {
    if (typeof calls === "number" && calls > 0) tools += calls * (AI_TOOL_CALL_PRICES[tool] ?? 0);
  }
  return {
    entrada_nova: million(textInput * price.input),
    cache_lido: million(usage.cachedInputTokens * price.cachedInput),
    cache_escrito: million(price.input * (write30m * CACHE_WRITE_MULTIPLIER.ttl30m + write12h * CACHE_WRITE_MULTIPLIER.ttl12h)),
    resposta: million(textOutput * price.output),
    audio_ouvido: million(usage.audioInputTokens * (price.audioInput ?? price.input)) + minutes,
    audio_falado: million(usage.audioOutputTokens * (price.audioOutput ?? price.output)),
    ferramentas: tools,
  };
}

export function estimateAiCostUsd(model: string, usage: AiUsageCounters): number {
  return Object.values(aiCostParts(model, usage)).reduce((sum, value) => sum + value, 0);
}
