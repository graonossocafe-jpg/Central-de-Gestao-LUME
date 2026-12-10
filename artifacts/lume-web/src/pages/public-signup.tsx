import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useAuth, useClerk } from "@clerk/react";
import { Link, useLocation } from "wouter";
import { useCreatePublicTrialSignup } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";

const signupSchema = z.object({
  name: z.string().trim().min(2, "Informe seu nome.").max(160, "Use até 160 caracteres."),
  email: z.string().trim().email("Informe um e-mail válido.").max(254, "E-mail muito longo."),
  whatsapp: z.string().trim().min(10, "Informe seu WhatsApp com DDD.").max(24, "Confira o número informado."),
  membershipTenure: z.enum(["new", "one_to_three_months", "over_three_months"]),
});

type SignupValues = z.infer<typeof signupSchema>;
const TENURE_OPTIONS = [
  { value: "new", label: "Entrei agora" },
  { value: "one_to_three_months", label: "De 1 a 3 meses" },
  { value: "over_three_months", label: "Há mais de 3 meses" },
] as const;

function errorMessage(error: unknown) {
  const data = (error as { data?: { error?: string } })?.data;
  return data?.error ?? "Não foi possível criar sua conta agora. Tente novamente.";
}

export default function PublicSignup() {
  const { isLoaded, isSignedIn } = useAuth();
  const { setActive } = useClerk();
  const [, setLocation] = useLocation();
  const signup = useCreatePublicTrialSignup();
  const [requestError, setRequestError] = useState("");
  const form = useForm<SignupValues>({
    resolver: zodResolver(signupSchema),
    defaultValues: { name: "", email: "", whatsapp: "", membershipTenure: undefined },
  });

  useEffect(() => {
    if (isLoaded && isSignedIn) setLocation("/app", { replace: true });
  }, [isLoaded, isSignedIn, setLocation]);

  const submit = async (values: SignupValues) => {
    setRequestError("");
    try {
      const result = await signup.mutateAsync({
        data: {
          name: values.name.trim(),
          email: values.email.trim().toLowerCase(),
          whatsapp: values.whatsapp.trim(),
          membershipTenure: values.membershipTenure,
        },
      });
      await setActive({ session: result.sessionId });
      setLocation("/app", { replace: true });
    } catch (error) {
      setRequestError(errorMessage(error));
    }
  };

  if (isLoaded && isSignedIn) return <main className="grid min-h-[100dvh] place-items-center bg-background px-4 text-sm text-muted-foreground">Abrindo sua Central…</main>;

  return (
    <main className="min-h-[100dvh] bg-background px-4 py-8 text-foreground sm:grid sm:place-items-center">
      <section className="mx-auto w-full max-w-md rounded-3xl border border-border bg-card p-5 shadow-2xl shadow-black/25 sm:p-7" aria-labelledby="public-signup-title">
        <div className="mb-6 text-center">
          <p className="eyebrow">Central LUME</p>
          <h1 id="public-signup-title" className="font-display mt-2 text-3xl">Comece por você.</h1>
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">Crie sua conta Iluminado e entre agora. Seu teste grátis dura 15 dias.</p>
        </div>
        <Form {...form}>
          <form className="space-y-4" onSubmit={form.handleSubmit(submit)} noValidate>
            <FormField control={form.control} name="name" render={({ field }) => (
              <FormItem>
                <FormLabel>Nome</FormLabel>
                <FormControl><Input {...field} autoComplete="name" autoFocus data-testid="input-signup-name" /></FormControl>
                <FormMessage />
              </FormItem>
            )} />
            <FormField control={form.control} name="email" render={({ field }) => (
              <FormItem>
                <FormLabel>E-mail</FormLabel>
                <FormControl><Input {...field} type="email" inputMode="email" autoCapitalize="none" autoComplete="email" data-testid="input-signup-email" /></FormControl>
                <FormMessage />
              </FormItem>
            )} />
            <FormField control={form.control} name="whatsapp" render={({ field }) => (
              <FormItem>
                <FormLabel>WhatsApp</FormLabel>
                <FormControl><Input {...field} type="tel" inputMode="tel" autoComplete="tel" placeholder="(11) 99999-9999" data-testid="input-signup-whatsapp" /></FormControl>
                <FormMessage />
              </FormItem>
            )} />
            <FormField control={form.control} name="membershipTenure" render={({ field }) => (
              <FormItem>
                <FormLabel>Há quanto tempo você faz parte da LUME?</FormLabel>
                <FormControl>
                  <div className="grid gap-2" role="group" aria-label="Há quanto tempo você faz parte da LUME?">
                    {TENURE_OPTIONS.map((option) => (
                      <button key={option.value} type="button" data-testid={`button-tenure-${option.value}`}
                        aria-pressed={field.value === option.value} onClick={() => field.onChange(option.value)}
                        className={`min-h-11 rounded-xl border px-4 py-2.5 text-left text-sm transition-colors ${field.value === option.value ? "border-[hsl(var(--amber)/.65)] bg-[hsl(var(--amber)/.08)] text-foreground" : "border-border bg-background/40 text-muted-foreground hover:border-[hsl(var(--amber)/.4)] hover:text-foreground"}`}>
                        {option.label}
                      </button>
                    ))}
                  </div>
                </FormControl>
                <FormMessage />
              </FormItem>
            )} />
            {requestError && <p role="alert" data-testid="text-signup-error" className="rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">{requestError}</p>}
            <Button type="submit" className="h-11 w-full" disabled={signup.isPending} data-testid="button-signup-continue">
              {signup.isPending ? "Criando sua conta…" : "Avançar"}
            </Button>
          </form>
        </Form>
        <p className="mt-4 text-center text-xs text-muted-foreground">Sem senha, código ou cobrança automática. Seus dados ficam vinculados somente à sua conta.</p>
        <div className="mt-5 flex flex-col items-center gap-3 text-sm">
          <Link href="/sign-in" className="text-amber underline-offset-4 hover:underline" data-testid="link-signup-signin">Já tenho conta · Entrar</Link>
          <Link href="/convite" className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline" data-testid="link-signup-invitation">Recebi um convite</Link>
        </div>
      </section>
    </main>
  );
}
