---
name: Responsáveis das tarefas
description: Integridade das contas oferecidas para atribuição de tarefas nos quadros LUME.
---

Só oferecer como responsável por uma tarefa uma pessoa que tenha uma conta LUME real e pertença à sala. O proprietário técnico `system` da sala padrão não representa uma pessoa e nunca deve aparecer como opção atribuível.

**Why:** tentar gravar o identificador técnico como responsável viola a chave estrangeira de `lume_task_assignees` e transforma uma seleção aparentemente válida em erro 500.

**How to apply:** filtre membros sintéticos antes de renderizar a lista e valide tanto o vínculo com a sala quanto a existência da conta na API. Em erro, reverta a seleção otimista para o último valor confirmado.
