---
name: Colisões de nomes no gerador da API
description: Restrição observada no Orval ao combinar parâmetros de caminho e consulta.
---

Ao combinar parâmetros de caminho e consulta na mesma operação, conferir os nomes gerados antes de alterar exportações manualmente.

**Why:** a versão do gerador usada pelo projeto produziu duas exportações `*Params` com o mesmo nome: o schema Zod dos parâmetros do caminho e o tipo TypeScript dos parâmetros de consulta. A geração terminou, mas a compilação das bibliotecas falhou.

**How to apply:** quando um comando de escrita precisa de uma versão para controle de concorrência, preferir um corpo de requisição referenciando um schema com nome da entidade. Isso evitou a colisão sem editar arquivos gerados. Para consultas que realmente exigem ambos os tipos de parâmetro, investigar a configuração do gerador em vez de apagar exportações geradas.

Corpos de requisição definidos inline também podem gerar colisão entre o valor Zod `*Body` e o tipo TypeScript exportado no mesmo barrel.

**Why:** o gerador exporta schemas de validação e modelos TypeScript juntos; um corpo inline pode receber o mesmo nome da constante Zod.

**How to apply:** definir modelos de entrada nomeados em `components/schemas` e referenciá-los no `requestBody`. Não editar saídas geradas nem remover exports para esconder a colisão.
