# 011 — Economia da Lua: guardar o que não muda

**Data:** 22/12/2026 · **Estado:** construída, aprovada pelo Vitor. Falta o teste no link interno e a publicação.

## Contexto
A cada mensagem a Lua lê um "manual" de cerca de 30 mil letras (personalidade, regras, método e ferramentas), igual para todos. A OpenAI dá desconto para reler um texto, mas só com uma marca no fim do trecho fixo, e a nossa chamada não tinha essa marca.

Teste real de 22/12 no Shell do Replit, com mensagens inventadas e só o manual guardado (30 minutos): **US$ 0,068 → US$ 0,010 por mensagem**, com o desconto entre mensagens saindo de 0 para cerca de 93% do que foi lido.

## Decisão
**A mesma Lua, em outra ordem de leitura.** Modelo, textos, ferramentas, confirmações e cuidado não mudam.
1. Manual, igual para todos, guardado por **12 horas**. Não leva nada de ninguém.
2. O que quase não muda sobre a pessoa durante a conversa (memórias, sobre a pessoa, quadros), por **30 minutos**.
3. O dia, a hora, o cartão aberto, a conversa e a mensagem.

Vale só para a conversa por escrito na versão A. Comando rápido, voz, cuidado e mentoria ficam como estavam.

## A chave (Beta → Custo da IA → Economia da Lua)
Só a conta dona muda; vale a partir da próxima mensagem, sem publicar.
- **Automático** (padrão): ligada, e a Central desliga sozinha quando os números pedem.
- **Sempre ligada.**
- **Desligada:** a chamada volta a ser a de antes.

Em qualquer posição ligada, **uma mensagem recusada pela OpenAI é respondida do jeito de antes**, na mesma hora.

No automático, a Central desliga, avisa a dona (aviso no navegador e sininho) e só religa com um toque dela:

| Motivo | Regra |
|---|---|
| Recusas | 5 seguidas que o jeito de antes respondeu |
| Falhas | 5 ou mais das últimas 10, se os outros usos da IA não estiverem falhando também |
| Lentidão | tempo comum das últimas 20 passou de 1,5 vez o de antes, e mais de 2 segundos |
| Desconto não veio | nas últimas 20, a economia na leitura ficou abaixo de 10% |

**O jeito da Lua nunca desliga nada.** O painel compara propostas confirmadas e combinados feitos, antes e depois, com pelo menos 10 de cada lado. Com 10 pessoas isso é sinal para olhar, não prova.

## Como funciona
- `lib/lume-lua-economy.ts` monta as duas ordens; `lib/ai/economy.ts` guarda a chave e as regras; `lib/ai/index.ts` faz a volta em caso de recusa.
- `lume_ai_economy_changes` guarda as mudanças; `lume_ai_usage.economy` marca as chamadas. Só contadores, nenhum texto.
- Sem conseguir ler a chave, a Lua responde do jeito de antes.
- `pnpm --filter @workspace/api-server run lua:economia` compara os dois jeitos com mensagens inventadas (teto de US$ 1).

## Limites
- As 12 horas e a segunda marca ainda não foram testadas com a OpenAI de verdade.
- Memória nova ou quadro mudado faz a segunda parte ser guardada de novo.
- Os valores são estimativas; a fatura da OpenAI é a referência.

## O que ficou de fora
- **Voz:** é outra API. A economia ali veio da voz menor (decisão [010](010-custo-e-comparacao-de-modelos.md)).
- **Caminho direto** (menos consultas por pedido) e **escolha automática de modelo**: não aprovados.

## Como reverter
Tocar em **Desligada**.
