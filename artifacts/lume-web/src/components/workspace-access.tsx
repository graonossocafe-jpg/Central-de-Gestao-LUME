import { useState, type FormEvent } from "react";
import { Copy, ShieldCheck, UserRoundX } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getListInvitationCodesQueryKey,
  getListWorkspaceAdminsQueryKey,
  useCreateAdminAccessCode,
  useListInvitationCodes,
  useListWorkspaceAdmins,
  useRevokeInvitationCode,
  useRevokeWorkspaceAdmin,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useMutationFeedback } from "@/lib/lume";

const knownGeanEmail = "graonosso.cafe@gmail.com";

function statusLabel(status: string) {
  return status === "pending" ? "Pendente" : status === "redeemed" ? "Resgatado" : status === "expired" ? "Expirado" : "Revogado";
}

function dateLabel(value: string) {
  return new Date(value).toLocaleString("pt-BR", { dateStyle: "medium", timeStyle: "short" });
}

export function WorkspaceAccess({ isOwner }: { isOwner: boolean }) {
  const feedback = useMutationFeedback();
  const queryClient = useQueryClient();
  const [email, setEmail] = useState(knownGeanEmail);
  const [issuedCode, setIssuedCode] = useState("");
  const codesQuery = useListInvitationCodes();
  const adminsQuery = useListWorkspaceAdmins();
  const createCode = useCreateAdminAccessCode();
  const revokeCode = useRevokeInvitationCode();
  const revokeAdmin = useRevokeWorkspaceAdmin();
  const busy = createCode.isPending || revokeCode.isPending || revokeAdmin.isPending;
  const adminCodes = (codesQuery.data?.codes ?? []).filter((code) => code.kind === "admin");

  const invalidate = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: getListInvitationCodesQueryKey() }),
      queryClient.invalidateQueries({ queryKey: getListWorkspaceAdminsQueryKey() }),
    ]);
  };

  const create = async (event: FormEvent) => {
    event.preventDefault();
    try {
      const result = await createCode.mutateAsync({ data: { email: email.trim() } });
      setIssuedCode(result.code);
      await invalidate();
      feedback.done("Código ADM criado. Ele pode ser resgatado uma vez e vence em sete dias.");
    } catch (error) {
      feedback.fail(error);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(issuedCode);
      feedback.done("Código copiado.");
    } catch {
      feedback.fail(new Error("Não foi possível copiar. Selecione e copie o código."));
    }
  };

  const revokePending = async (id: string) => {
    try {
      await revokeCode.mutateAsync({ id });
      setIssuedCode("");
      await invalidate();
      feedback.done("Código revogado.");
    } catch (error) {
      feedback.fail(error);
    }
  };

  const revokeAdministrator = async (userId: string) => {
    try {
      await revokeAdmin.mutateAsync({ userId });
      await invalidate();
      feedback.done("Acesso ADM global revogado.");
    } catch (error) {
      feedback.fail(error);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex gap-3 text-sm text-foreground/80">
        <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-amber" />
        <p>Seu acesso de proprietário não pode ser removido. O código ADM é de uso único, vence em sete dias e só funciona para a conta que confirmar o e-mail informado.</p>
      </div>

      {isOwner && (
        <form onSubmit={create} className="space-y-3 rounded-xl border border-border p-4">
          <h3 className="text-sm font-medium">Criar acesso ADM para Gean</h3>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              type="email"
              required
              maxLength={254}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              aria-label="E-mail verificado do Gean"
              data-testid="input-gean-admin-email"
            />
            <Button type="submit" disabled={!email.trim() || busy} data-testid="button-create-gean-admin-code">
              {createCode.isPending ? "Criando…" : "Gerar código ADM"}
            </Button>
          </div>
          {issuedCode && (
            <div className="rounded-lg border border-amber/40 bg-amber/5 p-3" data-testid="issued-admin-code">
              <p className="text-xs text-muted-foreground">Copie agora. O código não será mostrado novamente.</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <code className="select-all rounded bg-background px-2 py-1.5 text-sm tracking-widest">{issuedCode}</code>
                <Button type="button" size="sm" variant="outline" onClick={copy}><Copy className="h-3.5 w-3.5" />Copiar</Button>
              </div>
            </div>
          )}
        </form>
      )}

      <section>
        <h3 className="mb-2 text-sm font-medium">Administradores globais</h3>
        {adminsQuery.isLoading ? <p className="text-sm text-muted-foreground">Carregando acessos…</p> :
          adminsQuery.isError ? <p className="text-sm text-destructive">Não foi possível carregar os administradores.</p> :
          !adminsQuery.data?.admins.length ? <p className="text-sm text-muted-foreground">Nenhum administrador global cadastrado.</p> : (
            <ul className="divide-y divide-border rounded-lg border border-border">
              {adminsQuery.data.admins.map((admin) => (
                <li key={admin.userId} className="flex items-center justify-between gap-3 px-3 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{admin.name}{admin.role === "owner" ? " · proprietário" : " · ADM global"}</p>
                    <p className="truncate text-xs text-muted-foreground">{admin.email ?? "E-mail ainda não sincronizado"} · desde {dateLabel(admin.grantedAt)}</p>
                  </div>
                  {isOwner && admin.role !== "owner" && (
                    <Button type="button" size="icon" variant="ghost" aria-label={`Revogar acesso de ${admin.name}`} disabled={busy} onClick={() => void revokeAdministrator(admin.userId)}>
                      <UserRoundX className="h-4 w-4" />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
      </section>

      <section>
        <h3 className="mb-2 text-sm font-medium">Códigos ADM</h3>
        {codesQuery.isLoading ? <p className="text-sm text-muted-foreground">Carregando códigos…</p> :
          codesQuery.isError ? <p className="text-sm text-destructive">Não foi possível carregar os códigos.</p> :
          !adminCodes.length ? <p className="text-sm text-muted-foreground">Nenhum código ADM criado.</p> : (
            <ul className="divide-y divide-border rounded-lg border border-border">
              {adminCodes.map((code) => (
                <li key={code.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate text-sm">{code.targetEmail}</p>
                    <p className="text-xs text-muted-foreground">{statusLabel(code.status)} · vence {dateLabel(code.expiresAt)}</p>
                  </div>
                  {isOwner && code.status === "pending" && (
                    <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void revokePending(code.id)}>Revogar</Button>
                  )}
                </li>
              ))}
            </ul>
          )}
      </section>
    </div>
  );
}
