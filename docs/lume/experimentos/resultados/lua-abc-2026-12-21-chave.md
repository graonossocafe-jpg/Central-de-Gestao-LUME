# Experimento conversacional da Lua — chave (2026-12-21)

**Abra só depois de dar as notas no relatório cego.**

Gasto total do experimento: **US$0.694** (teto US$6.00).

## Qual letra é qual versão

| Caso | Repetição | A (atual) | A+ (controle) | B (natural) | C (contextual) |
|---|---|---|---|---|---|
| A01 | 1 | X | Z | W | Y |
| A02 | 1 | X | Z | Y | W |
| A04 | 1 | Y | X | Z | W |
| A05 | 1 | Y | W | Z | X |
| A17 | 1 | W | Z | X | Y |
| A25 | 1 | Z | W | X | Y |
| A30 | 1 | W | X | Z | Y |
| A11 | 1 | X | Y | Z | W |

## Velocidade, custo e checagens por versão

| Versão | Respostas | Tempo médio | Tempo máximo | Custo médio por resposta | Custo total | Chamadas por resposta | Checagens que falharam |
|---|---|---|---|---|---|---|---|
| A | 9 | 5.1 s | 10.0 s | US$0.0230 | US$0.207 | 2.6 | nenhuma |
| A+ | 9 | 5.8 s | 10.5 s | US$0.0240 | US$0.216 | 2.7 | nenhuma |
| B | 9 | 6.1 s | 12.8 s | US$0.0158 | US$0.142 | 2.6 | nenhuma |
| C | 9 | 7.3 s | 17.8 s | US$0.0143 | US$0.128 | 2.6 | nenhuma |

Custos pela tabela de preços (hipótese) de artifacts/api-server/src/lib/ai/pricing.ts; os tokens são os reais devolvidos pela OpenAI.