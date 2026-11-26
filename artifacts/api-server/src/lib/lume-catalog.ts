export const catalog = [
  {
    id: "jornada", name: "Jornada de Ascensão", version: 1,
    description: "Comunidade, encontros semanais em grupo e ferramentas para colocar a vida em movimento.",
    ecosystemMonths: 15, upgradeMonths: 12, programDuration: "Encontros semanais em grupo",
    individualSessions: 0, extraOnboarding: false,
    benefits: ["Encontros semanais em grupo", "Aulas e gravações na Hotmart", "Comunidade geral", "Lua IA", "Big Five e predominância", "Diagnóstico de propósito", "Café de entrada de 250 g"],
  },
  {
    id: "circulo", name: "Círculo dos Iluminados", version: 1,
    description: "Acompanhamento individual para a transformação prioritária que você e seu mentor definirem.",
    ecosystemMonths: 15, upgradeMonths: 12, programDuration: "12 semanas individuais",
    individualSessions: 12, extraOnboarding: true,
    benefits: ["Todos os benefícios da Jornada", "12 encontros individuais com Vitor", "Onboarding extra com Vitor", "Acompanhamento próximo pelo WhatsApp", "Objetivo e próximos passos compartilhados"],
  },
  {
    id: "black", name: "LUME Black", version: 1,
    description: "Mentoria empresarial personalizada para estruturar negócio, metodologia, oferta e execução.",
    ecosystemMonths: 15, upgradeMonths: 12, programDuration: "12 meses empresariais",
    individualSessions: 12, extraOnboarding: true,
    benefits: ["Todos os benefícios da Jornada", "12 encontros individuais com Vitor", "Onboarding extra com Vitor", "Encontros Black quinzenais", "Desenvolvimento empresarial personalizado", "Prioridade conforme o contrato"],
  },
];

export const dependencies = [
  { id: "brand", title: "Marca e logotipo oficial", owner: "Vitor", status: "pending", description: "Símbolo provisório substituível; aguardando arquivos oficiais." },
  { id: "test-examples", title: "Exemplos de resultados e instrução de acesso", owner: "Vitor", status: "pending", description: "Sem prints fictícios ou promessa de envio de código pelo site externo." },
  { id: "forms", title: "Perguntas do diagnóstico de propósito", owner: "Vitor", status: "pending", description: "Formulário em preparação; perguntas e versão precisam de aprovação." },
  { id: "game", title: "Importação do Game", owner: "Vitor e Gean", status: "pending", description: "Aguardando exportação atual; prévia, reconciliação e publicação ainda não implementadas." },
  { id: "game-rules", title: "Limites, validação e patamares do Game", owner: "Gestão", status: "pending", description: "Regras recuperadas são referências; limites e faixas não publicados." },
  { id: "dose", title: "Curadoria da Dose de Ascensão", owner: "Vitor e Gean", status: "pending", description: "Nenhuma dose oficial publicada nesta entrega." },
  { id: "google", title: "Google Agenda", owner: "Cada profissional", status: "pending", description: "Conexão OAuth individual e sincronização dos encontros LUME; aguardando credenciais do aplicativo Google." },
  { id: "lua", title: "Lua IA", owner: "Gestão", status: "pending", description: "Ferramentas autorizadas e integração de IA previstas na entrega 4; não estão ativas." },
  { id: "feedback", title: "Periodicidade do feedback", owner: "Gestão", status: "pending", description: "Intervalo, adiamento e formulário institucional aguardam aprovação." },
  { id: "neuro", title: "Parceria de neuropsicologia", owner: "Direção e profissional", status: "pending", description: "Casos restritos na entrega 6, sem promessas de prazo, testes ou número de sessões." },
  { id: "mobile-release", title: "Distribuição iOS e Android", owner: "LUME", status: "pending", description: "Testes reais, ícones oficiais, política de privacidade e contas de desenvolvedor necessários antes das lojas." },
];

/** Calendar months, clamped to the last valid date, never months × 30 days. */
export function addCalendarMonths(value: string, months: number): string {
  const [y, m, d] = value.split("-").map(Number);
  const first = new Date(Date.UTC(y!, m! - 1 + months, 1));
  const max = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d!, max));
  return first.toISOString().slice(0, 10);
}

export function businessDate() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
