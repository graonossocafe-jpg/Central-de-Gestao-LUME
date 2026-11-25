import { useState, type FormEvent } from "react";
import {
  useAddBoardMember, useAddRoomMember, useCreateBoardLabel, useDeleteBoardLabel,
  useRemoveBoardMember, useRemoveRoomMember, useInviteToBoard, useInviteToRoom,
  useListBoardLabels, useListBoardMembers, useListRoomMembers, useResendBoardInvitation,
  useRevokeBoardInvitation, useUpdateBoardLabel,
} from "@workspace/api-client-react";
import { MailPlus, Plus, Send, Tag, Trash2, Users } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useMutationFeedback } from "@/lib/lume";
import {
  getListBoardLabelsQueryKey, getListBoardMembersQueryKey, getListBoardRoomsQueryKey,
  getListRoomMembersQueryKey, getListTasksQueryKey,
} from "@workspace/api-client-react";

const LABEL_COLORS = [
  "#E8641E", "#F4A261", "#F2C14E", "#E76F51", "#D1495B",
  "#9B5DE5", "#5A67D8", "#2A9D8F", "#4D908E", "#6B7280",
] as const;

type Resource = { kind: "room" | "board"; id: string; name: string };

export function BoardCollaborationDialog({ resource, open, onOpenChange }: {
  resource: Resource | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const feedback = useMutationFeedback();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<"people" | "labels">("people");
  const [memberToAdd, setMemberToAdd] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [labelName, setLabelName] = useState("");
  const [labelColor, setLabelColor] = useState<string>(LABEL_COLORS[0]);
  const roomId = resource?.kind === "room" ? resource.id : "";
  const boardId = resource?.kind === "board" ? resource.id : "";

  const roomMembers = useListRoomMembers(roomId, { query: { enabled: open && !!roomId } });
  const boardMembers = useListBoardMembers(boardId, { query: { enabled: open && !!boardId } });
  const labelsQuery = useListBoardLabels(boardId, { query: { enabled: open && !!boardId } });
  const addRoomMember = useAddRoomMember();
  const addBoardMember = useAddBoardMember();
  const removeRoomMember = useRemoveRoomMember();
  const removeBoardMember = useRemoveBoardMember();
  const inviteRoom = useInviteToRoom();
  const inviteBoard = useInviteToBoard();
  const resendInvite = useResendBoardInvitation();
  const revokeInvite = useRevokeBoardInvitation();
  const createLabel = useCreateBoardLabel();
  const updateLabel = useUpdateBoardLabel();
  const deleteLabel = useDeleteBoardLabel();
  const membership = resource?.kind === "room" ? roomMembers.data : boardMembers.data;
  const labels = labelsQuery.data ?? [];
  const busy = addRoomMember.isPending || addBoardMember.isPending || removeRoomMember.isPending ||
    removeBoardMember.isPending || inviteRoom.isPending || inviteBoard.isPending || resendInvite.isPending ||
    revokeInvite.isPending || createLabel.isPending || updateLabel.isPending || deleteLabel.isPending;

  const run = async (work: () => Promise<unknown>, success: string) => {
    try {
      await work();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: getListBoardRoomsQueryKey() }),
        queryClient.invalidateQueries({ queryKey: getListTasksQueryKey() }),
        ...(roomId ? [queryClient.invalidateQueries({ queryKey: getListRoomMembersQueryKey(roomId) })] : []),
        ...(boardId ? [
          queryClient.invalidateQueries({ queryKey: getListBoardMembersQueryKey(boardId) }),
          queryClient.invalidateQueries({ queryKey: getListBoardLabelsQueryKey(boardId) }),
        ] : []),
        ...(resource?.kind === "room" ? [queryClient.invalidateQueries({
          predicate: (query) => {
            const key = query.queryKey[0];
            return typeof key === "string" && key.startsWith("/api/lume/boards/") && key.endsWith("/members");
          },
        })] : []),
      ]);
      feedback.done(success);
    } catch (error) {
      feedback.fail(error);
    }
  };

  const addMember = () => {
    if (!resource || !memberToAdd) return;
    void run(() => resource.kind === "room"
      ? addRoomMember.mutateAsync({ id: resource.id, data: { userId: memberToAdd } })
      : addBoardMember.mutateAsync({ id: resource.id, data: { userId: memberToAdd } }), "Acesso adicionado.");
    setMemberToAdd("");
  };

  const removeMember = (userId: string) => {
    if (!resource) return;
    void run(() => resource.kind === "room"
      ? removeRoomMember.mutateAsync({ id: resource.id, userId })
      : removeBoardMember.mutateAsync({ id: resource.id, userId }), "Acesso removido.");
  };

  const sendInvite = (event: FormEvent) => {
    event.preventDefault();
    if (!resource || !inviteEmail.trim()) return;
    void run(() => resource.kind === "room"
      ? inviteRoom.mutateAsync({ id: resource.id, data: { email: inviteEmail.trim() } })
      : inviteBoard.mutateAsync({ id: resource.id, data: { email: inviteEmail.trim() } }), "Convite enviado por e-mail.");
    setInviteEmail("");
  };

  const addLabel = (event: FormEvent) => {
    event.preventDefault();
    if (!boardId || !labelName.trim()) return;
    void run(() => createLabel.mutateAsync({ id: boardId, data: { name: labelName.trim(), color: labelColor as typeof LABEL_COLORS[number] } }), "Etiqueta criada.");
    setLabelName("");
  };

  const inviteAction = (id: string, action: "resend" | "revoke") => {
    void run(() => action === "resend"
      ? resendInvite.mutateAsync({ id })
      : revokeInvite.mutateAsync({ id }), action === "resend" ? "Novo convite enviado." : "Convite revogado.");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[88dvh] overflow-y-auto border-border bg-popover sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="font-display text-2xl font-normal">Colaboração · {resource?.name}</DialogTitle>
          <DialogDescription>
            {resource?.kind === "room"
              ? "Gerencie as pessoas que terão acesso a esta sala e aos quadros dela."
              : "Gerencie o acesso, as etiquetas e as pessoas responsáveis por tarefas deste quadro."}
          </DialogDescription>
        </DialogHeader>

        <div className="flex gap-2 border-b border-border pb-2">
          <Button type="button" size="sm" variant={tab === "people" ? "default" : "ghost"} onClick={() => setTab("people")}><Users className="h-4 w-4" />Pessoas</Button>
          {resource?.kind === "board" && <Button type="button" size="sm" variant={tab === "labels" ? "default" : "ghost"} onClick={() => setTab("labels")}><Tag className="h-4 w-4" />Etiquetas</Button>}
        </div>

        {tab === "people" && (
          <div className="space-y-5">
            {membership?.canManage ? (
              <>
                <div>
                  <h3 className="mb-2 text-sm font-medium">Adicionar alguém que já tem conta</h3>
                  <div className="flex gap-2">
                    <select aria-label="Escolher membro" value={memberToAdd} onChange={(event) => setMemberToAdd(event.target.value)} className="h-10 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm">
                      <option value="">Escolha uma pessoa</option>
                      {membership.availableMembers.map((member) => <option key={member.userId} value={member.userId}>{member.name}</option>)}
                    </select>
                    <Button type="button" variant="outline" disabled={!memberToAdd || busy} onClick={addMember}><Plus className="h-4 w-4" />Adicionar</Button>
                  </div>
                </div>
                <form onSubmit={sendInvite} className="space-y-2">
                  <h3 className="text-sm font-medium">Convidar por e-mail</h3>
                  <div className="flex gap-2">
                    <Input type="email" required maxLength={254} value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} placeholder="nome@exemplo.com" aria-label="E-mail do convite" />
                    <Button type="submit" disabled={!inviteEmail.trim() || busy}><MailPlus className="h-4 w-4" />Convidar</Button>
                  </div>
                  <p className="text-xs text-muted-foreground">O acesso só é liberado depois que a pessoa entra com esse e-mail e aceita o convite.</p>
                </form>
              </>
            ) : <p className="text-sm text-muted-foreground">Somente quem gerencia este espaço pode alterar participantes ou enviar convites.</p>}

            <div>
              <h3 className="mb-2 text-sm font-medium">Pessoas com acesso</h3>
              {!membership ? <p className="text-sm text-muted-foreground">Carregando participantes…</p> : membership.members.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">Ainda não há participantes adicionados.</p>
              ) : (
                <ul className="divide-y divide-border rounded-lg border border-border">
                  {membership.members.map((member) => {
                    const inherited = resource?.kind === "board" && member.source === "room";
                    return (
                      <li key={`${member.source}:${member.userId}`} className="flex items-center justify-between gap-3 px-3 py-2.5">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium">{member.name}{member.isOwner ? " · responsável" : ""}</p>
                          <p className="text-xs text-muted-foreground">
                            {inherited ? "Acesso herdado da sala" : "Acesso direto"}
                            {member.memberType === "guest" ? " · convidado" : ""}
                          </p>
                        </div>
                        {membership.canManage && !member.isOwner && !inherited && (
                          <Button type="button" size="icon" variant="ghost" aria-label={`Remover ${member.name}`} disabled={busy} onClick={() => removeMember(member.userId)}><Trash2 className="h-4 w-4" /></Button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {!!membership?.invitations.length && (
              <div>
                <h3 className="mb-2 text-sm font-medium">Convites</h3>
                <ul className="divide-y divide-border rounded-lg border border-border">
                  {membership.invitations.map((invite) => (
                    <li key={invite.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                      <div className="min-w-0">
                        <p className="truncate text-sm">{invite.email}</p>
                        <p className="text-xs text-muted-foreground">{invite.status === "pending" ? "Pendente" : invite.status === "accepted" ? "Aceito" : invite.status === "expired" ? "Expirado" : "Revogado"}</p>
                      </div>
                      {membership.canManage && invite.status !== "accepted" && invite.status !== "revoked" && (
                        <div className="flex gap-1">
                          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => inviteAction(invite.id, "resend")}><Send className="h-3.5 w-3.5" />Reenviar</Button>
                          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => inviteAction(invite.id, "revoke")}>Revogar</Button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {tab === "labels" && resource?.kind === "board" && (
          <div className="space-y-5">
            <p className="text-sm text-muted-foreground">Crie etiquetas para identificar tarefas. A paleta tem dez cores predefinidas.</p>
            {membership?.canManage && <form onSubmit={addLabel} className="space-y-3 rounded-xl border border-border p-3">
              <div className="flex gap-2"><Input maxLength={40} value={labelName} onChange={(event) => setLabelName(event.target.value)} placeholder="Nome da etiqueta" aria-label="Nome da etiqueta" /><Button type="submit" disabled={!labelName.trim() || busy}><Plus className="h-4 w-4" />Criar</Button></div>
              <ColorPicker value={labelColor} onChange={setLabelColor} />
            </form>}
            {labelsQuery.isLoading ? <p className="text-sm text-muted-foreground">Carregando etiquetas…</p> : labels.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">Nenhuma etiqueta neste quadro.</p>
            ) : (
              <ul className="space-y-2">
                {labels.map((label) => <LabelEditor key={label.id} label={label} canManage={!!membership?.canManage} busy={busy}
                  onSave={(name, color) => void run(() => updateLabel.mutateAsync({ id: label.id, data: { version: label.version, name, color: color as typeof LABEL_COLORS[number] } }), "Etiqueta atualizada.")}
                  onDelete={() => void run(() => deleteLabel.mutateAsync({ id: label.id }), "Etiqueta removida.")} />)}
              </ul>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ColorPicker({ value, onChange }: { value: string; onChange: (color: string) => void }) {
  return <div role="radiogroup" aria-label="Cor da etiqueta" className="flex flex-wrap gap-2">
    {LABEL_COLORS.map((color) => <button key={color} type="button" role="radio" aria-checked={value === color} aria-label={`Cor ${color}`} onClick={() => onChange(color)}
      className={`h-7 w-7 rounded-full border-2 ${value === color ? "border-foreground ring-2 ring-ring ring-offset-2 ring-offset-background" : "border-transparent"}`} style={{ backgroundColor: color }} />)}
  </div>;
}

function LabelEditor({ label, canManage, busy, onSave, onDelete }: {
  label: { id: string; name: string; color: string; version: number };
  canManage: boolean;
  busy: boolean;
  onSave: (name: string, color: string) => void;
  onDelete: () => void;
}) {
  const [name, setName] = useState(label.name);
  const [color, setColor] = useState(label.color);
  return <li className="rounded-lg border border-border p-3">
    <div className="flex flex-wrap items-center gap-2">
      <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: color }} aria-hidden="true" />
      {canManage ? <Input className="min-w-[140px] flex-1" maxLength={40} value={name} onChange={(event) => setName(event.target.value)} aria-label={`Nome de ${label.name}`} /> : <span className="flex-1 text-sm">{label.name}</span>}
      {canManage && <div className="flex gap-1">
        <Button type="button" size="sm" variant="outline" disabled={busy || !name.trim() || (name === label.name && color === label.color)} onClick={() => onSave(name.trim(), color)}>Salvar</Button>
        <Button type="button" size="icon" variant="ghost" aria-label={`Excluir ${label.name}`} disabled={busy} onClick={onDelete}><Trash2 className="h-4 w-4" /></Button>
      </div>}
    </div>
    {canManage && <div className="mt-3"><ColorPicker value={color} onChange={setColor} /></div>}
  </li>;
}
