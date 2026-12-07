---
name: Edição do cartão LUME
description: Decisão de produto para manter detalhes e edição do cartão na mesma tela estilo Trello.
---

A ficha de detalhes estilo Trello é também a tela de edição do cartão. Não abrir um formulário de edição separado. Título é editado diretamente; datas, membros e etiquetas ficam disponíveis na própria ficha e salvam ao alterar. A descrição abre renderizada e é editada visualmente, sem mostrar marcadores Markdown nem alternância/código. A barra compacta prioriza texto normal/título, negrito, itálico, listas e link; opções secundárias podem incluir emoji e imagens anexadas à tarefa. Salvar descrição por botão ou Ctrl/⌘+Enter; Enter cria linhas ou o próximo item de lista, nunca salva.

O botão de edição no cartão deve permitir ações rápidas de etiquetas, membros, datas e checklist em um popover ancorado no cartão, sem abrir a ficha completa. “Abrir cartão” continua sendo uma ação separada para detalhes e comentários. No menu do cartão, “Arquivar” executa imediatamente, sem uma segunda confirmação.

**Why:** o usuário pediu uma experiência fluida e explícita, com menos mudanças de contexto para adultos com TDAH, especificou que arquivar deve acontecer com um clique e depois pediu edição WYSIWYG para que a formatação apareça no próprio texto, sem Markdown visível.

**How to apply:** preservar a ficha e seus comentários, checklists, anexos e ações rápidas ao alterar cartões. Oferecer popovers para as ações rápidas do quadro; usar a ficha completa somente quando a pessoa escolher “Abrir cartão”. Persistir descrição formatada no campo existente em um formato compatível com os textos antigos; renderizar de forma consistente nas telas web e móvel, aceitar apenas links seguros e referenciar imagens pelos anexos privados da tarefa.
