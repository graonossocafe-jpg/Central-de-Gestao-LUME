# Kit de Inteligência Conversacional Lua V1

**LUME | 21/12/2026 | Proposta para revisão de Vitor e integração pelo Claude**

Este pacote é uma especificação de produto, linguagem e avaliação, não uma atualização aplicada ao servidor. Seu objetivo é melhorar a experiência conversacional e a capacidade de ação da Lua sem reiniciar o Motor de Ascensão nem trocar de fornecedor por reflexo.

## Abra nesta ordem

1. **lua_personalidade.md** — regras de interação e uma instrução compacta candidata.
2. **lua_raciocinio.md** — comportamento observável, seleção de ferramentas, contexto, proposta de integração e regressões.
3. **lua_exemplos.json** — 24 diálogos exemplares originais; use seletivamente como exemplos de estilo e comportamento, não como respostas fixas.
4. **lua_avaliacoes.json** — 30 casos de avaliação independentes, com fixtures abstratas, critérios de aceite e rubrica de 0–4. Nenhum tem resultado inventado.
5. **validar_kit.py** — valida a estrutura dos JSONs e a integridade dos critérios; não chama a API e não mede inteligência.

## O que a Lua precisa ganhar

- Conversar livremente, sem transformar tudo em intervenção comportamental.
- Compreender contexto e adaptar profundidade, com perguntas específicas.
- Corrigir hipóteses à luz de informações novas.
- Quando pedirem ação, produzir algo útil em vez de transferir todo o trabalho ao usuário.
- Descobrir tarefas elegíveis nos recursos disponíveis, antes de concluir que não encontrou.
- Preservar autonomia, privacidade, modo manual e o ciclo do Motor de Ascensão.

## Diagnóstico exploratório (navegador, mesma tarde)

| Cenário | Evidência observada | Leitura |
|---|---|---|
| Empreendedor pesquisa ferramentas, não conversa com clientes | A Lua distinguiu falta de orientação de evitação do desconforto; considerou coexistência | Promissor |
| Surgiram duas recusas reais | Ela revisou a hipótese anterior e considerou pesquisa racional após feedback | Promissor |
| Conversa livre sobre São Francisco | Comparou ambientes criativos sem transformar o assunto em tarefa e fez pergunta pertinente | Promissor |
| Pedido amplo: consultar quadro/dia e adiantar tarefa real | Respondeu que não conseguiu identificar próximo passo, embora a tela oferecesse um card comercial | Regressão prioritária R1 |
| Referência explícita ao card comercial | Informou ter lido o card e suas condições, preparou roteiro de três slides e apresentou ações de copiar/baixar | Promissor, dados do card alegados pela Lua; não conferidos independentemente |
| Primeira tentativa | O chat retornou à tela inicial antes de apresentar resposta; após recarregar, voltou | Instabilidade a investigar; causa não comprovada |

Os testes de navegador foram pontuais, em um ambiente em desenvolvimento. Não houve auditoria do código, dos traces internos, dos modelos usados ou da persistência de memória, nem medição rigorosa de latência/custo. Não há diagnóstico confirmado de causa-raiz. A hipótese prioritária é triagem/roteamento de intenções e acesso ao contexto em pedidos amplos. A aprovação de uma resposta não significa que uma ação real foi executada ou que uma estratégia tem eficácia clínica.

## Integração proposta (mínimo necessário)

**0. Preserve a linha de base.** Congele o commit/configuração de teste, documente modelo/versão, parâmetros, prompt e disponibilidade de ferramentas; rode os casos com mocks e as regressões no ambiente de testes. Não alterar a versão em execução durante o trabalho corrente.

**1. Melhore a instrução.** Compare um prompt compacto com o atual; não empilhe um segundo personagem conflitante. Preserve regras de cuidado/consentimento e sistema atual. Use de 0 a 3 exemplos pertinentes por pedido, apenas se o teste mostrar benefício.

**2. Corrija a descoberta e entrega.** Antes de alterar modelo ou banco, reproduza R1 (avaliação A17). Verifique classificador, contexto do dia, ferramentas de leitura, filtragem por conta, resultado das chamadas, fallback e formato da resposta. Diferencie descoberta, rascunho e mutação.

**3. Teste do mesmo jeito.** Compare versões em 3 execuções por caso prioritário e em texto/voz quando pertinente. Avaliação humana cega (Vitor/Gean quando disponíveis), invariantes automatizados e logs mínimos. Só promova mudança se melhorar os casos-alvo sem piorar os demais, sem quebrar a exatidão, privacidade ou aumentar custo sem justificativa.

**4. Amplie gradualmente.** Rever exemplos no beta, tratar falhas com mudança pequena e teste de regressão. Não entrar em fine-tuning antes de ter dados autorizados e um motivo demonstrável.

## Decisões e limites

- Não requer contratar tecnologia, criar uma nova tabela, novo serviço ou novo modelo nesta etapa; mapear às interfaces existentes. Se faltar capacidade real, registrar a lacuna.
- Não incluir nas avaliações dados pessoais de Iluminados. Nomes, datas, cartões e identificadores dos JSONs são sintéticos.
- O sistema de tarefas, agenda e quadro manual continua independente da IA. O produto não exige que o usuário fale com a Lua para agir.
- A prioridade é preservar o Motor V1 e os testes de confiabilidade da proatividade até o beta fechado planejado para 04/01/2027.
- A filosofia, a linguagem e os critérios aqui são propostas para revisão de Vitor. Não constituem orientação clínica nem regras jurídicas; encaminhar temas clínicos a profissionais habilitados. Não registrar saúde, crise ou medicação na memória comportamental do beta.
- Nenhum arquivo deste pacote contém reprodução de configuração privada da Lua Ascensão, anexos protegidos, dados individuais de mentorados ou credenciais. Os exemplos são originais.
- Este pacote não foi enviado ao Claude nem instalado na Central.

## Fontes de contexto utilizadas

Conversa de planejamento com Vitor em 21/12 (decisões, catálogo, visão do produto e testes); Dossie_Mestre_Lua_IA_e_LUME.md, seções 1–2, 10–11 e 14 (relatório de contexto anteriormente produzido; capacidades técnicas citadas nele têm caráter de relato/auditoria histórica); plano revisado de 21/12, seções 1–4; inspeção interativa da Central, com os limites acima. Não foi realizada nova revisão clínica, jurídica ou de literatura nesta etapa.
