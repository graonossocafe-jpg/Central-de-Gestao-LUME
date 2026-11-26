---
name: Revogação e concessão automática
description: Por que alterações de função precisam compartilhar serialização entre processos.
---

O marcador privado de concessão inicial, sozinho, não protege uma revogação de uma gravação atrasada. Todos os escritores de função da aplicação devem compartilhar uma trava entre processos, com a leitura atual do provedor dentro da região protegida.

**Why:** inicialização e primeiro acesso podem ler a identidade antes de outra concessão ou revogação. Usar esse snapshot para decidir a atualização permite regravar ADM mesmo com o marcador já persistido.

**How to apply:** ao implementar novas telas, comandos ou automações de permissões, reutilizar o fluxo central de alteração de função, em vez de gravar metadados de função diretamente. Uma atribuição explícita do operador consome a concessão automática inclusive se acontecer primeiro: a decisão do operador deve prevalecer sobre a automação. Não transformar cache do navegador em fonte de autorização.

Para novos convites ADM, a autoridade global da Central fica no banco da aplicação, separada do papel do provedor de login; não promover convidados gravando `admin` no Clerk.

**Why:** o proprietário precisa permanecer distinto de Gean, e revogar uma concessão deve retirar o acesso mesmo que uma sessão ou um metadado do provedor ainda diga ADM. O marcador de bootstrap não identifica sozinho o proprietário: decisões explícitas de função também consomem esse marcador.

**How to apply:** identificar o proprietário pela configuração confiável e pelo e-mail principal verificado; consultar a autoridade atual para conceder acesso global. Se um fluxo realmente alterar metadados do provedor, a regra de serialização acima continua obrigatória.
