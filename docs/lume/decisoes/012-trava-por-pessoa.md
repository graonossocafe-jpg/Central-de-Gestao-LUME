# 012 — Trava de US$ 9 por Iluminado por mês

**Data:** 22/12/2026 · **Estado:** construída, aprovada pelo Vitor. Falta o teste no link interno e a publicação.

## Contexto
O Vitor definiu US$ 9 por pessoa por mês como "o teto do teto". Com a conversa no Sol (decisão 010), o que mais pesa é a voz: cerca de US$ 0,03 por minuto, ou US$ 9 com 10 minutos todos os dias.

## Decisão
1. **Ligação de 5 minutos por dia**, em vez de 15 (`LUME_VOICE_DAILY_LIMIT_MINUTES` ainda muda).
   - **Mais tempo para uma pessoa, só naquele dia:** o botão **+10 min hoje** em Configurações → Voz beta com a Lua (até 60 minutos no dia). A trava do mês continua valendo; se a pessoa já chegou a ela, o botão avisa a equipe. É a única tela que mostra isso sobre alguém.
2. **A Lua fala menos na ligação:** uma ou duas frases por vez, sem repetir a pessoa. Continuam o acolhimento e as confirmações com título e quando. O chat não muda.
3. **Trava pelo gasto do mês de cada Iluminado** (`lib/ai/cap.ts`):

| Gasto no mês | O que acontece |
|---|---|
| US$ 7,20 (80%) | A ligação para até o dia 1º. O chat segue igual. |
| US$ 8,10 (90%) | A conversa passa para o Luna, 20 vezes mais barato que o Sol. |

- **A Lua nunca para de responder** e a verificação de cuidado não depende da trava.
- **Quem é da equipe fica fora.** O valor muda pelo Secret `LUME_AI_PERSON_CAP_USD`.
- O painel mostra quantas pessoas estão perto do teto e o maior gasto, nunca quem.

## Riscos
- **US$ 9 não é um corte absoluto.** Depois de US$ 8,10 sobra dinheiro para umas 300 mensagens no Luna (estimativa). Quem passar disso no mesmo mês pode ultrapassar um pouco.
- **O gasto é estimado** pela tabela de preços, sem câmbio e impostos. Uma ligação que já começou termina.
- **A Lua pode ficar mais simples no Luna.** Se a OpenAI recusar o Luna, o modelo padrão responde.
- Se o gasto não puder ser lido, a Lua funciona como sempre: a trava falha para o lado da pessoa. O limite de gasto da conta da OpenAI é a segunda proteção.
