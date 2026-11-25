---
name: Revogação e concessão automática
description: Por que alterações de função precisam compartilhar serialização entre processos.
---

O marcador privado de concessão inicial, sozinho, não protege uma revogação de uma gravação atrasada. Todos os escritores de função da aplicação devem compartilhar uma trava entre processos, com a leitura atual do provedor dentro da região protegida.

**Why:** inicialização e primeiro acesso podem ler a identidade antes de outra concessão ou revogação. Usar esse snapshot para decidir a atualização permite regravar ADM mesmo com o marcador já persistido.

**How to apply:** ao implementar novas telas, comandos ou automações de permissões, reutilizar o fluxo central de alteração de função, em vez de gravar metadados de função diretamente. Uma atribuição explícita do operador consome a concessão automática inclusive se acontecer primeiro: a decisão do operador deve prevalecer sobre a automação. Não transformar cache do navegador em fonte de autorização.
