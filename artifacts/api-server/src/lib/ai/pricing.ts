/**
 * Tabela de preços estimados, em US$ por 1 milhão de tokens (ou por minuto de
 * áudio). É HIPÓTESE: conferir com a fatura real da OpenAI e ajustar aqui.
 * O custo é calculado na leitura, então corrigir um preço corrige o histórico.
 */
export const AI_PRICE_VERSION = "2026-12-21-hipotese";

export type AiModelPrice = {
  input: number;
  cachedInput: number;
  output: number;
  audioInput?: number;
  audioOutput?: number;
  perAudioMinute?: number;
};

const PRICES: Record<string, AiModelPrice> = {
  "gpt-6.2-astra": { input: 2.5, cachedInput: 0.25, output: 15 },
  "gpt-6-luna": { input: 0.4, cachedInput: 0.04, output: 1.6 },
  "gpt-realtime-2.1": { input: 4, cachedInput: 0.4, output: 16, audioInput: 32, audioOutput: 64 },
  "gpt-realtime-2.1-mini": { input: 0.6, cachedInput: 0.06, output: 2.4, audioInput: 10, audioOutput: 20 },
  "gpt-transcribe": { input: 2.5, cachedInput: 2.5, output: 10, audioInput: 6, perAudioMinute: 0.006 },
  "gpt-4o-transcribe": { input: 2.5, cachedInput: 2.5, output: 10, audioInput: 6, perAudioMinute: 0.006 },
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
};

export function estimateAiCostUsd(model: string, usage: AiUsageCounters): number {
  const { price } = aiPriceFor(model);
  const textInput = Math.max(0, usage.inputTokens - usage.cachedInputTokens - usage.audioInputTokens);
  const textOutput = Math.max(0, usage.outputTokens - usage.audioOutputTokens);
  let cost = (textInput * price.input
    + usage.cachedInputTokens * price.cachedInput
    + textOutput * price.output
    + usage.audioInputTokens * (price.audioInput ?? price.input)
    + usage.audioOutputTokens * (price.audioOutput ?? price.output)) / 1_000_000;
  if (usage.audioSeconds > 0 && price.perAudioMinute && usage.inputTokens === 0) {
    cost += (usage.audioSeconds / 60) * price.perAudioMinute;
  }
  return cost;
}
