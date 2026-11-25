---
name: Compatibilidade do SDK de armazenamento
description: Atualizações do cliente GCS podem quebrar a autenticação automática do sidecar.
---

O modelo de App Storage com credenciais `external_account` do sidecar foi validado com `@google-cloud/storage` 7.x e `google-auth-library` 9.x. A combinação 9.x/11.x tentou descobrir um projeto GCP e falhou em operações de metadados, embora o PUT assinado funcionasse.

**Why:** um upload pode parecer bem-sucedido no navegador e ainda falhar ao finalizar ou baixar o arquivo. A falha não significa ausência de bucket ou de autenticação do usuário.

**How to apply:** não atualizar os majors desses clientes sem conferir PUT direto, metadados, cópia privada e leitura autorizada com a configuração normal do ambiente. Preservar a autenticação do sidecar; uma variável temporária com projeto fictício não é correção permanente. Se o modelo oficial mudar, reavaliar a compatibilidade em vez de tratar essa combinação como uma exigência eterna.
