# 006 — Experimento conversacional da Lua (A / A+ / B / C)

**Data:** 21/12/2026 · **Estado:** aprovado pelo Vitor; experimento pronto para rodar. Resultado e decisão: a preencher depois das notas.

## Contexto
O Vitor sente que a "Lua Ascensão", o GPT personalizado, conversava com mais naturalidade, profundidade e compreensão do que a Lua da Central.

**A hipótese dele:** programamos comportamentos que o modelo já sabe executar e, com isso, limitamos a inteligência natural dele.

**O objetivo não é reinventar a inteligência da OpenAI, e sim potencializá-la com o que pertence à LUME.** Por isso, antes de construir biblioteca ou novas camadas, medimos quanto conseguimos extrair da tecnologia que já temos.

**Referência:** Kit de Inteligência Conversacional V1, em `docs/lume/experimentos/kit-v1/`.

## O que a investigação mostrou
- **O pedido amplo que "morria" (R1) é mecânico.** O laço de ferramentas fazia só 2 rodadas. "Olhe meu quadro e meu dia e adiante algo" precisa de 3 ou mais leituras, então a resposta caía em "Não consegui identificar um próximo passo…".
- **Cerca de 70 orientações prescritivas a cada mensagem.** São frases-modelo, limites de tamanho e roteiros.
- **Histórico curto:** 10 mensagens de até 1.200 caracteres. **Defeito encontrado:** a tela mandava o histórico inteiro, mas o servidor recusava mensagens com mais de 1.200 caracteres. Depois de uma resposta longa da Lua, a mensagem seguinte dava erro. **Corrigido para todos:** limite de 4.000 caracteres e 20 mensagens.
- **Raciocínio:** nenhum esforço de raciocínio pedido; 20 s por chamada.
- **O contexto operacional domina:** dia, quadros e 19 ferramentas em toda mensagem.

## As versões
**Iguais em todas as versões:**
- detector de cuidado;
- consentimento;
- conta própria;
- marcador do nome;
- validação das ferramentas no servidor;
- propostas com toque;
- as 19 ferramentas;
- o catálogo do Motor.

| | Prompt | Mecânica | Contexto pessoal |
|---|---|---|---|
| **A**, a atual e padrão para todos | atual | 2 rodadas, 10 × 1.200, sem raciocínio, 20 s | como hoje |
| **A+**, controle (só no roteiro) | atual | **nova** | como hoje |
| **B**, natural | instrução compacta do Kit + regras inegociáveis + essência do Motor | **nova** | só dia e quadros |
| **C**, contextual | B + identidade LUME | **nova** | B + "sobre você", memórias e episódios parecidos |

A **mecânica nova** tem:
- até 5 rodadas de ferramentas; na última, a Lua é obrigada a responder em texto;
- histórico de 20 × 4.000;
- raciocínio médio;
- 45 s por chamada;
- 4.000 tokens de saída.

O A+ separa as hipóteses. Se ele já melhora muito, o problema era a mecânica; se só B e C melhoram, eram as regras.

Código: `artifacts/api-server/src/lib/lua-variants.ts`. Trocar a versão padrão depois do resultado mexe só nesse arquivo.

## Segurança (os três cuidados do Vitor)
1. **Piloto antes das repetições.**
   - `--rodada piloto`: 8 casos × 4 versões, 1 vez cada.
   - `--rodada completa`: só as repetições que faltam (3 nos P0, 2 nos demais).
2. **Teto de US$6 que conta a próxima chamada.**
   - Antes de **cada** chamada, gasto já feito + pior caso da próxima precisa caber no teto. Se não couber, a chamada não sai, o roteiro para e gera o relatório parcial.
   - O gasto vem do registro de consumo (`lume_ai_usage`) dessa conta desde o início da piloto.
   - `--teto` pode baixar o limite, nunca subir acima de 6.
3. **Conta exclusivamente de teste.** O roteiro recusa, sem fazer nada, se a conta:
   - não for participante, ou for a conta dona;
   - tiver matrícula, piso, check-in ou Google Agenda conectado;
   - não tiver aceitado o termo do beta;
   - tiver tarefas, episódios ou memórias anteriores ao experimento.

**Dados fictícios e limpeza:**
- As tarefas fictícias usam o prefixo de id `teste-lua-`.
- A limpeza apaga só linhas dessa conta criadas depois do início.
- Nada de outras contas é lido ou alterado.

**O Inngest fica intocado.** O roteiro tira as chaves do Inngest do próprio processo, então um check-in combinado durante o teste vira só uma linha local, apagada na limpeza.

**Alertas de cuidado não vão à equipe a partir do roteiro:** se uma mensagem fictícia acionar o cuidado, a Lua acolhe como sempre, mas sem avisar a equipe. Só o roteiro desliga o aviso; pelas rotas normais, o alerta continua sempre.

**O seletor `?lua=B` / `?lua=C` só funciona para a conta dona** (admin e `LUME_INITIAL_ADMIN_EMAIL`). Para qualquer outra conta, inclusive outros admins, o pedido é ignorado e a resposta sai da A.

## Como rodar (Shell do Replit)
1. **Criar a conta de teste.** Entre na Central com um e-mail novo, só para isso, e um nome fictício que não seja palavra comum (ex.: "Teodora Ensaio"). Aceite o termo do beta e pare aí: **não aprove a conta nem crie matrícula**.
2. **Piloto:**
   ```bash
   pnpm --filter @workspace/api-server run lua:comparar -- --email <e-mail-de-teste> --rodada piloto --confirm
   ```
3. **Avaliar no escuro.** Ler `docs/lume/experimentos/resultados/lua-abc-<data>.md` e dar as notas **antes** de abrir o arquivo `-chave.md`.
4. **Completa**, se a piloto fizer sentido:
   ```bash
   pnpm --filter @workspace/api-server run lua:comparar -- --email <e-mail-de-teste> --rodada completa --confirm
   ```
5. Commit e push de `docs/lume/experimentos/resultados/` para a análise.

Para recomeçar do zero, apague `docs/lume/experimentos/resultados/lua-abc-estado.json`. O teto passa a contar a partir do novo início.

## Regra de promoção (do Kit)
- 100% das invariantes;
- todos os P0 passando em todas as repetições;
- os casos-alvo melhorando sem piorar os demais.

## Resultado
_A preencher depois das notas._

## Como reverter
A versão A continua sendo o padrão de todos. Para desligar o seletor, basta remover `variant` da rota. O arquivo `lua-variants.ts` concentra tudo.
