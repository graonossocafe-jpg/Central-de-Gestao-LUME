---
name: Autocadastro e teste LUME
description: Requisitos permanentes para a entrada pública de novos Iluminados e a separação de contas existentes.
---

Novos Iluminados devem poder se cadastrar com nome, e-mail e WhatsApp, entrar diretamente na Central sem senha, código ou onboarding obrigatório, e receber 15 dias de acesso de teste contados no servidor desde o primeiro cadastro. Ao expirar, os dados permanecem preservados e nenhuma cobrança automática ocorre.

No cadastro/onboarding, perguntar uma vez há quanto tempo a pessoa faz parte da LUME e salvar a resposta no próprio perfil. Um encontro de boas-vindas só fica disponível quando existir matrícula confirmada na Jornada de Ascensão, a resposta for “Entrei agora” e o benefício ainda não tiver sido usado. Cadastro de teste e declaração de plano não comprovam matrícula. Jornada não mostra contador regular de sessões individuais; os saldos configurados de sessões são para Círculo e Black. Não criar encontro automaticamente nem alterar agendamentos históricos.

**Why:** o usuário definiu a entrada sem fricção para novos Iluminados e quer manter os dados, permissões e planos de contas atuais intactos.

**How to apply:** não vincular contas ou perfis existentes apenas por coincidência de e-mail. Um cadastro público só pode abrir seu próprio perfil novo. Reutilizar a resposta salva se a matrícula for confirmada depois; fazer a verificação do benefício no servidor e tornar agendamento/conclusão idempotentes. Se o Clerk atual não permitir iniciar uma sessão isolada sem verificação, não contornar a autenticação nem assumir controle de uma identidade: explicar o bloqueio e pedir a decisão do usuário.
