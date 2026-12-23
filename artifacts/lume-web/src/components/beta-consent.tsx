import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Check, FileText, LoaderCircle, X } from 'lucide-react';
import {
  getGetMyBetaConsentQueryKey,
  useAcceptMyBetaConsent,
  type BetaConsentStatus,
} from '@workspace/api-client-react';
import { Flame } from '@/components/lume-ui';

type TermFields = Pick<BetaConsentStatus, 'contactEmail' | 'dataController' | 'betaEndDate' | 'termVersion' | 'acceptedAt'>;

export function BetaConsentText({ term }: { term: TermFields }) {
  const contactEmail = term.contactEmail.trim();
  const dataController = term.dataController.trim();
  const betaEndDate = term.betaEndDate.trim() || '31/01/2027';

  return (
    <div className="space-y-7 text-[15px] leading-[1.75] text-foreground/90 sm:text-base sm:leading-7">
      <div className="space-y-3 rounded-2xl border border-border/70 bg-secondary/35 p-4 sm:p-5">
        <p>
          Que bom ter você aqui. A Central é um espaço para te ajudar a cuidar do seu piso, voltar a ele quando a vida desorganizar e ficar perto do seu mentor. Você está entre as primeiras pessoas a usar, e o que você sentir aqui vai moldar o que ela vai ser.
        </p>
        <p className="text-muted-foreground">
          Antes de começar, queremos te contar com clareza como cuidamos das suas informações.
        </p>
      </div>

      <section aria-labelledby="beta-stores-title" className="space-y-3">
        <h2 id="beta-stores-title" className="font-display text-xl text-foreground">O que a Central guarda</h2>
        <ul className="list-disc space-y-2 pl-5 text-foreground/90 marker:text-amber">
          <li>Seu piso, seus check-ins diários e seu compromisso da semana.</li>
          <li>Suas tarefas e as conversas por escrito com a Lua.</li>
          <li>Lembranças curtas que a Lua anota das conversas, que você vê e apaga quando quiser.</li>
          <li>Quando você volta ao piso depois de alguns dias fora, para mostrar sua evolução.</li>
        </ul>
      </section>

      <section aria-labelledby="beta-viewers-title" className="space-y-3">
        <h2 id="beta-viewers-title" className="font-display text-xl text-foreground">Quem vê</h2>
        <ul className="list-disc space-y-2 pl-5 text-foreground/90 marker:text-amber">
          <li>Você, sempre.</li>
          <li>Seu mentor e a equipe de operação da LUME veem um resumo semanal do seu piso e dos seus check-ins, para saber onde estar presente.</li>
          <li>Ninguém além da equipe LUME tem acesso aos seus dados.</li>
        </ul>
      </section>

      <section aria-labelledby="beta-ai-title" className="space-y-3">
        <h2 id="beta-ai-title" className="font-display text-xl text-foreground">A Lua e a inteligência artificial</h2>
        <p className="text-foreground/90">
          A Lua usa a tecnologia da OpenAI para conversar com você. Para responder, o que você escreve, as fotos que envia, o que fala nas ligações e nos ditados e as informações do seu espaço que a Lua consulta para te ajudar (suas tarefas, agenda, sessões, piso e as lembranças que ela guardou) passam pelos servidores da OpenAI. Quando ela pesquisa na internet, a pergunta vai para um buscador externo, e a Lua é orientada a não incluir nada que identifique você.
        </p>
        <ul className="list-disc space-y-2 pl-5 text-foreground/90 marker:text-amber">
          <li>Nas mensagens automáticas da Lua, seu nome não é enviado. Nas ligações de voz, ela usa só o seu primeiro nome.</li>
          <li>As fotos são apagadas depois que a Lua as lê.</li>
          <li>As ligações de voz não são gravadas. Ao final, a Lua guarda um resumo curto do que vocês conversaram, que você pode ver e apagar.</li>
          <li>A Lua guarda lembranças curtas das conversas para te conhecer melhor. Ela não guarda senhas, documentos nem contatos. Você vê e apaga tudo na Central, em “O que a Lua lembra”.</li>
          <li>Quando você combina um próximo passo com a Lua, ela anota a intenção, o jeito que você tentou e como foi, para aprender o que funciona para você. Isso é só seu: você vê, corrige, apaga e pode desligar em “Seu jeito que funciona”, ao lado de “O que a Lua lembra”. A equipe LUME vê só números somados do grupo (quantos combinados começaram e terminaram), sem nome e sem o que você escreveu.</li>
          <li>Quando você pede algo claro, como criar uma tarefa, a Lua faz na hora e você pode desfazer em até 24 horas. Para arquivar, editar ou reorganizar seu dia, e para o que ela mesma sugerir, ela sempre pede o seu toque.</li>
        </ul>
      </section>

      <section aria-labelledby="beta-health-title" data-testid="beta-consent-health" className="space-y-3 rounded-2xl border border-[hsl(var(--amber)/.28)] bg-[hsl(var(--amber)/.055)] p-4 sm:p-5">
        <h2 id="beta-health-title" className="font-display text-xl text-foreground">Se você falar da sua saúde</h2>
        <p className="text-foreground/90">
          Se você contar para a Lua algo da sua saúde, como TDAH, um remédio ou uma crise, ela pode guardar isso como lembrança. Serve só para ela te entender e conversar melhor com você.
        </p>
        <p className="text-foreground/90">
          Ela é orientada a não puxar esse assunto nem te cobrar: a ideia é só falar disso se você falar. Seu mentor e a equipe LUME não veem essas lembranças.
        </p>
        <p className="text-foreground/90">
          Contar é escolha sua. O que você não quiser que ela lembre, você apaga em “O que a Lua lembra”.
        </p>
        <p className="font-medium text-foreground">
          Ao participar, você autoriza a Lua a guardar e usar essas informações para isso, e só para isso.
        </p>
      </section>

      <section aria-labelledby="beta-care-title" className="space-y-3 rounded-2xl border border-[hsl(var(--amber)/.28)] bg-[hsl(var(--amber)/.055)] p-4 sm:p-5">
        <h2 id="beta-care-title" className="font-display text-xl text-foreground">A Lua não substitui cuidado profissional</h2>
        <p className="text-foreground/90">
          A Lua é uma companhia para o dia a dia. Ela não é psicóloga, médica nem terapeuta, e não faz diagnóstico.
        </p>
        <p className="text-foreground/90">
          Se em algum momento você disser algo que mostre que não está bem, a Lua vai te mostrar onde buscar ajuda e vai avisar a equipe LUME, para que alguém fale com você. Fazemos isso por cuidado.
        </p>
        <p className="font-medium text-foreground">
          Se você estiver em sofrimento agora, ligue para o CVV no 188 (24 horas, gratuito) ou acesse cvv.org.br. Em emergência, ligue para o SAMU no 192.
        </p>
      </section>

      <section aria-labelledby="beta-control-title" className="space-y-3">
        <h2 id="beta-control-title" className="font-display text-xl text-foreground">Você está no controle</h2>
        <ul className="list-disc space-y-2 pl-5 text-foreground/90 marker:text-amber">
          <li>Pode pausar as mensagens da Lua quando quiser, nas configurações.</li>
          {contactEmail && (
            <li>
              Pode pedir para ver, corrigir ou apagar seus dados a qualquer momento, escrevendo para {contactEmail}.
            </li>
          )}
          <li>Pode sair do beta quando quiser, sem nenhuma consequência na sua Jornada.</li>
        </ul>
      </section>

      <section aria-labelledby="beta-about-title" className="space-y-3">
        <h2 id="beta-about-title" className="font-display text-xl text-foreground">Sobre ser beta</h2>
        <p className="text-foreground/90">
          A Central está em teste até {betaEndDate}. Pode ter algum erro ou mudança no caminho. Durante o beta, o uso é gratuito e faz parte da sua Jornada. A gente pode te chamar para uma conversa rápida sobre a sua experiência, e ouvir você é a parte mais importante disso tudo.
        </p>
        {dataController && (
          <p className="text-xs text-muted-foreground">
            Responsável pelos dados: {dataController}.
          </p>
        )}
      </section>
    </div>
  );
}

export function BetaConsentGate({ term }: { term: BetaConsentStatus }) {
  const qc = useQueryClient();
  const [error, setError] = useState('');
  const accept = useAcceptMyBetaConsent({
    mutation: {
      onSuccess: (updated) => {
        setError('');
        qc.setQueryData(getGetMyBetaConsentQueryKey(), updated);
      },
      onError: () => {
        setError('Não foi possível registrar seu aceite agora. Tente novamente em instantes.');
      },
    },
  });

  return (
    <main
      className="relative min-h-[100dvh] overflow-x-hidden bg-background px-4 py-6 sm:px-6 sm:py-12"
      data-testid="screen-beta-consent"
    >
      <div aria-hidden="true" className="pointer-events-none fixed inset-x-0 top-0 h-72 bg-[radial-gradient(600px_280px_at_50%_0%,hsl(24_90%_45%/.14),transparent)]" />
      <article className="relative mx-auto w-full max-w-2xl rounded-[1.75rem] border border-border/90 bg-card/95 p-5 shadow-[0_24px_80px_-32px_hsl(24_55%_2%/.9)] sm:p-9">
        <header className="mb-6 space-y-4 border-b border-border/80 pb-6 sm:mb-8">
          <div className="flex items-center gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl border border-[hsl(var(--amber)/.22)] bg-[hsl(var(--amber)/.07)]">
              <Flame aria-hidden="true" className="h-5 w-5 text-amber" />
            </span>
            <span className="eyebrow">Central LUME · Beta</span>
          </div>
          <h1 id="beta-consent-title" className="font-display max-w-xl text-[1.8rem] leading-[1.12] text-foreground sm:text-4xl" data-testid="heading-beta-consent">
            Bem-vindo ao beta da Central LUME
          </h1>
        </header>

        <div aria-labelledby="beta-consent-title">
          <BetaConsentText term={term} />
        </div>

        {error && (
          <div role="alert" aria-live="assertive" className="mt-6 flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm leading-6 text-destructive">
            <AlertCircle aria-hidden="true" className="mt-1 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="mt-8 border-t border-border/80 pt-6">
          <button
            type="button"
            disabled={accept.isPending}
            onClick={() => accept.mutate()}
            data-testid="button-accept-beta-consent"
            aria-label={accept.isPending ? 'Registrando seu aceite' : 'Entendi e quero participar'}
            className="flex min-h-14 w-full items-center justify-center gap-2 rounded-2xl bg-primary px-6 py-4 text-base font-semibold text-primary-foreground shadow-lg shadow-primary/20 transition-[transform,filter] hover:brightness-110 active:scale-[.99] disabled:cursor-wait disabled:opacity-60 sm:text-lg"
          >
            {accept.isPending ? <LoaderCircle aria-hidden="true" className="h-5 w-5 animate-spin" /> : <Check aria-hidden="true" className="h-5 w-5" />}
            {accept.isPending ? 'Registrando…' : 'Entendi e quero participar'}
          </button>
        </div>
      </article>
    </main>
  );
}

export function BetaConsentDialog({
  term,
  onClose,
}: {
  term: BetaConsentStatus;
  onClose: () => void;
}) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="beta-consent-dialog-title"
      data-testid="dialog-beta-consent"
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm sm:p-5"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-border bg-card shadow-2xl">
        <header className="flex items-center justify-between gap-3 border-b border-border/80 px-4 py-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <FileText aria-hidden="true" className="h-5 w-5 shrink-0 text-amber" />
            <h2 id="beta-consent-dialog-title" className="font-display text-lg leading-tight text-foreground sm:text-xl">
              Bem-vindo ao beta da Central LUME
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar termo do beta"
            data-testid="button-close-beta-consent-dialog"
            className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-muted-foreground hover:bg-secondary hover:text-foreground"
          >
            <X aria-hidden="true" className="h-5 w-5" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-5 sm:px-6 sm:py-6">
          <BetaConsentText term={term} />
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border/80 px-4 py-4 sm:px-6">
          <p className="text-xs text-muted-foreground">
            {term.acceptedAt
              ? `Aceito em ${new Date(term.acceptedAt).toLocaleString('pt-BR')} · versão ${term.termVersion}`
              : `Versão ${term.termVersion}`}
          </p>
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 rounded-xl border border-border px-5 text-sm font-medium hover:bg-secondary"
          >
            Fechar
          </button>
        </footer>
      </div>
    </div>
  );
}
