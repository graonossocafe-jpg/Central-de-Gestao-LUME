# 013 — A Lua com rota e com liberdade

**Data:** 22/12/2026 · **Estado:** construída, aprovada pelo Vitor. Falta o ensaio `lua:rota` com a OpenAI de verdade, o teste no link interno e a publicação.

## Contexto
No teste do Preview apareceram dois problemas:

1. **"Como ficou o jogo do Corinthians de ontem?" virou reorganização do dia de ontem.** As regras falavam quase só de tarefa e nenhuma dizia que a pessoa pode só estar conversando. As tarefas atrasadas iam junto da mensagem. O Iluminado não tinha busca na internet, e a Lua não sabia disso.
2. **Ela não mudava o horário das tarefas que criou.** Eram travas do nosso código: tarefa na Entrada não podia ser editada, horário sem data dava erro, só cabia uma alteração por mensagem e, com dois horários na frase, o primeiro valia para tudo.

## Decisão
**Primeiro o assunto, depois a ferramenta.** Um bloco curto (`LUA_ROTA`) abre as regras, igual no chat e na voz: conversa fica conversa, desabafo é escutado, pedido sobre a Central usa a ferramenta. "Hoje" e "ontem" sozinhos não indicam tarefa.

**Dia e horário mudam na hora**, com pedido claro e Desfazer por 24 horas:

| Pedido | O que acontece |
|---|---|
| Mudar dia ou horário de tarefa própria, inclusive na Entrada | Na hora. Pode ser mais de uma na mensagem. O lembrete vai junto. |
| Mudar dia ou horário de compromisso criado na Central | Na hora, com checagem de conflito e atualização no Google. |
| Título, descrição, prioridade, arquivar, organizar o dia | Continua pedindo o toque. |
| Tarefa que se repete, pedido negado ou em dúvida | Não muda sozinho. |
| Tarefa enviada pela equipe e ainda na Entrada | A pessoa organiza em "Mover para…". |

**Busca na internet para todos** ([decisão 007](007-ferramentas-nativas.md)): 3 por dia para o Iluminado, 20 para a equipe. Sem busca, a Lua diz que não consegue ver.

## Como o servidor confere
- A ordem precisa estar na mensagem da pessoa (`luaActionExplicitlyRequested`). Uma resposta curta ("8h") completa a pergunta da Lua, só para mudar dia e horário.
- O servidor corrige a data ou a hora da Lua só quando a mensagem diz **uma**, sem dúvida (`lib/lua-when.ts`). Com duas ou mais, vale o que ela separou para cada item.
- A mudança é gravada onde a data aparece no cartão: agenda, depois planejado, depois prazo.

## Custo
- **O manual não cresceu:** as regras novas entraram no lugar de repetidas, e um teste impede que passe do tamanho anterior.
- As tarefas e compromissos da Central vão com o código junto, então a Lua não precisa procurar antes de mudar.
- As 3 buscas todos os dias somam US$ 0,90 por mês, mais a leitura das páginas, dentro da [trava de US$ 9](012-trava-por-pessoa.md). No modo econômico, a busca desliga.

## Riscos
- **Entender o assunto depende do modelo.** Os testes usam respostas simuladas. Quem prova é o ensaio, com o Sol e o Luna lado a lado:

  ```bash
  pnpm --filter @workspace/api-server run lua:rota
  ```

  Frases inventadas, teto de US$ 0,50, nada é gravado.
- **Mudar sem toque pode errar a tarefa** quando há duas parecidas. A Lua é orientada a perguntar, repete título e data, e há Desfazer.
- **Não levar dados da pessoa para a pesquisa** é orientação, não trava.

## Como reverter
A busca volta com `LUME_LUA_WEB_SEARCH=owner` (só a dona) ou `off`. O restante volta revertendo a entrega; não houve mudança no banco.
