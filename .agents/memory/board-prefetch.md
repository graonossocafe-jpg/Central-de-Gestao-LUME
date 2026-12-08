---
name: Pré-carregamento de quadros
description: Como acelerar reaberturas sem ampliar a janela de dados possivelmente desatualizados.
---

Pré-carregue as tarefas ao passar o ponteiro, focar o cartão do quadro ou tocar nele, mantendo o `staleTime` igual ao da consulta ativa.

**Why:** cache mais longo acelera reaberturas, mas também pode deixar visíveis por mais tempo dados antigos após uma mudança de acesso ou atualização externa. A pré-busca já reduz a espera sem aumentar essa janela.

**How to apply:** ao otimizar listas de quadros, aqueça o mesmo conjunto de dados da tela de destino e mantenha a duração do cache alinhada com a consulta ativa; não trate cache local como autorização.
