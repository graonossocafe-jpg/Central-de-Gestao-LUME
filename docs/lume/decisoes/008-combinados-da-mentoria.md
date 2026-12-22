# 008 — Combinados da mentoria (Google Meet → aprovação → Entrada do Iluminado)

**Data:** 21/12/2026 · **Estado:** aprovado pelo Vitor; construído. O teste real com uma mentoria vem depois de o Google Cloud estar configurado.

## Contexto
O Vitor marca as mentorias direto no Google Agenda, com Meet, e o Workspace dele já gera transcrições.

**O pedido:** a Lua recebe a transcrição, identifica os combinados, os responsáveis e os prazos, e prepara as tarefas do Iluminado **com a aprovação dele**.

**Restrições:**
- sem bot dentro da ligação;
- sem mensalidade nova;
- sem duplicar tarefas;
- guardar o mínimo de informação sensível;
- sem comprometer a Central nem a prova do agendador (25/12 a 01/01).

## Decisão
- **API REST do Meet, só leitura** (escopo `meetings.space.readonly`, classificado como *sensível*). O Drive não foi usado porque ler o documento da transcrição exige escopo *restrito*, e o Google cobra uma avaliação de segurança para isso.
- **Conexão opcional, só para mentor e admin:** botão "Conectar transcrições do Meet" na página Iluminados. Ele usa o mesmo login Google da Agenda, com a permissão a mais. A conexão de Agenda de quem não pediu não muda.
- **Como a Lua sabe quem é o Iluminado:** pelo código da reunião, ela acha o evento no Google Agenda do mentor; pelos convidados do evento, acha o Iluminado pelo e-mail.
  - Se reconhecer um Iluminado só, a transcrição é lida.
  - Se não reconhecer nenhum, ou reconhecer mais de um, o mentor escolhe na tela, e **só então** a transcrição é lida.
- **Consentimento:** está coberto pelo contrato que o Iluminado assina com a LUME (decisão do Vitor, 21/12). Não há aceite no app.
- **Leitura na memória:**
  - o texto vai para a OpenAI com `store: false`;
  - sem o nome do Iluminado (trocado por "Iluminado") e sem e-mail, telefone ou CPF;
  - quem fala aparece como "Mentor" ou "Iluminado".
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
| `lume_mentoria_proposals` | título, responsável, prazo e observação de cada combinado | até a decisão; as pendentes somem em 14 dias |
| `lume_ai_usage` | só tokens, na finalidade "mentoria" | como os demais usos |

**A transcrição em si não fica em lugar nenhum:** nem no banco, nem nos logs, nem na OpenAI.

## Sem duplicação
1. **Cada transcrição é lida uma vez:** há índice único pelo nome da transcrição no Meet. Repetições do Inngest ou cliques seguidos não leem de novo, nem cobram de novo.
2. **A aprovação cria a tarefa com uma chave derivada da proposta** (`mentoria:<id>`) e trava a mentoria durante a aprovação. Aprovar duas vezes não cria nada a mais.
3. **Se já existe uma tarefa aberta parecida** no quadro do Iluminado, o combinado aparece marcado "parece já existir" e vem desmarcado.

## Agendador e estabilidade
- **Varredura automática:** a função `lua-mentoria-transcricoes`, nos minutos 4 e 34 de cada hora, das 7h às 23h. Ela só fica registrada no Inngest com `LUME_MENTORIA_TRANSCRICOES=on`.
- **A prova de 7 dias continua com as mesmas 4 funções.** Ligar a chave só depois do veredito de 02/01.
- **Até lá:** o botão "Buscar combinados agora" faz o mesmo trabalho.
- **Limites de cada busca:** no máximo 5 transcrições, mentorias dos últimos 3 dias e cerca de 40 mil tokens por transcrição.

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

## Próxima etapa: mentoria em grupo — meta 10/01/2027
Data definida pelo Vitor em 22/12; pode mudar, mas sempre há uma data. Se sobrar tempo antes, adiantamos.

**Hoje a leitura assume um Iluminado por reunião.** Em grupo, combinados podem cair na pessoa errada, e o nome dos outros não é trocado antes de ir para a IA. Até lá, **não ligar a transcrição em reuniões de grupo**.

O que precisa mudar:
- reconhecer cada Iluminado que falou e trocar o nome de todos antes da IA;
- separar os combinados por pessoa, com um "não sei de quem é" para o mentor decidir;
- cada Iluminado recebe só o que é dele, depois da aprovação.

## Riscos conhecidos
- **Reunião sem transcrição ligada:** não aparece nada.
- **Transcrição em português com erros:** a revisão do mentor cobre.
- **Convidado com e-mail diferente do cadastrado:** o mentor escolhe o Iluminado na tela.
- **O Google pode levar alguns minutos** depois do fim da reunião para gerar o arquivo da transcrição.
