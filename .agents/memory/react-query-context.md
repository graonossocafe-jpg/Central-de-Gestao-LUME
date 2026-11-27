---
name: Contexto único do React Query
description: Evita falhas de contexto entre o app web e o cliente compartilhado da API.
---

O Vite do app web deve deduplicar `@tanstack/react-query` junto com React e React DOM.

**Why:** O pacote compartilhado da API pode resolver React Query com uma combinação diferente de peer dependencies. O provider da aplicação e os hooks gerados acabam usando instâncias distintas, causando `No QueryClient set` mesmo quando o provider existe na árvore.

**How to apply:** Ao adicionar outro consumidor de `@workspace/api-client-react` ou alterar versões de React, deduplicar React Query no bundler web e verificar o bundle compilado para garantir um único contexto.
