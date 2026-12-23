# 015: A ligação lembra da última conversa e pesquisa na internet

**Situação:** construída em 23/12/2026. Composio ligado. Ensaio `lua:voz` de 23/12: 4 de 4, por cerca de US$ 0,013. Falta o teste no Preview e publicar.

## O pedido
No teste de 22/12 o barulho ficou resolvido, mas a Lua não lembrou da ligação anterior e disse que não tem internet. O Vitor pediu as duas coisas pelo menor custo do mercado.

## Memória
O resumo já era guardado. O que atrapalhava, muito provavelmente, era a instrução de "não resumir em voz alta" e o resumo perdido no meio do texto. Agora a última ligação (até 30 dias) fecha as instruções, uma vez só, com o tempo que passou. Se perguntarem, ela conta. Sozinha, não recapitula nem fala de saúde.

## Busca: por que não a da OpenAI
A voz da OpenAI não tem busca embutida, e a busca do chat custa US$ 10 por mil. O **Parallel** no modo rápido custa US$ 1 por mil e já traz o texto das páginas.

1. A Lua diz que vai olhar e chama `pesquisar_internet`.
2. O servidor pergunta ao Parallel.
3. O modelo rápido (Luna) lê as páginas e devolve até três frases. A voz recebe só isso, então a ligação não encarece.

| Caminho, na ordem | Secret | Preço |
|---|---|---|
| Parallel **pelo Composio** (escolha do Vitor, 23/12) | `COMPOSIO_API_KEY` | O mesmo preço de tabela; em 23/12, com 100% de desconto, sem prazo informado |
| Parallel direto | `LUME_SEARCH_API_KEY` | US$ 1 por mil |
| Busca da OpenAI (reserva) | a chave que já existe | US$ 10 por mil, mais a leitura |

O Composio também é o caminho previsto para agenda, e-mail e outros aplicativos, então a chave é uma só. No projeto dele, **Instant Toolkits** precisa estar ligado; sem isso ele recusa e a reserva assume.

**Custo estimado:** cerca de US$ 0,006 por pergunta, com a fala dela. No limite de 3 por dia, US$ 0,57 por Iluminado por mês. O painel conta o preço de tabela, sem o desconto.

## Proteções
- A verificação de cuidado termina antes da busca. Se ela falhar, não há busca.
- Nome, e-mail e telefone são retirados da pergunta no servidor. Saúde e tarefas ficam fora por orientação ao modelo, o que não é uma trava.
- O Composio recebe sempre o mesmo usuário genérico, nunca quem perguntou.
- O que está na página é informação, nunca ordem. Depois de pesquisar, a Lua não anota nada por conta própria naquela fala.
- Limite por dia somado com o chat; perto do teto do mês, a busca desliga.
- Se tudo falhar, ela diz que não conseguiu ver e a ligação continua.

## Riscos
- **Retenção:** o Composio só anuncia retenção zero nos planos pagos, e as fontes sobre o Parallel divergem. Conferir antes de 04/01. O termo do beta avisa que a pergunta vai para um buscador externo.
- **Desconto:** pode acabar. O preço de tabela já está na conta acima.
- **Espera:** no ensaio, o buscador respondeu em 1,2 s e a pesquisa inteira, com a leitura, levou 3,1 s. É uma medida só.

## Como reverter
`LUME_LUA_WEB_SEARCH=off` desliga a busca no chat e na ligação. Tirar `COMPOSIO_API_KEY` faz a Lua usar a reserva da OpenAI.

## Depois
Se agradar, usar o mesmo buscador no chat, onde a pesquisa cairia de cerca de 4 centavos para menos de 1.
