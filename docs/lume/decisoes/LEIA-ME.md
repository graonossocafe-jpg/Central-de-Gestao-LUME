# Decisões de arquitetura da Lua

Princípio da LUME: **construir o que nos diferencia, contratar o que nos acelera, integrar o que já funciona.**
Antes de criar infraestrutura, investigamos o que já existe e comparamos qualidade, velocidade, custo, segurança e manutenção.

Cada decisão tem uma página com contexto, opções, critérios, a decisão, riscos e como reverter.
Custos e critérios comportamentais são **hipóteses a validar no beta** (aprovação do Vitor, 21/12/2026).

| Nº | Decisão | Estado |
|---|---|---|
| [001](001-agendador.md) | Agendador da proatividade: Inngest | Decidida (21/12) — em validação de 7 dias |
| [002](002-busca-por-significado.md) | Busca por significado (pgvector): depois do beta | Decidida (21/12) |
| [003](003-notificacoes.md) | Avisos fora do app: Web Push padrão + dentro do app | Decidida (21/12) — **Proatividade v1 implementada** (check-in, compromisso chegando, retomada sem culpa) |
| [004](004-catalogo-de-estrategias.md) | Catálogo vivo de estratégias LUME | Decidida (21/12) — catálogo v1 revisado pelo Vitor; **Motor v1 implementado** (episódios, catálogo semente, passos tocáveis) |
| [005](005-camada-de-ia-e-custos.md) | Camada de IA modular + custo medido desde o início | Decidida (21/12, Revisão 2) |
| [006](006-experimento-conversacional.md) | Experimento conversacional A / A+ / B / C (Kit V1) | Concluído (21/12) — o Vitor preferiu a A; a C (passos abertos sem pedir) foi rejeitada |
| [007](007-ferramentas-nativas.md) | Ferramentas nativas da OpenAI: custos certos e busca na internet; as próximas por caso de uso | Busca construída (22/12), só na conta do Vitor — falta o teste real |
| [008](008-combinados-da-mentoria.md) | Combinados da mentoria: transcrição do Meet → aprovação do mentor → Entrada do Iluminado | Aprovado e construído (21/12) — falta o teste real |
| [009](009-medicao-intencao-acao.md) | Medição: da intenção à ação, em números somados | Construída (22/12) — números do grupo a partir de 04/01 |
| [010](010-custo-e-comparacao-de-modelos.md) | Custo por conversa e comparação de modelos no beta | No plano (22/12) — a construir |

**Beta:** 10 participantes (Revisão 2, 21/12). Toda funcionalidade nova responde: que esforço elimina, se existe tecnologia pronta melhor, e como contribui para o diferencial da Lua.
