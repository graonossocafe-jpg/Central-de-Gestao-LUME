import { useEffect, useRef, useState } from "react";
import { useAuth } from "@clerk/react";
import { useLocation } from "wouter";
import { ArrowRight, Check, LoaderCircle, ShieldCheck, X } from "lucide-react";
import {
  useClaimMcpOAuthConsent,
  useSubmitMcpOAuthConsent,
  type McpOAuthConsent,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Pill } from "@/components/lume-ui";

const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");
const READ_SCOPE = "mcp:read";
const WRITE_SCOPE = "mcp:tasks:write";

function readRequestId() {
  const requestId = new URLSearchParams(window.location.search).get("request") ?? "";
  return /^mcp_req_[A-Za-z0-9_-]{43}$/.test(requestId) ? requestId : "";
}

function safeReturnUrl(value: string) {
  try {
    const target = new URL(value);
    return target.origin === "https://chatgpt.com"
      && target.pathname === "/connector_platform_oauth_redirect"
      ? target.toString()
      : null;
  } catch {
    return null;
  }
}

function friendlyError(error: unknown) {
  const status = (error as { status?: number })?.status;
  if (status === 403) return "Esta conexão exige uma sessão administrativa autorizada. Entre com a conta ADM correta.";
  if (status === 410) return "Esta solicitação expirou ou já foi usada. Volte ao ChatGPT e inicie uma nova conexão.";
  if (status === 409) return "Esta solicitação já foi aberta em outra sessão. Reinicie a conexão no ChatGPT.";
  return "Não foi possível carregar ou salvar o consentimento. Tente iniciar a conexão novamente.";
}

export default function McpOAuthConsentPage() {
  const { isLoaded, isSignedIn } = useAuth();
  const [, setLocation] = useLocation();
  const requestId = readRequestId();
  const claimStarted = useRef(false);
  const [allowTaskWrites, setAllowTaskWrites] = useState(false);
  const [pageError, setPageError] = useState("");
  const claim = useClaimMcpOAuthConsent();
  const submit = useSubmitMcpOAuthConsent();

  useEffect(() => {
    if (!isLoaded) return;
    if (!requestId) {
      setPageError("O link de autorização não está válido. Inicie novamente pelo ChatGPT.");
      return;
    }
    if (!isSignedIn) {
      const returnTo = `${basePath}/mcp/consent?request=${encodeURIComponent(requestId)}`;
      setLocation(`${basePath}/sign-in?redirect_url=${encodeURIComponent(returnTo)}`, { replace: true });
      return;
    }
    if (!claimStarted.current) {
      claimStarted.current = true;
      claim.mutate({ data: { requestId } });
    }
  }, [claim, isLoaded, isSignedIn, requestId, setLocation]);

  const consent = claim.data as McpOAuthConsent | undefined;
  const requestedWrite = consent?.requestedScopes.includes(WRITE_SCOPE) ?? false;
  const submitDecision = async (decision: "approve" | "deny") => {
    if (!requestId) return;
    setPageError("");
    try {
      const result = await submit.mutateAsync({
        data: { requestId, decision, allowTaskWrites: decision === "approve" && allowTaskWrites },
      });
      const destination = safeReturnUrl(result.redirectUrl);
      if (!destination) throw new Error("Retorno OAuth recusado.");
      window.location.replace(destination);
    } catch (error) {
      setPageError(friendlyError(error));
    }
  };

  const error = pageError || (claim.isError ? friendlyError(claim.error) : "");

  return (
    <main className="grid min-h-[100dvh] place-items-center bg-background px-4 py-8 text-foreground">
      <section className="w-full max-w-xl rounded-3xl border border-border bg-card p-5 shadow-2xl shadow-black/25 sm:p-8" aria-labelledby="mcp-consent-title">
        <header className="text-center">
          <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl border border-amber/30 bg-amber/10 text-amber">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <p className="eyebrow mt-4">Central LUME · conexão segura</p>
          <h1 id="mcp-consent-title" className="font-display mt-2 text-3xl">Autorizar conexão</h1>
          <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-muted-foreground">
            Confira a conta e as permissões antes de conectar o ChatGPT à Central.
          </p>
        </header>

        {!isLoaded || claim.isPending ? (
          <div role="status" className="mt-8 flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
            <LoaderCircle className="h-4 w-4 animate-spin" />Verificando a solicitação…
          </div>
        ) : error ? (
          <div role="alert" className="mt-6 rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm leading-relaxed text-destructive-foreground">
            {error}
          </div>
        ) : consent ? (
          <>
            <div className="mt-7 grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-border bg-background/55 p-4">
                <p className="text-xs text-muted-foreground">Aplicativo solicitado</p>
                <p className="mt-1 font-medium">{consent.clientName}</p>
                <p className="mt-1 break-all text-xs text-muted-foreground">{consent.redirectUri}</p>
              </div>
              <div className="rounded-xl border border-border bg-background/55 p-4">
                <p className="text-xs text-muted-foreground">Conta LUME</p>
                <p className="mt-1 font-medium">{consent.accountName}</p>
                <p className="mt-1 break-all text-xs text-muted-foreground">{consent.accountEmail}</p>
              </div>
            </div>

            <div className="mt-5 rounded-xl border border-border p-4">
              <div className="flex items-center justify-between gap-3">
                <h2 className="font-medium">Permissões solicitadas</h2>
                <Pill tone="muted">expira em 10 minutos</Pill>
              </div>
              <div className="mt-4 space-y-3">
                {consent.requestedScopes.includes(READ_SCOPE) && (
                  <div className="flex items-start gap-3 rounded-lg bg-background/55 p-3">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-amber" />
                    <div>
                      <p className="text-sm font-medium">Consultar dados autorizados</p>
                      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                        Quadros, tarefas, Iluminados e informações mínimas de encontros visíveis à conta administradora.
                      </p>
                    </div>
                  </div>
                )}
                {requestedWrite && (
                  <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border bg-background/55 p-3">
                    <Checkbox
                      checked={allowTaskWrites}
                      onCheckedChange={(checked) => setAllowTaskWrites(checked === true)}
                      aria-label="Autorizar edição de tarefas"
                      data-testid="checkbox-oauth-task-writes"
                      className="mt-0.5"
                    />
                    <span>
                      <span className="block text-sm font-medium">Autorizar edição de tarefas</span>
                      <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                        Permite criar, editar, mover e concluir tarefas dentro das permissões da Central. Desmarcado por padrão.
                      </span>
                    </span>
                  </label>
                )}
              </div>
            </div>

            <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
              A conexão fica vinculada a esta conta administradora. Você pode revogá-la em Configurações a qualquer momento.
            </p>
            <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
              <Button type="button" variant="outline" disabled={submit.isPending} data-testid="button-oauth-deny" onClick={() => void submitDecision("deny")}>
                <X className="mr-2 h-4 w-4" />Recusar
              </Button>
              <Button type="button" disabled={submit.isPending} data-testid="button-oauth-approve" onClick={() => void submitDecision("approve")}>
                {submit.isPending ? <LoaderCircle className="mr-2 h-4 w-4 animate-spin" /> : <ArrowRight className="mr-2 h-4 w-4" />}
                {submit.isPending ? "Salvando autorização…" : allowTaskWrites ? "Autorizar leitura e edição" : "Autorizar leitura"}
              </Button>
            </div>
          </>
        ) : null}
      </section>
    </main>
  );
}
