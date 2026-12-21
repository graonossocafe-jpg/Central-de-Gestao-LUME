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
