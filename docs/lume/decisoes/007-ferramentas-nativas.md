# 007 — Ferramentas nativas da OpenAI: custos certos e busca na internet

**Data:** 22/12/2026 · **Estado:** aprovada pelo Vitor; custos e busca construídos. A busca começa **só na conta do Vitor**. O teste real vem depois de publicar.

## Contexto
A Lua só sabia o que está na Central. Para "que horas abre", "quanto custa" ou "como se faz", a pessoa precisava sair da conversa e pesquisar sozinha.

**Regras do Vitor:** preservar a versão A, não reconstruir o agente, custos e Web Search primeiro.

## As três perguntas
1. **Esforço que elimina:** sair da conversa, abrir o navegador, escolher entre dez links e voltar. Para quem tem TDAH, é aí que o foco se perde.
2. **Pronto existe?** Sim, e é melhor que o nosso: a ferramenta `web_search` da OpenAI funciona na mesma chamada que já fazemos. Não construímos buscador.
3. **Diferencial:** a Lua pesquisa sabendo do dia da pessoa e devolve um próximo passo, com as fontes à mostra.

## Decisão
**Quem pode:** Secret `LUME_LUA_WEB_SEARCH`.

| Valor | Efeito |
|---|---|
| vazio ou `owner` | só a conta dona da Central (padrão) |
| `all` | todas as contas |
| `off` ou qualquer outro | ninguém |

**Quanto pode:** 3 buscas por mensagem e 20 por pessoa por dia (`LUME_LUA_WEB_SEARCH_DAILY`). A conta usa o registro de custo que já existe, sem tabela nova. No fim do limite, a Lua avisa e responde com o que sabe.

**Como aparece:** "Estou pesquisando na internet…" enquanto procura; a resposta sem links no meio; e **Fontes** embaixo, com até 5 páginas `https`.

**Sem a busca liberada, a chamada é idêntica à de antes** (há teste para isso). A orientação da busca só entra quando ela está ligada. Comandos curtos ("anota…", "marca…") continuam no modelo rápido, sem busca.

## Proteções
- **O cuidado vem primeiro:** para o Iluminado, a verificação de risco termina antes de a busca ser oferecida. Se a verificação falhar, a mensagem segue sem busca.
- **Dados da pessoa fora da pesquisa:** a Lua é orientada a pesquisar com termos gerais, sem nome, contato, saúde ou tarefas. O nome já não vai para a IA.
- **Páginas não mandam na Lua:** depois de uma busca, ela não grava lembrança nem episódio por conta própria na mesma mensagem. Mudanças sem pedido claro continuam virando proposta, com o toque da pessoa.

## Custo
- US$0,01 por busca, mais os tokens das páginas lidas. No limite diário, as buscas em si somam US$0,20 por pessoa.
- Tudo aparece em **Beta → Custo da IA**.
- **Preços corrigidos em 21/12:** a tabela era uma hipótese e estava cerca de 3 vezes abaixo no modelo da conversa. Agora usa os preços oficiais, incluindo a escrita de cache.

## Riscos
- **A orientação não é uma trava:** não levar dados da pessoa para a pesquisa depende de o modelo obedecer. Por isso a busca começa só na conta do Vitor, e vale rever antes de usar `all`.
- **Mais espera:** pesquisar leva mais tempo; o limite dessas mensagens passou de 20 para 60 segundos. Com `all`, o Iluminado espera também a verificação de cuidado.
- **Fonte errada:** a Lua pode citar uma página ruim. As fontes ficam à mostra para conferir.

## Como reverter
`LUME_LUA_WEB_SEARCH=off` nos Secrets e republicar. Nada fica guardado além da contagem de buscas.

## Fora desta entrega
Busca na ligação de voz.

## Próximas ferramentas, por caso de uso
1. **File Search:** a biblioteca metodológica da LUME, separada da memória pessoal.
2. **Code Interpreter e Image Generation:** capacidades de assistente pessoal, avaliadas por caso.
3. **Composio:** integrações externas pelo nosso servidor, com validação, isolamento por pessoa e consentimento.
4. **Tool Search:** carregar menos ferramentas por conversa.
5. **Comparação Astra × Sol**: virou a [decisão 010](010-custo-e-comparacao-de-modelos.md).
