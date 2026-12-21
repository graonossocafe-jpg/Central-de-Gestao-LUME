# 004 — Catálogo vivo de estratégias LUME

**Data:** 21/12/2026 · **Estado:** decidida; catálogo v1 revisado pelo Vitor (21/12)

## Contexto
Nossa maior riqueza tecnológica pode ser o conhecimento acumulado sobre **quais estratégias ajudam quais pessoas, em quais circunstâncias, a transformar intenção em ação**. O catálogo é a parte curada desse conhecimento; os episódios de execução são a parte vivida.

## Decisão
- **Construir** (é metodologia, diferencial da LUME).
- Primeira versão semeada a partir de `docs/lume/CATALOGO_ESTRATEGIAS_RASCUNHO.md`, rascunhado pelo Claude a partir do Dossiê Mestre e **revisado pelo Vitor**.
- **Catálogo vivo:** tabela com versão e estado (proposta → em revisão → aprovada → aposentada). Mentor, equipe ou a Lua podem propor; a Lua só propõe a partir da experiência de um Iluminado **desidentificada e com consentimento individual**. A equipe revisa. Só estratégias aprovadas são sugeridas a outras pessoas.
- Estratégias pessoais continuam só da pessoa; **memória de um Iluminado nunca é copiada para outro**.
- Cada episódio registra a estratégia e a versão usada — base para aprender o que funciona para quem (agregado, sem nomes).

## Regras de troca de estratégia (hipóteses a validar no beta)
- Não mudar por uma tentativa isolada.
- Mudar após **2 tentativas sem início** com a mesma estratégia na mesma situação, ou quando a pessoa disser que não serve.
- "Sem informação" não é falha.
- O mentor pode fixar ou vetar uma estratégia para alguém.

## Limites
Não é diagnóstico nem tratamento. Sinal de sofrimento segue o protocolo de cuidado. Sem dados de saúde.

## Revisão do Vitor (21/12)
- Nomes no vocabulário LUME (Primeiro Movimento, Escada de Ascensão, Entrada Fácil, Preparação do Terreno, Fazer Junto, Piso, Retomada, VOLTA, Reconexão com o Ponto B…). **Destrava** é processo que mobiliza várias estratégias.
- Prazos são **parâmetros experimentais**: dizem quando a Lua volta, não se falhou. Sem registro ≠ sem execução.
- 7 novas: 19, 20, 23 e 24 entram como **proposta**; 18 (Mapa da Ação Evitada), 21 (Biblioteca de Comportamentos) e 22 (Tarefa Determinante) são **processos do Motor**.
- A Lua pode sugerir pedir ajuda e lembrar o Ponto B da própria pessoa; mudanças de propósito, interpretações complexas, questões clínicas e compromissos com o mentor ficam com humanos.
- Avisar o mentor: sempre perguntado na hora, com três opções (mentor, outra estratégia, depois). A Lua nunca é fiscal.
- Escolha da estratégia: obstáculo provável (hipótese) → o que já funcionou para a pessoa → associação inicial → testar e aprender.

## Como está implementado (Motor v1, 21/12)
- **Catálogo:** `artifacts/api-server/src/lib/ascension/catalog.ts` é a semente. A tabela `lume_ascension_strategies` recebe 1–17 como `aprovada` e 19, 20, 23, 24 como `proposta`. Para revisar uma estratégia, edite o texto e suba a `versao`: o banco atualiza sozinho. Uma revisão feita no banco com a mesma versão não é sobrescrita.
- **A Lua só recebe as aprovadas.** Para cada obstáculo, ela recebe as estratégias a tentar, em ordem. Quando a candidata ainda é proposta, vale a alternativa aprovada (ex.: imprevisto → Horário Alternativo).
- **Episódio** (`lume_lua_episodes`): intenção nas palavras da pessoa, tarefa ligada, obstáculo provável (hipótese), barreira relatada, estratégia + versão, próximo passo, check-in, estado (planejada, iniciada, realizada, parcial, não realizada, pausada, sem informação), resultado, origem da confirmação (a pessoa ou a Central), próxima decisão.
- **Ferramentas da Lua:**
  - `registrar_intencao` e `atualizar_episodio`, no chat e na voz;
  - `mostrar_passos`: passos tocáveis e "Começar 15 min comigo";
  - `oferecer_opcoes`: respostas tocáveis.
  - As duas últimas só existem na tela.
- **Funcionou = começou:**
  - tocar no primeiro "Fiz" ou começar o bloco de 15 min marca o episódio como iniciado;
  - marcar todos os passos, ou "Terminei", marca como realizado;
  - realizado vira **conquista** no caderno, uma vez só.
- **A Central viu:** concluir a tarefa ligada (no quadro, pela Lua ou pelo ChatGPT/Claude) fecha o episódio como realizado, com a confirmação "Central".
- **Biblioteca de Comportamentos:** antes de responder, a Lua recebe só os episódios **da própria pessoa**:
  - os abertos;
  - até 5 parecidos (mesma tarefa ou palavras em comum);
  - os 5 mais recentes.
- **Consentimento em duas camadas:**
  - o registro automático já vem ligado, como aceito no termo do beta (o texto do termo ganhou um item sobre isso), e tem chave liga/desliga em "Seu jeito que funciona";
  - mudanças na Central continuam pedindo o toque, como antes.
- **"Seu jeito que funciona":** nova aba ao lado de "O que a Lua lembra". A pessoa vê, corrige o estado, apaga um ou todos, e desliga.
- **A Lua lê o cartão:** "Pedir ajuda à Lua" no cartão da tarefa abre a conversa com título, descrição e checklist daquele cartão.

**Ainda não (próximos blocos):**
- o check-in no horário combinado (Proatividade v1, com o agendador);
- o estado "sem informação" automático depois do check-in;
- o mentor fixar ou vetar estratégia;
- a fila de revisão de propostas.
