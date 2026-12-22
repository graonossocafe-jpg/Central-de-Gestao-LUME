# 010 — Custo por conversa e comparação de modelos

**Data:** 22/12/2026 · **Estado:** painel e troca de modelo construídos (22/12), a pedido do Vitor. Teste às cegas no plano.

## Contexto
O Vitor achou a conversa com a IA cara e quer medir isso no beta, testando vários modelos.

A conversa da Lua usa hoje o modelo mais caro da nossa tabela de texto:

| Modelo | Entrada (US$ / 1 mi de tokens) | Saída (US$ / 1 mi de tokens) | Uso hoje |
|---|---|---|---|
| Astra | 8,00 | 40,00 | conversa, mensagens de acompanhamento, resumos, mentoria |
| Sol | 2,00 | 10,00 | nenhum |
| Luna | 0,10 | 0,50 | comandos rápidos e classificador de cuidado |

Com os mesmos tokens, o Sol custa **um quarto** do Astra. Falta saber se a Lua continua sendo a Lua, e se ele gasta os mesmos tokens.

## O que foi construído
**Beta → Custo da IA** mostra:
- custo no período, **por mensagem**, **por conversa**, por pessoa por dia e projeção do mês;
- **onde o dinheiro é gasto** (por uso) e **com o que** (ler, reler com desconto, escrever, ouvir, falar, buscar);
- **o que a Lua lê antes de responder**: personalidade e regras, ferramentas, dia e lembranças, conversa anterior, mensagem;
- **modelos lado a lado** no mesmo uso: custo médio, tempo e falhas.

**Trocar o modelo da Lua**, na mesma tela, só pela conta dona da Central:
- *Testar só comigo* ou *Usar para todos*, com confirmação; vale em até um minuto, sem publicar. Na voz só existe *Usar para todos*, porque a conta dona não faz ligações;
- mostra quanto o uso do período custaria no outro modelo, com os mesmos tokens;
- guarda o histórico das trocas e volta ao padrão quando quiser.

## Como funciona
- Ordem: teste na conta dona → escolha para todos → `LUME_AI_MODEL_<FINALIDADE>` → padrão do código.
- Uma mensagem fica no mesmo modelo do começo ao fim.
- **Se a OpenAI recusar o modelo escolhido**, a resposta por escrito sai no modelo padrão. A falha aparece no painel. Na ligação de voz não há essa volta: a ligação avisa o erro.
- **A verificação de cuidado não troca por aqui.** É ela que percebe risco, e mudar exige um teste próprio.
- Só entram na lista modelos com preço conhecido. Um modelo novo da OpenAI é uma linha em `lib/ai/models.ts` e outra em `lib/ai/pricing.ts`.
- São gravados só tamanhos e contagens. A conversa vira um código sem volta; nenhum texto é guardado.
- O custo por mensagem conta a partir da atualização; o que veio antes entra só no total.

## O que falta
1. **Modelo da conversa:** em 22/12/2026 o Vitor decidiu trocar o Astra pelo **Sol**, que custa um quarto, sem esperar o teste às cegas. Vale para a conversa, a mensagem de acompanhamento, a sugestão de piso e o resumo da ligação. A mentoria fica no Astra: custa centavos por semana e foi com ele que o ensaio não errou a pessoa. O jeito da Lua no Sol ainda precisa ser conferido; voltar é um toque na tela.
   - **Teto definido por ele:** US$ 9 por pessoa por mês, no máximo.
   - **Conferência com a conta da OpenAI:** as mesmas 4 mensagens deram US$ 0,324 nos dois lados.
2. **Economia sem trocar de modelo:** feita na decisão [011](011-economia-da-lua.md).
3. **Voz:** decidida em 22/12/2026. O Vitor ouviu a **2.1 mini** em duas ligações e ela virou o padrão. As duas custaram US$ 0,056; na 2.1, com os mesmos tokens, seriam cerca de US$ 0,23. Fora isso, entender a fala custa US$ 0,017 por minuto falado e passou a ser medido.
4. **Outros fornecedores**, se fizer sentido depois do beta.

## Regras
- **Quem decide é o Vitor**, pela tela. Recomendação: testar na própria conta antes de usar para todos.
- Cuidado, confirmações e permissões são do servidor e valem com qualquer modelo.
- A versão A continua sendo a referência de personalidade.
- Com 10 pessoas, não dividir o grupo entre modelos: a amostra é pequena e a experiência ficaria desigual.
- Comparar custo por mensagem, e não só o preço da tabela: um modelo barato que precisa de mais rodadas pode sair caro.
- Os valores são estimativas; a fatura da OpenAI é a referência.

## Como reverter
Na tela, escolher o padrão. As trocas ficam em `lume_ai_model_changes`; sem nenhuma linha, tudo volta à configuração.
