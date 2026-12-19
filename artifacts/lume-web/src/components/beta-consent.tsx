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
    <div className="space-y-6 text-sm leading-relaxed text-foreground/90 sm:text-[15px]">
      <div className="space-y-3">
        <p>
          Que bom ter você aqui. A Central é um espaço para te ajudar a cuidar do seu piso, voltar a ele quando a vida desorganizar e ficar perto do seu mentor. Você está entre as primeiras pessoas a usar, e o que você sentir aqui vai moldar o que ela vai ser.
        </p>
        <p className="text-muted-foreground">
          Antes de começar, queremos te contar com clareza como cuidamos das suas informações.
        </p>
      </div>

      <section className="space-y-2.5">
        <h2 className="font-display text-lg text-foreground">O que a Central guarda</h2>
        <ul className="list-disc space-y-1.5 pl-5 text-foreground/85">
          <li>Seu piso, seus check-ins diários e seu compromisso da semana.</li>
          <li>Suas tarefas e as conversas por escrito com a Lua.</li>
          <li>Quando você volta ao piso depois de alguns dias fora, para mostrar sua evolução.</li>
        </ul>
      </section>

      <section className="space-y-2.5">
        <h2 className="font-display text-lg text-foreground">Quem vê</h2>
        <ul className="list-disc space-y-1.5 pl-5 text-foreground/85">
          <li>Você, sempre.</li>
          <li>Seu mentor e a equipe de operação da LUME veem um resumo semanal do seu piso e dos seus check-ins, para saber onde estar presente.</li>
          <li>Ninguém além da equipe LUME tem acesso aos seus dados.</li>
        </ul>
      </section>

      <section className="space-y-2.5">
        <h2 className="font-display text-lg text-foreground">A Lua e a inteligência artificial</h2>
        <p className="text-foreground/85">
          A Lua usa a tecnologia da OpenAI para conversar com você. Para responder, o que você escreve, as fotos que envia e o que fala nas ligações passam pelos servidores da OpenAI.
        </p>
        <ul className="list-disc space-y-1.5 pl-5 text-foreground/85">
          <li>Seu nome não é enviado nas mensagens automáticas da Lua.</li>
          <li>As fotos são apagadas depois que a Lua as lê.</li>
          <li>As ligações de voz não são gravadas e a conversa falada não é guardada. Fica registrado só que houve uma ligação e quanto tempo durou.</li>
          <li>A Lua sugere, mas quem decide é você. Ela nunca muda seu piso ou suas tarefas sem o seu toque de confirmação.</li>
        </ul>
      </section>

      <section className="space-y-2.5 rounded-2xl border border-[hsl(var(--amber)/.22)] bg-[hsl(var(--amber)/.05)] p-4 sm:p-5">
        <h2 className="font-display text-lg text-foreground">A Lua não substitui cuidado profissional</h2>
        <p className="text-foreground/85">
          A Lua é uma companhia para o dia a dia. Ela não é psicóloga, médica nem terapeuta, e não faz diagnóstico.
        </p>
        <p className="text-foreground/85">
          Se em algum momento você disser algo que mostre que não está bem, a Lua vai te mostrar onde buscar ajuda e vai avisar a equipe LUME, para que alguém fale com você. Fazemos isso por cuidado.
        </p>
        <p className="font-medium text-foreground">
          Se você estiver em sofrimento agora, ligue para o CVV no 188 (24 horas, gratuito) ou acesse cvv.org.br. Em emergência, ligue para o SAMU no 192.
        </p>
      </section>

      <section className="space-y-2.5">
        <h2 className="font-display text-lg text-foreground">Você está no controle</h2>
        <ul className="list-disc space-y-1.5 pl-5 text-foreground/85">
          <li>Pode pausar as mensagens da Lua quando quiser, nas configurações.</li>
          {contactEmail && (
            <li>
              Pode pedir para ver, corrigir ou apagar seus dados a qualquer momento, escrevendo para {contactEmail}.
            </li>
          )}
          <li>Pode sair do beta quando quiser, sem nenhuma consequência na sua Jornada.</li>
        </ul>
      </section>

      <section className="space-y-2.5">
        <h2 className="font-display text-lg text-foreground">Sobre ser beta</h2>
        <p className="text-foreground/85">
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
        void qc.invalidateQueries();
      },
      onError: () => {
        setError('Não foi possível registrar seu aceite agora. Tente novamente em instantes.');
      },
    },
  });

  return (
    <main
      className="relative min-h-[100dvh] bg-background px-4 py-8 sm:px-6 sm:py-12"
      data-testid="screen-beta-consent"
    >
      <div className="pointer-events-none fixed inset-x-0 top-0 h-72 bg-[radial-gradient(600px_280px_at_50%_0%,hsl(24_90%_45%/.14),transparent)]" />
      <article className="relative mx-auto w-full max-w-2xl rounded-3xl border border-border/90 bg-card/95 p-6 shadow-[0_24px_80px_-32px_hsl(24_55%_2%/.9)] sm:p-10">
        <header className="mb-7 space-y-3 border-b border-border/80 pb-6">
          <div className="flex items-center gap-2.5">
            <Flame className="h-7 w-7 text-amber" />
            <span className="eyebrow">Central LUME · Beta</span>
          </div>
          <h1 className="font-display text-2xl leading-tight text-foreground sm:text-3xl" data-testid="heading-beta-consent">
            Bem-vindo ao beta da Central LUME
          </h1>
        </header>

        <BetaConsentText term={term} />

        {error && (
          <div role="alert" className="mt-6 flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="mt-8 border-t border-border/80 pt-6">
          <button
            type="button"
            disabled={accept.isPending}
            onClick={() => accept.mutate()}
            data-testid="button-accept-beta-consent"
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-primary px-6 py-3.5 text-base font-semibold text-primary-foreground shadow-lg shadow-primary/20 transition hover:brightness-110 disabled:opacity-60"
          >
            {accept.isPending ? <LoaderCircle className="h-5 w-5 animate-spin" /> : <Check className="h-5 w-5" />}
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
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-border bg-card shadow-2xl">
        <header className="flex items-center justify-between gap-3 border-b border-border/80 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <FileText className="h-5 w-5 text-amber" />
            <h2 id="beta-consent-dialog-title" className="font-display text-xl text-foreground">
              Bem-vindo ao beta da Central LUME
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar termo do beta"
            data-testid="button-close-beta-consent-dialog"
            className="grid h-9 w-9 place-items-center rounded-xl text-muted-foreground hover:bg-secondary hover:text-foreground"
          >
            <X className="h-5 w-5" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto px-6 py-6">
          <BetaConsentText term={term} />
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border/80 px-6 py-4">
          <p className="text-xs text-muted-foreground">
            {term.acceptedAt
              ? `Aceito em ${new Date(term.acceptedAt).toLocaleString('pt-BR')} · versão ${term.termVersion}`
              : `Versão ${term.termVersion}`}
          </p>
          <button
            type="button"
            onClick={onClose}
            className="min-h-10 rounded-xl border border-border px-4 text-sm font-medium hover:bg-secondary"
          >
            Fechar
          </button>
        </footer>
      </div>
    </div>
  );
}
