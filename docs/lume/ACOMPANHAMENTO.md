# Acompanhamento do iluminado

## Conversas e permissões

- **Conversa com o mentorado:** a própria pessoa, os mentores atualmente atribuídos e a administração.
- **Somente mentores — privado:** mentores atualmente atribuídos e administração. Operação e profissionais não recebem esse conteúdo.
- O servidor valida participante, escopo e audiência em cada leitura, envio, citação e download. Uma citação só aceita uma mensagem do mesmo participante e canal.
- Nome, papel e horário são registrados pelo servidor usando a conta autenticada. O nome fica preservado no histórico.
- O histórico é paginado em blocos de 30 mensagens; a tela consulta novas mensagens a cada dez segundos enquanto a conversa está aberta.

## Anexos privados e Ver mindset

Os arquivos são enviados diretamente ao App Storage por uma URL temporária de escrita. Apenas caminho e metadados são guardados no PostgreSQL.

- Até cinco anexos por mensagem, dez MB por arquivo: PNG, JPEG, WebP, PDF ou TXT.
- Resultados de mindset aceitam apenas imagens e exigem o nome do teste. Não existem resultados oficiais ou imagens fictícias pré-carregados.
- Depois do upload, o servidor confere tamanho, tipo e assinatura. A geração validada é copiada para um objeto privado distinto, que não pode ser alterado pela URL temporária original.
- Nenhuma URL pública de leitura é fornecida. O download passa novamente pelo acesso atual do participante/canal. Os downloads usam `private, no-store`, `nosniff` e nome de arquivo seguro.
- Arquivos ainda não publicados numa mensagem permanecem acessíveis apenas ao autor do envio; a revogação de uma atribuição também bloqueia novos downloads do mentor.
- Por ora, até cem solicitações de arquivo por conta/escopo por dia. Uploads abandonados não têm rotina automática de expiração; não apagar anexos de conversas ou resultados ao fazer limpeza futura.
- O cliente não interpreta HTML nem busca os links para produzir prévias. PDFs e textos são baixados, não executados na página.

## Mentorias e créditos

Em **Contato → Registrar mentoria**, selecionar matrícula e preencher título, data, horário, duração, comentário e quem pode ler esse comentário. A autoria vem da conta, não de um nome digitado.

Uma transação registra encontro realizado, comentário e contato. Sem comentário não há sessão contabilizada. A conclusão de encontros individuais já agendados segue a mesma regra.

- O saldo é contado pelos encontros individuais realizados da matrícula selecionada, nunca por um número incrementado no navegador.
- Onboarding extra e encontros de grupo não consomem os doze individuais.
- Reenvios e conclusões simultâneas são serializados por participante, com chave idempotente no registro e versão no encontro.
- Editar título, data ou duração de uma sessão realizada não reinicia seu crédito. Reverter uma mentoria realizada para agendada/cancelada não é uma ação de correção de histórico suportada por esta entrega.
- A ficha mostra matrícula vigente; sem vigente, mostra a futura mais próxima; sem futura, o histórico mais recente. Esse rótulo não ativa antecipadamente o pacote. As matrículas conservam seus próprios totais e datas.
- Contratações novas de Círculo/Black recebem as doze sessões do catálogo; snapshots anteriores e a regra de zero da Jornada são preservados.

## Vela e notificações

**Acesa:** sem sinal manual de atenção. **Apagada:** **Precisa de atenção**.

Ao apagar, um evento persistente distribui alertas internos a todas as contas ativas com papel mentor, obtidas do diretório Clerk. A demonstração notifica somente sua própria conta fictícia. Repetir estado ou chave de envio não repete notificações.

A caixa **Alertas** mostra até cem registros, com estado lido/não lido e atualização a cada quinze segundos. Mentores sem atribuição recebem texto genérico, sem nome, link para a ficha, mensagem privada ou resultado de teste. Receber o aviso não concede acesso.

### WhatsApp — não conectado

O usuário dispensou a conexão durante esta entrega. Portanto:

- **Não há transporte WhatsApp ativo, configuração de remetente/destinatários/modelo, tentativas de envio ou confirmação de entrega.**
- Registros reais ficam como `configuration_pending`; os demonstrativos, `disabled_demo`.
- Esses estados não significam “enviado” nem “agendado para envio automático”. Não há liberação automática de alertas antigos ao conectar futuramente.
- A vela e os alertas internos funcionam sem WhatsApp.
- Para ativar: conectar WhatsApp Business oficial; confirmar destinatários, consentimento e modelos; implementar transporte/fila de tentativas, deduplicação e retorno de entrega; validar envio real somente a destinatário expressamente autorizado.

## Banco, testes e limites da evidência

As novas tabelas fazem parte do schema Drizzle existente. Aplicar mudanças de desenvolvimento pelo fluxo usual `pnpm --filter @workspace/db run push`, após conferir o diff. Não há DDL na inicialização do servidor nem no processo de publicação.

`pnpm --filter @workspace/api-server test` inclui a suíte `lume-followup.test.ts`: permissões de duas audiências, autoria, citação, paginação, restrições de anexos, matrícula futura 0/12, comentário obrigatório, atomicidade, concorrência pelo último crédito e notificações idempotentes.

Essa suíte usa contextos confiáveis **somente no aplicativo de teste**, não um atalho de autenticação no servidor real. Não é prova de login Clerk ponta a ponta. Evidências do navegador e eventuais impedimentos devem ser registrados separadamente na matriz de cobertura.

O diagnóstico opcional `pnpm --filter @workspace/api-server exec tsx src/scripts/check-participant-uploads.ts` usa somente demonstrações isoladas e uma imagem técnica minúscula. Confere os três canais, PUT real no armazenamento, validação, publicação, leitura privada, conclusão idempotente e impossibilidade de sobrescrever o arquivo publicado pela antiga URL de upload. Não executa envios externos de alertas.

O cliente GCS está limitado ao major 7 e a biblioteca de autenticação ao major 9, compatíveis com o modelo de credenciais do sidecar. Uma atualização de major exige repetir esse diagnóstico sem variáveis temporárias de projeto.

## Tarefas para agendar sessões do Círculo

O quadro padrão cria, para cada pessoa com matrícula ativa do Círculo dos Iluminados, período individual vigente e pelo menos um crédito não utilizado, uma única tarefa de agendamento na coluna padrão **Depois**. Uma reunião individual futura já agendada suprime o lembrete. O primeiro acesso administrativo à lista de tarefas reconcilia as matrículas existentes; matrículas novas e mudanças de agenda/realização reconciliam no mesmo commit da operação.

Ao agendar, a tarefa passa para **Feito**. Ao cancelar o agendamento, ela volta para **Depois** com o mesmo identificador. Quando uma sessão individual é concluída, gera-se a próxima tarefa se a matrícula ainda tiver créditos e não houver outra reunião individual futura. Assim nunca há mais de um lembrete aberto para agendamento por pessoa. O fluxo consulta `sessionsTotal` e sessões concluídas da matrícula; não decrementa nem duplica créditos, não conta onboarding ou sessões de grupo e não inclui LUME Black nesta regra específica. Matrículas futuras, vencidas e a Jornada não geram tarefa. Fechar a matrícula ou consumir todos os créditos arquiva pendências; a trilha concluída é preservada.

Essas tarefas ficam no espaço compartilhado de quadros, vinculadas ao mentorado, com audiência de equipe e no quadro padrão da conta que aciona a operação. Apenas administração e mentores executam a reconciliação; sandbox demonstrativo não gera tarefas reais. IDs de gatilho únicos e trava da linha do participante tornam o backfill idempotente e serializam a concorrência com matrícula/agendamento.

**Verificação:** testes de API cobrem posição “Depois”, duplicidade concorrente, marcação ao agendar, reabertura ao cancelar, ciclo seguinte após conclusão, matrículas fora da elegibilidade, conta de créditos esgotada, isolamento da demonstração, bloqueio de mentor sem atribuição e leitura da lista que cria e retorna o cartão. A suíte integral registra 26 testes aprovados e a verificação de tipos da API passou.

Esta entrega não publica o produto, não altera o aplicativo nativo e não conclui os demais capítulos do documento mestre.
