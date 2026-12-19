# Voz ao vivo com a Lua

## Interruptores e limites

- A voz fica desligada por padrão. Para habilitá-la no desenvolvimento, configure `LUME_VOICE_ENABLED=true` e mantenha `LUME_AI_ENABLED=true` com a chave Lua já usada pelo servidor.
- `LUME_VOICE_MODEL` aceita `gpt-realtime-2.1` (padrão) ou `gpt-realtime-2.1-mini`.
- `LUME_VOICE_DAILY_LIMIT_MINUTES` configura o limite diário por pessoa; o padrão é 15 minutos e o intervalo aceito é de 1 a 60.
- Administração e operação selecionam até dez participantes com matrícula vigente na Jornada em **Configurações → Voz beta com a Lua**. Desmarcar alguém encerra a ligação ativa. Mentores não administram essa lista.
- Cada ligação termina em até dez minutos e o servidor encerra a sessão ao atingir o limite.

## Privacidade e protocolo de cuidado

- A tela pede consentimento antes da primeira ligação. O navegador envia áudio PCM ao servidor autenticado; o servidor o retransmite ao Realtime da OpenAI com uma sessão configurada sem resposta automática. O servidor recebe as transcrições, verifica expressões de risco e chama a classificação de cuidado antes de solicitar uma resposta à Lua.
- O navegador não recebe a chave da OpenAI nem pode enviar transcrição, criar resposta ou chamar ferramenta. O WebSocket aceita somente áudio, pedido de fim de fala e encerramento; o ticket de conexão é aleatório, de uso único e vence em 30 segundos.
- A Lua não cria nem altera tarefas durante a ligação. Um resumo curto pode ser apresentado somente à própria pessoa, com a ação de organizar o dia sujeita à confirmação no chat.
- A LUME não grava áudio nem persiste transcrições. As transcrições e buffers permanecem em memória durante a ligação e são apagados depois do resumo ou encerramento. O banco guarda apenas hash pseudônimo, data local, duração e indicação de alerta. A sessão desativa tracing do provedor.
- Se a lista de expressões ou a classificação da IA indicar risco, a Lua interrompe a conversa normal, informa o CVV (188, 24 horas, ou cvv.org.br) e o SAMU (192) em emergência, e cria o alerta urgente pelo fluxo existente.
- A equipe recebe o mesmo alerta urgente usado pelo protocolo de cuidado; não há envio automático por WhatsApp.

## Desenvolvimento e testes

As tabelas de elegibilidade, sessões ativas e métricas são aditivas e devem ser aplicadas somente ao banco de desenvolvimento com `pnpm --filter @workspace/db run push`. Os testes substituem o provedor por uma sessão simulada e não abrem chamadas reais nem usam dados de produção.

Se o ambiente estiver desligado, a tela não mostra a ligação e o chat de texto continua disponível.
