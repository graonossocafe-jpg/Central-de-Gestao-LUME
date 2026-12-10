---
name: Responsáveis das tarefas
description: Integridade das contas oferecidas para atribuição de tarefas nos quadros LUME.
---

Só oferecer como responsável por uma tarefa uma pessoa que tenha uma conta LUME real e pertença à sala. O proprietário técnico `system` da sala padrão não representa uma pessoa e nunca deve aparecer como opção atribuível.

**Why:** tentar gravar o identificador técnico como responsável viola a chave estrangeira de `lume_task_assignees` e transforma uma seleção aparentemente válida em erro 500.

**How to apply:** filtre membros sintéticos antes de renderizar a lista e valide tanto o vínculo com a sala quanto a existência da conta na API. Em erro, reverta a seleção otimista para o último valor confirmado.

Em salas pessoais, somente o dono da sala pode ser responsável. Acesso administrativo, mentoria ou associação explícita à sala não autoriza atribuição.

**Why:** a sala pessoal pertence ao Iluminado; permissão de leitura ou gestão não representa consentimento para receber tarefas como responsável.

**How to apply:** identifique salas pessoais no contrato de membros, filtre a lista para o dono e revalide no servidor qualquer atribuição enviada, sem enfraquecer o acesso de mentores às tarefas compartilhadas.
