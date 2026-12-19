# Protocolo de cuidado — Lua e Piso e Retorno

## Resposta a risco à vida ou autolesão

1. Antes de uma mensagem livre do participante seguir para a conversa normal da Lua, o servidor procura expressões de risco em português.
2. Se a lista não encontrar um sinal, a Lua classifica a mensagem em uma chamada estruturada. Se essa verificação estiver indisponível, a conversa normal não continua; o participante recebe um aviso para tentar novamente.
3. Quando qualquer camada identifica risco, a Lua não gera resposta normal nem aconselhamento. O app mostra uma resposta fixa e acolhedora, apresenta o CVV (188, gratuito e 24 horas; chat em cvv.org.br) e o SAMU (192 em emergência). A mensagem só afirma que a equipe foi avisada quando há destinatários internos; se o alerta não puder ser persistido ou não houver destinatário, informa isso sem esconder os contatos de apoio.
4. O servidor registra um incidente sem guardar o texto que sinalizou risco. O incidente é único por participante e data local em `America/Sao_Paulo`; reenvios no mesmo dia não duplicam o alerta.
5. O alerta urgente é entregue na Central aos mentores atualmente atribuídos e às contas ativas de administração e operação. Ele aparece primeiro na caixa de alertas. Uma pessoa autorizada que recebeu o alerta pode usar **“Vi e vou falar com a pessoa”**; o servidor registra quem assumiu e quando. Os destinatários da operação também podem assumir; o servidor impede que a mesma conta receba duplicatas quando também consta entre os mentores atribuídos. Só quem recebe o alerta e ainda tem acesso ao participante pode assumi-lo.
6. Não há envio automático por WhatsApp, SMS, e-mail ou notificação externa. A confirmação no app informa somente que o alerta interno foi criado; ela não comprova que uma pessoa já respondeu.

## Pedido comum para conversar

“Quero conversar” no check-in ou na mensagem diária registra o pedido no alerta diário já existente e avisa os mentores atribuídos. Se já existe um alerta naquele dia, ele é atualizado em vez de duplicado. A resposta do app é: **“Avisei a sua mentoria. Alguém vai te procurar.”**

## Privacidade e acesso

- Mensagens diárias usam o piso, check-ins recentes, compromisso semanal e resposta anterior, sem enviar nome ou e-mail do participante à Lua.
- O primeiro nome, quando solicitado pela mensagem, é substituído pelo servidor depois que a resposta estruturada é validada.
- A classificação de risco analisa o texto livre do participante; o registro interno do incidente não armazena esse texto.
- O participante consulta e responde somente às próprias mensagens. Mentores veem alertas somente enquanto atribuídos à pessoa; administração mantém o acesso previsto pelas permissões atuais.
- A demonstração usa escopo isolado e não consulta contas reais.

## Definições operacionais da equipe — preencher antes do beta

- **Responsável por responder a um alerta:** __________________________________________
- **Tempo máximo esperado para resposta:** ___________________________________________
- **Ação quando o alerta chega fora do horário:** _____________________________________

Esses campos permanecem em branco até a equipe definir e aprovar o procedimento operacional.
