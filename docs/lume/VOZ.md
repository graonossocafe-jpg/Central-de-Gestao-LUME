# Voz ao vivo com a Lua

## Interruptores e limites

- A voz fica desligada por padrão. Para habilitá-la no desenvolvimento, configure `LUME_VOICE_ENABLED=true` e mantenha `LUME_AI_ENABLED=true` com a chave Lua já usada pelo servidor.
- `LUME_VOICE_MODEL` aceita `gpt-realtime-2.1-mini` (padrão) ou `gpt-realtime-2.1`. A escolha em **Beta → Custo da IA** vale mais que este Secret.
- O custo aparece em duas linhas: **Ligação de voz** (o que a Lua ouve, pensa e fala) e **Entender a fala na ligação** (`gpt-realtime-whisper`, cobrado por minuto falado).
- `LUME_VOICE_DAILY_LIMIT_MINUTES` configura o limite diário por pessoa; o padrão é 5 minutos (decisão 012) e o intervalo aceito é de 1 a 60.
- Administração e operação selecionam até dez Iluminados com conta criada (sem exigir aprovação ou matrícula) em **Configurações → Voz beta com a Lua**. Desmarcar alguém encerra a ligação ativa. Mentores não administram essa lista.
- O botão **+10 min hoje**, na mesma lista, dá mais tempo a uma pessoa só: soma 10 minutos por toque, até 60 no dia, e volta sozinho ao limite geral à meia-noite. Vale na próxima ligação e não passa por cima da trava do mês (decisão 012).
- Cada ligação termina em até dez minutos e o servidor encerra a sessão ao atingir o limite.

## Escuta, barulho e interrupção

- **O navegador só desconfia; o servidor decide.** Um som precisa durar cerca de 0,16 s para contar (0,3 s enquanto a Lua fala) e passar do som normal da sala, que é medido o tempo todo. Aí a Lua **pausa**, sem perder o resto da fala.
- O servidor transcreve o som. Se for barulho (vazio, "[música]", frase que o transcritor inventa, "uhum" enquanto ela fala, ou a voz dela voltando pela caixa de som), ela **continua de onde parou**, nada é respondido e aquilo sai da conversa. Expressão de risco nunca é tratada como barulho.
- Se for fala de verdade, o resto da resposta é descartado e a OpenAI é avisada de até onde a pessoa ouviu (`conversation.item.truncate`). O navegador informa só a posição em que a voz parou.
- Uma pausa de até 0,7 s não encerra a frase.
- TV ou alguém conversando perto ainda pode ser entendido como fala: é voz de verdade.

## Quedas e memória entre ligações

- Recusa pequena da OpenAI não derruba mais a ligação. Uma fala não entendida vira "Pode repetir?"; só três seguidas encerram.
- Toda queda registra uma palavra com o motivo no log (`Lua voice call dropped`, campo `cause`), sem conteúdo: `provider_closed`, `browser_closed_…`, `transcription_failed` etc.
- O resumo privado traz o assunto, os detalhes, o que ficou em aberto e o próximo passo (até 700 caracteres). Ligação que cai também é resumida; ligação com protocolo de cuidado, nunca.
- O resumo guarda a saúde que a pessoa contar ([decisão 014](decisoes/014-memoria-de-saude.md)). Senha e fala sobre se machucar saem sozinhas, sem apagar o assunto inteiro. A transcrição continua sendo apagada ao encerrar.
- **A próxima ligação começa sabendo da última** ([decisão 015](decisoes/015-busca-na-ligacao.md)): o resumo mais recente, de até 30 dias, vai no fim das instruções com o tempo que passou. Se a pessoa perguntar, a Lua conta; se ela só cumprimentar, a Lua não recapitula. Se o resumo falhar, o motivo aparece no log, sem o que foi dito.
- **Pesquisa na internet:** a Lua avisa que vai olhar, a tela mostra "Pesquisando na internet…" e depois as fontes. O limite do dia soma chat e ligação. Ensaio: `pnpm --filter @workspace/api-server run lua:voz`.

## Privacidade e protocolo de cuidado

- A tela pede consentimento antes da primeira ligação. O navegador envia áudio PCM ao servidor autenticado; o servidor o retransmite ao Realtime da OpenAI com uma sessão configurada sem resposta automática. O servidor recebe as transcrições, verifica expressões de risco e chama a classificação de cuidado antes de solicitar uma resposta à Lua.
- O navegador não recebe a chave da OpenAI nem pode enviar transcrição, criar resposta ou chamar ferramenta. O WebSocket aceita somente áudio, pedido de fim de fala (com a posição em que a voz da Lua parou) e encerramento; o ticket de conexão é aleatório, de uso único e vence em 30 segundos.
- Chat e voz usam o mesmo registro de ferramentas tipadas. A ligação anuncia as funções ao Realtime, mas só o servidor valida argumentos, permissões, consentimento beta, risco de cuidado e idempotência e executa cada chamada. O navegador não pode enviar chamadas de ferramenta.
- A Lua só lê o espaço próprio da conta autenticada. Participantes não acessam tarefas de outra conta; mentores e administração não consultam dados de participantes pela Lua. O acesso às sessões respeita as mesmas verificações das rotas existentes.
- Um pedido explícito pode criar tarefa, lembrete ou compromisso, ou concluir uma tarefa, sem confirmação extra. A Lua repete título e data/hora, mostra **Desfazer** e mantém a reversão disponível por 24 horas. O servidor registra a ação e seu estado anterior, sem salvar áudio nem transcrição.
- Se faltar um dado essencial, houver ambiguidade ou conflito de agenda, a Lua pergunta antes de agir. Atualizar, mover, arquivar e organizar o dia continuam como propostas que exigem toque; propostas sem resposta na ligação seguem para o chat ao encerrar.
- Datas relativas são resolvidas no servidor em `America/Sao_Paulo`. Cada mensagem ou turno de voz pode executar até cinco chamadas de ferramenta; o ID da chamada impede repetição da mesma ação.
- Compromissos pessoais ficam em registros separados das sessões de mentoria. Quando a conta tem Google Calendar conectado, o servidor cria o bloco nessa agenda pessoal. Lembretes aparecem na caixa de notificações da conta quando vencem.
- A LUME não grava áudio nem persiste transcrições. As transcrições e buffers permanecem em memória durante a ligação e são apagados depois do resumo ou encerramento. O banco guarda apenas hash pseudônimo, data local, duração e indicação de alerta. A sessão desativa tracing do provedor.
- Se a lista de expressões ou a classificação da IA indicar risco, a Lua interrompe a conversa normal, informa o CVV (188, 24 horas, ou cvv.org.br) e o SAMU (192) em emergência, e cria o alerta urgente pelo fluxo existente.
- A equipe recebe o mesmo alerta urgente usado pelo protocolo de cuidado; não há envio automático por WhatsApp.

## Desenvolvimento e testes

As tabelas de elegibilidade, sessões ativas, métricas, ações reversíveis, compromissos pessoais e lembretes são aditivas e devem ser aplicadas somente ao banco de desenvolvimento com `pnpm --filter @workspace/db run push`. Os testes substituem o provedor por uma sessão simulada e não abrem chamadas reais nem usam dados de produção.

Se o ambiente estiver desligado, a tela não mostra a ligação e o chat de texto continua disponível.
