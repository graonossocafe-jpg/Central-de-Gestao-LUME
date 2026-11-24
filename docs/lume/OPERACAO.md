# Operação e segurança

## Identidade inicial

Nenhum administrador de produção é criado automaticamente. Vitor e Gean precisam criar e confirmar suas contas. Não há senha padrão, endpoint público de promoção ou privilégio baseado apenas no nome.

Um operador confiável do workspace pode então executar, substituindo os marcadores por dados confirmados:

```sh
pnpm --filter @workspace/api-server provision-access --email <email-principal-confirmado> --role admin --confirm
```

O comando altera permissões reais no provedor de identidade configurado. Ele não deve ser executado por tentativa, nem contra outra conta/ambiente. A confirmação é explícita e o comando recusa identidade ambígua ou não verificada.

Funções atuais: `admin`, `mentor`, `professional`, `operational`, `participant`. Cadastro público sempre começa como participante. Múltiplos papéis simultâneos e editor visual de atribuições ainda não estão implementados.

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
