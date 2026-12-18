import React, { useEffect, useRef, useState } from "react";
import {
  FlatList,
  Image,
  Keyboard,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetDashboardQueryKey,
  getListTasksQueryKey,
  useCreateTask,
  useGetMe,
  useSendLuaMessage,
  useUpdateTask,
  type LuaActionProposal,
  type LuaChatMessage,
} from "@workspace/api-client-react";
import { useColors } from "@/hooks/useColors";

type ChatLine = LuaChatMessage & { id: string; proposal?: LuaActionProposal | null };

let lineSequence = 0;
function lineId() {
  lineSequence += 1;
  return `lua-line-${Date.now()}-${lineSequence}`;
}

export function LuaOrb({ onPress }: { onPress: () => void }) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Abrir Lua"
      testID="open-lua"
      onPress={onPress}
      style={({ pressed }) => [
        styles.orbButton,
        { right: 22, bottom: insets.bottom + 100, opacity: pressed ? 0.84 : 1 },
      ]}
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
  );
}

function MessageBubble({ item, colors, onOpenTask }: { item: ChatLine; colors: ReturnType<typeof useColors>; onOpenTask: (id: string) => void }) {
  const user = item.role === "user";
  return (
    <View style={[styles.messageRow, user && styles.userMessageRow]}>
      {!user && <View style={[styles.miniMoon, { borderColor: colors.accent }]}><Ionicons name="moon" size={12} color={colors.accent} /></View>}
      <View style={[
        styles.messageBubble,
        { backgroundColor: user ? colors.primary : colors.card, borderColor: user ? colors.primary : colors.border },
      ]}>
        <Text style={[styles.messageText, { color: user ? colors.primaryForeground : colors.foreground }]}>{item.content}</Text>
        {!!item.proposal && <ProposalCard proposal={item.proposal} onOpenTask={onOpenTask} />}
      </View>
    </View>
  );
}

function ProposalCard({ proposal, onOpenTask }: { proposal: LuaActionProposal; onOpenTask: (id: string) => void }) {
  const colors = useColors();
  const client = useQueryClient();
  const me = useGetMe();
  const [result, setResult] = useState<"done" | "error" | null>(null);
  const [errorText, setErrorText] = useState("");
  const [savedTaskId, setSavedTaskId] = useState<string | null>(null);
  const create = useCreateTask({
    mutation: {
      onSuccess: (task) => {
        setSavedTaskId(task.id);
        setResult("done");
        void Promise.all([
          client.invalidateQueries({ queryKey: getListTasksQueryKey() }),
          client.invalidateQueries({ queryKey: getGetDashboardQueryKey() }),
        ]);
      },
      onError: (error) => {
        setErrorText(error instanceof Error ? error.message : "Não foi possível aplicar a proposta.");
        setResult("error");
      },
    },
  });
  const update = useUpdateTask({
    mutation: {
      onSuccess: (task) => {
        setSavedTaskId(task.id);
        setResult("done");
        void Promise.all([
          client.invalidateQueries({ queryKey: getListTasksQueryKey() }),
          client.invalidateQueries({ queryKey: getGetDashboardQueryKey() }),
        ]);
      },
      onError: (error) => {
        setErrorText(error instanceof Error ? error.message : "Não foi possível aplicar a proposta.");
        setResult("error");
      },
    },
  });
  const isPending = create.isPending || update.isPending;
  const canApply = proposal.kind === "create" || (!!proposal.taskId && proposal.version !== null);

  const apply = () => {
    setResult(null);
    setErrorText("");
    if (proposal.kind === "create") {
      create.mutate({
        data: {
          title: proposal.title?.trim() || proposal.summary,
          description: proposal.description ?? "",
          boardId: proposal.boardId,
          sectionId: proposal.sectionId,
          ...(proposal.dueDate ? { dueDate: proposal.dueDate } : {}),
          ...(proposal.priority ? { priority: proposal.priority } : {}),
          ...(proposal.status ? { status: proposal.status } : {}),
          visibility: "private",
          participantId: me.data?.participantId ?? null,
          idempotencyKey: proposal.id,
        },
      });
      return;
    }
    if (!proposal.taskId || proposal.version === null) return;
    if (proposal.kind === "move") {
      update.mutate({
        id: proposal.taskId,
        data: { version: proposal.version, boardId: proposal.boardId, sectionId: proposal.sectionId },
      });
      return;
    }
    update.mutate({
      id: proposal.taskId,
      data: {
        version: proposal.version,
        ...(proposal.title !== null ? { title: proposal.title } : {}),
        ...(proposal.description !== null ? { description: proposal.description } : {}),
        ...(proposal.dueDate !== null ? { dueDate: proposal.dueDate } : {}),
        ...(proposal.priority !== null ? { priority: proposal.priority } : {}),
        ...(proposal.status !== null ? { status: proposal.status } : {}),
      },
    });
  };

  return (
    <View style={[styles.proposal, { borderColor: colors.accent, backgroundColor: colors.background }]}>
      <Text style={[styles.proposalEyebrow, { color: colors.accent }]}>
        {proposal.kind === "create" ? "NOVO PASSO" : proposal.kind === "move" ? "MOVER NO QUADRO" : "AJUSTAR TAREFA"}
      </Text>
      <Text style={[styles.proposalTitle, { color: colors.foreground }]}>{proposal.title || proposal.summary}</Text>
      {!!proposal.description && <Text style={[styles.proposalDescription, { color: colors.mutedForeground }]}>{proposal.description}</Text>}
      <Text style={[styles.proposalMeta, { color: colors.mutedForeground }]}>{proposal.boardName} · {proposal.sectionName}</Text>
      {result === "done" ? (
        <View style={styles.successActions}>
          <View style={styles.successLine}><Ionicons name="checkmark-circle" size={18} color={colors.success} /><Text style={[styles.successText, { color: colors.success }]}>Salvo na Central LUME</Text></View>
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
          <Pressable
            accessibilityRole="button"
            testID={`apply-lua-proposal-${proposal.id}`}
            disabled={!canApply || isPending}
            onPress={apply}
            style={({ pressed }) => [styles.applyButton, { backgroundColor: colors.primary, opacity: !canApply || isPending ? 0.55 : pressed ? 0.8 : 1 }]}
          >
            <Text style={[styles.applyText, { color: colors.primaryForeground }]}>{isPending ? "Salvando no servidor…" : result === "error" ? "Tentar novamente" : "Confirmar proposta"}</Text>
          </Pressable>
        </>
      )}
    </View>
  );
}

export function LuaPanel({ visible, onClose, onOpenTask, initialPrompt }: { visible: boolean; onClose: () => void; onOpenTask: (id: string) => void; initialPrompt?: string }) {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const inputRef = useRef<any>(null);
  const [messages, setMessages] = useState<ChatLine[]>([]);
  const [draft, setDraft] = useState("");
  const [sendError, setSendError] = useState(false);
  const [retryText, setRetryText] = useState("");
  const [sending, setSending] = useState(false);
  const historyRef = useRef<ChatLine[]>([]);
  const send = useSendLuaMessage({});
  useEffect(() => {
    if (visible && initialPrompt) setDraft(initialPrompt);
  }, [initialPrompt, visible]);

  const submitMessage = async (raw: string, retry = false) => {
    const message = raw.trim();
    if (!message || sending) return;
    const previous = historyRef.current;
    if (!retry) {
      const userLine: ChatLine = { id: lineId(), role: "user", content: message };
      const next = [...previous, userLine];
      historyRef.current = next;
      setMessages(next);
      setDraft("");
    }
    setSending(true);
    setSendError(false);
    setRetryText(message);
    try {
      const response = await send.mutateAsync({
        data: {
          message,
          history: (retry ? previous.slice(0, -1) : previous).slice(-11).map(({ role, content }) => ({ role, content })),
        },
      });
      const assistant: ChatLine = {
        id: lineId(),
        role: "assistant",
        content: response.message,
        proposal: response.proposal,
      };
      const next = [...historyRef.current, assistant];
      historyRef.current = next;
      setMessages(next);
      setRetryText("");
    } catch {
      setSendError(true);
    } finally {
      setSending(false);
    }
  };

  const handleClose = () => {
    Keyboard.dismiss();
    onClose();
  };

  const renderLine = ({ item }: { item: ChatLine }) => <MessageBubble item={item} colors={colors} onOpenTask={onOpenTask} />;
  const quickPrompts = [
    { title: "O que faço agora?", icon: "arrow-forward-outline" as const },
    { title: "Travei", icon: "pause-outline" as const },
  ];

  return (
    <Modal
      visible={visible}
      transparent
      animationType="none"
      onRequestClose={handleClose}
      onShow={() => { requestAnimationFrame(() => inputRef.current?.focus()); }}
      statusBarTranslucent
    >
      <View style={[styles.modalRoot, { backgroundColor: "rgba(18, 20, 24, 0.56)" }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={handleClose} accessibilityLabel="Fechar Lua" />
        <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={0} style={styles.keyboardRoot}>
          <View accessibilityViewIsModal style={[
            styles.panel,
            {
              backgroundColor: colors.background,
              borderColor: colors.border,
              paddingBottom: Math.max(insets.bottom, 14),
              maxHeight: "88%",
            },
          ]}>
            <View style={[styles.grabber, { backgroundColor: colors.border }]} />
            <View style={styles.panelHeader}>
              <View style={styles.headerTitleGroup}>
                <View style={[styles.headerMoon, { borderColor: colors.accent }]}>
                  <Image source={require("../assets/images/moon-mosaic.webp")} resizeMode="cover" style={styles.headerMoonImage} accessibilityIgnoresInvertColors />
                </View>
                <View style={{ gap: 2 }}>
                  <Text style={[styles.panelTitle, { color: colors.foreground }]}>Lua</Text>
                  <Text style={[styles.panelSubhead, { color: colors.mutedForeground }]}>Um próximo passo, com calma.</Text>
                </View>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Fechar Lua"
                testID="close-lua"
                onPress={handleClose}
                hitSlop={12}
                style={[styles.closeButton, { backgroundColor: colors.secondary }]}
              >
                <Ionicons name="close" size={21} color={colors.foreground} />
              </Pressable>
            </View>
            <View style={[styles.divider, { backgroundColor: colors.border }]} />
            <FlatList
              data={[...messages].reverse()}
              keyExtractor={(item) => item.id}
              renderItem={renderLine}
              inverted={messages.length > 0}
              scrollEnabled={messages.length > 0}
              keyboardDismissMode="interactive"
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.messageList}
              ListHeaderComponent={sending ? <View style={styles.typingRow}><View style={[styles.typingDot, { backgroundColor: colors.accent }]} /><Text style={[styles.typingText, { color: colors.mutedForeground }]}>Lua está pensando…</Text></View> : undefined}
              ListEmptyComponent={
                <View style={styles.emptyChat}>
                  <Text style={[styles.emptyTitle, { color: colors.foreground }]}>Em que você quer avançar hoje?</Text>
                  <Text style={[styles.emptyDescription, { color: colors.mutedForeground }]}>Conte o que está acontecendo. A Lua ajuda a encontrar um próximo passo possível.</Text>
                  <View style={styles.quickPrompts}>
                    {quickPrompts.map((prompt) => (
                      <Pressable
                        key={prompt.title}
                        accessibilityRole="button"
                        disabled={sending}
                        testID={`lua-prompt-${prompt.title === "Travei" ? "stuck" : "next"}`}
                        onPress={() => void submitMessage(prompt.title)}
                        style={({ pressed }) => [styles.promptButton, { borderColor: colors.border, backgroundColor: colors.card, opacity: sending ? 0.5 : pressed ? 0.75 : 1 }]}
                      >
                        <Ionicons name={prompt.icon} size={17} color={colors.primary} />
                        <Text style={[styles.promptText, { color: colors.foreground }]}>{prompt.title}</Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
              }
            />
            {sendError && (
              <View style={styles.sendErrorRow}>
                <Text accessibilityRole="alert" style={[styles.sendErrorText, { color: colors.destructive }]}>Não foi possível conversar agora.</Text>
                <Pressable accessibilityRole="button" onPress={() => void submitMessage(retryText, true)} disabled={sending}>
                  <Text style={[styles.retryText, { color: colors.primary }]}>Tentar de novo</Text>
                </Pressable>
              </View>
            )}
            {messages.length > 0 && (
              <View style={styles.inlinePrompts}>
                {quickPrompts.map((prompt) => (
                  <Pressable key={prompt.title} accessibilityRole="button" disabled={sending} onPress={() => void submitMessage(prompt.title)} style={[styles.inlinePrompt, { borderColor: colors.border }]}>
                    <Text style={[styles.inlinePromptText, { color: colors.primary }]}>{prompt.title}</Text>
                  </Pressable>
                ))}
              </View>
            )}
            <View style={[styles.composer, { borderColor: colors.border, backgroundColor: colors.card }]}>
              <TextInput
                ref={inputRef}
                accessibilityLabel="Mensagem para Lua"
                testID="lua-message-input"
                value={draft}
                onChangeText={setDraft}
                placeholder="Escreva para Lua…"
                placeholderTextColor={colors.mutedForeground}
                multiline
                maxLength={1200}
                blurOnSubmit={false}
                returnKeyType="send"
                onSubmitEditing={() => void submitMessage(draft)}
                style={[styles.input, { color: colors.foreground }]}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Enviar mensagem"
                testID="send-lua-message"
                disabled={!draft.trim() || sending}
                onPress={() => void submitMessage(draft)}
                style={({ pressed }) => [styles.sendButton, { backgroundColor: colors.primary, opacity: !draft.trim() || sending ? 0.4 : pressed ? 0.78 : 1 }]}
              >
                <Ionicons name={sending ? "hourglass-outline" : "arrow-up"} size={19} color={colors.primaryForeground} />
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
  orbButton: { position: "absolute", width: 72, height: 72, alignItems: "center", justifyContent: "center", zIndex: 10 },
  orbHalo: { position: "absolute", width: 68, height: 68, borderRadius: 34, borderWidth: 1, opacity: 0.34 },
  orbShell: { width: 58, height: 58, borderRadius: 29, borderWidth: 1, padding: 3, overflow: "hidden", shadowColor: "#A96A2A", shadowOpacity: 0.22, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 5 },
  moonImage: { width: "100%", height: "100%", borderRadius: 26 },
  moonShade: { ...StyleSheet.absoluteFill, borderRadius: 29, backgroundColor: "rgba(20, 22, 26, 0.13)", borderLeftWidth: 6, borderLeftColor: "rgba(20, 22, 26, 0.42)", borderTopWidth: 2, borderTopColor: "rgba(255, 250, 232, 0.22)" },
  modalRoot: { flex: 1, justifyContent: "flex-end" },
  keyboardRoot: { justifyContent: "flex-end", maxHeight: "100%" },
  panel: { width: "100%", borderTopLeftRadius: 28, borderTopRightRadius: 28, borderWidth: 1, paddingTop: 9, paddingHorizontal: 19, overflow: "hidden" },
  grabber: { width: 38, height: 4, borderRadius: 2, alignSelf: "center", marginBottom: 14, opacity: 0.75 },
  panelHeader: { minHeight: 53, flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 13 },
  headerTitleGroup: { flexDirection: "row", alignItems: "center", gap: 11 },
  headerMoon: { width: 38, height: 38, borderRadius: 19, overflow: "hidden", borderWidth: 1, padding: 2 },
  headerMoonImage: { width: "100%", height: "100%", borderRadius: 18 },
  panelTitle: { fontFamily: "Fraunces_500Medium", fontSize: 23, lineHeight: 27 },
  panelSubhead: { fontFamily: "Manrope_400Regular", fontSize: 11 },
  closeButton: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center" },
  divider: { height: StyleSheet.hairlineWidth, marginBottom: 5 },
  messageList: { flexGrow: 1, paddingTop: 12, paddingBottom: 10 },
  messageRow: { flexDirection: "row", alignItems: "flex-end", gap: 8, marginVertical: 6, paddingRight: 20 },
  userMessageRow: { justifyContent: "flex-end", paddingRight: 0, paddingLeft: 28 },
  miniMoon: { width: 23, height: 23, borderRadius: 12, borderWidth: 1, alignItems: "center", justifyContent: "center", marginBottom: 2 },
  messageBubble: { maxWidth: "92%", borderRadius: 18, borderWidth: 1, paddingHorizontal: 13, paddingVertical: 10 },
  messageText: { fontFamily: "Manrope_400Regular", fontSize: 13, lineHeight: 20 },
  emptyChat: { flex: 1, justifyContent: "center", paddingVertical: 24, gap: 10 },
  emptyTitle: { fontFamily: "Fraunces_500Medium", fontSize: 24, lineHeight: 30 },
  emptyDescription: { fontFamily: "Manrope_400Regular", fontSize: 13, lineHeight: 20, maxWidth: 310 },
  quickPrompts: { flexDirection: "row", gap: 9, flexWrap: "wrap", marginTop: 8 },
  promptButton: { minHeight: 42, flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 12, borderRadius: 20, borderWidth: 1 },
  promptText: { fontFamily: "Manrope_600SemiBold", fontSize: 12 },
  proposal: { borderWidth: 1, borderRadius: 14, padding: 12, marginTop: 10, gap: 7 },
  proposalEyebrow: { fontFamily: "Manrope_700Bold", fontSize: 9, letterSpacing: 1.4 },
  proposalTitle: { fontFamily: "Manrope_700Bold", fontSize: 13, lineHeight: 19 },
  proposalDescription: { fontFamily: "Manrope_400Regular", fontSize: 11, lineHeight: 17 },
  proposalMeta: { fontFamily: "Manrope_500Medium", fontSize: 10, lineHeight: 15 },
  applyButton: { minHeight: 41, borderRadius: 12, alignItems: "center", justifyContent: "center", marginTop: 4 },
  applyText: { fontFamily: "Manrope_700Bold", fontSize: 12 },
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
  inlinePrompts: { flexDirection: "row", gap: 7, marginBottom: 8 },
  inlinePrompt: { paddingHorizontal: 10, paddingVertical: 7, borderRadius: 18, borderWidth: 1 },
  inlinePromptText: { fontFamily: "Manrope_600SemiBold", fontSize: 10 },
  composer: { minHeight: 49, borderWidth: 1, borderRadius: 17, paddingLeft: 13, paddingRight: 6, paddingVertical: 5, flexDirection: "row", alignItems: "center", gap: 8 },
  input: { flex: 1, maxHeight: 92, minHeight: 36, paddingTop: 9, paddingBottom: 7, fontFamily: "Manrope_400Regular", fontSize: 13, lineHeight: 19 },
  sendButton: { width: 36, height: 36, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  credit: { textAlign: "center", marginTop: 7, fontFamily: "Manrope_400Regular", fontSize: 9, letterSpacing: 0.15 },
});
