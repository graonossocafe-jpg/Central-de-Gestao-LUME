import React, { useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Animated,
  FlatList,
  Image,
  Keyboard,
  Linking,
  Modal,
  PanResponder,
  Pressable,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  DeviceEventEmitter,
} from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useAuth } from "@clerk/expo";
import { File as ExpoFile } from "expo-file-system";
import { fetch as expoFetch } from "expo/fetch";
import { launchCameraAsync, launchImageLibraryAsync, requestCameraPermissionsAsync, requestMediaLibraryPermissionsAsync, type ImagePickerAsset } from "expo-image-picker";
import { router } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetDashboardQueryKey,
  getGetLuaVoiceStatusQueryKey,
  getListLuaActionsQueryKey,
  getListTasksQueryKey,
  getGetLuaTodayContextQueryKey,
  readLuaMessageStream,
  useGetLuaTodayContext,
  useCompleteLuaImageUpload,
  useCreateTask,
  useDecideLuaProposal,
  useDeleteLuaImageUpload,
  useGetLuaStatus,
  useGetLuaVoiceStatus,
  useGetMe,
  useListLuaActions,
  useRequestLuaImageUpload,
  useUndoLuaAction,
  useUpdateTask,
  type LuaAction,
  type LuaActionTask,
  type LuaActionProposal,
  type LuaChatMessage,
  type LuaImageInputContentType,
  type LuaStreamEvent,
  type Task,
} from "@workspace/api-client-react";
import { useColors } from "@/hooks/useColors";

type ChatLine = LuaChatMessage & { id: string; proposal?: LuaActionProposal | null; actions?: LuaAction[]; imageUris?: string[] };

let lineSequence = 0;
function lineId() {
  lineSequence += 1;
  return `lua-line-${Date.now()}-${lineSequence}`;
}

type OrbPoint = { x: number; y: number };
const ORB_SIZE = 72;
const TAB_BAR_CLEARANCE = 92;

export function LuaOrb({ onPress, userId }: { onPress: () => void; userId: string }) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const defaultPoint = {
    x: Math.max(insets.left + 10, width - ORB_SIZE - insets.right - 18),
    y: Math.max(insets.top + 12, height - ORB_SIZE - insets.bottom - TAB_BAR_CLEARANCE - 20),
  };
  const point = useRef(new Animated.ValueXY(defaultPoint)).current;
  const pointRef = useRef(defaultPoint);
  const originRef = useRef(defaultPoint);
  const movedRef = useRef(false);
  const suppressPressUntil = useRef(0);
  const [reduceMotion, setReduceMotion] = useState(false);
  const reduceMotionRef = useRef(false);
  reduceMotionRef.current = reduceMotion;
  const boundsRef = useRef({ width, height, insets });
  boundsRef.current = { width, height, insets };

  useEffect(() => {
    let mounted = true;
    const key = `lume-lua-orb:v1:${userId}`;
    const clamp = (saved: OrbPoint) => {
      const { width: w, height: h, insets: safe } = boundsRef.current;
      return {
        x: Math.max(safe.left + 10, Math.min(w - ORB_SIZE - safe.right - 10, saved.x)),
        y: Math.max(safe.top + 10, Math.min(h - ORB_SIZE - safe.bottom - TAB_BAR_CLEARANCE, saved.y)),
      };
    };
    void AsyncStorage.getItem(key).then((raw) => {
      if (!mounted || !raw) return;
      const saved = JSON.parse(raw) as OrbPoint;
      if (!Number.isFinite(saved.x) || !Number.isFinite(saved.y)) return;
      const next = clamp(saved);
      pointRef.current = next;
      point.setValue(next);
    }).catch(() => undefined);
    return () => { mounted = false; };
  }, [point, userId]);

  useEffect(() => {
    const next = {
      x: Math.max(insets.left + 10, Math.min(width - ORB_SIZE - insets.right - 10, pointRef.current.x)),
      y: Math.max(insets.top + 10, Math.min(height - ORB_SIZE - insets.bottom - TAB_BAR_CLEARANCE, pointRef.current.y)),
    };
    pointRef.current = next;
    point.setValue(next);
  }, [height, insets.bottom, insets.left, insets.right, insets.top, point, width]);

  useEffect(() => {
    let subscription: { remove: () => void } | undefined;
    void AccessibilityInfo.isReduceMotionEnabled().then((enabled) => setReduceMotion(enabled)).catch(() => undefined);
    subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduceMotion);
    return () => subscription?.remove();
  }, []);

  const pan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => false,
    onMoveShouldSetPanResponder: (_event, gesture) => Math.hypot(gesture.dx, gesture.dy) > 8,
    onPanResponderGrant: (_event, gesture) => {
      originRef.current = pointRef.current;
      movedRef.current = Math.hypot(gesture.dx, gesture.dy) > 8;
    },
    onPanResponderMove: (_event, gesture) => {
      const { width: w, height: h, insets: safe } = boundsRef.current;
      const next = {
        x: Math.max(safe.left + 10, Math.min(w - ORB_SIZE - safe.right - 10, originRef.current.x + gesture.dx)),
        y: Math.max(safe.top + 10, Math.min(h - ORB_SIZE - safe.bottom - TAB_BAR_CLEARANCE, originRef.current.y + gesture.dy)),
      };
      movedRef.current = true;
      pointRef.current = next;
      point.setValue(next);
    },
    onPanResponderRelease: (_event, gesture) => {
      if (!movedRef.current) return;
      const { width: w, height: h, insets: safe } = boundsRef.current;
      const candidate = {
        x: originRef.current.x + gesture.dx,
        y: originRef.current.y + gesture.dy,
      };
      const safePoint = {
        x: Math.max(safe.left + 10, Math.min(w - ORB_SIZE - safe.right - 10, candidate.x)),
        y: Math.max(safe.top + 10, Math.min(h - ORB_SIZE - safe.bottom - TAB_BAR_CLEARANCE, candidate.y)),
      };
      const edges = [
        { distance: safePoint.x - safe.left, point: { ...safePoint, x: safe.left + 10 } },
        { distance: w - safe.right - ORB_SIZE - safePoint.x, point: { ...safePoint, x: w - safe.right - ORB_SIZE - 10 } },
        { distance: safePoint.y - safe.top, point: { ...safePoint, y: safe.top + 10 } },
        { distance: h - safe.bottom - TAB_BAR_CLEARANCE - ORB_SIZE - safePoint.y, point: { ...safePoint, y: h - safe.bottom - TAB_BAR_CLEARANCE - ORB_SIZE } },
      ];
      const snapped = edges.reduce((best, edge) => edge.distance < best.distance ? edge : best).point;
      pointRef.current = snapped;
      if (reduceMotionRef.current) point.setValue(snapped);
      else Animated.spring(point, { toValue: snapped, useNativeDriver: false, speed: 24, bounciness: 3 }).start();
      suppressPressUntil.current = Date.now() + 350;
      void AsyncStorage.setItem(`lume-lua-orb:v1:${userId}`, JSON.stringify(snapped)).catch(() => undefined);
      movedRef.current = false;
    },
    onPanResponderTerminate: () => { movedRef.current = false; },
  })).current;
  return (
    <Animated.View
      {...pan.panHandlers}
      style={[styles.orbButton, { left: point.x, top: point.y }]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Abrir Lua"
        testID="open-lua"
        hitSlop={8}
        onPress={() => {
          if (Date.now() < suppressPressUntil.current) return;
          onPress();
        }}
        style={({ pressed }) => ({ opacity: pressed ? 0.84 : 1 })}
      >
        <View style={[styles.orbHalo, { borderColor: c.accent }]} />
        <View style={[styles.orbShell, { backgroundColor: c.card, borderColor: c.border }]}>
          <Image
            source={require("../assets/images/moon-mosaic.webp")}
            resizeMode="cover"
            style={styles.moonImage}
            accessibilityIgnoresInvertColors
          />
          <View style={styles.moonShade} pointerEvents="none" />
        </View>
      </Pressable>
    </Animated.View>
  );
}

function LuaGlobalSession({ userId }: { userId: string }) {
  const [visible, setVisible] = useState(false);
  const [initialPrompt, setInitialPrompt] = useState<string | undefined>();
  const openLua = () => {
    setInitialPrompt(undefined);
    setVisible(true);
  };
  useEffect(() => {
    const subscription = DeviceEventEmitter.addListener("lume:open-lua-context", (prompt: unknown) => {
      if (typeof prompt === "string" && prompt.trim()) setInitialPrompt(prompt);
      setVisible(true);
    });
    return () => subscription.remove();
  }, []);
  const openTask = (id: string) => {
    setVisible(false);
    setInitialPrompt(undefined);
    router.push({ pathname: "/task", params: { id } });
  };
  return <>
    <LuaOrb userId={userId} onPress={openLua} />
    <LuaPanel
      visible={visible}
      initialPrompt={initialPrompt}
      onClose={() => { setVisible(false); setInitialPrompt(undefined); }}
      onOpenTask={openTask}
    />
  </>;
}

export function LuaGlobal() {
  const { isLoaded, isSignedIn, userId } = useAuth();
  const status = useGetLuaStatus({ query: { enabled: isLoaded && isSignedIn, retry: false } });
  if (!isLoaded || !isSignedIn || !userId || status.data?.enabled !== true) return null;
  return <LuaGlobalSession key={userId} userId={userId} />;
}

function LuaUndoButton({ action, colors }: { action: LuaAction; colors: ReturnType<typeof useColors> }) {
  const undo = useUndoLuaAction();
  const client = useQueryClient();
  const [done, setDone] = useState(action.undone);
  return <Pressable
    accessibilityRole="button"
    disabled={done || undo.isPending}
    testID={`mobile-lua-undo-${action.id}`}
    onPress={() => undo.mutate({ actionId: action.id }, {
      onSuccess: () => {
        setDone(true);
        void client.invalidateQueries({ queryKey: getListLuaActionsQueryKey() });
        void client.invalidateQueries({ queryKey: getListTasksQueryKey() });
        void client.invalidateQueries({ queryKey: getGetDashboardQueryKey() });
      },
    })}
    style={{ minHeight: 44, minWidth: 96, marginTop: 8, paddingHorizontal: 13, borderRadius: 14, borderWidth: 1, borderColor: "#67412B", backgroundColor: "#322D2A", alignItems: "center", justifyContent: "center" }}
  >
    <Text style={{ color: done ? colors.mutedForeground : "#F7BC50", fontSize: 13, fontWeight: "600" }}>{done ? "Desfeito" : undo.isPending ? "Desfazendo…" : "Desfazer"}</Text>
  </Pressable>;
}

function MessageBubble({ item, colors, onOpenTask }: { item: ChatLine; colors: ReturnType<typeof useColors>; onOpenTask: (id: string) => void }) {
  const user = item.role === "user";
  return (
    <View style={[styles.messageRow, user && styles.userMessageRow]}>
      {!user && <View style={[styles.miniMoon, { borderColor: colors.accent }]}><Ionicons name="moon" size={12} color={colors.accent} /></View>}
      <View style={[
        styles.messageBubble,
        { backgroundColor: user ? "#3A281E" : "#211E1C", borderColor: user ? "#67412B" : "#3F3A36" },
        user && styles.userBubble,
      ]}>
        <Text style={[styles.messageText, { color: "#F0ECE6" }]}>{item.content}</Text>
        {!!item.imageUris?.length && <View style={styles.messageImages}>
          {item.imageUris.map((uri, index) => <Image key={`${item.id}-image-${index}`} source={{ uri }} style={styles.messageImage} />)}
        </View>}
        {item.actions?.map((action) => <View key={action.id} style={{ marginTop: 10, padding: 11, borderRadius: 14, borderWidth: 1, borderColor: "#67412B", backgroundColor: "#322D2A" }}>
          <Text style={{ color: "#F0ECE6", fontSize: 12, lineHeight: 17 }}>{action.title}</Text>
          <Text style={{ color: "#BEB6AD", fontSize: 11, marginTop: 4 }}>Disponível para desfazer por 24 horas.</Text>
          <LuaUndoButton action={action} colors={colors} />
        </View>)}
        {!!item.proposal && <ProposalCard proposal={item.proposal} onOpenTask={onOpenTask} />}
      </View>
    </View>
  );
}

function ProposalCard({ proposal, onOpenTask }: { proposal: LuaActionProposal; onOpenTask: (id: string) => void }) {
  const colors = useColors();
  const client = useQueryClient();
  const me = useGetMe();
  const [result, setResult] = useState<"done" | "error" | "cancelled" | null>(null);
  const [errorText, setErrorText] = useState("");
  const [savedTaskId, setSavedTaskId] = useState<string | null>(null);
  const create = useCreateTask();
  const update = useUpdateTask();
  const decideLuaProposal = useDecideLuaProposal();
  const isPending = create.isPending || update.isPending;
  const canApply = proposal.kind === "organize_day"
    ? proposal.tasks.length >= 1 && proposal.tasks.length <= 5
    : proposal.kind === "create"
      ? Boolean(proposal.boardId && proposal.sectionId)
      : Boolean(proposal.taskId && proposal.version !== null);

  const apply = async () => {
    setResult(null);
    setErrorText("");
    try {
      let firstTaskId: string | null = null;
      if (proposal.kind === "organize_day") {
        if (proposal.tasks.length < 1 || proposal.tasks.length > 5) throw new Error("A proposta precisa ter de uma a cinco tarefas.");
        for (const [index, task] of proposal.tasks.entries()) {
          const saved = await create.mutateAsync({ data: {
            title: task.title,
            description: task.description,
            boardId: task.boardId,
            sectionId: task.sectionId,
            dueDate: task.dueDate,
            dueTime: task.dueTime,
            priority: task.priority,
            status: task.status,
            visibility: "private",
            participantId: me.data?.participantId ?? null,
            idempotencyKey: `${proposal.id}-${index + 1}`,
          } });
          firstTaskId ??= saved.id;
        }
      } else if (proposal.kind === "create") {
        if (!proposal.boardId || !proposal.sectionId) throw new Error("Esta proposta não tem um quadro e uma coluna válidos.");
        const saved = await create.mutateAsync({
          data: {
            title: proposal.title?.trim() || proposal.summary,
            description: proposal.description ?? "",
            boardId: proposal.boardId,
            sectionId: proposal.sectionId,
            dueDate: proposal.dueDate,
            dueTime: proposal.dueTime,
            priority: proposal.priority ?? "medium",
            status: proposal.status ?? "week",
            visibility: "private",
            participantId: me.data?.participantId ?? null,
            idempotencyKey: proposal.id,
          },
        });
        firstTaskId = saved.id;
      } else {
        if (!proposal.taskId || proposal.version === null) throw new Error("Esta proposta não tem os dados necessários.");
        if (proposal.kind === "move") {
          if (!proposal.boardId || !proposal.sectionId) throw new Error("Escolha um destino válido.");
          await update.mutateAsync({ id: proposal.taskId, data: { version: proposal.version, boardId: proposal.boardId, sectionId: proposal.sectionId } });
        } else if (proposal.kind === "archive") {
          await update.mutateAsync({ id: proposal.taskId, data: { version: proposal.version, archived: true } });
        } else {
          await update.mutateAsync({
            id: proposal.taskId,
            data: {
              version: proposal.version,
              ...(proposal.title !== null ? { title: proposal.title } : {}),
              ...(proposal.description !== null ? { description: proposal.description } : {}),
              // The Lua changes the date that shows on the card, which is not always the deadline.
              ...(proposal.dateField === "agenda" ? { agendaDate: proposal.dueDate, agendaTime: proposal.dueTime }
                : proposal.dateField === "planned" ? { plannedDate: proposal.dueDate, plannedTime: proposal.dueTime }
                  : {
                    ...(proposal.dueDate !== null ? { dueDate: proposal.dueDate } : {}),
                    ...(proposal.dueTime !== null ? { dueTime: proposal.dueTime } : {}),
                  }),
              ...(proposal.priority !== null ? { priority: proposal.priority } : {}),
              ...(proposal.status !== null ? { status: proposal.status } : {}),
              ...(proposal.completed === true ? { completed: true } : {}),
            },
          });
        }
        firstTaskId = proposal.taskId;
      }
      await decideLuaProposal.mutateAsync({ proposalId: proposal.id, data: { decision: "confirmed" } }).catch(() => undefined);
      setSavedTaskId(firstTaskId);
      setResult("done");
      void Promise.all([
        client.invalidateQueries({ queryKey: getListTasksQueryKey() }),
        client.invalidateQueries({ queryKey: getGetDashboardQueryKey() }),
      ]);
    } catch (error) {
      setErrorText(error instanceof Error ? error.message : "Não foi possível aplicar a proposta.");
      setResult("error");
    }
  };

  return (
    <View style={[styles.proposal, { borderColor: "#67412B", backgroundColor: "#211E1C" }]}>
      <Text style={[styles.proposalEyebrow, { color: "#F7BC50" }]}>
        {proposal.kind === "create" ? "NOVO PASSO" : proposal.kind === "move" ? "MOVER NO QUADRO" : proposal.kind === "archive" ? "ARQUIVAR TAREFA" : proposal.kind === "organize_day" ? "ORGANIZAR MEU DIA" : "AJUSTAR TAREFA"}
      </Text>
      <Text style={[styles.proposalTitle, { color: colors.foreground }]}>{proposal.title || proposal.summary}</Text>
      {!!proposal.description && <Text style={[styles.proposalDescription, { color: colors.mutedForeground }]}>{proposal.description}</Text>}
      {proposal.kind === "organize_day" ? proposal.tasks.map((task: LuaActionTask, index) => (
        <View key={`${task.boardId}-${index}`} style={[styles.batchTask, { borderColor: colors.border, backgroundColor: colors.card }]}>
          <Text style={[styles.proposalDescription, { color: colors.foreground }]}>{index + 1}. {task.title}</Text>
          <Text style={[styles.proposalMeta, { color: colors.mutedForeground }]}>{task.boardName} · {task.sectionName}{task.dueDate ? ` · ${task.dueDate}${task.dueTime ? ` às ${task.dueTime}` : ""}` : ""}</Text>
        </View>
      )) : <View style={styles.proposalMetaGrid}>
        {!!proposal.boardName && <View style={styles.proposalMetaCell}><Text style={[styles.proposalMetaLabel, { color: colors.mutedForeground }]}>Quadro</Text><Text style={[styles.proposalMeta, { color: colors.foreground }]}>{proposal.boardName}</Text></View>}
        {!!proposal.sectionName && <View style={styles.proposalMetaCell}><Text style={[styles.proposalMetaLabel, { color: colors.mutedForeground }]}>Etapa</Text><Text style={[styles.proposalMeta, { color: colors.foreground }]}>{proposal.sectionName}</Text></View>}
        {!!proposal.dueDate && <View style={styles.proposalMetaCell}><Text style={[styles.proposalMetaLabel, { color: colors.mutedForeground }]}>Data</Text><Text style={[styles.proposalMeta, { color: colors.foreground }]}>{proposal.dueDate}{proposal.dueTime ? ` · ${proposal.dueTime}` : ""}</Text></View>}
      </View>}
      {proposal.kind === "archive" && <Text style={[styles.proposalMeta, { color: colors.mutedForeground }]}>A tarefa será arquivada e sairá do quadro; não será apagada definitivamente.</Text>}
      {result === "cancelled" ? (
        <Text style={[styles.proposalMeta, { color: colors.mutedForeground }]}>Tudo bem. Não apliquei esta proposta.</Text>
      ) : result === "done" ? (
        <View style={styles.successActions}>
          <View style={styles.successLine}><Ionicons name="checkmark-circle" size={18} color={colors.success} /><Text style={[styles.successText, { color: colors.success }]}>{proposal.kind === "archive" ? "Tarefa arquivada" : "Salvo na Central LUME"}</Text></View>
          {!!savedTaskId && (
            <Pressable
              accessibilityRole="button"
              testID={`open-lua-task-${savedTaskId}`}
              onPress={() => onOpenTask(savedTaskId)}
              style={[styles.openTaskButton, { borderColor: colors.border }]}
            >
              <Text style={[styles.openTaskText, { color: colors.primary }]}>Abrir tarefa</Text>
              <Ionicons name="arrow-forward" size={15} color={colors.primary} />
            </Pressable>
          )}
        </View>
      ) : (
        <>
          {!!errorText && <Text accessibilityRole="alert" style={[styles.recoverableError, { color: colors.destructive }]}>{errorText} Tente novamente.</Text>}
          {!canApply && <Text style={[styles.proposalMeta, { color: colors.mutedForeground }]}>Esta proposta não tem os dados necessários para ser aplicada.</Text>}
          <View style={styles.proposalActions}>
            <Pressable
              accessibilityRole="button"
              testID={`apply-lua-proposal-${proposal.id}`}
              disabled={!canApply || isPending}
              onPress={() => void apply()}
              style={({ pressed }) => [styles.applyButton, { backgroundColor: "#F28136", opacity: !canApply || isPending ? 0.55 : pressed ? 0.8 : 1 }]}
            >
              <Text style={[styles.applyText, { color: "#211E1C" }]}>{isPending ? "Salvando no servidor…" : result === "error" ? "Tentar novamente" : proposal.kind === "archive" ? "Apagar esta tarefa" : "Confirmar"}</Text>
            </Pressable>
            {result !== "error" && <Pressable
              accessibilityRole="button"
              testID={`cancel-lua-proposal-${proposal.id}`}
              disabled={isPending}
              onPress={() => {
                void decideLuaProposal.mutateAsync({ proposalId: proposal.id, data: { decision: "cancelled" } }).catch(() => undefined);
                setResult("cancelled");
              }}
              style={[styles.cancelProposalButton, { borderColor: colors.border }]}
            >
              <Text style={[styles.cancelProposalText, { color: colors.mutedForeground }]}>Cancelar</Text>
            </Pressable>}
          </View>
        </>
      )}
    </View>
  );
}

type LuaPickedImage = {
  id: string;
  uri: string;
  name: string;
  contentType: string;
  size: number;
  uploadId?: string;
  uploadUrl?: string;
  uploaded?: boolean;
};

export function LuaPanel({ visible, onClose, onOpenTask, initialPrompt }: { visible: boolean; onClose: () => void; onOpenTask: (id: string) => void; initialPrompt?: string }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const inputRef = useRef<any>(null);
  const [messages, setMessages] = useState<ChatLine[]>([]);
  const [draft, setDraft] = useState("");
  const [sendError, setSendError] = useState(false);
  const [retryText, setRetryText] = useState("");
  const [sending, setSending] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [images, setImages] = useState<LuaPickedImage[]>([]);
  const historyRef = useRef<ChatLine[]>([]);
  const conversationIdRef = useRef<string | null>(null);
  if (!conversationIdRef.current) conversationIdRef.current = lineId();
  const sendingRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const me = useGetMe();
  const voiceStatus = useGetLuaVoiceStatus({
    query: { enabled: me.data?.role === "participant", queryKey: getGetLuaVoiceStatusQueryKey(), retry: false },
  });
  const actionHistory = useListLuaActions({ query: { enabled: visible, queryKey: getListLuaActionsQueryKey() } });
  const client = useQueryClient();
  // Prefetch: when the Lua opens, she already knows the person's day (server cache of 60 s).
  const todayContext = useGetLuaTodayContext({
    query: { enabled: visible, queryKey: getGetLuaTodayContextQueryKey(), staleTime: 50_000, retry: false },
  });
  // Optimistic screen: what the Lua does on request shows up right away and is reconciled with the server.
  const optimisticCompleteRef = useRef(new Map<string, string>());
  const applyOptimisticLuaEvent = (event: LuaStreamEvent) => {
    if (event.type === "action_started" && event.actionKind === "create" && event.title) {
      setStatusMessage(`Criando “${event.title}”…`);
    }
    if (event.type === "action_started" && event.actionKind === "complete" && event.taskId && event.tempId) {
      const taskId = event.taskId;
      const tempId = event.tempId;
      client.setQueriesData<Task[]>({ queryKey: getListTasksQueryKey() }, (old) => {
        if (!Array.isArray(old)) return old;
        const current = old.find((item) => item.id === taskId);
        if (current) optimisticCompleteRef.current.set(tempId, current.status);
        return old.map((item) => item.id === taskId ? { ...item, status: "done" } : item);
      });
    }
    if (event.type === "action_completed") {
      if (event.task) {
        const task = event.task as Task;
        client.setQueriesData<Task[]>({ queryKey: getListTasksQueryKey() }, (old) => {
          if (!Array.isArray(old)) return old;
          return old.some((item) => item.id === task.id)
            ? old.map((item) => item.id === task.id ? task : item)
            : [task, ...old];
        });
      }
      if (event.tempId) optimisticCompleteRef.current.delete(event.tempId);
      void client.invalidateQueries({ queryKey: getListTasksQueryKey() });
      void client.invalidateQueries({ queryKey: getListLuaActionsQueryKey() });
      void client.invalidateQueries({ queryKey: getGetLuaTodayContextQueryKey() });
      void client.invalidateQueries({ queryKey: getGetDashboardQueryKey() });
    }
    if (event.type === "action_failed") {
      const previousStatus = event.tempId ? optimisticCompleteRef.current.get(event.tempId) : undefined;
      if (event.tempId && previousStatus && event.taskId) {
        const taskId = event.taskId;
        client.setQueriesData<Task[]>({ queryKey: getListTasksQueryKey() }, (old) => Array.isArray(old)
          ? old.map((item) => item.id === taskId ? { ...item, status: previousStatus as Task["status"] } : item)
          : old);
        optimisticCompleteRef.current.delete(event.tempId);
      }
      void client.invalidateQueries({ queryKey: getListTasksQueryKey() });
    }
  };
  const [voiceNoticeOpen, setVoiceNoticeOpen] = useState(false);
  const webAppUrl = process.env.EXPO_PUBLIC_DOMAIN ? `https://${process.env.EXPO_PUBLIC_DOMAIN}/app` : null;
  const uploadImage = useRequestLuaImageUpload();
  const completeImage = useCompleteLuaImageUpload();
  const deleteImage = useDeleteLuaImageUpload();
  useEffect(() => {
    if (visible && initialPrompt) setDraft(initialPrompt);
  }, [initialPrompt, visible]);

  const submitMessage = async (raw: string, retry = false) => {
    const message = raw.trim() || (images.length ? "Pode me ajudar a organizar o que aparece nesta imagem?" : "");
    if (!message || sendingRef.current) return;
    const previous = historyRef.current;
    let assistantId: string;
    let history: LuaChatMessage[];
    if (!retry) {
      const userLine: ChatLine = { id: lineId(), role: "user", content: message, imageUris: images.map((image) => image.uri) };
      assistantId = lineId();
      history = previous.filter((line) => line.content.trim()).slice(-11).map(({ role, content }) => ({ role, content }));
      const next = [...previous, userLine, { id: assistantId, role: "assistant" as const, content: "" }];
      historyRef.current = next;
      setMessages(next);
      setDraft("");
    } else {
      const placeholder = previous[previous.length - 1];
      assistantId = placeholder?.role === "assistant" ? placeholder.id : lineId();
      history = previous.slice(0, -2).filter((line) => line.content.trim()).slice(-11).map(({ role, content }) => ({ role, content }));
      const next = [...previous.slice(0, -1), { id: assistantId, role: "assistant" as const, content: "" }];
      historyRef.current = next;
      setMessages(next);
    }
    sendingRef.current = true;
    setSending(true);
    setSendError(false);
    setRetryText(message);
    setStatusMessage("Estou aqui, acompanhando…");
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const imageIds: string[] = [];
      for (const image of images) {
        if (controller.signal.aborted) throw new Error("cancelled");
        if (image.uploaded && image.uploadId) {
          imageIds.push(image.uploadId);
          continue;
        }
        let uploadId = image.uploadId;
        let uploadUrl = image.uploadUrl;
        try {
          if (!uploadId || !uploadUrl) {
            const file = new ExpoFile(image.uri);
            const size = image.size || file.size;
            if (size < 1 || size > 10 * 1024 * 1024) throw new Error("Escolha imagens de até 10 MB.");
            const upload = await uploadImage.mutateAsync({ data: { name: image.name, size, contentType: image.contentType as LuaImageInputContentType } });
            uploadId = upload.id;
            uploadUrl = upload.uploadUrl;
            setImages((old) => old.map((item) => item.id === image.id ? { ...item, uploadId, uploadUrl, size } : item));
          }
          const file = new ExpoFile(image.uri);
          const uploaded = await expoFetch(uploadUrl, {
            method: "PUT",
            headers: { "Content-Type": image.contentType },
            body: file,
            signal: controller.signal,
          });
          if (!uploaded.ok) throw new Error("Não foi possível enviar uma imagem.");
          await completeImage.mutateAsync({ id: uploadId });
          setImages((old) => old.map((item) => item.id === image.id ? { ...item, uploadId, uploadUrl, uploaded: true } : item));
          imageIds.push(uploadId);
        } catch (error) {
          if (uploadId) await deleteImage.mutateAsync({ id: uploadId }).catch(() => undefined);
          setImages((old) => old.map((item) => item.id === image.id ? { ...item, uploadId: undefined, uploadUrl: undefined, uploaded: false } : item));
          throw error;
        }
      }
      const response = await readLuaMessageStream({
        message,
        conversationId: conversationIdRef.current!,
        history,
        ...(imageIds.length ? { imageIds } : {}),
        ...(todayContext.data?.contextId ? { todayContextId: todayContext.data.contextId } : {}),
      }, (event: LuaStreamEvent) => {
        applyOptimisticLuaEvent(event);
        if (event.type === "status") setStatusMessage(event.message ?? "Estou aqui, acompanhando…");
        if (event.type === "delta" && event.text) {
          const next = historyRef.current.map((line) => line.id === assistantId ? { ...line, content: line.content + event.text } : line);
          historyRef.current = next;
          setMessages(next);
        }
        if (event.type === "replace") {
          const next = historyRef.current.map((line) => line.id === assistantId ? { ...line, content: event.text ?? "" } : line);
          historyRef.current = next;
          setMessages(next);
        }
      }, controller.signal, expoFetch);
      const next = historyRef.current.map((line) => line.id === assistantId
        ? { ...line, content: response.message, proposal: response.proposal, actions: response.actions }
        : line);
      historyRef.current = next;
      setMessages(next);
      void client.invalidateQueries({ queryKey: getListLuaActionsQueryKey() });
      setImages([]);
      setRetryText("");
    } catch {
      if (optimisticCompleteRef.current.size) {
        optimisticCompleteRef.current.clear();
        void client.invalidateQueries({ queryKey: getListTasksQueryKey() });
      }
      if (!controller.signal.aborted) setSendError(true);
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      sendingRef.current = false;
      setSending(false);
      setStatusMessage("");
    }
  };

  const handleClose = () => {
    abortRef.current?.abort();
    Keyboard.dismiss();
    onClose();
  };

  const addAssets = (assets: ImagePickerAsset[]) => {
    const available = Math.max(0, 3 - images.length);
    const accepted: LuaPickedImage[] = [];
    for (const [index, asset] of assets.slice(0, available).entries()) {
      const uri = asset.uri;
      const contentType = (asset.mimeType ?? (uri.toLowerCase().endsWith(".png") ? "image/png" : uri.toLowerCase().endsWith(".webp") ? "image/webp" : "image/jpeg")) as LuaImageInputContentType;
      let size = asset.fileSize ?? 0;
      try { size ||= new ExpoFile(uri).size; } catch { /* The server validates size after the private upload. */ }
      if (!["image/jpeg", "image/png", "image/webp"].includes(contentType) || size > 10 * 1024 * 1024) {
        Alert.alert("Confira a imagem", "Escolha JPEG, PNG ou WebP de até 10 MB.");
        continue;
      }
      const extension = contentType === "image/png" ? "png" : contentType === "image/webp" ? "webp" : "jpg";
      accepted.push({
        id: lineId(),
        uri,
        name: asset.fileName || `imagem-${index + 1}.${extension}`,
        contentType,
        size,
      });
    }
    if (assets.length > available) Alert.alert("Até três imagens", "Você pode anexar até três imagens por mensagem.");
    if (accepted.length) setSendError(false);
    setImages((old) => [...old, ...accepted]);
  };

  const chooseImages = async () => {
    const permission = await requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert("Acesso às fotos", "Permita o acesso à galeria para escolher uma imagem.");
      return;
    }
    const result = await launchImageLibraryAsync({ mediaTypes: ["images"], allowsMultipleSelection: true, selectionLimit: Math.max(1, 3 - images.length), quality: 0.9 });
    if (!result.canceled) addAssets(result.assets);
  };

  const takePhoto = async () => {
    const permission = await requestCameraPermissionsAsync();
    if (!permission.granted) {
      Alert.alert("Acesso à câmera", "Permita o acesso à câmera para tirar uma foto.");
      return;
    }
    const result = await launchCameraAsync({ mediaTypes: ["images"], quality: 0.9 });
    if (!result.canceled) addAssets(result.assets);
  };

  const removeImage = (id: string) => {
    const selected = images.find((image) => image.id === id);
    if (selected?.uploadId) void deleteImage.mutateAsync({ id: selected.uploadId }).catch(() => undefined);
    setImages((old) => old.filter((image) => image.id !== id));
  };

  const renderLine = ({ item }: { item: ChatLine }) => <MessageBubble item={item} colors={colors} onOpenTask={onOpenTask} />;
  const shownActionIds = new Set(messages.flatMap((line) => (line.actions ?? []).map((action) => action.id)));
  const recentActions = (actionHistory.data ?? []).filter((action) => !shownActionIds.has(action.id)).slice(0, 3);
  const quickPrompts = [
    { title: "Me lembra de algo", icon: "alarm-outline" as const },
    { title: "Tô travado", prompt: "Travei", icon: "pause-outline" as const },
    { title: "Organizar meu dia", icon: "calendar-outline" as const },
  ];

  return (
    <Modal
      visible={visible}
      transparent={false}
      animationType="none"
      presentationStyle="fullScreen"
      onRequestClose={handleClose}
      onShow={() => { requestAnimationFrame(() => inputRef.current?.focus()); }}
      statusBarTranslucent
    >
      <View style={[styles.modalRoot, { backgroundColor: "#161413", paddingTop: insets.top }]}>
        <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={0} style={styles.keyboardRoot}>
          <View accessibilityViewIsModal style={[
            styles.panel,
            {
              backgroundColor: "#161413",
              borderColor: "#3F3A36",
              paddingBottom: Math.max(insets.bottom, 14),
            },
          ]}>
            <View style={styles.panelHeader}>
              <View style={styles.headerTitleGroup}>
                <View style={[styles.headerMoon, { borderColor: "#F7BC50" }]}>
                  <Image source={require("../assets/images/moon-mosaic.webp")} resizeMode="cover" style={styles.headerMoonImage} accessibilityIgnoresInvertColors />
                </View>
                <View style={{ gap: 2 }}>
                  <Text style={[styles.panelTitle, { color: colors.foreground }]}>Lua</Text>
                  <Text style={[styles.panelSubhead, { color: colors.mutedForeground }]}>Sempre por aqui</Text>
                </View>
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                {voiceStatus.data?.available && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Ligar para a Lua"
                    testID="mobile-call-lua"
                    onPress={() => setVoiceNoticeOpen((open) => !open)}
                    hitSlop={10}
                    style={[styles.closeButton, { backgroundColor: "#322D2A", borderWidth: 1, borderColor: "#67412B" }]}
                  >
                    <Ionicons name="call-outline" size={18} color="#F7BC50" />
                  </Pressable>
                )}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Fechar Lua"
                  testID="close-lua"
                  onPress={handleClose}
                  hitSlop={12}
                  style={[styles.closeButton, { backgroundColor: "#322D2A", borderWidth: 1, borderColor: "#3F3A36" }]}
                >
                  <Ionicons name="close" size={21} color="#F0ECE6" />
                </Pressable>
              </View>
            </View>
            {voiceStatus.data?.available && voiceNoticeOpen && (
              <View style={{ marginHorizontal: 3, marginBottom: 10, padding: 14, borderRadius: 18, borderWidth: 1, borderColor: "#3F3A36", backgroundColor: "#211E1C", gap: 8 }}>
                <Text style={{ color: colors.foreground, fontSize: 13, lineHeight: 18 }}>
                  A ligação com a Lua está disponível pelo navegador.
                </Text>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                  {webAppUrl && (
                    <Pressable
                      accessibilityRole="link"
                      testID="open-lua-voice-web"
                      onPress={() => { void Linking.openURL(webAppUrl).catch(() => undefined); }}
                      style={{ minHeight: 44, paddingHorizontal: 14, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: "#F28136" }}
                    >
                      <Text style={{ color: colors.primaryForeground, fontSize: 12, fontWeight: "600" }}>Abrir no navegador</Text>
                    </Pressable>
                  )}
                  <Pressable accessibilityRole="button" onPress={() => setVoiceNoticeOpen(false)}>
                    <Text style={{ color: colors.mutedForeground, fontSize: 12 }}>Fechar aviso</Text>
                  </Pressable>
                </View>
              </View>
            )}
            <View style={[styles.divider, { backgroundColor: "#3F3A36" }]} />
            <FlatList
              style={{ flex: 1 }}
              data={[...messages].reverse()}
              keyExtractor={(item) => item.id}
              renderItem={renderLine}
              inverted={messages.length > 0}
              scrollEnabled={messages.length > 0}
              keyboardDismissMode="interactive"
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.messageList}
              ListHeaderComponent={sending ? <View style={styles.typingRow}><View style={[styles.typingDot, { backgroundColor: colors.accent }]} /><Text style={[styles.typingText, { color: colors.mutedForeground }]}>{statusMessage}</Text></View> : undefined}
              ListEmptyComponent={
                <View style={styles.emptyChat}>
                  <Text style={[styles.emptyTitle, { color: colors.foreground }]}>Oi, estou por aqui.</Text>
                  <Text style={[styles.emptyDescription, { color: colors.mutedForeground }]}>O que você gostaria de organizar hoje?</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.quickPrompts} contentContainerStyle={styles.quickPromptContent}>
                    {quickPrompts.map((prompt) => (
                      <Pressable
                        key={prompt.title}
                        accessibilityRole="button"
                        disabled={sending}
                        testID={`lua-prompt-${prompt.prompt ? "stuck" : prompt.title === "Organizar meu dia" ? "organize-day" : "reminder"}`}
                        onPress={() => void submitMessage(prompt.prompt ?? prompt.title)}
                        style={({ pressed }) => [styles.promptButton, { borderColor: "#3F3A36", backgroundColor: "#211E1C", opacity: sending ? 0.5 : pressed ? 0.75 : 1 }]}
                      >
                          <Ionicons name={prompt.icon} size={17} color="#F28136" />
                        <Text style={[styles.promptText, { color: colors.foreground }]}>{prompt.title}</Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                </View>
              }
            />
            {recentActions.length > 0 && <View style={{ paddingHorizontal: 10, paddingVertical: 8, gap: 6, borderTopWidth: 1, borderTopColor: "#3F3A36", backgroundColor: "#1C1A18" }}>
              <Text style={{ color: "#F7BC50", fontSize: 10, fontWeight: "700", letterSpacing: 1 }}>AÇÕES RECENTES</Text>
              {recentActions.map((action) => <View key={action.id} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <Text numberOfLines={1} style={{ flex: 1, color: colors.foreground, fontSize: 12 }}>{action.title}</Text>
                <LuaUndoButton action={action} colors={colors} />
              </View>)}
            </View>}
            {sendError && (
              <View style={styles.sendErrorRow}>
                <Text accessibilityRole="alert" style={[styles.sendErrorText, { color: colors.destructive }]}>Não foi possível conversar agora. Suas imagens continuam anexadas.</Text>
                <Pressable accessibilityRole="button" onPress={() => void submitMessage(retryText, true)} disabled={sending}>
                  <Text style={[styles.retryText, { color: colors.primary }]}>Tentar de novo</Text>
                </Pressable>
              </View>
            )}
            {messages.length > 0 && (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.inlinePrompts} contentContainerStyle={styles.inlinePromptContent}>
                {quickPrompts.map((prompt) => (
                  <Pressable key={prompt.title} accessibilityRole="button" disabled={sending} onPress={() => void submitMessage(prompt.title)} style={[styles.inlinePrompt, { borderColor: "#3F3A36" }]}>
                    <Text style={[styles.inlinePromptText, { color: "#F28136" }]}>{prompt.title}</Text>
                  </Pressable>
                ))}
              </ScrollView>
            )}
            {images.length > 0 && <View style={styles.imageStrip} accessibilityLabel="Imagens anexadas">
              {images.map((image) => <View key={image.id} style={styles.imagePreview}>
                <Image source={{ uri: image.uri }} style={[styles.imageThumbnail, { borderColor: colors.border }]} />
                <Pressable accessibilityRole="button" accessibilityLabel={`Remover ${image.name}`} onPress={() => removeImage(image.id)} style={[styles.removeImageButton, { backgroundColor: colors.background, borderColor: colors.border }]}>
                  <Ionicons name="close" size={13} color={colors.foreground} />
                </Pressable>
              </View>)}
            </View>}
            <View style={[styles.composer, { borderColor: "#3F3A36", backgroundColor: "#211E1C" }]}>
              <Pressable accessibilityRole="button" accessibilityLabel="Escolher fotos" testID="lua-choose-photos" disabled={sending || images.length >= 3} onPress={() => void chooseImages()} style={styles.attachButton}>
                <Ionicons name="images-outline" size={19} color="#F28136" />
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="Tirar foto" testID="lua-take-photo" disabled={sending || images.length >= 3} onPress={() => void takePhoto()} style={styles.attachButton}>
                <Ionicons name="camera-outline" size={19} color="#F28136" />
              </Pressable>
              <TextInput
                ref={inputRef}
                accessibilityLabel="Mensagem para Lua"
                testID="lua-message-input"
                value={draft}
                onChangeText={setDraft}
                placeholder="Escreva para Lua…"
                placeholderTextColor="#BCB2A9"
                multiline
                maxLength={1200}
                blurOnSubmit
                returnKeyType="send"
                onSubmitEditing={() => {
                  void submitMessage(draft);
                  requestAnimationFrame(() => inputRef.current?.focus());
                }}
                style={[styles.input, { color: "#F0ECE6" }]}
              />
              <Pressable accessibilityRole="button" accessibilityLabel="Gravação de voz indisponível no app" disabled style={[styles.attachButton, { opacity: 0.38 }]}>
                <Ionicons name="mic-outline" size={19} color={colors.mutedForeground} />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Enviar mensagem"
                testID="send-lua-message"
                disabled={(!draft.trim() && images.length === 0) || sending}
                onPress={() => void submitMessage(draft)}
                style={({ pressed }) => [styles.sendButton, { backgroundColor: "#F28136", opacity: (!draft.trim() && images.length === 0) || sending ? 0.4 : pressed ? 0.78 : 1 }]}
              >
                <Ionicons name={sending ? "hourglass-outline" : "arrow-up"} size={19} color="#211E1C" />
              </Pressable>
            </View>
            <Text style={[styles.credit, { color: colors.mutedForeground }]}>Imagem lunar · NASA/GSFC/SVS</Text>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  orbButton: { position: "absolute", width: 72, height: 72, alignItems: "center", justifyContent: "center", zIndex: 999 },
  orbHalo: { position: "absolute", width: 68, height: 68, borderRadius: 34, borderWidth: 1, opacity: 0.34 },
  orbShell: { width: 58, height: 58, borderRadius: 29, borderWidth: 1, padding: 3, overflow: "hidden", shadowColor: "#F28136", shadowOpacity: 0.22, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 5 },
  moonImage: { width: "100%", height: "100%", borderRadius: 26 },
  moonShade: { ...StyleSheet.absoluteFill, borderRadius: 29, backgroundColor: "rgba(20, 22, 26, 0.13)", borderLeftWidth: 6, borderLeftColor: "rgba(20, 22, 26, 0.42)", borderTopWidth: 2, borderTopColor: "rgba(255, 250, 232, 0.22)" },
  modalRoot: { flex: 1, justifyContent: "flex-end" },
  keyboardRoot: { flex: 1, justifyContent: "flex-end" },
  panel: { flex: 1, width: "100%", borderRadius: 0, borderTopWidth: 1, paddingTop: 5, paddingHorizontal: 19, overflow: "hidden" },
  grabber: { width: 38, height: 4, borderRadius: 2, alignSelf: "center", marginBottom: 14, opacity: 0.75 },
  panelHeader: { minHeight: 53, flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 13 },
  headerTitleGroup: { flexDirection: "row", alignItems: "center", gap: 11 },
  headerMoon: { width: 40, height: 40, borderRadius: 20, overflow: "hidden", borderWidth: 1, padding: 2 },
  headerMoonImage: { width: "100%", height: "100%", borderRadius: 18 },
  panelTitle: { fontFamily: "Fraunces_500Medium", fontSize: 23, lineHeight: 27 },
  panelSubhead: { fontFamily: "Manrope_400Regular", fontSize: 11 },
  closeButton: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  divider: { height: StyleSheet.hairlineWidth, marginBottom: 5 },
  messageList: { flexGrow: 1, paddingTop: 12, paddingBottom: 10 },
  messageRow: { flexDirection: "row", alignItems: "flex-end", gap: 8, marginVertical: 6, paddingRight: 20 },
  userMessageRow: { justifyContent: "flex-end", paddingRight: 0, paddingLeft: 28 },
  miniMoon: { width: 23, height: 23, borderRadius: 12, borderWidth: 1, alignItems: "center", justifyContent: "center", marginBottom: 2 },
  messageBubble: { maxWidth: "92%", borderTopLeftRadius: 18, borderTopRightRadius: 18, borderBottomLeftRadius: 5, borderBottomRightRadius: 18, borderWidth: 1, paddingHorizontal: 13, paddingVertical: 10 },
  userBubble: { borderBottomLeftRadius: 18, borderBottomRightRadius: 5 },
  messageText: { fontFamily: "Manrope_400Regular", fontSize: 13, lineHeight: 20 },
  messageImages: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 8 },
  messageImage: { width: 120, height: 90, borderRadius: 10 },
  emptyChat: { flex: 1, justifyContent: "center", paddingVertical: 24, gap: 10 },
  emptyTitle: { fontFamily: "Fraunces_500Medium", fontSize: 24, lineHeight: 30 },
  emptyDescription: { fontFamily: "Manrope_400Regular", fontSize: 13, lineHeight: 20, maxWidth: 310 },
  quickPrompts: { flexGrow: 0, marginTop: 8 },
  quickPromptContent: { flexDirection: "row", gap: 9, paddingRight: 4 },
  promptButton: { minHeight: 48, flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 12, borderRadius: 24, borderWidth: 1 },
  promptText: { fontFamily: "Manrope_600SemiBold", fontSize: 12 },
  proposal: { borderWidth: 1, borderRadius: 18, padding: 12, marginTop: 10, gap: 8 },
  proposalEyebrow: { fontFamily: "monospace", fontSize: 11, letterSpacing: 1.2 },
  proposalTitle: { fontFamily: "Manrope_700Bold", fontSize: 13, lineHeight: 19 },
  proposalDescription: { fontFamily: "Manrope_400Regular", fontSize: 11, lineHeight: 17 },
  proposalMeta: { fontFamily: "Manrope_500Medium", fontSize: 10, lineHeight: 15 },
  proposalMetaGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 3 },
  proposalMetaCell: { minWidth: "46%", flex: 1, borderWidth: 1, borderColor: "#3F3A36", borderRadius: 12, backgroundColor: "#161413", padding: 9, gap: 3 },
  proposalMetaLabel: { fontFamily: "Manrope_500Medium", fontSize: 9, letterSpacing: 0.5 },
  batchTask: { borderWidth: 1, borderRadius: 10, padding: 8, gap: 4 },
  proposalActions: { flexDirection: "row", gap: 8, marginTop: 4 },
  applyButton: { minHeight: 52, flex: 1, borderRadius: 16, alignItems: "center", justifyContent: "center", paddingHorizontal: 10 },
  applyText: { fontFamily: "Manrope_700Bold", fontSize: 12 },
  cancelProposalButton: { minHeight: 52, flex: 1, borderWidth: 1, borderRadius: 16, alignItems: "center", justifyContent: "center" },
  cancelProposalText: { fontFamily: "Manrope_600SemiBold", fontSize: 11 },
  successLine: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 5 },
  successText: { fontFamily: "Manrope_700Bold", fontSize: 12 },
  successActions: { gap: 9 },
  openTaskButton: { minHeight: 40, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 3 },
  openTaskText: { fontFamily: "Manrope_700Bold", fontSize: 12 },
  recoverableError: { fontFamily: "Manrope_500Medium", fontSize: 11, lineHeight: 16 },
  typingRow: { flexDirection: "row", gap: 8, alignItems: "center", paddingLeft: 31, paddingVertical: 8 },
  typingDot: { width: 6, height: 6, borderRadius: 3 },
  typingText: { fontFamily: "Manrope_400Regular", fontSize: 11 },
  sendErrorRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingBottom: 8 },
  sendErrorText: { fontFamily: "Manrope_500Medium", fontSize: 11 },
  retryText: { fontFamily: "Manrope_700Bold", fontSize: 11 },
  inlinePrompts: { flexGrow: 0, marginBottom: 8 },
  inlinePromptContent: { flexDirection: "row", alignItems: "center", gap: 7, paddingRight: 4 },
  inlinePrompt: { minHeight: 44, justifyContent: "center", paddingHorizontal: 12, paddingVertical: 7, borderRadius: 24, borderWidth: 1 },
  inlinePromptText: { fontFamily: "Manrope_600SemiBold", fontSize: 10 },
  composer: { minHeight: 58, borderWidth: 1, borderRadius: 29, paddingLeft: 8, paddingRight: 7, paddingVertical: 6, flexDirection: "row", alignItems: "center", gap: 2 },
  attachButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  imageStrip: { flexDirection: "row", gap: 8, paddingBottom: 7 },
  imagePreview: { position: "relative", width: 58, height: 58 },
  imageThumbnail: { width: 58, height: 58, borderWidth: 1, borderRadius: 10 },
  removeImageButton: { position: "absolute", top: -4, right: -4, width: 20, height: 20, borderWidth: 1, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  input: { flex: 1, maxHeight: 92, minHeight: 36, paddingTop: 9, paddingBottom: 7, fontFamily: "Manrope_400Regular", fontSize: 13, lineHeight: 19 },
  sendButton: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  credit: { textAlign: "center", marginTop: 7, fontFamily: "Manrope_400Regular", fontSize: 9, letterSpacing: 0.15 },
});
