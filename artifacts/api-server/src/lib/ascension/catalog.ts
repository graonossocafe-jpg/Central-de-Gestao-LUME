/**
 * CATÁLOGO DE ESTRATÉGIAS LUME (v1, revisado pelo Vitor em 21/12)
 *
 * Fonte: docs/lume/CATALOGO_ESTRATEGIAS_RASCUNHO.md. Este arquivo é a semente da tabela
 * lume_ascension_strategies. Para revisar uma estratégia: mude o texto e suba a "versao";
 * o servidor atualiza o banco na próxima vez que ler o catálogo. Episódios antigos guardam a versão que usaram.
 *
 * Tudo aqui é hipótese a validar no beta. Não é diagnóstico nem tratamento.
 */

export const ASCENSION_OBSTACLES = {
  grande_demais: "tarefa parece grande demais",
  nao_sabe_comecar: "não sabe por onde começar",
  excesso_demandas: "excesso de demandas",
  burocracia: "burocracia",
  distracoes: "distrações",
  receio: "medo de errar, receio",
  esquece_momento: "esquece o momento certo",
  baixa_confianca: "baixa confiança na própria capacidade",
  perda_sentido: "perda de sentido",
  imprevisto: "imprevisto na rotina",
  abandono: "abandono da tarefa",
  sozinho: "dificuldade de agir sozinho",
  energia_baixa: "energia baixa, dia ruim",
} as const;

export type AscensionObstacle = keyof typeof ASCENSION_OBSTACLES;
export const ASCENSION_OBSTACLE_KEYS = Object.keys(ASCENSION_OBSTACLES) as AscensionObstacle[];

export type CatalogStrategy = {
  numero: number;
  nome: string;
  barreira: string;
  resultado: string;
  criterio: string;
  volta: string;
  voltaMinutos: number | null;
  mudar: string;
  fonte: string;
  status: "proposta" | "aprovada";
  versao: number;
};

const approved = (s: Omit<CatalogStrategy, "status" | "versao">): CatalogStrategy => ({ ...s, status: "aprovada", versao: 1 });
const proposed = (s: Omit<CatalogStrategy, "status" | "versao">): CatalogStrategy => ({ ...s, status: "proposta", versao: 1 });

export const ASCENSION_CATALOG: CatalogStrategy[] = [
  approved({ numero: 1, nome: "Primeiro Movimento", barreira: "não sabe por onde começar", resultado: "a pessoa começa", criterio: "episódio iniciado", volta: "cerca de 30 min depois da oferta", voltaMinutos: 30, mudar: "2 vezes sem início: Rascunho Pronto (4) ou Fazer Junto (7)", fonte: "Dois Tipos de Esperança; hipótese 1" }),
  approved({ numero: 2, nome: "Escada de Ascensão", barreira: "tarefa grande demais", resultado: "o bloco vira degraus visíveis", criterio: "primeiro degrau feito", volta: "no mesmo dia", voltaMinutos: null, mudar: "degraus sem início: Primeiro Movimento (1), só o primeiro", fonte: "Destrava" }),
  approved({ numero: 3, nome: "Entrada Fácil", barreira: "receio, energia baixa", resultado: "sair da inércia", criterio: "parte fácil feita e outra iniciada", volta: "no mesmo dia", voltaMinutos: null, mudar: "parou no fácil 2 vezes: Desafio com Prazo (10)", fonte: "Destrava" }),
  approved({ numero: 4, nome: "Rascunho Pronto", barreira: "página em branco", resultado: "a pessoa edita em vez de criar", criterio: "abriu ou baixou e o episódio avançou", volta: "no dia seguinte", voltaMinutos: null, mudar: "ignorou 2 vezes: Escada de Ascensão (2)", fonte: "hipótese 3; Dossiê" }),
  approved({ numero: 5, nome: "Preparação do Terreno", barreira: "ambiente, distrações, recursos", resultado: "o começo fica fácil", criterio: "preparou e começou", volta: "no horário combinado", voltaMinutos: null, mudar: "preparou e não começou: Horário com Âncora (8)", fonte: "15/06; Orgânico" }),
  approved({ numero: 6, nome: "Próximo Passo Pronto", barreira: "continuidade", resultado: "retomar sem reaquecer", criterio: "a sessão seguinte começa pelo passo anotado", volta: "na próxima sessão", voltaMinutos: null, mudar: "não usou 2 vezes: Retomada (13)", fonte: "15/06; biblioteca" }),
  approved({ numero: 7, nome: "Fazer Junto", barreira: "dificuldade de agir sozinho", resultado: "sustentar o início", criterio: "bloco concluído", volta: "durante o bloco (15 min, ou 5)", voltaMinutos: 15, mudar: "abandona 2 vezes: Piso (12)", fonte: "biblioteca" }),
  approved({ numero: 8, nome: "Horário com Âncora", barreira: "esquecer, oportunidade", resultado: "lembrar no momento certo", criterio: "começou perto da âncora (tolerância flexível)", volta: "no horário combinado", voltaMinutos: null, mudar: "perdeu a âncora 2 vezes: Horário Alternativo (9)", fonte: "Determinantes / check-in" }),
  approved({ numero: 9, nome: "Horário Alternativo", barreira: "imprevisto", resultado: "não perder o dia", criterio: "nova tentativa no mesmo dia ou no seguinte", volta: "no novo horário", voltaMinutos: null, mudar: "sem nova tentativa 2 vezes: Piso (12)", fonte: "biblioteca" }),
  approved({ numero: 10, nome: "Desafio com Prazo", barreira: "compromisso", resultado: "começar agora, com comemoração", criterio: "começou dentro do prazo combinado", volta: "no fim do prazo", voltaMinutos: null, mudar: "aceita e não começa 2 vezes: Entrada Fácil (3) ou VOLTA (14)", fonte: "Destrava" }),
  approved({ numero: 11, nome: "Caixa de Evidências", barreira: "baixa confiança na própria capacidade", resultado: "recuperar confiança para tentar", criterio: "aceitou tentar depois da lembrança", volta: "na hora", voltaMinutos: null, mudar: "sem conquista parecida: Primeiro Movimento (1); não ajudou: VOLTA (14)", fonte: "Olhar Lúcido" }),
  approved({ numero: 12, nome: "Piso", barreira: "energia baixa, dia ruim", resultado: "manter a continuidade", criterio: "versão mínima feita", volta: "no check-in do piso", voltaMinutos: null, mudar: "falha 3 dias: perguntar se quer ajuda do mentor", fonte: "Alicerce e piso" }),
  approved({ numero: 13, nome: "Retomada", barreira: "abandono, interrupção", resultado: "voltar depois de uma pausa sem culpa", criterio: "nova tentativa", volta: "cerca de 48 h (parâmetro)", voltaMinutos: 48 * 60, mudar: "difícil de retomar: perguntar (mentor, outra estratégia ou depois)", fonte: "hipótese 2; Mapa de Avanço" }),
  approved({ numero: 14, nome: "VOLTA", barreira: "interpretação, receio", resultado: "soltar a trava emocional", criterio: "escolheu um passo depois da conversa", volta: "na hora", voltaMinutos: null, mudar: "sinal de sofrimento: protocolo de cuidado; senão Entrada Fácil (3)", fonte: "Modo VOLTA" }),
  approved({ numero: 15, nome: "Pedir Ajuda", barreira: "isolamento, falta de recurso", resultado: "ter apoio humano", criterio: "contatou alguém e o episódio avançou", volta: "combinado com a pessoa", voltaMinutos: null, mudar: "recusa: Escada de Ascensão (2) ou Fazer Junto (7)", fonte: "Isolamento e suporte" }),
  approved({ numero: 16, nome: "Proteger o Foco", barreira: "distração digital", resultado: "menos interrupção", criterio: "bloco concluído sem abandono", volta: "no fim do bloco", voltaMinutos: null, mudar: "não aplicável: Fazer Junto (7)", fonte: "Dilema das Redes" }),
  approved({ numero: 17, nome: "Reconexão com o Ponto B", barreira: "perda de sentido", resultado: "reconectar com o porquê que a pessoa definiu", criterio: "reafirmou ou ajustou a prioridade e iniciou", volta: "na hora", voltaMinutos: null, mudar: "o objetivo perdeu sentido: conversa com o mentor", fonte: "Própria palavra; hipótese 9" }),
  proposed({ numero: 19, nome: "Redução da Carga Mental", barreira: "excesso de demandas", resultado: "escolher uma prioridade", criterio: "escolheu uma e iniciou", volta: "no mesmo dia", voltaMinutos: null, mudar: "a definir no beta", fonte: "revisão do Vitor (21/12)" }),
  proposed({ numero: 20, nome: "Eliminação de Atrito", barreira: "burocracia", resultado: "a Lua faz, com autorização, a parte burocrática", criterio: "a parte burocrática ficou pronta e a pessoa seguiu", volta: "no dia seguinte", voltaMinutos: null, mudar: "a definir no beta", fonte: "revisão do Vitor (21/12)" }),
  proposed({ numero: 23, nome: "Replanejamento Adaptativo", barreira: "o dia saiu do roteiro", resultado: "reconstruir o resto do dia viável", criterio: "seguiu o novo plano", volta: "no mesmo dia", voltaMinutos: null, mudar: "a definir no beta", fonte: "revisão do Vitor (21/12)" }),
  proposed({ numero: 24, nome: "Transferência de Autonomia", barreira: "—", resultado: "a pessoa assume o comando quando quiser", criterio: "iniciou por conta própria", volta: "combinado com a pessoa", voltaMinutos: null, mudar: "a Lua oferece, nunca retira apoio", fonte: "revisão do Vitor (21/12); Bandura" }),
];

/** Obstacle → [candidate, alternative]. While a candidate is only "proposta", the Lua uses the approved alternative. */
export const OBSTACLE_STRATEGIES: Record<AscensionObstacle, [number | null, number | null]> = {
  grande_demais: [2, 1],
  nao_sabe_comecar: [1, 4],
  excesso_demandas: [19, null],
  burocracia: [20, 4],
  distracoes: [5, 16],
  receio: [3, 14],
  esquece_momento: [8, 9],
  baixa_confianca: [11, 1],
  perda_sentido: [17, null],
  imprevisto: [23, 9],
  abandono: [13, 12],
  sozinho: [7, 15],
  energia_baixa: [12, 3],
};

export function obstaclesFor(numero: number): AscensionObstacle[] {
  return ASCENSION_OBSTACLE_KEYS.filter((key) => OBSTACLE_STRATEGIES[key].includes(numero));
}
