export const PURPOSE_LABEL: Record<string, string> = {
  conversa: 'Conversa',
  rapido: 'Comando rápido',
  cuidado: 'Verificação de cuidado',
  mensagem_amigo: 'Mensagem de acompanhamento',
  sugestao_piso: 'Sugestão de piso',
  resumo_voz: 'Resumo da ligação',
  pesquisa_voz: 'Pesquisa na ligação',
  mentoria: 'Combinados da mentoria',
  voz: 'Ligação de voz',
  voz_escuta: 'Entender a fala na ligação',
  ditado: 'Ditado',
};
const MODEL_LABEL: Record<string, string> = {
  'gpt-6.2-astra': 'Astra',
  'gpt-6.2-sol': 'Sol',
  'gpt-6-luna': 'Luna',
  'gpt-realtime-2.1': 'Voz 2.1',
  'gpt-realtime-2.1-mini': 'Voz 2.1 mini',
  'gpt-realtime-whisper': 'Transcrição ao vivo',
  'parallel-fast': 'Buscador Parallel',
};
export const modelLabel = (model: string) => MODEL_LABEL[model] ?? model;

const usdFormat = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
const smallUsdFormat = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 4 });

export function usd(value: number | null | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return value > 0 && value < 0.1 ? smallUsdFormat.format(value) : usdFormat.format(value);
}
