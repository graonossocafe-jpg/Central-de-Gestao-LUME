# 002 — Busca por significado (pgvector): depois do beta

**Data:** 21/12/2026 · **Estado:** decidida

## Contexto
Para aprender com o que funcionou, a Lua precisa achar episódios parecidos ("da última vez que você travou numa apresentação…"). A busca por significado (embeddings + pgvector) acha por assunto, não só por palavra igual.

## Achados
- O banco de produção do Replit roda sobre Neon, que suporta `CREATE EXTENSION vector`. A documentação oficial do Replit não confirma; o banco de desenvolvimento (Nix `postgresql-16`) pode não trazer a extensão.
- Teste de 10 segundos, no Shell do Replit:
  `psql "$DATABASE_URL" -c "select name, default_version from pg_available_extensions where name='vector'"`
- Drizzle já suporta a coluna `vector`.

## Opções
| Opção | Custo | Privacidade | Observação |
|---|---|---|---|
| Filtro por tarefa, etiqueta e palavras (o que já temos) | US$0 | dados só no nosso banco | suficiente com ~30 pessoas |
| pgvector no nosso Postgres + embeddings OpenAI | centavos/mês | nosso banco; texto vai à OpenAI (já no termo) | depende da extensão estar disponível |
| OpenAI vector store | baixo | dados em mais um serviço | alternativa se não houver pgvector |
| mem0 / Zep | variável | terceiro guarda memória | não sabem o que **não** guardar (saúde, crise) |

## Decisão
**No beta, filtro por tarefa, etiqueta e palavras.** Depois do beta, pgvector se o teste confirmar; senão, OpenAI vector store. Memória continua nossa (diferencial e privacidade).

## Como reverter
A busca fica isolada numa função (`lib/lume-ascension.ts`); trocar o método de busca não muda o resto.
