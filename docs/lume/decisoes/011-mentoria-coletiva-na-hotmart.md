# 011 — Mentoria coletiva na Hotmart (gravação do Meet → aula em "Mentorias Ao Vivo")

**Data:** 22/12/2026 · **Estado:** conferência e preparação construídas e testadas com dados de exemplo; desligadas (`LUME_HOTMART_MENTORIAS`). A publicação na Hotmart continua manual: a API pública não cria aula nem recebe vídeo.

## O pedido
Toda terça às 8h (Brasília), publicar no produto **Jornada de Ascensão - LUME** (ID 7363140), em Conteúdo > Adicional > **Mentorias Ao Vivo**, a gravação da mentoria coletiva da segunda (19h30, sala fixa do Meet). Título `Mentoria LUME — tema original — DD/MM/AAAA`, descrição breve sem dados privados, conferir status e vídeo. Na dúvida, com vídeo incompleto ou sem gravação: registrar o impedimento e **nunca** publicar um vídeo antigo. Preservar aulas, acessos e outros módulos.

## O que se descobriu (22/12)
**Hotmart.** A API oficial do Club (área de membros) tem só leitura: obter módulos, obter páginas, obter alunos e progresso. Não há endpoint para criar aula, enviar vídeo ou publicar. O upload acontece só pela tela (até 20 GB por vídeo, MP4 H.264 recomendado). Importar do Google Drive ainda está "em desenvolvimento" na Hotmart; importar existe só de Vimeo e Panda Video, com token. A página da API devolve `name`, `is_published` e `has_media`, o que basta para **confirmar** a publicação depois.

**Drive.** Desde outubro, as gravações não caem mais em "Meet Recordings": cada reunião recorrente ganhou uma pasta própria dentro de "Google Meet" ("Mentoria LUME - … (recurring)"). Os relatórios de presença ficam em "Relatórios das reuniões".

**Título.** O tema muda toda semana e o título nem sempre começa com "Mentoria LUME" (14/12: "Mentoria - TDAH: Rompendo com os ciclos (Renascimento)"). O que não muda é a **sala**: o código do Meet é a chave segura, não o título.

**Tamanho.** As gravações têm de 0,9 a 2,3 GB. O conector do Drive do ChatGPT para em 256 MB, e o navegador bloqueou a transferência; nenhum dos dois serve para mover o vídeo.

**21/12.** A sala teve duas reuniões (18h51 e 19h22), só com relatório de presença: **nenhuma gravação, nenhuma anotação**. O resultado certo para essa segunda é o impedimento "a reunião não foi gravada".

## Decisão
1. **Achar a gravação pela API REST do Meet**, com o mesmo login e o mesmo escopo da decisão 008 (`meetings.space.readonly`, sensível, sem avaliação de segurança): reuniões da sala naquela segunda (12h de segunda a 4h de terça) e, de cada uma, as gravações com início, fim, estado e o id do arquivo no Drive. Ler o vídeo ou o nome do arquivo pelo Drive exigiria escopo *restrito*.
2. **Escolher uma gravação ou parar:**
   - sem reunião ou sem gravação naquela segunda → impedimento (nunca a da semana anterior);
   - arquivo ainda não gerado → "processando";
   - menos de 20 min é trecho: ignorado e anotado ("Recording" curto + "Recording 2" longo fica o longo);
   - nenhuma longa, ou a longa cobre menos de 60% da reunião → "incompleta";
   - duas longas → "duas gravações": uma pessoa decide se viram uma ou duas aulas;
   - sala não configurada → impedimento;
   - evento sem tema ("Mentoria LUME -") → "tema vazio".
3. **Tema** = título do evento no Google Agenda sem "Mentoria LUME -". Título e descrição montados sem nome de participante.
4. **Conferir na Hotmart** (se as credenciais existirem), só leitura: o módulo "Mentorias Ao Vivo" e as aulas dele. Mesma aula (mesmo título, ou "mentoria" + a data) publicada e com vídeo → nada a fazer. Existe sem vídeo ou despublicada → "completar". Não existe → "publicar".
5. **Publicar continua com uma pessoa.** A Lua deixa um cartão na caixa de entrada de quem organiza a mentoria, com o título pronto e o link do arquivo no Drive, e manda um aviso genérico ("A gravação da mentoria coletiva está pronta para subir na Hotmart" ou "… não foi para a Hotmart. Abra para ver o motivo"). Um cartão por segunda (id fixo): repetir a rodada não duplica nada.
6. **Agendador:** função `lua-mentoria-hotmart`, terça às 8h, registrada só com `LUME_HOTMART_MENTORIAS=on`. Fica fora da prova de 25/12 a 01/01.

## Por que não automatizar a tela da Hotmart agora
- Exige a sessão do Vitor na Hotmart (senha, código de verificação), num navegador ligado às 8h de terça.
- O vídeo de 1,7 GB precisaria ser baixado do Drive para o computador e escolhido no seletor de arquivos: frágil, e uma falha no meio pode deixar uma aula vazia publicada para os alunos.
- Automação de tela pode ferir os termos da Hotmart e quebra a cada mudança de layout.
- Pode ser feita mais tarde, com autorização explícita, como tarefa agendada no computador do Vitor com a sessão dele, sempre parando antes de "Publicar" na primeira vez.

## Configuração
| Segredo / variável | Para quê |
|---|---|
| `LUME_HOTMART_MENTORIAS=on` | Liga a rodada de terça (desligada por padrão) |
| `LUME_MENTORIA_COLETIVA_MEET` | Código da sala da mentoria coletiva (obrigatório; fica só nos Secrets porque o repositório é público) |
| `HOTMART_CLIENT_ID`, `HOTMART_CLIENT_SECRET`, `HOTMART_BASIC` | Credencial da Hotmart Developers (Ferramentas → Credenciais Hotmart), só para ler o Club |
| `HOTMART_CLUB_SUBDOMAIN` | Subdomínio do Club do produto 7363140 |
| `HOTMART_MENTORIAS_MODULE_ID` (opcional) | Id do módulo; sem ele, procura "Mentorias Ao Vivo" pelo nome |

As credenciais ficam só nos Secrets do Replit; o registro guarda apenas o código de recusa.

## Ensaio (só leitura)
`pnpm --filter @workspace/api-server run hotmart:ensaio [AAAA-MM-DD]` no Shell do Replit. Usa a conexão Google do banco em que roda: o banco de produção tem a conexão do Meet; o do ambiente de trabalho só tem se ela for feita lá.

## Testes
`src/tests/lume-hotmart-mentorias.test.ts`: datas, tema, tipos de arquivo do Meet, os impedimentos, trecho curto + gravação longa, busca da aula e estado na Hotmart, endereços oficiais (só leitura), recusa sem vazar credencial, cartão e aviso, e a chave do agendador.
