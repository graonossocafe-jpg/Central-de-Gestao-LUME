import React, { useEffect, useMemo, useState } from "react";
import { Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { router } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAuth } from "@clerk/expo";
import { Ionicons } from "@expo/vector-icons";
import {
  getListBoardRoomsQueryKey,
  getListTasksQueryKey,
  useCreateBoard,
  useCreateBoardRoom,
  useCreateBoardSection,
  useGetMe,
  useListBoardRooms,
  useListTasks,
  useUpdateBoard,
  useUpdateBoardRoom,
  useUpdateBoardSection,
  useUpdateTask,
  type Board,
  type BoardRoom,
  type BoardRoomInputVisibility,
  type BoardSection,
  type BoardSectionInputStatus,
  type Task,
} from "@workspace/api-client-react";
import { Action, Body, Page, Panel, Status, Tag, dateLabel, message, taskLabels } from "@/components/lume";
import { TaskDescriptionText } from "@/components/task-description-text";
import { KeyboardAwareScrollViewCompat } from "@/components/KeyboardAwareScrollViewCompat";
import { useColors } from "@/hooks/useColors";
import { clearLastBoardSelection, readLastBoardSelection, saveLastBoardSelection, type BoardSelection } from "@/lib/last-board-selection";

function senderInitials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? "").join("") || "L";
}

type Editor =
  | { kind: "room"; room?: BoardRoom }
  | { kind: "board"; roomId: string; board?: Board }
  | { kind: "section"; boardId: string; section?: BoardSection }
  | null;

const sectionStatuses = Object.keys(taskLabels) as BoardSectionInputStatus[];

function CompactAction({
  label,
  onPress,
  disabled = false,
  selected = false,
  testID,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  selected?: boolean;
  testID?: string;
}) {
  const c = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled, selected }}
      testID={testID}
      disabled={disabled}
      onPress={(event) => { event.stopPropagation(); onPress(); }}
      style={({ pressed }) => ({
        minHeight: 38,
        paddingHorizontal: 12,
        paddingVertical: 8,
        justifyContent: "center",
        borderRadius: c.radius,
        borderWidth: 1,
        borderColor: selected ? c.primary : c.border,
        backgroundColor: selected ? c.accent : c.card,
        opacity: disabled ? 0.4 : pressed ? 0.7 : 1,
      })}
    >
      <Text style={{ color: selected ? c.accentForeground : c.foreground, fontFamily: "Manrope_600SemiBold", fontSize: 12 }}>
        {label}
      </Text>
    </Pressable>
  );
}

function StructureEditor({
  editor,
  rooms,
  canCreateTeamRoom,
  onClose,
}: {
  editor: Exclude<Editor, null>;
  rooms: BoardRoom[];
  canCreateTeamRoom: boolean;
  onClose: () => void;
}) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const client = useQueryClient();
  const me = useGetMe();
  const isParticipant = me.data?.role === "participant";
  const [name, setName] = useState(
    editor.kind === "room" ? editor.room?.name ?? "" :
      editor.kind === "board" ? editor.board?.name ?? "" : editor.section?.name ?? "",
  );
  const [visibility, setVisibility] = useState<BoardRoomInputVisibility>(
    editor.kind === "room" ? editor.room?.visibility ?? "private" : "private",
  );
  const [fireColor, setFireColor] = useState(editor.kind === "board" ? editor.board?.fireColor ?? "#E8641E" : "#E8641E");
  const [roomId, setRoomId] = useState(editor.kind === "board" ? editor.board?.roomId ?? editor.roomId : "");
  const [sectionStatus, setSectionStatus] = useState<BoardSectionInputStatus>("later");
  const [error, setError] = useState("");
  const createRoom = useCreateBoardRoom();
  const updateRoom = useUpdateBoardRoom();
  const createBoard = useCreateBoard();
  const updateBoard = useUpdateBoard();
  const createSection = useCreateBoardSection();
  const updateSection = useUpdateBoardSection();
  const pending = createRoom.isPending || updateRoom.isPending || createBoard.isPending ||
    updateBoard.isPending || createSection.isPending || updateSection.isPending;

  const save = async () => {
    const cleanedName = name.trim();
    if (!cleanedName) {
      setError("Informe um nome para continuar.");
      return;
    }
    if (editor.kind === "board" && !/^#[0-9a-fA-F]{6}$/.test(fireColor)) {
      setError("Use uma cor hexadecimal no formato #E8641E.");
      return;
    }
    if (editor.kind === "board" && !roomId) {
      setError("Escolha uma sala para este quadro.");
      return;
    }
    setError("");
    try {
      if (editor.kind === "room") {
        if (editor.room) {
          await updateRoom.mutateAsync({
            id: editor.room.id,
            data: { version: editor.room.version, name: cleanedName, ...(!editor.room.isDefault ? { visibility } : {}) },
          });
        } else {
          await createRoom.mutateAsync({ data: { name: cleanedName, visibility } });
        }
      } else if (editor.kind === "board") {
        if (editor.board) {
          await updateBoard.mutateAsync({
            id: editor.board.id,
            data: { version: editor.board.version, name: cleanedName, fireColor, roomId },
          });
        } else {
          await createBoard.mutateAsync({ roomId: editor.roomId, data: { name: cleanedName, fireColor } });
        }
      } else if (editor.section) {
        await updateSection.mutateAsync({ id: editor.section.id, data: { version: editor.section.version, name: cleanedName } });
      } else {
        await createSection.mutateAsync({ boardId: editor.boardId, data: { name: cleanedName, status: sectionStatus } });
      }
      await Promise.all([
        client.invalidateQueries({ queryKey: getListBoardRoomsQueryKey() }),
        client.invalidateQueries({ queryKey: getListTasksQueryKey() }),
      ]);
      onClose();
    } catch (cause) {
      setError(message(cause));
    }
  };

  const title = editor.kind === "room"
    ? editor.room ? "Editar sala" : "Nova sala"
    : editor.kind === "board"
      ? editor.board ? "Editar quadro" : "Novo quadro"
      : editor.section ? "Editar sessão" : "Nova sessão";
  const manageableRooms = rooms.filter((room) => room.canManage);
  const fullDestination = editor.kind === "board" && manageableRooms.some(
    (room) => room.id === roomId && room.id !== editor.board?.roomId && room.boards.length >= 10,
  );

  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={onClose}
    >
      <KeyboardAwareScrollViewCompat
        style={{ flex: 1, backgroundColor: c.background }}
        contentContainerStyle={{
          paddingHorizontal: 22,
          paddingTop: (Platform.OS === "web" ? 67 : insets.top) + 18,
          paddingBottom: (Platform.OS === "web" ? 34 : insets.bottom) + 30,
          gap: 16,
        }}
        keyboardShouldPersistTaps="handled"
        bottomOffset={80}
      >
      <Panel>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
        <Text style={{ color: c.foreground, fontFamily: "Manrope_700Bold", fontSize: 17 }}>{title}</Text>
        <CompactAction label="Fechar" onPress={onClose} />
      </View>
      <View style={{ gap: 8 }}>
        <Body>Nome</Body>
        <TextInput
          accessibilityLabel="Nome"
          testID="input-structure-name"
          value={name}
          onChangeText={setName}
          maxLength={80}
          placeholder="Digite um nome"
          placeholderTextColor={c.mutedForeground}
          style={{ minHeight: 48, borderWidth: 1, borderColor: c.input, borderRadius: c.radius, backgroundColor: c.background, color: c.foreground, paddingHorizontal: 13, fontFamily: "Manrope_400Regular", fontSize: 15 }}
        />
      </View>

      {editor.kind === "room" && !editor.room?.isDefault && (
        <View style={{ gap: 8 }}>
          <Body>Visibilidade da sala</Body>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            <CompactAction label="Privada" selected={visibility === "private"} onPress={() => setVisibility("private")} />
            {canCreateTeamRoom && <CompactAction label="Equipe" selected={visibility === "team"} onPress={() => setVisibility("team")} />}
          </View>
          <Body muted>Salas de equipe só podem ser criadas ou alteradas por administradores e operação.</Body>
        </View>
      )}

      {editor.kind === "board" && (
        <>
          <View style={{ gap: 8 }}>
            <Body>Sala do quadro</Body>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {manageableRooms.map((room) => (
                <CompactAction
                  key={room.id}
                  label={`${room.name}${room.id !== editor.board?.roomId && room.boards.length >= 10 ? " · cheia" : ""}`}
                  selected={room.id === roomId}
                  disabled={room.id !== editor.board?.roomId && room.boards.length >= 10}
                  onPress={() => setRoomId(room.id)}
                />
              ))}
            </View>
          </View>
          <View style={{ gap: 8 }}>
            <Body>Cor do quadro · hexadecimal</Body>
            <TextInput
              accessibilityLabel="Cor do quadro"
              testID="input-board-fire-color"
              value={fireColor}
              onChangeText={setFireColor}
              autoCapitalize="characters"
              maxLength={7}
              placeholder="#E8641E"
              placeholderTextColor={c.mutedForeground}
              style={{ minHeight: 48, borderWidth: 1, borderColor: c.input, borderRadius: c.radius, backgroundColor: c.background, color: c.foreground, paddingHorizontal: 13, fontFamily: "Manrope_400Regular", fontSize: 15 }}
            />
          </View>
        </>
      )}

      {editor.kind === "section" && !editor.section && !isParticipant && (
        <View style={{ gap: 8 }}>
          <Body>Etapa padrão das tarefas</Body>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {sectionStatuses.map((status) => (
              <CompactAction key={status} label={taskLabels[status]} selected={status === sectionStatus} onPress={() => setSectionStatus(status)} />
            ))}
          </View>
        </View>
      )}

      {!!error && <Body>{error}</Body>}
      {editor.kind === "board" && fullDestination && <Body>Essa sala já atingiu o limite de 10 quadros.</Body>}
      <Action
        title={pending ? "Salvando…" : "Salvar"}
        disabled={pending || !name.trim() || fullDestination || (editor.kind === "board" && !roomId)}
        onPress={() => void save()}
      />
      <Body muted>Limites: 4 salas, 10 quadros por sala e 10 sessões por quadro.</Body>
      </Panel>
      </KeyboardAwareScrollViewCompat>
    </Modal>
  );
}

export default function Board() {
  const c = useColors();
  const client = useQueryClient();
  const { isSignedIn, userId } = useAuth();
  const viewer = useGetMe();
  const workspace = useListBoardRooms({ query: { staleTime: 60000, refetchInterval: 60000 } });
  const updateTask = useUpdateTask();
  const updateRoom = useUpdateBoardRoom();
  const updateBoard = useUpdateBoard();
  const updateSection = useUpdateBoardSection();
  const [active, setActive] = useState<BoardSelection | null>(null);
  const [savedSelection, setSavedSelection] = useState<BoardSelection | null>(null);
  const [selectionLoadedFor, setSelectionLoadedFor] = useState<string | null>(null);
  const [selectionReadyFor, setSelectionReadyFor] = useState<string | null>(null);
  const [taskSearch, setTaskSearch] = useState("");
  const [editor, setEditor] = useState<Editor>(null);
  const [notice, setNotice] = useState("");
  const rooms = workspace.data?.rooms ?? [];
  const searchTerm = taskSearch.trim().toLocaleLowerCase("pt-BR");
  const selectionReady = !isSignedIn || (!!userId && selectionReadyFor === userId);
  const activeRoom = active ? rooms.find((room) => room.id === active.roomId) : undefined;
  const activeBoard = activeRoom?.boards.find((board) => board.id === active?.boardId);
  const taskQueryParams = activeBoard ? { boardId: activeBoard.id } : undefined;
  const taskQuery = useListTasks(taskQueryParams, {
    query: {
      enabled: Boolean(activeBoard || searchTerm),
      queryKey: getListTasksQueryKey(taskQueryParams),
      staleTime: 60000,
      refetchInterval: 60000,
    },
  });
  const tasks = taskQuery.data ?? [];
  const isManager = viewer.data?.role === "admin" || viewer.data?.role === "operational";
  const isParticipant = viewer.data?.role === "participant";
  const defaultBoard = useMemo(() => rooms.flatMap((room) => room.boards).find((board) => board.isDefault), [rooms]);
  const accessibleBoardLocations = useMemo(() => new Map(
    rooms.flatMap((room) => room.boards.map((board) => [board.id, { room, board }] as const)),
  ), [rooms]);
  const matchingTasks = useMemo(() => {
    if (!searchTerm) return [];
    return tasks.flatMap((task) => {
      const location = task.boardId ? accessibleBoardLocations.get(task.boardId) : undefined;
      if (!location || !`${task.title} ${task.description}`.toLocaleLowerCase("pt-BR").includes(searchTerm)) return [];
      return [{ task, ...location }];
    });
  }, [tasks, accessibleBoardLocations, searchTerm]);

  useEffect(() => {
    let cancelled = false;
    setActive(null);
    setSavedSelection(null);
    setSelectionLoadedFor(null);
    setSelectionReadyFor(null);

    if (!isSignedIn || !userId) return () => { cancelled = true; };

    void readLastBoardSelection(userId).then((selection) => {
      if (cancelled) return;
      setSavedSelection(selection);
      setSelectionLoadedFor(userId);
    }).catch((error) => {
      if (cancelled) return;
      console.warn("Could not read the saved board selection.", error);
      setNotice("Não foi possível restaurar o último quadro. Escolha um na lista.");
      setSelectionLoadedFor(userId);
    });

    return () => { cancelled = true; };
  }, [isSignedIn, userId]);

  useEffect(() => {
    if (!isSignedIn || !userId || selectionLoadedFor !== userId || selectionReadyFor === userId || !workspace.data) return;

    if (!savedSelection) {
      setActive(null);
      setSelectionReadyFor(userId);
      return;
    }

    const room = rooms.find((candidate) =>
      candidate.boards.some((board) => board.id === savedSelection.boardId),
    );
    if (!room) {
      setActive(null);
      setNotice("Seu último quadro não está mais acessível. Escolha outro na lista.");
      setSelectionReadyFor(userId);
      void clearLastBoardSelection().catch((error) => {
        console.warn("Could not clear an inaccessible saved board selection.", error);
      });
      return;
    }

    setActive({ roomId: room.id, boardId: savedSelection.boardId });
    setSelectionReadyFor(userId);
  }, [isSignedIn, userId, selectionLoadedFor, savedSelection, workspace.data, rooms]);

  useEffect(() => {
    if (!isSignedIn || !userId || selectionReadyFor !== userId || !workspace.data || !active) return;
    const room = rooms.find((candidate) =>
      candidate.boards.some((board) => board.id === active.boardId),
    );
    if (!room) {
      setActive(null);
      setSavedSelection(null);
      setNotice("Seu último quadro não está mais acessível. Escolha outro na lista.");
      void clearLastBoardSelection().catch((error) => {
        console.warn("Could not clear an inaccessible saved board selection.", error);
      });
    } else if (room.id !== active.roomId) {
      setActive({ roomId: room.id, boardId: active.boardId });
    }
  }, [isSignedIn, userId, selectionReadyFor, workspace.data, active, rooms]);

  useEffect(() => {
    if (!isSignedIn || !userId || selectionReadyFor !== userId) return;
    const save = active
      ? saveLastBoardSelection(userId, active)
      : clearLastBoardSelection();
    void save.catch((error) => {
      console.warn("Could not save the current board selection.", error);
      setNotice("Não foi possível salvar sua última seleção de quadro.");
    });
  }, [active, isSignedIn, userId, selectionReadyFor]);

  const refreshStructure = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: getListBoardRoomsQueryKey() }),
      client.invalidateQueries({ queryKey: getListTasksQueryKey() }),
    ]);
  };
  const run = async (operation: () => Promise<unknown>, success: string) => {
    setNotice("");
    try {
      await operation();
      await refreshStructure();
      setNotice(success);
    } catch (cause) {
      setNotice(message(cause));
    }
  };
  const reorderRoom = (index: number, delta: number) => {
    const first = rooms[index];
    const second = rooms[index + delta];
    if (!first?.canManage || !second?.canManage) return;
    void run(async () => {
      await Promise.all([
        updateRoom.mutateAsync({ id: first.id, data: { version: first.version, position: second.position } }),
        updateRoom.mutateAsync({ id: second.id, data: { version: second.version, position: first.position } }),
      ]);
    }, "Ordem das salas atualizada.");
  };
  const reorderBoard = (room: BoardRoom, index: number, delta: number) => {
    const first = room.boards[index];
    const second = room.boards[index + delta];
    if (!room.canManage || !first || !second) return;
    void run(async () => {
      await Promise.all([
        updateBoard.mutateAsync({ id: first.id, data: { version: first.version, position: second.position } }),
        updateBoard.mutateAsync({ id: second.id, data: { version: second.version, position: first.position } }),
      ]);
    }, "Ordem dos quadros atualizada.");
  };
  const reorderSection = (index: number, delta: number) => {
    if (!activeRoom?.canManage || !activeBoard) return;
    const first = activeBoard.sections[index];
    const second = activeBoard.sections[index + delta];
    if (!first || !second) return;
    void run(async () => {
      await Promise.all([
        updateSection.mutateAsync({ id: first.id, data: { version: first.version, position: second.position } }),
        updateSection.mutateAsync({ id: second.id, data: { version: second.version, position: first.position } }),
      ]);
    }, "Ordem das sessões atualizada.");
  };
  const moveTask = (task: Task, section: BoardSection) => {
    if (!task.boardId || task.sectionId === section.id) return;
    setNotice("");
    void updateTask.mutateAsync({
      id: task.id,
      data: { version: task.version, boardId: section.boardId, sectionId: section.id },
    }).then((updated) => {
      client.setQueriesData<Task[]>({ queryKey: getListTasksQueryKey() }, (current) =>
        current?.map((item) => item.id === updated.id ? updated : item),
      );
      setNotice(`Tarefa movida para ${section.name}.`);
    }).catch(async (cause: unknown) => {
      setNotice(message(cause));
      await client.invalidateQueries({ queryKey: taskQuery.queryKey, exact: true });
    });
  };

  return (
    <Page
      eyebrow="Intenção em ação"
      title={searchTerm ? "Buscar tarefas" : activeBoard ? activeBoard.name : "Quadros"}
      refreshing={workspace.isRefetching || taskQuery.isRefetching}
      onRefresh={() => {
        void workspace.refetch();
        if (activeBoard || searchTerm) void taskQuery.refetch();
      }}
    >
      {editor && (
        <StructureEditor
          key={`${editor.kind}-${editor.kind === "room" ? editor.room?.id ?? "new" : editor.kind === "board" ? editor.board?.id ?? editor.roomId : editor.section?.id ?? editor.boardId}`}
          editor={editor}
          rooms={rooms}
          canCreateTeamRoom={isManager}
          onClose={() => setEditor(null)}
        />
      )}
      {!!notice && <Panel><Body>{notice}</Body></Panel>}
      <KeyboardAvoidingView behavior="padding" style={{ width: "100%", gap: 12 }}>
        <View style={{ minHeight: 50, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 13, borderWidth: 1, borderColor: c.input, borderRadius: c.radius, backgroundColor: c.card }}>
          <Ionicons name="search-outline" size={18} color={c.mutedForeground} />
          <TextInput
            accessibilityLabel="Buscar tarefas em todos os quadros"
            testID="input-search-tasks-all-boards"
            value={taskSearch}
            onChangeText={setTaskSearch}
            placeholder="Buscar em todos os quadros"
            placeholderTextColor={c.mutedForeground}
            autoCorrect={false}
            returnKeyType="search"
            style={{ flex: 1, minHeight: 48, color: c.foreground, fontFamily: "Manrope_400Regular", fontSize: 14 }}
          />
          {!!taskSearch && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Limpar busca"
              testID="button-clear-task-search"
              onPress={() => setTaskSearch("")}
              hitSlop={8}
            >
              <Ionicons name="close-circle" size={19} color={c.mutedForeground} />
            </Pressable>
          )}
        </View>
        {!!searchTerm && (
          <>
            <Body muted>Resultados dos quadros e tarefas que sua conta pode acessar.</Body>
            <Status
              loading={workspace.isLoading || taskQuery.isLoading}
              error={workspace.error ?? taskQuery.error}
              retry={() => { void Promise.all([workspace.refetch(), taskQuery.refetch()]); }}
            />
            {!workspace.isLoading && !workspace.error && !taskQuery.isLoading && !taskQuery.error && (
              matchingTasks.length === 0 ? (
                <Panel><Body>Nenhuma tarefa encontrada.</Body><Body muted>Tente outro título ou detalhe da tarefa.</Body></Panel>
              ) : matchingTasks.map(({ task, room, board }) => (
                <Pressable
                  key={task.id}
                  accessibilityRole="button"
                  accessibilityLabel={`Abrir ${task.title} · ${room.name} · ${board.name}`}
                  testID={`button-search-task-${task.id}`}
                  onPress={() => router.push({ pathname: "/task", params: { id: task.id } })}
                  style={({ pressed }) => ({ padding: 15, borderWidth: 1, borderColor: c.border, borderRadius: c.radius, backgroundColor: c.card, gap: 7, opacity: pressed ? 0.75 : 1 })}
                >
                  <Body muted>{`${room.name} · ${board.name}`}</Body>
                  <Text style={{ color: c.foreground, fontFamily: "Manrope_600SemiBold", fontSize: 15 }}>{task.title}</Text>
                  {task.sentByName && <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <View style={{ width: 21, height: 21, borderRadius: 11, borderWidth: 1, borderColor: c.border, alignItems: "center", justifyContent: "center", backgroundColor: c.secondary }}>
                      <Text style={{ color: c.mutedForeground, fontSize: 8, fontFamily: "Manrope_700Bold" }}>{senderInitials(task.sentByName)}</Text>
                    </View>
                    <Body muted>Enviado por {task.sentByName}</Body>
                  </View>}
                  {!!task.description && <TaskDescriptionText value={task.description} compact />}
                  <Tag>{taskLabels[task.status]}</Tag>
                  {task.dueDate && <Body muted>{`Prazo: ${dateLabel(task.dueDate)}`}</Body>}
                </Pressable>
              ))
            )}
          </>
        )}
      </KeyboardAvoidingView>
      {!searchTerm && (
        <>
          <Status loading={workspace.isLoading || viewer.isLoading} error={workspace.error ?? viewer.error} retry={() => { void Promise.all([workspace.refetch(), viewer.refetch()]); }} />
          {!workspace.isLoading && !workspace.error && selectionReady && (
        !activeBoard || !activeRoom ? (
          <>
            <Body muted>Escolha uma sala e abra um quadro para ver as sessões e os próximos passos.</Body>
            <Action
              title="Nova tarefa"
              icon="add-outline"
              onPress={() => router.push(defaultBoard ? { pathname: "/task", params: { boardId: defaultBoard.id } } : "/task")}
            />
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
              <Tag>{`${workspace.data?.roomCount ?? 0}/4 salas`}</Tag>
              <CompactAction
                label="Nova sala"
                testID="button-new-room"
                disabled={(workspace.data?.roomCount ?? 0) >= 4}
                onPress={() => setEditor({ kind: "room" })}
              />
            </View>
            {rooms.length === 0 ? (
              <Panel><Body>Nenhuma sala disponível.</Body><Body muted>Crie uma sala para começar a organizar seus quadros.</Body></Panel>
            ) : rooms.map((room, roomIndex) => (
              <Panel key={room.id}>
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                  <View style={{ flex: 1, gap: 5 }}>
                    <Text style={{ color: c.foreground, fontFamily: "Manrope_700Bold", fontSize: 18 }}>{room.name}</Text>
                    <Body muted>{`${room.visibility === "private" && !room.isDefault ? "Privada" : "Equipe"} · ${room.boards.length}/10 quadros`}</Body>
                  </View>
                  {room.canManage && (
                    <View style={{ gap: 6 }}>
                      <CompactAction label="Editar sala" onPress={() => setEditor({ kind: "room", room })} />
                      <View style={{ flexDirection: "row", gap: 6 }}>
                        <CompactAction label="↑" testID={`button-room-up-${room.id}`} disabled={roomIndex === 0 || !rooms[roomIndex - 1]?.canManage} onPress={() => reorderRoom(roomIndex, -1)} />
                        <CompactAction label="↓" testID={`button-room-down-${room.id}`} disabled={roomIndex === rooms.length - 1 || !rooms[roomIndex + 1]?.canManage} onPress={() => reorderRoom(roomIndex, 1)} />
                      </View>
                    </View>
                  )}
                </View>
                {room.boards.map((board, boardIndex) => (
                  <View key={board.id} style={{ gap: 8, borderTopWidth: 1, borderTopColor: c.border, paddingTop: 12 }}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Abrir quadro ${board.name}`}
                      testID={`button-open-board-${board.id}`}
                      onPress={() => { setActive({ roomId: room.id, boardId: board.id }); setNotice(""); }}
                      style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1, flexDirection: "row", alignItems: "center", gap: 10 })}
                    >
                      <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: board.fireColor }} />
                      <View style={{ flex: 1, gap: 3 }}>
                        <Text style={{ color: c.foreground, fontFamily: "Manrope_600SemiBold", fontSize: 15 }}>{board.name}</Text>
                        <Body muted>{`${board.sections.length}/10 sessões`}</Body>
                      </View>
                      <Text style={{ color: c.primary, fontSize: 20 }}>›</Text>
                    </Pressable>
                    {room.canManage && (
                      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 7 }}>
                        <CompactAction label="Editar quadro" onPress={() => setEditor({ kind: "board", roomId: room.id, board })} />
                        <CompactAction label="↑" testID={`button-board-up-${board.id}`} disabled={boardIndex === 0} onPress={() => reorderBoard(room, boardIndex, -1)} />
                        <CompactAction label="↓" testID={`button-board-down-${board.id}`} disabled={boardIndex === room.boards.length - 1} onPress={() => reorderBoard(room, boardIndex, 1)} />
                      </View>
                    )}
                  </View>
                ))}
                {room.boards.length === 0 && <Body muted>Esta sala ainda não tem quadros.</Body>}
                {room.canManage && (
                  <Action
                    title={room.boards.length >= 10 ? "Limite de quadros atingido" : "Adicionar quadro"}
                    secondary
                    icon="add-outline"
                    disabled={room.boards.length >= 10}
                    onPress={() => setEditor({ kind: "board", roomId: room.id })}
                  />
                )}
              </Panel>
            ))}
            <Body muted>Até 4 salas · 10 quadros por sala · 10 sessões por quadro.</Body>
          </>
        ) : (
          <>
            <CompactAction label="‹ Todas as salas" onPress={() => { setActive(null); setNotice(""); }} />
            <Panel>
              <Body muted>{activeRoom.name}</Body>
              <Body muted>{`${activeBoard.sections.length} sessões · ${tasks.length} tarefas`}</Body>
              {activeRoom.canManage && (
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                  <CompactAction label="Editar quadro" onPress={() => setEditor({ kind: "board", roomId: activeRoom.id, board: activeBoard })} />
                  <CompactAction
                    label={activeBoard.sections.length >= 10 ? "Limite de sessões atingido" : "Nova sessão"}
                    testID="button-new-section"
                    disabled={activeBoard.sections.length >= 10}
                    onPress={() => setEditor({ kind: "section", boardId: activeBoard.id })}
                  />
                </View>
              )}
            </Panel>
            <Status loading={taskQuery.isLoading} error={taskQuery.error} retry={() => { void taskQuery.refetch(); }} />
            {activeBoard.sections.length === 0 ? (
              <Panel>
                <Body>Este quadro ainda não tem sessões.</Body>
                {activeRoom.canManage && <Action title="Criar primeira sessão" icon="add-outline" onPress={() => setEditor({ kind: "section", boardId: activeBoard.id })} />}
              </Panel>
            ) : activeBoard.sections.map((section, index) => {
              const sectionTasks = tasks.filter((task) => task.boardId === activeBoard.id && task.sectionId === section.id);
              return (
                <Panel key={section.id}>
                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                    <View style={{ flex: 1, gap: 3 }}>
                      <Text style={{ color: c.foreground, fontFamily: "Manrope_700Bold", fontSize: 16 }}>{section.name}</Text>
                      <Body muted>{isParticipant ? `${sectionTasks.length} tarefas` : `${taskLabels[section.status]} · ${sectionTasks.length} tarefas`}</Body>
                    </View>
                    {activeRoom.canManage && (
                      <View style={{ gap: 6 }}>
                        <CompactAction label="Editar" onPress={() => setEditor({ kind: "section", boardId: activeBoard.id, section })} />
                        <View style={{ flexDirection: "row", gap: 6 }}>
                          <CompactAction label="↑" testID={`button-section-up-${section.id}`} disabled={index === 0} onPress={() => reorderSection(index, -1)} />
                          <CompactAction label="↓" testID={`button-section-down-${section.id}`} disabled={index === activeBoard.sections.length - 1} onPress={() => reorderSection(index, 1)} />
                        </View>
                      </View>
                    )}
                  </View>
                  {sectionTasks.length === 0
                    ? <Body muted>Nenhuma tarefa nesta sessão.</Body>
                    : sectionTasks.map((task) => (
                      <Pressable
                        key={task.id}
                        accessibilityRole="button"
                        accessibilityLabel={`Editar ${task.title}`}
                        testID={`button-task-${task.id}`}
                        onPress={() => router.push({ pathname: "/task", params: { id: task.id } })}
                        style={({ pressed }) => ({ padding: 13, borderWidth: 1, borderColor: c.border, borderRadius: c.radius, backgroundColor: c.background, gap: 7, opacity: pressed ? 0.75 : 1 })}
                      >
                        {task.isDeterminant && <Tag>Determinante</Tag>}
                        <Tag>{isParticipant ? (task.completed ? "Concluída" : "A fazer") : taskLabels[task.status]}</Tag>
                        <Text style={{ color: c.foreground, fontFamily: "Manrope_600SemiBold", fontSize: 15 }}>{task.title}</Text>
                        {task.sentByName && <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                          <View style={{ width: 21, height: 21, borderRadius: 11, borderWidth: 1, borderColor: c.border, alignItems: "center", justifyContent: "center", backgroundColor: c.secondary }}>
                            <Text style={{ color: c.mutedForeground, fontSize: 8, fontFamily: "Manrope_700Bold" }}>{senderInitials(task.sentByName)}</Text>
                          </View>
                          <Body muted>Enviado por {task.sentByName}</Body>
                        </View>}
                        {!!task.description && <TaskDescriptionText value={task.description} compact />}
                        <Body muted>{`${task.assignees.length ? task.assignees.map((person) => person.name).join(", ") : task.assignee}${task.participantName ? ` · ${task.participantName}` : ""}`}</Body>
                        {task.dueDate && <Body muted>{`Prazo: ${dateLabel(task.dueDate)}`}</Body>}
                        {activeBoard.sections.length > 1 && (
                          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 7, paddingTop: 3 }}>
                            {activeBoard.sections.filter((destination) => destination.id !== task.sectionId).map((destination) => (
                              <CompactAction
                                key={destination.id}
                                label={`Mover · ${destination.name}`}
                                disabled={updateTask.isPending}
                                onPress={() => moveTask(task, destination)}
                              />
                            ))}
                          </ScrollView>
                        )}
                      </Pressable>
                    ))}
                  <Action
                    title="Adicionar tarefa"
                    secondary
                    icon="add-outline"
                    onPress={() => router.push({
                      pathname: "/task",
                      params: { boardId: activeBoard.id, sectionId: section.id, initialStatus: section.status },
                    })}
                  />
                </Panel>
              );
            })}
          </>
        )
          )}
        </>
      )}
    </Page>
  );
}
