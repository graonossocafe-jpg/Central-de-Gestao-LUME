import type { ReactNode } from 'react';
import { Flame } from '@/components/lume-ui';

/** Página pública: o que a Central LUME faz com os dados das contas Google conectadas. */
function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-8">
      <h2 className="font-display text-xl">{title}</h2>
      <div className="mt-2 space-y-2 text-sm leading-relaxed text-muted-foreground">{children}</div>
    </section>
  );
}

export default function Privacidade() {
  return (
    <main className="mx-auto max-w-2xl px-6 py-12">
      <div className="flex items-center gap-3">
        <Flame className="h-10 w-10" />
        <div>
          <div className="eyebrow">Central LUME</div>
          <h1 className="font-display text-3xl">Política de privacidade</h1>
        </div>
      </div>
      <p className="mt-4 text-sm text-muted-foreground">Atualizada em 21 de dezembro de 2026.</p>

      <Section title="Quem somos">
        <p>A Central LUME é a plataforma da LUME, comunidade para adultos com TDAH, usada pelos participantes (Iluminados) e pela equipe de mentoria para organizar tarefas, encontros e acompanhamento.</p>
      </Section>

      <Section title="Dados da conta Google">
        <p>A conexão com o Google é opcional e feita pela própria pessoa. Com ela, a Central usa somente:</p>
        <ul className="list-disc space-y-1 pl-5">
          <li><strong>Google Agenda</strong>: criar, atualizar e ler os eventos dos encontros da LUME, com os convidados, para manter a agenda da Central e a do Google iguais.</li>
          <li><strong>Google Meet (só leitura, apenas para a equipe de mentoria)</strong>: depois que uma mentoria termina, a lista de quem participou e a transcrição da reunião são lidas para preparar uma lista de combinados (o que fazer, quem faz e até quando). Em uma mentoria em grupo, cada participante recebe só os combinados dele. A lista só vira tarefa com a aprovação do mentor.</li>
          <li><strong>E-mail da conta</strong>: para mostrar qual conta Google está conectada.</li>
        </ul>
      </Section>

      <Section title="O que guardamos e o que não guardamos">
        <ul className="list-disc space-y-1 pl-5">
          <li>O texto das transcrições do Meet <strong>não é guardado</strong>: ele é lido na hora, sem ir para o banco de dados nem para os registros do sistema.</li>
          <li>Ficam guardados apenas os combinados propostos, até o mentor aprovar ou descartar (no máximo 14 dias), e a indicação de que aquela reunião já foi lida, para não ler de novo.</li>
          <li>Os nomes que aparecem no Meet só ficam guardados se o mentor precisar confirmar quem participou. Eles são apagados depois da leitura ou em até 14 dias.</li>
          <li>A autorização do Google fica guardada de forma cifrada e serve só para as funções acima.</li>
          <li>Assuntos de saúde, medicamentos, diagnósticos e dados pessoais não viram tarefas.</li>
        </ul>
      </Section>

      <Section title="Com quem compartilhamos">
        <p>Não vendemos dados nem os usamos para publicidade. Para preparar os combinados, o texto da transcrição é enviado à OpenAI pela sua API, com os nomes dos participantes cadastrados trocados por códigos e com a opção de não armazenamento ativada. Os dados não são usados para treinar modelos de IA.</p>
        <p>O uso de dados recebidos das APIs do Google segue a Política de Dados do Usuário dos Serviços de API do Google, incluindo os requisitos de uso limitado.</p>
      </Section>

      <Section title="Como desconectar">
        <p>A conexão pode ser desfeita a qualquer momento na própria Central (Agenda → Desconectar) ou na sua conta Google, em myaccount.google.com/permissions. Ao desconectar, a Central para de acessar o Google imediatamente.</p>
      </Section>

      <Section title="Contato">
        <p>Dúvidas sobre privacidade podem ser enviadas à equipe da LUME pelos canais de atendimento da comunidade ou pelo e-mail de suporte exibido na tela de autorização do Google.</p>
      </Section>
    </main>
  );
}
