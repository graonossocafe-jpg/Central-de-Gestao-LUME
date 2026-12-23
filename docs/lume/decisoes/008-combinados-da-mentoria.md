# 008 — Combinados da mentoria (Google Meet → aprovação → Entrada do Iluminado)

**Data:** 21/12/2026, ampliada em 22/12 (grupo e terça às 8h) e em 23/12 (busca resistente e qualquer reunião) · **Estado:** individual testado pelo Vitor em uma mentoria real; grupo construído e aprovado no ensaio com a IA real; falta uma reunião de teste com a equipe.

## Contexto
O Vitor marca as mentorias direto no Google Agenda, com Meet, e o Workspace dele já gera transcrições.

**O pedido:** a Lua recebe a transcrição, identifica os combinados, os responsáveis e os prazos, e prepara as tarefas do Iluminado **com a aprovação dele**.

**Restrições:**
- sem bot dentro da ligação;
- sem mensalidade nova;
- sem duplicar tarefas;
- guardar o mínimo de informação sensível;
- sem comprometer a Central nem a prova do agendador (31/12 a 07/01).

## Decisão
- **API REST do Meet, só leitura** (escopo `meetings.space.readonly`, classificado como *sensível*). O Drive não foi usado porque ler o documento da transcrição exige escopo *restrito*, e o Google cobra uma avaliação de segurança para isso.
- **Conexão opcional, só para mentor e admin:** botão "Conectar transcrições do Meet" na página Iluminados. Ele usa o mesmo login Google da Agenda, com a permissão a mais. A conexão de Agenda de quem não pediu não muda.
- **Como a Lua sabe quem é o Iluminado:** pelo código da reunião, ela acha o evento no Google Agenda do mentor; pelos convidados do evento, acha o Iluminado pelo e-mail.
  - A lista de quem entrou na reunião confirma se é individual ou em grupo (ver "Mentoria em grupo").
  - Se todos forem reconhecidos com certeza, a transcrição é lida.
  - Se houver dúvida sobre alguém, o mentor responde na tela, e **só então** a transcrição é lida.
- **Consentimento:** está coberto pelo contrato que o Iluminado assina com a LUME (decisão do Vitor, 21/12). Não há aceite no app.
- **Leitura na memória:**
  - o texto vai para a OpenAI com `store: false`;
  - com os nomes cadastrados trocados por códigos ("Iluminado", "Iluminado 2", "Mentor") e sem e-mail, telefone ou CPF;
  - quem fala também aparece só pelo código.
- **O que a IA devolve:** só os combinados (título, responsável, prazo, observação curta).
- **Filtros no servidor**, antes de qualquer coisa ser guardada:
  - saúde, remédios, diagnósticos, crises e dados pessoais saem;
  - prazos inválidos viram "sem prazo".
- **Revisão:** o mentor marca e desmarca cada combinado, edita o título, o responsável e o prazo, e aprova ou descarta.
- **Para onde vai o que foi aprovado:**
  - o do Iluminado vai para a **Entrada** dele, pelo mesmo caminho que o mentor já usa para enviar tarefas, e o Iluminado escolhe onde cada um entra no quadro;
  - o do mentor vira um cartão na caixa de entrada dele.

## O que fica guardado
| Onde | O quê | Por quanto tempo |
|---|---|---|
| `lume_mentoria_transcripts` | qual transcrição já foi lida, de qual Iluminado, a data e o título do evento (até 80 caracteres) e a situação | permanente: é o que impede ler de novo |
| `lume_mentoria_transcripts.speakers` | os nomes que apareceram no Meet, só quando é preciso reconhecer quem estava | apagados depois da leitura, do descarte ou em 14 dias |
| `lume_mentoria_proposals` | título, responsável, prazo e observação de cada combinado | até a decisão; as pendentes somem em 14 dias |
| `lume_ai_usage` | só tokens, na finalidade "mentoria" | como os demais usos |

**A transcrição em si não fica em lugar nenhum:** nem no banco, nem nos logs, nem na OpenAI.

## Sem duplicação
1. **Cada transcrição é lida uma vez:** há índice único pelo nome da transcrição no Meet. Repetições do Inngest ou cliques seguidos não leem de novo, nem cobram de novo.
2. **A aprovação cria a tarefa com uma chave derivada da proposta** (`mentoria:<id>`) e trava a mentoria durante a aprovação. Aprovar duas vezes não cria nada a mais.
3. **Se já existe uma tarefa aberta parecida** no quadro do Iluminado, o combinado aparece marcado "parece já existir" e vem desmarcado.

## Agendador e estabilidade
- **Toda terça às 8h:** a função `lua-mentoria-transcricoes` começa às 7h30, lê as mentorias da semana, uma por etapa, e às 8h manda **um** aviso. Sem nada para revisar, não avisa. O aviso não tem nome nem combinado, porque aparece na tela bloqueada; o sininho mostra o item até a revisão. Ela só fica registrada no Inngest com `LUME_MENTORIA_TRANSCRICOES=on`.
- **A prova de 7 dias continua com as mesmas 4 funções.** Ligar a chave só depois do veredito de 08/01.
- **Até lá:** o botão "Buscar combinados agora" faz o mesmo trabalho.
- **Limites de cada busca:** reuniões dos últimos 8 dias e no máximo 40 por busca, no botão e na terça. No botão, a busca só encontra; a tela pede a leitura de uma reunião por vez. Quando o fim de uma reunião longa não é lido, a tela avisa.

## Custo
- Cerca de 15 mil tokens de entrada por mentoria de uma hora, no modelo da conversa, dá **~US$0,15 a 0,25 por mentoria**.
- 10 Iluminados com 4 mentorias por mês dá ~US$8 por mês.
- A API do Meet é gratuita.

## Configuração no Google Cloud (Vitor)
O projeto é o "My First Project". Ele não está em uma organização, então o app é "Externo".
1. APIs ativadas: Google Meet REST API e Google Calendar API.
2. Branding: página inicial `https://lume-lua.com`, política de privacidade `https://lume-lua.com/privacidade`, domínio autorizado `lume-lua.com`. Sem logotipo, para não exigir verificação.
3. Acesso a dados: escopos `.../auth/calendar.events` e `.../auth/meetings.space.readonly`.
4. Público-alvo: publicar o app ("Em produção"). Em teste, o Google derruba a conexão a cada 7 dias. Com menos de 100 pessoas, não exige verificação; aparece só o aviso "app não verificado" (Avançado → Acessar).
5. Clientes → Criar cliente → Aplicativo da Web, com o URI de redirecionamento `https://lume-lua.com/api/lume/google-calendar/oauth/callback`.
6. Nos Secrets do Replit: `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET` e `GOOGLE_OAUTH_REDIRECT_URI` (o mesmo endereço do passo 5). Depois, republicar.
7. Na Central, aberta por `https://lume-lua.com`, entrar na página Iluminados e clicar em "Conectar transcrições do Meet", com a conta Google onde as mentorias são marcadas.

**Se a busca for recusada pelo Google**, a Central diz o motivo: API desativada no Google Cloud, permissão que faltou marcar ou excesso de consultas. O registro do servidor guarda só o código da recusa.

## Mentoria em grupo (meta 10/01/2027)
**Decisões do Vitor em 22/12:** o grupo é na segunda, com convites mistos (evento e link); combinado da turma toda vira uma tarefa para cada um que estava; tudo, grupo e individual, fica pronto na terça às 8h.

**Quem estava,** nesta ordem:
1. conta Google já conectada à Central: certeza;
2. nome único entre todos os Iluminados **e** convidado do evento: certeza;
3. nome parecido, sem convite ou repetido: só sugestão. O mentor confirma, e só então a conversa é lida.

**De quem é cada combinado:** a IA só pode responder com um dos presentes, "todos", "mentor" ou "não sei". "Não sei" não pode ser aprovado sem o mentor escolher a pessoa. O servidor confere de novo se ela estava na reunião. "Todos" cria uma tarefa por presente, com a chave `mentoria:<id>:<iluminado>`.

**Critério antes do primeiro grupo real:** o ensaio `pnpm --filter @workspace/api-server run mentoria:ensaio` (reunião inventada, IA real, 3 rodadas) sem nenhum combinado na pessoa errada e sem saúde. Depois, uma reunião de teste com a equipe. **Até lá, não ligar a transcrição em reuniões de grupo.**

**Resultado do ensaio (22/12):** nas 3 rodadas, 21 certos, 3 "não sei", 0 faltando, 0 na pessoa errada e 0 de saúde. O "não sei" foi o mesmo nas três: uma oferta entre duas pessoas com o mesmo primeiro nome.

**Custo estimado:** US$ 0,30 a 0,60 por mentoria em grupo. O valor real aparece no painel "Custo da IA".

**Limites:**
- várias pessoas no mesmo aparelho aparecem como uma só;
- apelido que não está no cadastro pode chegar à IA;
- quem faltou não recebe os combinados de "Todos";
- um combinado de quarta "para sexta" chega vencido na terça. A tela marca "prazo já passou"; para esses casos, usar o botão no mesmo dia.

## Qualquer reunião e combinados para o mentor (23/12)
**Pedido do Vitor:** ler qualquer encontro, não só os chamados "mentoria", e poder mandar combinados para ele mesmo. O nome da reunião nunca importou; o que decide é quem estava.
- **Reunião sem Iluminado** (equipe, parceiro, cliente): aparece na lista e **nunca é lida sozinha**, porque o contrato cobre os Iluminados, não as outras pessoas. O mentor toca em "Ler só para mim" ou "Não quero ler".
- **Tudo fica com o mentor:** cada item vira "Eu faço" ou "Acompanhar" na caixa de entrada dele. O servidor recusa qualquer outro destino.
- **Nomes:** a IA lê "Convidado 1" e "Equipe". O primeiro nome volta só na anotação do mentor ("Rogério: Enviar o contrato"), depois da leitura.
- **"Também para mim":** em cada combinado de mentoria, manda para o Iluminado e anota na caixa do mentor, uma vez só.

## Quando o Google falha (23/12)
**O que aconteceu:** a busca parou com "Não foi possível sincronizar com o Google Agenda". A conexão estava viva; uma das consultas foi recusada, derrubou a busca inteira, e o código se perdeu. **Não sabemos qual consulta falhou.**
- **Leituras** que encontram o Google instável (429 e 5xx) são tentadas até 3 vezes, com pausa crescente. Escritas nunca são repetidas.
- **Uma reunião que falha não para as outras.** Ela não é marcada como vista, então a próxima busca tenta de novo.
- **Sem a Agenda**, a busca segue e pergunta quem estava.
- **A tela mostra** se foi o Meet ou a Agenda e o código. O registro guarda só códigos.
- **"Conectar de novo"** fica sempre no quadro.

**Verificação do Google:** não feita, por escolha. O app está "Em produção" (conferido pelo Vitor em 23/12), então a conexão não cai a cada 7 dias. Ela tira o aviso "app não verificado" e o limite de 100 contas, mas não evita quedas. Rever se muitos mentores ou os Iluminados forem conectar o Google.

## Riscos conhecidos
- **"Ler só para mim" ainda não foi testado com a IA real**, só com respostas simuladas.
- **Reunião sem transcrição ligada:** não aparece nada.
- **Transcrição em português com erros:** a revisão do mentor cobre.
- **Convidado com e-mail diferente do cadastrado:** o mentor escolhe o Iluminado na tela.
- **O Google pode levar alguns minutos** depois do fim da reunião para gerar o arquivo da transcrição.
