import React, { useState } from "react";
import { View, Alert, Platform, Text } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { getGetDashboardQueryKey, getGetParticipantQueryKey, getListTaskAttachmentsQueryKey, getListTasksQueryKey, useListTaskAttachments, useListTasks, useGetMe, useCreateTask, useUpdateTask, type Task } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { KeyboardAwareScrollViewCompat } from "@/components/KeyboardAwareScrollViewCompat";
import { useColors } from "@/hooks/useColors";
import { Body, Title, Action, Field, Tag, Status, taskLabels, message } from "@/components/lume";
import { TaskDescriptionEditor } from "@/components/task-description-editor";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Haptics from "expo-haptics";

function senderInitials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? "").join("") || "L";
}

function TaskForm({ task, boardId, sectionId, initialStatus }: { task?: Task; boardId?: string; sectionId?: string; initialStatus?: Task["status"] }) {
  const c = useColors(); const insets = useSafeAreaInsets(); const client = useQueryClient(); const me = useGetMe();
  const attachmentQuery = useListTaskAttachments(task?.id ?? "", { query: { enabled: !!task?.id, queryKey: getListTaskAttachmentsQueryKey(task?.id ?? "") } });
  const [title, setTitle] = useState<string>(task?.title ?? "");
  const [description, setDescription] = useState<string>(task?.description ?? "");
  const [dueDate, setDueDate] = useState<string>(task?.dueDate ?? "");
  const [plannedDate, setPlannedDate] = useState<string>(task?.plannedDate ?? "");
  const [status, setStatus] = useState<Task["status"]>(task?.status ?? initialStatus ?? "week");
  const [error, setError] = useState<string>("");
  const done = (saved?: Task) => {
    void Promise.all([
      client.invalidateQueries({ queryKey: getListTasksQueryKey() }),
      client.invalidateQueries({ queryKey: getGetDashboardQueryKey() }),
      ...(saved?.participantId ? [client.invalidateQueries({ queryKey: getGetParticipantQueryKey(saved.participantId) })] : []),
    ]);
    if (Platform.OS !== "web") void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    router.back();
  };
  const create = useCreateTask({ mutation: { onSuccess: done, onError: (e) => setError(message(e)) } });
  const update = useUpdateTask({ mutation: { onSuccess: done, onError: (e) => { setError(message(e)); void client.invalidateQueries({ queryKey: getListTasksQueryKey() }); } } });
  const toggleDeterminant = useUpdateTask({ mutation: {
    onSuccess: async () => { await client.invalidateQueries({ queryKey: getListTasksQueryKey() }); },
    onError: (e) => setError(message(e)),
  } });
  const busy = create.isPending || update.isPending || toggleDeterminant.isPending;
  const hasUnsavedChanges = !!task && (
    title !== task.title ||
    description !== task.description ||
    status !== task.status ||
    dueDate !== (task.dueDate ?? "") ||
    plannedDate !== (task.plannedDate ?? "")
  );
  const save = (nextDescription = description) => {
    if (!title.trim()) { setError("Dê um título para seu próximo passo."); return; }
    if ([dueDate, plannedDate].some((s) => s && (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))))) { setError("Use datas no formato AAAA-MM-DD."); return; }
    const data = { title, description: nextDescription, dueDate: dueDate || null, plannedDate: plannedDate || null };
    if (task) update.mutate({ id: task.id, data: { ...data, ...(status !== task.status ? { status } : {}), version: task.version } });
    else create.mutate({ data: { ...data, status, ...(boardId ? { boardId } : {}), ...(sectionId ? { sectionId } : {}), visibility: "private", participantId: me.data?.participantId ?? null } });
  };
  return <KeyboardAwareScrollViewCompat style={{ flex: 1, backgroundColor: c.background }} contentContainerStyle={{ padding: 22, gap: 18, paddingTop: (Platform.OS === "web" ? 67 : insets.top) + 24, paddingBottom: insets.bottom + 50 }} bottomOffset={60}>
    <Action title="Voltar" secondary icon="arrow-back-outline" onPress={() => router.back()} /><Title>{task ? "Rever o próximo passo" : "Um próximo passo"}</Title><Tag>{task?.visibility === "team" ? "Equipe" : task?.visibility === "shared" ? "Acompanhamento compartilhado" : "Espaço privado"}</Tag>
    {task?.isDeterminant && <Tag>Determinante</Tag>}
    {task?.sentByName && <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <View style={{ width: 28, height: 28, borderRadius: 14, borderWidth: 1, borderColor: c.border, alignItems: "center", justifyContent: "center", backgroundColor: c.secondary }}>
        <Text style={{ color: c.mutedForeground, fontSize: 9, fontFamily: "Manrope_700Bold" }}>{senderInitials(task.sentByName)}</Text>
      </View>
      <Body muted>Enviado por {task.sentByName}</Body>
    </View>}
    <Field label="O que você quer fazer?" value={title} onChangeText={setTitle} maxLength={250} />
    <View style={{ gap: 8 }}>
      <Body>Descrição</Body>
      <TaskDescriptionEditor
        value={description}
        images={attachmentQuery.data ?? []}
        onChange={setDescription}
        onSave={task ? save : undefined}
        saving={busy}
      />
    </View>
    <Field label="Dia planejado · AAAA-MM-DD" value={plannedDate} onChangeText={setPlannedDate} keyboardType="numbers-and-punctuation" />
    <Field label="Prazo final · AAAA-MM-DD" value={dueDate} onChangeText={setDueDate} keyboardType="numbers-and-punctuation" />
    {me.data?.role !== "participant" && <><Body>Em qual etapa?</Body><View style={{ gap: 7 }}>{(Object.keys(taskLabels) as Task["status"][]).map((s) => <Action key={s} title={taskLabels[s]} secondary={status !== s} onPress={() => setStatus(s)} />)}</View></>}
    {task && <>
      <Tag>{task.completed ? "Concluída" : "Em andamento"}</Tag>
      <Action
        title={task.completed ? "Reabrir tarefa" : "Concluir tarefa"}
        secondary
        disabled={busy || hasUnsavedChanges}
        onPress={() => update.mutate({ id: task.id, data: { version: task.version, completed: !task.completed } })}
      />
      {hasUnsavedChanges && <Body muted>Salve suas edições antes de alterar o destaque.</Body>}
      <Action
        title={task.isDeterminant ? "Remover destaque" : "Marcar como determinante"}
        secondary
        disabled={busy || hasUnsavedChanges}
        onPress={() => toggleDeterminant.mutate({ id: task.id, data: { version: task.version, isDeterminant: !task.isDeterminant } })}
      />
    </>}
    {!!error && <Body>{error}</Body>}<Action title={busy ? "Salvando no servidor…" : "Salvar próximo passo"} disabled={busy} onPress={save} />
    {task && <Action title="Arquivar tarefa" secondary disabled={busy} onPress={() => update.mutate({ id: task.id, data: { version: task.version, archived: true } })} />}
    <Body muted>O salvamento só é confirmado depois da resposta do servidor. Concluir uma tarefa não gera pontos nem publicação automática.</Body>
  </KeyboardAwareScrollViewCompat>;
}
export default function TaskScreen() {
  const { id, boardId, sectionId, initialStatus } = useLocalSearchParams<{ id?: string; boardId?: string; sectionId?: string; initialStatus?: Task["status"] }>();
  const taskParams = id ? { taskId: id } : undefined;
  const q = useListTasks(taskParams, {
    query: { enabled: Boolean(id), queryKey: getListTasksQueryKey(taskParams), staleTime: 60000 },
  });
  if (!id) return <TaskForm boardId={boardId} sectionId={sectionId} initialStatus={initialStatus} />;
  const task = q.data?.find((t) => t.id === id);
  if (!task) return <View style={{ flex: 1 }}><Status loading={q.isLoading} error={q.error ?? (!q.isLoading ? new Error("Tarefa não encontrada.") : undefined)} retry={() => { void q.refetch(); }} /></View>;
  return <TaskForm task={task} key={`${task.id}:${task.version}`} />;
}
