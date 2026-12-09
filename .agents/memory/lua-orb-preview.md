---
name: Escopo da Lua
description: Limites de execução do demo local e do assistente real da Lua na Central LUME.
---

A prévia da Lua em `/demo?lua-demo=1` é exclusiva do desenvolvimento: usa uma identidade e tarefas fictícias, aplica efeitos apenas ao estado local da página e nunca consulta ou grava no servidor. O chat real da Lua existe atrás do controle de status e só pode operar quando o servidor for ativado explicitamente com `LUME_AI_ENABLED=true` e uma credencial de servidor válida; não habilitar, testar com provedor pago ou expor essa credencial sem autorização específica. O assistente real prepara ações para confirmação explícita e continua sujeito às permissões existentes. A orbe usa a imagem lunar servida localmente, com crédito NASA/GSFC/SVS.

**Why:** O usuário pediu uma demonstração interativa com dados inventados, sem chamadas pagas nem publicação, mantendo a integração real preparada, mas desativada por configuração até autorização futura.

**How to apply:** Preserve o isolamento do demo e não reutilize sua simulação como prova de autorização ou gravação real. Mantenha a API real fechada quando a configuração estiver ausente e valide permissões no servidor antes de preparar ou aplicar qualquer mudança.
