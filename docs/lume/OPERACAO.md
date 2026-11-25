# Operação e segurança

## Identidade inicial

O administrador inicial pode ser reservado pela configuração confiável `LUME_INITIAL_ADMIN_EMAIL`. A aplicação consulta o próprio Clerk do ambiente no início e na primeira requisição autenticada: concede `admin` somente à identidade cujo e-mail **principal** corresponde exatamente à configuração e está verificado pelo provedor. Se a conta não existir ou não estiver verificada, aguarda o cadastro/validação normal; não cria senhas, não envia links de acesso e não promove por nome, cabeçalho ou dado informado pelo navegador.

A concessão registra `lumeInitialAdminGranted` nos metadados privados do provedor. Depois disso, reiniciar ou entrar novamente não restaura uma função revogada pelo operador. Metadados não relacionados são preservados. A configuração compartilhada foi definida a pedido do proprietário; não incluir o endereço pessoal em documentação pública ou memória do projeto.

Concessão inicial e alterações explícitas de função compartilham uma trava transacional PostgreSQL por identidade, válida entre processos. O bootstrap relê e-mail principal, verificação e marcador **dentro** da trava; não decide a gravação com um snapshot anterior. O comando `provision-access` usa `assignLumeRole`, que altera apenas as chaves necessárias e consome o bootstrap também quando a decisão do operador acontece antes da primeira concessão. Novos escritores de função devem usar esse mesmo fluxo. A trava não cria tabelas nem escreve dados de pessoas.

Leituras autenticadas comuns continuam consultando o estado atual do provedor a cada requisição. Quando o marcador já está persistido, não há nova tentativa de bootstrap nem trava de escrita para essa leitura; não se usa função guardada em token/cache.

Desenvolvimento e produção têm identidades independentes. A conta existente foi promovida e conferida no desenvolvimento. Após republicar, o mesmo mecanismo roda com as credenciais da própria produção; se necessário, o proprietário deve se cadastrar/entrar e confirmar o e-mail também nesse ambiente. Não considerar a promoção de desenvolvimento como evidência de acesso já conferido em produção.

Um operador confiável do workspace pode então executar, substituindo os marcadores por dados confirmados:

```sh
pnpm --filter @workspace/api-server provision-access --email <email-principal-confirmado> --role admin --confirm
```

O comando altera permissões reais no provedor de identidade configurado. Ele não deve ser executado por tentativa, nem contra outra conta/ambiente. A confirmação é explícita e o comando recusa identidade ambígua ou não verificada.

Funções atuais: `admin`, `mentor`, `professional`, `operational`, `participant`. Exceto pelo administrador inicial explicitamente configurado e verificado, cadastro público começa como participante. Múltiplos papéis simultâneos e editor visual de atribuições ainda não estão implementados.

### Atribuir ou revogar acompanhamento

Após identificar a ficha real, para um mentor confirmado:

```sh
pnpm --filter @workspace/api-server provision-access --email <email-confirmado> --role mentor --mentor-of <id-da-ficha> --confirm
pnpm --filter @workspace/api-server provision-access --email <email-confirmado> --role mentor --mentor-of <id-da-ficha> --revoke --confirm
```

O nome textual “mentor” na ficha é somente apresentação. Alterar esse texto não concede acesso. A atribuição é vinculada à identidade, consultada a cada requisição e revogável.

Para vincular um cadastro manual a uma identidade verificada, após conferência:

```sh
pnpm --filter @workspace/api-server provision-access --email <email-confirmado> --role participant --link-participant <id-da-ficha> --confirm
```

Exige e-mail principal verificado correspondente e recusa ficha já vinculada a outra conta ou uma segunda ficha da mesma conta. Mesclagem de duplicidades exige operação supervisionada; não há vínculo automático por nome/e-mail não verificado.

## Matriz inicial de acesso

| Área | Administração/operação | Mentor | Participante | Profissional |
|---|---|---|---|---|
| Catálogo de ofertas | Leitura; edição só admin | Leitura | Leitura | Leitura |
| Fichas gerais | Escopo operacional | Somente atribuídas | Somente própria | Não liberado no núcleo geral |
| Contratos e aprovações | Gravação só admin | Leitura autorizada | Próprios | Não liberado |
| Tarefa privada | Apenas se proprietário | Apenas se proprietário | Apenas se proprietário | Apenas se proprietário |
| Tarefa compartilhada | Conforme escopo | Atribuições vigentes | Próprias autorizadas | Fluxo especializado pendente |
| Contatos/encontros internos | Operação autorizada | Pessoas atribuídas | Leitura própria | Não liberado |
| Configurações | Somente admin | Não | Não | Não |
| Dados clínicos | Não implementado; sem acesso automático | Não | Fluxo pendente | Casos/documentos autorizados: implementação pendente |

A ausência do módulo clínico não autoriza guardar laudos em comentários, campos gerais ou tarefas compartilhadas.

## Dados e demonstração

O cabeçalho de demonstração cria somente um sandbox com cookie assinado. Não muda o papel no escopo real. Cada visitante tem registros demonstrativos separados. Usuários reais começam sem os exemplos. Os clientes usam caches distintos e limpam o estado ao trocar identidade.

A entrada pública agora apresenta contexto da Central LUME e o formulário de login, sem perfil, navegação nem consultas demonstrativas. URLs antigas `/demo` e descendentes voltam à entrada; não apagam os registros isolados. O formulário na raiz mantém suas etapas/callbacks e as rotas canônicas `/sign-in/*?` e `/sign-up/*?` continuam disponíveis. Após autenticar, a raiz abre `/app`; sair volta à entrada e limpa o cache autenticado. Retirar a demonstração da tela não migra seus dados para a conta real.

Validação da nova entrada: tipos API/web aprovados e 16 testes de API aprovados. No navegador, uma sessão Clerk programática da identidade existente confirmou `admin` e `demo: false`, acesso a leitura administrativa e redirecionamento para `/app`. Sair voltou ao login e a API retornou 401; `/demo`, `/demo/quadro` e `/app` sem sessão voltaram à entrada. O login coube em 390×844 sem rolagem horizontal. Nomes e dados da identidade foram preservados. O fluxo real do Google e a produção não foram exercitados nessa rodada; autenticação programática não é evidência de OAuth de ponta a ponta.

### Regressão da revogação do administrador inicial

```sh
pnpm --filter @workspace/api-server test
pnpm --filter @workspace/api-server test:initial-admin:clerk
```

A suíte regular contém 20 testes. O segundo comando é opt-in e exige chave de **desenvolvimento**; recusa produção. Cria uma única identidade sintética com identificador imprevisível e marca de propriedade, sessões programáticas e servidores de teste restritos ao loopback. A configuração é passada explicitamente, sem alterar variáveis compartilhadas ou o administrador real. Os testes usam Clerk Middleware, o mesmo resolvedor de identidade e a mesma autorização do servidor, mas não criam fichas nem dados da aplicação.

Os seis cenários com provedor real passaram (sete testes contando o agrupador): cabeçalhos e `unsafeMetadata` não elevam função; e-mail secundário confirmado não recebe a concessão; e-mail principal sem verificação é recusado; primeiro acesso verificado concede uma vez e preserva metadados; revogação sobrevive ao token anterior, novo processo e nova sessão; dois processos concorrentes com inicialização/acesso inicial e revogação não regravam ADM. Também há regressão regular de uma decisão explícita do operador anterior ao bootstrap e de snapshot antigo após revogar.

A segunda prova de concorrência redefine **somente a fixture sintética** para montar uma primeira concessão adversarial. Ao final, todos os processos e a identidade de teste são removidos; o usuário real não é promovido/revogado pelo teste. Tokens ficam somente em memória. Nada disso é prova de OAuth Google ou de produção.

Limites: a serialização cobre os escritores da aplicação que participam da trava, não alterações diretas no painel externo do provedor. Falhas de rede com resultado incerto de uma gravação e exclusão/recriação da identidade são cenários adicionais, não comprovados por essa regressão.

Não há importação real de pontos. Não importar saldo total em cada período. Histórico sem data deverá entrar apenas no perpétuo até conferência, conforme o documento mestre.

## Desenvolvimento e validação

```sh
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm --filter @workspace/api-spec run codegen
```

O comando de geração é necessário quando o contrato OpenAPI muda; não editar arquivos gerados.

Use os workflows gerenciados já existentes para API, web e Expo. Mobile mantém configuração estática e Expo Go, sem `prebuild` nem diretórios nativos gerados.

As migrações SQL iniciais estão em `lib/db/drizzle`. A aplicação não apaga/recria dados no boot. Não executar alterações destrutivas contra produção. Há somente preparação do schema de desenvolvimento nesta entrega.

## Antes de publicar ou usar dados reais sensíveis

- Confirmar domínio, chaves de identidade, cookies e acesso dos responsáveis.
- Concluir e verificar fluxos autenticados com e-mail confirmado; provisionar somente contas autorizadas.
- Revisar cenários de acesso horizontal, revogação, privacidade, conflito e idempotência.
- Definir privacidade, termos, retenção, exportação e exclusão LGPD.
- Configurar armazenamento privado antes de receber anexos/laudos/endereços.
- Implementar e ensaiar exportação e restauração em ambiente separado com conferência de integridade.
- Receber links/conteúdo oficiais; conexões externas precisam credenciais e estado real.
- Testar iOS e Android em aparelhos e confirmar requisitos atuais de distribuição.
- Verificar o roteiro integral do documento antes de declarar o produto concluído.

Preview web, bundle JavaScript e checagem de tipos **não comprovam** compilação nativa, aceite no dispositivo ou publicação nas lojas.
