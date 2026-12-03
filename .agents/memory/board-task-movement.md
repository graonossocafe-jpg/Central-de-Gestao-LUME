---
name: Mover tarefas entre sessões
description: Preferência de produto para mover cartões no quadro com gesto direto, animação e destino visível.
---

Mover uma tarefa entre sessões deve usar o mesmo gesto de segurar e arrastar usado para reorganizar as sessões. O destino deve ficar claramente destacado enquanto a pessoa arrasta; manter também o menu “Mover para sessão” como alternativa.

Reordenar cartões dentro da sessão deve aceitar movimento vertical, persistir a posição e impedir seleção de texto desde o início do gesto; manter comandos “Subir” e “Descer” como alternativa acessível. Limitar o cartão ao eixo horizontal faz o movimento vertical virar seleção de texto no Chrome.

Ao salvar ordem, bloquear a sessão e só então buscar as versões atuais dos cartões dentro da transação; ler as versões antes do bloqueio faz duas mudanças rápidas disputarem uma fotografia antiga e rejeita a segunda.

Se o cartão continua visualmente preso após soltar, não basta adiar a reordenação: evite transformar o próprio cartão durante o gesto. Prefira uma imagem nativa de arraste com o cartão original estável até o drop.

**Why:** o usuário pediu a mesma intuitividade e clareza visual para mover tarefas e sessões. Na implementação com Framer Motion, reordenar depois do gesto ainda não eliminou o cartão visualmente preso no Chrome.

**How to apply:** preservar a transferência direta entre sessões, a resposta visual do cartão e o destaque do destino. Use arraste nativo para os cartões e salve a posição após soltar sob bloqueio transacional; mantenha ações acessíveis para subir e descer.
