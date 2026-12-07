import React, { useEffect, useState } from "react";
import { Alert, Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useQueryClient } from "@tanstack/react-query";
import {
  getListBoardRoomsQueryKey,
  getListInboxDeliveriesQueryKey,
  getListInboxDestinationsQueryKey,
  getListTasksQueryKey,
  useCreateBoard,
  useCreateBoardRoom,
  useCreateBoardSection,
  useGetMe,
  useListBoardRooms,
  useListInboxDeliveries,
  useListInboxDestinations,
  useOrganizeInboxDelivery,
  useUpdateTask,
  type InboxDestination,
  type Task,
} from "@workspace/api-client-react";
import { Page, Panel, Title, Body, Tag, Status, Action, Field, dateLabel, message } from "@/components/lume";
import { TaskDescriptionText } from "@/components/task-description-text";
import { useColors } from "@/hooks/useColors";

function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? "").join("") || "L";
}

export default function Inbox() {
  const c = useColors();
  const client = useQueryClient();
  const me = useGetMe();
  const canReceive = me.data?.role === "participant" && !!me.data.participantId;
  const deliveries = useListInboxDeliveries({ query: { enabled: canReceive, queryKey: getListInboxDeliveriesQueryKey() } });
  const workspace = useListBoardRooms();
  const [movingTaskId, setMovingTaskId] = useState("");
  const [expandedTaskId, setExpandedTaskId] = useState("");
  const [emptyBoardId, setEmptyBoardId] = useState("");
  const [boardName, setBoardName] = useState("");
  const [columnName, setColumnName] = useState("");
  const [creating, setCreating] = useState(false);
  const taskToMove = deliveries.data?.find((task) => task.id === movingTaskId) ?? null;
  const destinations = useListInboxDestinations({ query: { enabled: !!taskToMove && canReceive, queryKey: getListInboxDestinationsQueryKey() } });
  const updateTask = useUpdateTask();
  const organize = useOrganizeInboxDelivery();
  const createRoom = useCreateBoardRoom();
  const createBoard = useCreateBoard();
  const createSection = useCreateBoardSection();
  const busy = updateTask.isPending || organize.isPending || createRoom.isPending || createBoard.isPending || createSection.isPending || creating;

  useEffect(() => {
    setEmptyBoardId("");
    setBoardName("");
    setColumnName("");
  }, [movingTaskId]);

  const refreshTaskLists = () => Promise.all([
    client.invalidateQueries({ queryKey: getListTasksQueryKey() }),
    client.invalidateQueries({ queryKey: getListInboxDeliveriesQueryKey() }),
    client.invalidateQueries({ queryKey: getListInboxDestinationsQueryKey() }),
    client.invalidateQueries({ queryKey: getListBoardRoomsQueryKey() }),
  ]);

  const toggleCompleted = (task: Task) => updateTask.mutate({
    id: task.id,
    data: { version: task.version, completed: !task.completed },
  }, {
    onSuccess: async (updated) => {
      await refreshTaskLists();
      Alert.alert(updated.completed ? "Tarefa concluída" : "Tarefa reaberta", "O card permaneceu na Entrada.");
    },
    onError: (error) => Alert.alert("Não foi possível salvar", message(error)),
  });

  const organizeTask = (task: Task, destination: InboxDestination) => organize.mutate({
    id: task.id,
    data: { version: task.version, boardId: destination.boardId, sectionId: destination.sectionId },
  }, {
    onSuccess: async () => {
      await refreshTaskLists();
      setMovingTaskId("");
      Alert.alert("Tarefa organizada", "O mesmo card foi movido para o quadro escolhido.");
    },
    onError: (error) => Alert.alert("Não foi possível mover", message(error)),
  });

  const createEmptyBoard = async () => {
    if (!boardName.trim()) return;
    setCreating(true);
    try {
      let roomId = (workspace.data?.rooms ?? []).find((room) => room.canManage && !room.isDefault)?.id;
      if (!roomId) {
        if ((workspace.data?.roomCount ?? 0) >= 4) throw new Error("O limite de salas foi atingido. Escolha uma sala que você possa gerenciar.");
        const room = await createRoom.mutateAsync({ data: { name: "Meus quadros", visibility: "private" } });
        roomId = room.id;
      }
      const board = await createBoard.mutateAsync({ roomId, data: { name: boardName.trim(), fireColor: "#E8641E", iconKey: "flame" } });
      setEmptyBoardId(board.id);
      setBoardName("");
      await client.invalidateQueries({ queryKey: getListBoardRoomsQueryKey() });
    } catch (error) {
      Alert.alert("Não foi possível criar o quadro", message(error));
    } finally {
      setCreating(false);
    }
  };

  const addFirstColumn = async () => {
    if (!emptyBoardId || !columnName.trim()) return;
    try {
      await createSection.mutateAsync({
        boardId: emptyBoardId,
        data: { name: columnName.trim(), status: "later", color: "#E8641E" },
      });
      setEmptyBoardId("");
      setColumnName("");
      await Promise.all([
        client.invalidateQueries({ queryKey: getListBoardRoomsQueryKey() }),
        client.invalidateQueries({ queryKey: getListInboxDestinationsQueryKey() }),
      ]);
    } catch (error) {
      Alert.alert("Não foi possível criar a coluna", message(error));
    }
  };

  const emptyBoards = (workspace.data?.rooms ?? []).filter((room) => room.canManage && !room.isDefault)
    .flatMap((room) => room.boards.filter((board) => !board.isDefault && board.sections.length === 0).map((board) => ({ board, roomName: room.name })));

  return (
    <Page eyebrow="Organize no seu ritmo" title="Caixa de entrada" refreshing={deliveries.isRefetching} onRefresh={() => { void deliveries.refetch(); }}>
      <Body muted>As tarefas enviadas para você ficam aqui até escolher um quadro e uma coluna.</Body>
      {!canReceive ? <Panel><Body muted>A Entrada de tarefas recebidas está disponível para contas de Iluminados.</Body></Panel> : <>
        <Status loading={deliveries.isLoading} error={deliveries.error} retry={() => { void deliveries.refetch(); }} />
        {!deliveries.isLoading && !deliveries.error && (deliveries.data?.length ?? 0) === 0 && (
          <Panel><Body muted>Nenhuma tarefa enviada para sua Entrada.</Body></Panel>
        )}
        {(deliveries.data ?? []).map((task) => {
          const sender = task.sentByName ?? "Equipe LUME";
          const expanded = expandedTaskId === task.id;
          return (
            <Panel key={task.id}>
              <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 11 }}>
                <View accessibilityLabel={`Enviado por ${sender}`} style={{ width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: c.secondary, borderWidth: 1, borderColor: c.border }}>
                  <Text style={{ color: c.foreground, fontSize: 11, fontFamily: "Manrope_700Bold" }}>{initials(sender)}</Text>
                </View>
                <View style={{ flex: 1, gap: 5 }}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${expanded ? "Recolher" : "Abrir"} ${task.title}`}
                    accessibilityState={{ expanded }}
                    testID={`button-open-delivery-${task.id}`}
                    onPress={() => setExpandedTaskId(expanded ? "" : task.id)}
                  >
                    <Body>{task.title}</Body>
                  </Pressable>
                  <Text style={{ color: c.mutedForeground, fontSize: 11 }}>Enviado por {sender}</Text>
                  {task.dueDate && <Text style={{ color: c.mutedForeground, fontSize: 11 }}>Prazo · {dateLabel(task.dueDate)}</Text>}
                </View>
              </View>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 7 }}>
                {task.isDeterminant && <Tag>Determinante</Tag>}
                <Tag>{task.completed ? "Concluída" : "A fazer"}</Tag>
              </View>
              {expanded && !!task.description && <TaskDescriptionText value={task.description} compact />}
              <View style={{ gap: 7 }}>
                <Action
                  title={task.completed ? "Reabrir tarefa" : "Concluir tarefa"}
                  secondary
                  disabled={busy}
                  onPress={() => toggleCompleted(task)}
                />
                <Action
                  title="Mover para…"
                  disabled={busy}
                  onPress={() => setMovingTaskId(task.id)}
                />
              </View>
            </Panel>
          );
        })}
      </>}

      <Modal visible={!!taskToMove} animationType="slide" transparent onRequestClose={() => setMovingTaskId("")}>
        <View style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.65)" }}>
          <View style={{ maxHeight: "88%", backgroundColor: c.background, borderTopLeftRadius: 24, borderTopRightRadius: 24, borderColor: c.border, borderWidth: 1, padding: 20, paddingBottom: Platform.OS === "web" ? 26 : 34, gap: 12 }}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
              <View style={{ flex: 1 }}><Title small>Mover para…</Title><Body muted>{taskToMove?.title}</Body></View>
              <Pressable accessibilityRole="button" accessibilityLabel="Fechar destinos" onPress={() => setMovingTaskId("")} hitSlop={12}><Ionicons name="close" size={24} color={c.mutedForeground} /></Pressable>
            </View>
            <Status loading={destinations.isLoading || workspace.isLoading} error={destinations.error || workspace.error} retry={() => { void destinations.refetch(); void workspace.refetch(); }} />
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8, paddingBottom: 12 }}>
              {(destinations.data ?? []).map((destination) => (
                <Action
                  key={`${destination.boardId}:${destination.sectionId}`}
                  title={`${destination.roomName} · ${destination.boardName} · ${destination.sectionName}`}
                  secondary
                  disabled={busy}
                  onPress={() => taskToMove && organizeTask(taskToMove, destination)}
                />
              ))}
              {!destinations.isLoading && (destinations.data?.length ?? 0) === 0 && <Panel><Body muted>Você ainda não tem uma coluna editável. Crie um quadro vazio e adicione sua primeira coluna.</Body></Panel>}
              {emptyBoards.length > 0 && <>
                <Title small>Quadros vazios</Title>
                {emptyBoards.map(({ board, roomName }) => <Action key={board.id} title={`Adicionar coluna em ${roomName} · ${board.name}`} secondary onPress={() => setEmptyBoardId(board.id)} />)}
              </>}
              {emptyBoardId ? <>
                <Field label="Nome da primeira coluna" value={columnName} onChangeText={setColumnName} maxLength={80} />
                <Action title="Adicionar coluna" disabled={busy || !columnName.trim()} onPress={() => { void addFirstColumn(); }} />
              </> : <>
                <Field label="Nome do quadro" value={boardName} onChangeText={setBoardName} maxLength={80} />
                <Action title="Criar quadro vazio" secondary disabled={busy || !boardName.trim() || workspace.isLoading} onPress={() => { void createEmptyBoard(); }} />
              </>}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </Page>
  );
}
