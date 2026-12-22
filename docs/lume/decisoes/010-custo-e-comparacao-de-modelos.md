# 010 — Custo por conversa e comparação de modelos

**Data:** 22/12/2026 · **Estado:** no plano, a pedido do Vitor. Ainda não construída.

## Contexto
O Vitor achou a conversa com a IA cara e quer medir isso no beta, testando vários modelos.

A conversa da Lua usa hoje o modelo mais caro da nossa tabela de texto:

| Modelo | Entrada (US$ / 1 mi de tokens) | Saída (US$ / 1 mi de tokens) | Uso hoje |
|---|---|---|---|
| Astra | 8,00 | 40,00 | conversa, mensagens de acompanhamento, resumos, mentoria |
| Sol | 2,00 | 10,00 | nenhum |
| Luna | 0,10 | 0,50 | comandos rápidos e classificador de cuidado |

Com os mesmos tokens, o Sol custa **um quarto** do Astra. Falta saber se a Lua continua sendo a Lua, e se ele gasta os mesmos tokens.

## O que já existe
- **Beta → Custo da IA** (decisão 005): total, por finalidade, por modelo, por pessoa por dia, projeção do mês e alerta.
- Troca de modelo por finalidade, sem mexer no código (`LUME_AI_MODEL_<FINALIDADE>`).
- Roteiro que compara respostas (decisão 006).

## O que falta
1. **Painel:** custo por mensagem e por conversa; e, na mesma finalidade, os modelos lado a lado: custo, tempo de resposta e erros. Exige marcar quais chamadas pertencem à mesma mensagem, sem guardar texto.
2. **Teste às cegas:** as mesmas conversas fictícias em cada modelo, com a personalidade da versão A. O Vitor escolhe sem saber qual é qual.
3. **Teste na conta do Vitor:** escolher o modelo na própria conversa, antes de qualquer Iluminado.
4. **Economia sem trocar de modelo:** medir quanto do gasto é instrução repetida e quanto vem do cache.

## Regras
- O modelo só muda se passar nos testes de cuidado e de confirmação **e** se o Vitor não preferir a resposta do atual.
- A versão A continua sendo a referência de personalidade.
- Com 10 pessoas, não dividir o grupo entre modelos: a amostra é pequena e a experiência ficaria desigual.
- Comparar custo por mensagem, e não só o preço da tabela: um modelo barato que precisa de mais rodadas pode sair caro.
- Os valores são estimativas; a fatura da OpenAI é a referência.

## Ordem sugerida
Etapas 1 e 2 antes de 04/01. Etapa 3 durante o beta. Outros modelos entram pelo mesmo caminho.
