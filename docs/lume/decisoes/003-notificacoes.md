# 003 — Avisos fora do app: Web Push padrão + dentro do app

**Data:** 21/12/2026 · **Estado:** decidida (canal escolhido pelo Vitor: app + aviso no navegador)

## Achados
- A web ainda não tem manifest nem service worker; o app Expo não tem notificações.
- **Android (Chrome):** Web Push funciona no navegador e no app instalado.
- **iPhone:** só **iOS 16.4+** e **só com a Central adicionada à Tela de Início**. A permissão precisa vir de um toque; se negar, o iPhone não pergunta de novo. Sem imagens na notificação. No iOS 26 o atalho já abre como app.

## Opções
| Opção | Custo | Observação |
|---|---|---|
| **Web Push padrão** (`web-push`, chaves VAPID) | US$0 | padrão aberto, sem fornecedor |
| OneSignal | grátis no início | mais um fornecedor; ajuda com guias de instalação |
| Expo push (app nativo) | US$0 | só quando o app for para as lojas |

## Decisão
**Dentro do app sempre** (card na tela inicial + mensagem da Lua esperando) **+ Web Push padrão** para quem permitir.

## Operacional
No encontro de 04/01, o Vitor guia todos a "Adicionar à Tela de Início" e "Permitir avisos" (pedido feito por um botão, depois de explicar o porquê).

## Riscos e reversão
Sem permissão ou sem suporte, a abordagem continua dentro do app. O envio por push fica atrás de uma chave (desliga sem afetar o resto).

## Como ficou implementado (Proatividade v1, 21/12)
- **Três gatilhos:** check-in no horário combinado (6h–23h), compromisso do Google Agenda chegando (reunião com outras pessoas ou link de vídeo, aviso ~2 h antes) e retomada sem culpa (algo parado há 2 a 10 dias, no máximo uma por dia, 8h–21h).
- **Regras conferidas na hora de entregar** (`lib/proactive/index.ts`): consentimento do beta, chave do tipo ligada, nenhum sinal de cuidado hoje ou ontem, mensagens do piso não pausadas, horário de silêncio, alvo ainda válido e limite do dia (até 4 check-ins combinados e 2 abordagens por iniciativa da Lua).
- **Dentro do app sempre:** um cartão na tela inicial com respostas de um toque; "Ainda não, me ajuda" e "Preparar comigo" abrem a Lua já com o assunto. Sem o agendador (no workspace), as abordagens são entregues quando a pessoa abre a Central (plano C).
- **No navegador:** `lib/notify/` com `web-push` e chaves VAPID nos Secrets (`LUME_VAPID_PUBLIC_KEY`, `LUME_VAPID_PRIVATE_KEY`). O texto do aviso é genérico, sem conteúdo na tela bloqueada. Inscrições só de serviços de push conhecidos; inscrições vencidas são apagadas sozinhas.
- **A pessoa controla:** Configurações → "Avisos" liga e desliga cada tipo e o aviso neste aparelho. "Não me chame para isso" no próprio cartão desliga o tipo.
- **Medição:** cada abordagem guarda a resposta (aceita, feito, adiada, dispensada, desligada) e o motivo quando não foi entregue, para o painel intenção→ação.
