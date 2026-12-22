# 001 — Agendador da proatividade: Inngest

**Data:** 21/12/2026 · **Decisão de:** Vitor (fundador), com recomendação técnica do Claude · **Estado:** em validação (prova de 7 dias, 31/12 → 07/01; adiada pelo Vitor em 22/12, antes era 25/12)

## Contexto
A Lua precisa agir no momento certo, sem a pessoa abrir o app: check-in no horário combinado, reunião chegando na agenda, retomada de algo parado. Isso exige um agendador confiável.

Achados que pesaram:
- A Central está publicada em **Autoscale** (`.replit`), que desliga o servidor quando não há uso. Um agendador *dentro* do servidor não dispara nesse modo.
- O banco de produção do Replit cobra por hora em que está ativo (~US$0,16/h) e só "dorme" após ~5 min sem consultas. Um agendador que consulta o banco a cada poucos segundos o mantém acordado 24 h (~US$117/mês).
- Não havia nenhuma rotina periódica na Central.

## Opções avaliadas
| Opção | Custo no beta | Confiabilidade | Manutenção | Observação |
|---|---|---|---|---|
| Rotina própria (`setInterval`) | VM + banco sempre acordado | tudo a provar por nós | alta | exige Reserved VM |
| pg-boss (fila sobre o nosso Postgres) | VM + ~US$117/mês de banco | alta, biblioteca madura | média | exige Reserved VM |
| **Inngest** (gerenciado) | **US$0** (grátis até 50 mil execuções/mês) | alta: novas tentativas e painel de execuções prontos | baixa | chama a Central por HTTP; funciona com Autoscale |
| Trigger.dev | grátis até US$5/mês | alta | média/alta | roda nosso código na nuvem deles; acesso ao banco de fora |
| Agendamento do Replit | ~US$2/mês + uso | média | média | horário fixo, sem horário exato por pessoa |

## Decisão
**Inngest**, chamando o endpoint `/api/inngest` da Central.
- `step.sleepUntil` acorda a função no minuto exato do check-in de cada pessoa.
- **Só saem da Central identificadores e horários** — nenhum conteúdo, nome ou conversa. O conteúdo é lido do nosso banco no momento da execução.

## Como evitamos duplicidade (vários check-ins no mesmo dia são legítimos)
Chave = tipo + identificador do alvo + horário previsto. Ex.: `checkin:{episodioId}:{horarioPrevisto}`, `agenda:{eventoId}:{inicio}`, `retomada:{alvo}:{data}`, `batimento:{janela}`.
1. `id` do evento no Inngest = a chave (o Inngest descarta repetidos).
2. `idempotency` da função pela mesma chave.
3. Tabela `lume_lua_proactive_deliveries` com **restrição única** na chave — a garantia final antes de mostrar ou enviar.

Se o horário mudar, o evento antigo é cancelado (`cancelOn` pelo id do episódio) e, ao acordar, a função **confere de novo** se o compromisso ainda vale.

## Batimento (prova de confiabilidade)
- Na prova: a cada 5 min, **só das 7h às 23h** (São Paulo) — de madrugada servidor e banco dormem.
- Depois: a cada 15 min no mesmo horário.
- Cada execução grava atraso (previsto × executado), resultado e tentativas em `lume_scheduler_runs`; o painel de saúde mostra isso para admin.

## Critério de aceite (08/01)
Em 7 dias: **≥99%** das execuções em até 5 min do horário previsto, **zero duplicadas**, custo medido.

## Estimativa de consumo (hipótese a validar)
- Inngest: batimento ~1.350 execuções na prova; ~1.900/mês depois; gatilhos reais ~2 mil/mês com **10 pessoas** (Revisão 2) → total ~3 a 4 mil/mês, bem abaixo de 50 mil.
- Banco e servidor: custo marginal perto de zero além do uso diurno.

## Riscos
- Fornecedor novo (conta e chaves `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY` nos Secrets do Replit, colocadas pelo Vitor).
- Indisponibilidade do Inngest → plano C abaixo.

## Como reverter
- **Plano B:** pg-boss na Reserved VM, consultando a cada ~30 s (mesmas chaves de duplicidade).
- **Plano C:** se a prova falhar, a Lua faz as abordagens **quando a pessoa abre o app**, sem agendador; avisos no navegador ficam desligados.
- A lógica dos gatilhos fica em `lib/` da Central, independente do Inngest — trocar o "relógio" não muda as regras.

## Relação com a Reserved VM
O agendador **não depende** da Reserved VM. A VM continua recomendada por velocidade (sem "acordar"), estabilidade da ligação de voz e custo previsível — decisão separada, em 08/01.

## Como está implementado (21/12)
- `artifacts/api-server/src/lib/scheduler/`: `client.ts` (Inngest), `functions.ts` (batimento e entrega), `deliveries.ts` (chave única e entrega conferida no banco), `runs.ts` (registro da prova), `proof.ts` (regras puras), `index.ts` (interface `agendar` / `cancelar`, a troca de fornecedor muda só aqui).
- Endpoint do Inngest: `/api/inngest`, montado só quando `INNGEST_EVENT_KEY` e `INNGEST_SIGNING_KEY` existem.
- Tabelas: `lume_scheduler_runs` (prova: atraso, execuções por chave, tentativas) e `lume_lua_proactive_deliveries` (abordagens, chave única).
- Painel: **Beta → Saúde do agendador**, com botões "Testar em 2 min" e "Testar em 10 min" (check-in de teste para a própria conta).

### Teste de ponta a ponta local (21/12, servidor de desenvolvimento do Inngest)
- Entrega agendada para 13h29: chegou com **0,4 s** de atraso.
- Batimento das 13h30: **0,1 s** de atraso.
- Agendar a mesma chave duas vezes: recusado ("já agendado"), um único evento.
- Cancelar 20 s depois de agendar: a espera foi cancelada pelo Inngest e nunca acordou.
- Cancelar imediatamente: a espera chegou a acordar, mas a conferência no banco impediu a entrega (é para isso que existe a terceira camada).

### Passo do Vitor depois de publicar
No Inngest → **Apps → Sync new app**, colar `https://<endereço da Central publicada>/api/inngest`. As duas funções ("Lua · batimento" e "Lua · abordagem no horário combinado") devem aparecer.

### Validação no ambiente publicado (21/12)
- Sync no Inngest feito às 13:54 com as 2 funções. Batimentos rodando a cada 5 min.
- Teste "em 2 min" na Central publicada: **chegou com 0,1 s de atraso** (14:17).
- Lição: um teste feito no ambiente de trabalho (`.replit.dev`) gravou no banco de desenvolvimento, mas o Inngest chamou a Central publicada, que não achou o teste e não entregou nada (a conferência no banco funcionou). Correção: **no ambiente de trabalho do Replit o agendador fica desligado**, com aviso no painel. Testes do agendador são sempre na versão publicada.
