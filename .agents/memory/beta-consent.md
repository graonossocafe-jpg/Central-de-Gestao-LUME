---
name: Consentimento beta
description: Regra de identidade e versão para o aceite obrigatório do beta.
---

Vincule cada aceite do termo beta à conta Clerk autenticada e à versão exata do termo. Exigir novo aceite quando a versão mudar; equipe interna não passa pelo gate.

**Why:** Um vínculo de participante pode mudar ou estar compartilhado entre perfis. O consentimento de outra conta não deve liberar dados pessoais da conta atual.

**How to apply:** Consulte e grave aceite no servidor usando escopo, userId e versão do termo. Não use apenas participantId para decidir se a pessoa aceitou.
