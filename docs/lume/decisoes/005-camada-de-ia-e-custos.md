# 005 — Camada de IA modular e custo medido desde o início

**Data:** 21/12/2026 · **Estado:** decidida (Revisão 2 do Vitor)

## Contexto
O beta passa a ter **10 participantes** e a prioridade é fechar o ciclo completo (compreender → antecipar → agir → acompanhar → aprender → ajudar a retomar).
O Vitor pediu:
- uma arquitetura em que modelos de linguagem e fornecedores possam ser **trocados sem perder a metodologia, a memória ou a identidade da Lua**;
- consumo e custos **instrumentados desde o início**, não no fim.

Hoje todas as chamadas de texto já passam por `lib/lume-lua-provider.ts` (OpenAI Responses), mas cada rota escolhe o modelo por conta própria, e **nenhum token é registrado**.

## As três perguntas
1. **Esforço que elimina:** nenhum diretamente — protege o produto (trocar de fornecedor sem reescrever a Lua) e o caixa (saber quanto cada pessoa custa).
2. **Pronto existe?** Bibliotecas como Vercel AI SDK ou LangChain abstraem fornecedores, mas trazem dependência grande para um ganho pequeno: nossa camada é fina e já existe a costura. Observabilidade pronta (Langfuse, Braintrust) fica para avaliar depois do beta — a tabela própria custa zero e mantém os dados no nosso banco.
3. **Diferencial:** a Lua passa a ser **nossa**, não do fornecedor. Alma, método, memória, episódios e regras ficam fora da camada de troca.

## Decisão
**O que é nosso e não muda com o fornecedor:** `lib/lua-alma.ts`, catálogo e Destrava, memória e episódios (nosso banco), regras de proatividade e de consentimento, ferramentas da Lua em JSON Schema neutro (`lib/lume-lua-tools.ts`), validação das saídas com nosso Zod.

**O que é trocável, atrás de uma interface fina:**

| Camada | Hoje | Onde |
|---|---|---|
| IA de texto | OpenAI Responses | `lib/ai/` — chamada por **finalidade** |
| Voz | OpenAI Realtime | `lib/lume-voice-provider.ts` |
| Ditado | OpenAI transcribe | `lib/lume-lua-transcribe.ts` |
| Agendador | Inngest | `lib/scheduler/` (decisão 001) |
| Avisos | Web Push | `lib/notify/` (decisão 003) |

- **Finalidade → modelo por configuração:** cada uso (conversa, rápido, classificador de cuidado, mensagem de amigo, sugestão de piso, resumo da voz, ditado) aponta para `{fornecedor, modelo}` numa tabela única. Trocar o modelo de uma finalidade é mudar uma linha (ou uma variável de ambiente), sem mexer nas rotas.
- **Provas da Lua (evals):** um conjunto fixo de conversas de teste roda contra qualquer modelo candidato antes de uma troca. Começa pequeno, no beta.

## Instrumentação de custo
- Toda chamada passa pela camada e grava em **`lume_ai_usage`**: finalidade, fornecedor, modelo, tokens de entrada/saída (e cache), segundos de áudio, latência, resultado (ok/erro), **pessoa em hash** (nunca nome nem texto) e **custo estimado**.
- **Tabela de preços versionada no código** (US$ por milhão de tokens / por minuto de áudio). É **hipótese**: o Vitor confere com a fatura real da OpenAI e ajustamos.
- O registro **nunca derruba a resposta**: se falhar, a Lua responde igual.
- **Painel de custos** (admin, dentro do painel do beta): custo por pessoa por dia, por finalidade, por fornecedor, projeção do mês e limite de alerta configurável (`LUME_AI_COST_ALERT_USD`).
- Execuções do Inngest e avisos enviados entram como contagens quando esses blocos chegarem.

## Riscos
- Preço estimado diferente da fatura → ajustar a tabela; o painel deixa claro que é estimativa.
- Volume de linhas: com 10 pessoas, alguns milhares por mês — irrelevante para o Postgres.

## Como reverter
A camada só envolve a chamada existente; remover o registro é apagar uma linha por chamada. Nenhum dado de conversa é gravado.

## Como está implementado (22/12)
- `artifacts/api-server/src/lib/ai/`:
  - `purposes.ts`: finalidades `conversa`, `rapido`, `cuidado`, `mensagem_amigo`, `sugestao_piso`, `resumo_voz` (+ `voz` e `ditado` medidos). Troca de modelo por finalidade: Secret `LUME_AI_MODEL_<FINALIDADE>` (ex.: `LUME_AI_MODEL_CUIDADO`).
  - `pricing.ts`: tabela de preços estimados (versão `2026-12-21-hipotese`). Modelo sem preço é estimado pelo mais caro.
  - `usage.ts`: grava `lume_ai_usage` sem esperar (a Lua nunca fica mais lenta nem falha por causa do registro). Pessoa em hash; demonstração não grava.
  - `costs.ts`: agregação do painel.
- Todas as chamadas de texto da Lua passam por `aiGenerate` / `aiGenerateStream`. Voz registra os tokens de cada fala (`response.done`); ditado registra os tokens da transcrição.
- Painel: **Beta → Custo da IA** (admin e operação), períodos 7 dias, 28 dias e este mês.
- Limite de alerta: Secret `LUME_AI_COST_ALERT_USD` (projeção do mês em US$). Sem ele, o painel mostra "Não definido".
