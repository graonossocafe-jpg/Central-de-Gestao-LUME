import { useState, type FormEvent } from "react";
import { useLocation, Link } from "wouter";
import { Show } from "@clerk/react";
import { useQueryClient } from "@tanstack/react-query";
import { Flame } from "@/components/lume-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useMutationFeedback } from "@/lib/lume";
import {
  usePrepareInvitationCode,
  useRedeemInvitationCode,
} from "@workspace/api-client-react";

const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");
const loginTarget = `${basePath}/app/convite`;
const authLink = (path: "sign-in" | "sign-up") =>
  `/${path}?redirect_url=${encodeURIComponent(loginTarget)}`;

export function InvitationLanding() {
  const feedback = useMutationFeedback();
  const [code, setCode] = useState("");
  const [prepared, setPrepared] = useState(false);
  const prepare = usePrepareInvitationCode();
  const [, setLocation] = useLocation();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    try {
      await prepare.mutateAsync({ data: { code: code.trim() } });
      setPrepared(true);
      feedback.done("Código confirmado. Entre ou crie sua conta para continuar.");
    } catch (error) {
      feedback.fail(error);
    }
  };

  return (
    <main className="relative grid min-h-[100dvh] place-items-center overflow-hidden bg-background px-4 py-10">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(600px_400px_at_50%_0%,hsl(24_90%_45%/.14),transparent)]" />
      <section className="relative w-full max-w-lg rounded-2xl border border-border bg-card/90 p-6 shadow-2xl sm:p-8">
        <div className="mb-6 flex items-center gap-3">
          <Flame className="h-9 w-9" />
          <div>
            <p className="font-display text-xl">Central <span className="text-amber">LUME</span></p>
            <p className="text-xs text-muted-foreground">Convite para colaborar</p>
          </div>
        </div>
        {!prepared ? (
          <>
            <h1 className="font-display text-3xl font-normal">Entrar em um espaço</h1>
            <p className="mt-2 text-sm text-muted-foreground">Digite o código recebido. Ele libera somente o quadro ou a sala escolhida por quem convidou.</p>
            <form onSubmit={submit} className="mt-6 space-y-3">
              <Input
                autoComplete="one-time-code"
                autoCapitalize="characters"
                spellCheck={false}
                maxLength={24}
                value={code}
                onChange={(event) => setCode(event.target.value.toUpperCase())}
                placeholder="ABCD-EFGH-JKMN-PQRS"
                aria-label="Código do convite"
                data-testid="input-invitation-code"
              />
              <Button className="w-full" type="submit" disabled={code.trim().length < 16 || prepare.isPending} data-testid="button-prepare-invitation">
                {prepare.isPending ? "Conferindo código…" : "Continuar"}
              </Button>
            </form>
          </>
        ) : (
          <>
            <h1 className="font-display text-3xl font-normal">Código confirmado</h1>
            <p className="mt-2 text-sm text-muted-foreground">Use ou crie sua conta. O acesso só será aplicado depois que você confirmar o convite dentro da Central.</p>
            <div className="mt-6 grid gap-3">
              <Show when="signed-in">
                <Button className="w-full" onClick={() => setLocation("/app/convite")} data-testid="button-redeem-prepared-invitation">
                  Concluir convite
                </Button>
              </Show>
              <Show when="signed-out">
                <Button asChild className="w-full"><Link href={authLink("sign-up")}>Criar conta</Link></Button>
                <Button asChild variant="outline" className="w-full"><Link href={authLink("sign-in")}>Já tenho uma conta</Link></Button>
              </Show>
            </div>
          </>
        )}
        <p className="mt-6 border-t border-border pt-4 text-xs text-muted-foreground">
          Um convite comum dá acesso apenas aos espaços selecionados. Um convite ADM só funciona na conta cujo e-mail foi verificado.
        </p>
      </section>
    </main>
  );
}

export function RedeemInvitation() {
  const feedback = useMutationFeedback();
  const queryClient = useQueryClient();
  const [, setLocation] = useLocation();
  const redeem = useRedeemInvitationCode();
  const { mutate } = redeem;

  const finish = () => {
    mutate(undefined, {
      onSuccess: async (result) => {
        await queryClient.invalidateQueries();
        feedback.done(result.role === "admin"
          ? "Acesso ADM global ativado."
          : `Acesso liberado: ${result.resourceNames.join(", ")}.`);
        setLocation("/app/quadro");
      },
      onError: feedback.fail,
    });
  };

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <header>
        <p className="eyebrow">Convite</p>
        <h1 className="font-display mt-2 text-3xl font-normal">Confirmar acesso</h1>
        <p className="mt-2 text-sm text-muted-foreground">Ao continuar, o código será usado uma única vez. Administradores precisam entrar com o e-mail verificado ao qual o código foi vinculado.</p>
      </header>
      <section className="rounded-2xl border border-border bg-card p-5">
        <Button disabled={redeem.isPending} onClick={finish} data-testid="button-redeem-invitation">
          {redeem.isPending ? "Confirmando…" : "Confirmar e entrar"}
        </Button>
        <Button className="ml-2" variant="outline" onClick={() => setLocation("/convite")}>Voltar</Button>
      </section>
    </div>
  );
}
