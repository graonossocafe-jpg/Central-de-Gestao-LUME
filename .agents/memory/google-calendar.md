---
name: Integração com Google Agenda
description: Regras duráveis de sincronização entre a agenda do LUME e o Google Calendar.
---

Cada mentor conecta a própria agenda Google. A sincronização deve funcionar nos dois sentidos entre Google Calendar e Central LUME, e os encontros devem enviar convites aos participantes.

**Why:** o usuário escolheu explicitamente esse comportamento para a Agenda do LUME.

**How to apply:** não substituir por uma agenda única compartilhada, sincronização unidirecional ou eventos sem convidados sem uma nova decisão do usuário.

O evento deve ser organizado pela conta Google da pessoa que agenda o encontro no LUME, mesmo quando o campo de mentor indicar outra pessoa. Sincronizar somente encontros LUME vinculados; não importar compromissos pessoais como mentorias.

**Why:** o usuário definiu que o organizador é quem está agendando e que eventos externos não devem ser reinterpretados como sessões LUME.

**How to apply:** vincular a conta Google do usuário que cria o encontro; ao sincronizar, não criar registros LUME a partir de eventos pessoais sem vínculo.

As contas do LUME usam Clerk, então a integração Google conectada ao workspace não substitui a autorização individual dos mentores.

**Why:** cada mentor precisa autorizar a própria agenda dentro da conta LUME, sem usar a conta Google de quem mantém o workspace.

**How to apply:** manter OAuth Google por usuário LUME e guardar tokens de renovação criptografados; não trocar por uma credencial compartilhada do workspace.
