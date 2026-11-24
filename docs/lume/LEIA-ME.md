# Central LUME — continuidade

## Fonte e limites desta entrega

O documento `LUME_Documento_Mestre_Replit.docx`, nesta pasta, é a referência integral do produto: 50 capítulos, 70 cenários de aceitação e sete entregas. Ele foi lido por completo antes da estruturação. A implementação inicial **não equivale ao produto completo**.

A primeira versão oferece uma demonstração persistente e isolada por visitante, a fundação de identidade e permissões, catálogo, cadastros, snapshots de contratação, quadro de tarefas, contatos e agenda interna. O aplicativo Expo usa os mesmos serviços e a mesma identidade; sua interface operacional é menor que a web.

O fluxo real de cadastro depende da confirmação de e-mail. O primeiro administrador **não** é o primeiro usuário cadastrado: exige provisionamento seguro de uma conta confirmada. Nenhum acesso de Vitor ou Gean foi concedido sem identificar as contas.

## Organização técnica

- Web: React + Vite, `artifacts/lume-web`, `/`.
- Mobile: React Native + Expo Router, `artifacts/lume-mobile`, `/mobile`; preview nativo mantido.
- API única: Express + TypeScript, `artifacts/api-server`, `/api`.
- PostgreSQL e Drizzle: `lib/db`. Dados reais e sandbox têm escopos separados em todas as consultas.
- Contrato OpenAPI único: `lib/api-spec/openapi.yaml`. Clientes React Query e validadores Zod gerados, não mantidos manualmente.
- Identidade Clerk: web com cookies e proxy oficial; mobile com armazenamento seguro e token. Sem senhas locais ou conta administrativa fixa.
- Cálculos de contrato no servidor; datas de negócio em `America/Sao_Paulo`; meses calendário, nunca meses × 30 dias.
- A API confirma cada gravação; clientes invalidam e recarregam os mesmos registros. O aplicativo não mantém uma segunda base de participantes ou pontos.

## O que é funcional agora

- Cadastros pendentes, busca, ficha, objetivo, ponto A e ponto B.
- Produto informado separado do produto confirmado.
- Descrição versionada do catálogo sem alteração retroativa do snapshot.
- Matrícula administrativa com conferência de datas, contrato, motivo e identificador idempotente.
- Contratos anteriores preservados; programas e ecossistema têm campos distintos.
- Tarefas com etapas, prioridade, prazo, dia planejado, visibilidade, versão e arquivamento.
- Espaço privado visível apenas ao proprietário, inclusive contra o administrador.
- Encontros internos, remarcação, resumo e estados. Somente individuais realizados consomem crédito. Onboarding extra é separado.
- Contato realizado separado de tentativa; histórico de alterações e indicadores com critérios explícitos.
- Tratamento de erro, estado vazio, operação pendente e conflito de edição.
- Demonstração com pessoas fictícias e sem pontos, laudos, doses ou formulários oficiais falsos.

## Ainda não liberado

Entrada guiada completa e rascunho automático; formulários e versões de respostas; kits e logística; upload de documentos; participação coletiva e presenças; notificações e agendamentos automáticos; Google Agenda; WhatsApp/Hotmart integrados; projetos, subtarefas, comentários e compartilhamento granular; neuropsicologia; relatórios completos; Lua IA; Game operacional e importação; comunidade; dose diária; feedback institucional; eventos; publicação nas lojas; exportação e restauração verificadas.

Algumas telas explicam essas dependências, mas isso não as torna implementadas.

## Como continuar

1. Consultar `COBERTURA.md` e o capítulo correspondente do documento antes de alterar regras.
2. Confirmar a identidade dos administradores e os materiais pendentes, sem inventar respostas.
3. Completar a primeira entrega, incluindo gestão de múltiplos papéis/atribuições na interface e comprovação de autenticação real.
4. Implementar a entrada guiada e o salvamento seguro da segunda entrega.
5. Avançar pelas sete entregas, atualizando evidências e cenários efetivamente exercitados.
6. Nunca marcar uma entrega inteira como pronta porque existe uma tela ou tabela.

Veja `OPERACAO.md` para provisionamento e limites de publicação.

## Verificação inicial — 24/11/2026

- Checagem de tipos de API, bibliotecas, web e mobile aprovada.
- Dependências Expo conferidas contra o SDK instalado; instalação congelada do workspace aprovada.
- Pacotes JavaScript iOS e Android exportados. Não houve compilação nativa remota, teste em aparelho ou publicação.
- Requisições de API comprovaram bloqueio anônimo, persistência de tarefas/datas, isolamento entre dois sandboxes, conflito de versão, matrícula idempotente, bloqueio de individual da Jornada e ranking vazio.
- Prévia web inspecionada visualmente. No mobile, a captura inicial ocorreu antes do conteúdo assíncrono; uma leitura posterior do navegador confirmou a home e seus registros carregados, sem substituir inspeção visual completa ou teste nativo.
- Login/cadastro real, contas de administração e interface autenticada ainda não foram exercitados. Não remover a autenticação para contornar essa pendência.
- Não foi realizada a rodada integral dos 70 cenários, nem revisão final, ensaio de restauração ou aceite de produção.
