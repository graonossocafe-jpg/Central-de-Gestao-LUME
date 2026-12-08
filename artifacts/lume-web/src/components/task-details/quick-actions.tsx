import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  getGetDashboardQueryKey,
  getGetTaskDetailsQueryKey,
  getListBoardMembersQueryKey,
  getListBoardLabelsQueryKey,
  getListTasksQueryKey,
  useCreateBoardLabel,
  useGetMe,
  useListBoardLabels,
  useListBoardMembers,
  useUpdateTask,
  type Task,
  type TaskUpdate,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Check, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TaskDateTimeField } from "@/components/task-date-time-field";
import { LABEL_COLORS } from "@/lib/board-label-colors";
import { useMutationFeedback } from "@/lib/lume";

export type TaskQuickAction = "labels" | "dates" | "members";

export function TaskQuickActions({ action, task, boardId }: {
  action: TaskQuickAction;
  task: Task;
  boardId: string;
}) {
  const queryClient = useQueryClient();
  const feedback = useMutationFeedback();
  const { data: me } = useGetMe();
  const update = useUpdateTask();
  const createLabel = useCreateBoardLabel();
  const labelsQuery = useListBoardLabels(boardId, { query: { enabled: action === "labels" && !!boardId, queryKey: getListBoardLabelsQueryKey(boardId) } });
  const membersQuery = useListBoardMembers(boardId, { query: { enabled: action === "members" && !!boardId, queryKey: getListBoardMembersQueryKey(boardId) } });

  const [labelIds, setLabelIds] = useState<string[]>([]);
  const [assigneeIds, setAssigneeIds] = useState<string[]>([]);
  const [newLabel, setNewLabel] = useState("");
  const [newLabelColor, setNewLabelColor] = useState<string>(LABEL_COLORS[0]);
  const [dates, setDates] = useState({ dueDate: "", dueTime: "", plannedDate: "", plannedTime: "" });
  const [saveState, setSaveState] = useState<"saved" | "saving" | "error">("saved");

  const labelIdsRef = useRef<string[]>([]);
  const assigneeIdsRef = useRef<string[]>([]);
  const confirmedAssigneeIdsRef = useRef(task.assigneeIds ?? []);
  const datesRef = useRef(dates);
  const versionRef = useRef(task.version);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const pendingSavesRef = useRef(0);

  useEffect(() => {
    versionRef.current = task.version;
    saveQueueRef.current = Promise.resolve();
    pendingSavesRef.current = 0;
    setSaveState("saved");
  }, [task.id]);

  useEffect(() => {
    if (pendingSavesRef.current > 0) return;
    versionRef.current = task.version;
    if (action === "members") {
      const confirmed = task.assigneeIds ?? [];
      confirmedAssigneeIdsRef.current = confirmed;
      assigneeIdsRef.current = confirmed;
      setAssigneeIds(confirmed);
    }
  }, [action, task.assigneeIds, task.id, task.version]);

  useEffect(() => {
    if (action === "labels") {
      const next = task.labels.map((label) => label.id);
      labelIdsRef.current = next;
      setLabelIds(next);
    }
    if (action === "members") {
      const next = task.assigneeIds ?? [];
      assigneeIdsRef.current = next;
      confirmedAssigneeIdsRef.current = next;
      setAssigneeIds(next);
    }
    if (action === "dates") {
      const next = {
        dueDate: task.dueDate ?? "",
        dueTime: task.dueTime ?? "",
        plannedDate: task.plannedDate ?? "",
        plannedTime: task.plannedTime ?? "",
      };
      datesRef.current = next;
      setDates(next);
    }
  }, [action, task.id]);

  const refreshTaskViews = async (updated?: Task) => {
    if (updated) {
      queryClient.setQueriesData<Task[]>({ queryKey: getListTasksQueryKey() }, (current) =>
        current?.map((item) => item.id === updated.id ? updated : item),
      );
    } else {
      await queryClient.invalidateQueries({ queryKey: getListTasksQueryKey() });
    }
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: getGetTaskDetailsQueryKey(task.id) }),
      ...(updated && action === "dates" ? [queryClient.invalidateQueries({ queryKey: getGetDashboardQueryKey() })] : []),
    ]);
  };

  const persist = (patch: Omit<TaskUpdate, "version">) => {
    pendingSavesRef.current += 1;
    setSaveState("saving");
    const operation = saveQueueRef.current.then(async () => {
      const updated = await update.mutateAsync({
        id: task.id,
        data: { version: versionRef.current, ...patch },
      });
      versionRef.current = updated.version;
      if (patch.assigneeIds !== undefined) {
        const confirmed = updated.assigneeIds ?? patch.assigneeIds;
        confirmedAssigneeIdsRef.current = confirmed;
      }
      return updated;
    });
    saveQueueRef.current = operation.then(() => undefined, () => undefined);

    return operation.then(async (updated) => {
      await refreshTaskViews(updated);
      pendingSavesRef.current -= 1;
      if (pendingSavesRef.current === 0) setSaveState("saved");
      return updated;
    }, async (error: unknown) => {
      pendingSavesRef.current -= 1;
      setSaveState("error");
      if (patch.assigneeIds !== undefined) {
        const confirmed = [...confirmedAssigneeIdsRef.current];
        assigneeIdsRef.current = confirmed;
        setAssigneeIds(confirmed);
      }
      await refreshTaskViews();
      feedback.fail(error);
      throw error;
    });
  };

  const toggleLabel = (id: string) => {
    const next = labelIdsRef.current.includes(id)
      ? labelIdsRef.current.filter((item) => item !== id)
      : [...labelIdsRef.current, id];
    labelIdsRef.current = next;
    setLabelIds(next);
    void persist({ labelIds: next }).catch(() => undefined);
  };

  const roomMembers = membersQuery.data?.members.filter((member) =>
    member.source === "room" || member.isOwner,
  ) ?? [];
  const roomMemberIds = new Set(roomMembers.map((member) => member.userId));
  const previousAssigneesOutsideRoom = task.assignees.filter((member) =>
    assigneeIds.includes(member.id) && !roomMemberIds.has(member.id),
  );

  const toggleMember = (id: string) => {
    const next = assigneeIdsRef.current.includes(id)
      ? assigneeIdsRef.current.filter((item) => item !== id)
      : [...assigneeIdsRef.current, id];
    assigneeIdsRef.current = next;
    setAssigneeIds(next);
    const sharingWithAnotherMember = next.some((userId) => userId !== me?.id);
    void persist({
      assigneeIds: next,
      ...(sharingWithAnotherMember && task.visibility !== "team" ? { visibility: "team" } : {}),
    }).catch(() => undefined);
  };

  const createAndAssignLabel = async (event: FormEvent) => {
    event.preventDefault();
    const name = newLabel.trim();
    if (!name || !boardId) return;
    let created: Awaited<ReturnType<typeof createLabel.mutateAsync>>;
    try {
      created = await createLabel.mutateAsync({
        id: boardId,
        data: { name, color: newLabelColor as typeof LABEL_COLORS[number] },
      });
      await queryClient.invalidateQueries({ queryKey: getListBoardLabelsQueryKey(boardId) });
    } catch (error) {
      feedback.fail(error);
      return;
    }
    setNewLabel("");
    const next = labelIdsRef.current.includes(created.id)
      ? labelIdsRef.current
      : [...labelIdsRef.current, created.id];
    labelIdsRef.current = next;
    setLabelIds(next);
    await persist({ labelIds: next }).catch(() => undefined);
  };

  const changeDueDate = (value: string) => {
    const next = { ...datesRef.current, dueDate: value, dueTime: value ? datesRef.current.dueTime : "" };
    datesRef.current = next;
    setDates(next);
    void persist({ dueDate: value || null, dueTime: next.dueTime || null }).catch(() => undefined);
  };
  const changeDueTime = (value: string) => {
    if (value === datesRef.current.dueTime) return;
    const next = { ...datesRef.current, dueTime: value };
    datesRef.current = next;
    setDates(next);
    void persist({ dueTime: value || null }).catch(() => undefined);
  };
  const changePlannedDate = (value: string) => {
    const next = { ...datesRef.current, plannedDate: value, plannedTime: value ? datesRef.current.plannedTime : "" };
    datesRef.current = next;
    setDates(next);
    void persist({ plannedDate: value || null, plannedTime: next.plannedTime || null }).catch(() => undefined);
  };
  const changePlannedTime = (value: string) => {
    if (value === datesRef.current.plannedTime) return;
    const next = { ...datesRef.current, plannedTime: value };
    datesRef.current = next;
    setDates(next);
    void persist({ plannedTime: value || null }).catch(() => undefined);
  };

  const saveStatus = (
    <p role="status" aria-live="polite" className="border-t border-border pt-2 text-xs text-muted-foreground">
      {saveState === "saving" ? "Salvando automaticamente…" : saveState === "error" ? "Não foi possível salvar. Tente novamente." : "Alterações salvas"}
    </p>
  );

  if (action === "labels") {
    const labels = labelsQuery.data ?? [];
    return (
      <section className="space-y-3" aria-label="Adicionar etiquetas ao cartão">
        <div>
          <h3 className="text-sm font-semibold">Etiquetas do quadro</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">Marque para adicionar ou desmarque para remover.</p>
        </div>
        {!boardId ? <p className="text-sm text-muted-foreground">Este cartão ainda não pertence a um quadro.</p> : labelsQuery.isLoading ? <p className="text-sm text-muted-foreground">Carregando etiquetas…</p> : labelsQuery.isError ? (
          <p role="alert" className="text-sm text-destructive">Não foi possível carregar as etiquetas. Feche e abra o painel para tentar novamente.</p>
        ) : labels.length ? (
          <div className="max-h-52 space-y-1 overflow-y-auto">
            {labels.map((label) => (
              <label key={label.id} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm hover:bg-secondary/70">
                <input type="checkbox" checked={labelIds.includes(label.id)} onChange={() => toggleLabel(label.id)} />
                <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: label.color }} />
                <span className="min-w-0 flex-1 truncate">{label.name}</span>
                {labelIds.includes(label.id) && <Check className="h-4 w-4 text-primary" aria-hidden="true" />}
              </label>
            ))}
          </div>
        ) : <p className="text-sm text-muted-foreground">Ainda não há etiquetas neste quadro. Crie a primeira abaixo.</p>}

        {boardId && <form className="space-y-2 border-t border-border pt-3" onSubmit={(event) => void createAndAssignLabel(event)}>
          <label htmlFor={`new-task-label-${task.id}`} className="text-xs font-medium">Criar etiqueta</label>
          <div className="flex gap-2">
            <Input
              id={`new-task-label-${task.id}`}
              value={newLabel}
              onChange={(event) => setNewLabel(event.target.value)}
              maxLength={40}
              placeholder="Ex.: Acompanhar esta semana"
              aria-label="Nome da nova etiqueta"
              className="h-9"
            />
            <Button type="submit" size="icon" className="h-9 w-9 shrink-0" aria-label="Criar e adicionar etiqueta" disabled={!newLabel.trim() || createLabel.isPending}>
              <Plus className="h-4 w-4" />
            </Button>
          </div>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Cor da nova etiqueta">
            {LABEL_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                role="radio"
                aria-label={`Cor ${color}`}
                aria-checked={newLabelColor === color}
                onClick={() => setNewLabelColor(color)}
                className={`h-6 w-6 rounded-full border-2 transition-transform ${newLabelColor === color ? "scale-110 border-foreground ring-2 ring-ring ring-offset-2 ring-offset-popover" : "border-transparent hover:scale-110"}`}
                style={{ backgroundColor: color }}
              />
            ))}
          </div>
          <p className="text-[11px] text-muted-foreground">A nova etiqueta já será marcada neste cartão.</p>
        </form>}
        {saveStatus}
      </section>
    );
  }

  if (action === "members") {
    return (
      <section className="space-y-3" aria-label="Responsáveis do cartão">
        <div>
          <h3 className="text-sm font-semibold">Membros da sala</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">Marque quem ficará responsável por esta tarefa.</p>
        </div>
        {!boardId ? <p className="text-sm text-muted-foreground">Este cartão ainda não pertence a um quadro.</p> : membersQuery.isLoading ? (
          <p className="text-sm text-muted-foreground">Carregando membros…</p>
        ) : membersQuery.isError ? (
          <p role="alert" className="text-sm text-destructive">Não foi possível carregar os membros. Feche e abra o painel para tentar novamente.</p>
        ) : (
          <div className="max-h-60 space-y-1 overflow-y-auto">
            {roomMembers.map((member) => {
              const displayName = member.nickname?.trim() || member.name;
              const displayNameIsOwnerFallback = displayName.trim().toLocaleLowerCase("pt-BR") === "responsável pela sala";
              return (
                <label key={member.userId} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm hover:bg-secondary/70">
                  <input type="checkbox" checked={assigneeIds.includes(member.userId)} onChange={() => toggleMember(member.userId)} />
                  <span className="min-w-0 flex-1 truncate">{displayName}</span>
                  {member.isOwner && !displayNameIsOwnerFallback && <span className="shrink-0 text-[10px] text-muted-foreground">Responsável</span>}
                  {assigneeIds.includes(member.userId) && <Check className="h-4 w-4 text-primary" aria-hidden="true" />}
                </label>
              );
            })}
            {previousAssigneesOutsideRoom.map((member) => (
              <label key={member.id} className="flex cursor-pointer items-center gap-2 rounded-md border border-amber/30 bg-amber/5 px-2 py-2 text-sm">
                <input type="checkbox" checked onChange={() => toggleMember(member.id)} />
                <span className="min-w-0 flex-1 truncate">{member.nickname?.trim() || member.name} · fora da sala</span>
                <span className="text-[11px] text-muted-foreground">remover</span>
              </label>
            ))}
            {roomMembers.length === 0 && previousAssigneesOutsideRoom.length === 0 && (
              <p className="rounded-md bg-secondary/40 px-3 py-3 text-sm text-muted-foreground">Nenhuma conta disponível para receber esta tarefa. Convide uma pessoa com conta LUME para a sala.</p>
            )}
          </div>
        )}
        {saveStatus}
      </section>
    );
  }

  return (
    <section className="space-y-4" aria-label="Datas do cartão">
      <div>
        <h3 className="text-sm font-semibold">Datas do cartão</h3>
        <p className="mt-0.5 text-xs text-muted-foreground">Escolha a data e, se quiser, o horário. As alterações são salvas automaticamente.</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Prazo</h4>
          <TaskDateTimeField
            testId={`quick-due-${task.id}`}
            value={dates.dueDate}
            time={dates.dueTime}
            inlineCalendar
            onChange={changeDueDate}
            onTimeChange={changeDueTime}
          />
        </div>
        <div className="space-y-2">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Data planejada</h4>
          <TaskDateTimeField
            testId={`quick-planned-${task.id}`}
            value={dates.plannedDate}
            time={dates.plannedTime}
            inlineCalendar
            onChange={changePlannedDate}
            onTimeChange={changePlannedTime}
          />
        </div>
      </div>
      {saveStatus}
    </section>
  );
}
