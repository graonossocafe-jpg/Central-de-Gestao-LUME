import React, { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useQueryClient } from "@tanstack/react-query";
import { Ionicons } from "@expo/vector-icons";
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSequence, withTiming } from "react-native-reanimated";
import * as Haptics from "expo-haptics";
import {
  applyFloorDraft,
  floorDraftFrom,
  floorDraftMatches,
  floorReturnMessage,
  mergeFloorDraft,
  getGetParticipantFloorTodayQueryKey,
  getGetWeeklyFloorSummaryQueryKey,
  useGetParticipantFloorToday,
  useEvaluateParticipantFloorSuggestion,
  useRespondToParticipantFloorSuggestion,
  useUpdateParticipantFloorToday,
  type ParticipantFloorToday,
  type ParticipantFloorTodayInput,
  type ParticipantFloorTodayState,
  type FloorCheckinDraft,
} from "@workspace/api-client-react";
import { Action, Body, Panel, Title } from "@/components/lume";
import { useColors } from "@/hooks/useColors";
import { FloorFriendMessage } from "@/components/floor-friend-message";
import { SelfFloorEditor } from "@/components/self-floor-editor";

const actions: Array<{ value: Exclude<ParticipantFloorTodayState, null>; label: string }> = [
  { value: "well", label: "Tô bem" },
  { value: "difficult", label: "Foi difícil" },
  { value: "want_to_talk", label: "Quero conversar" },
];
const floorPillarLabels: Record<string, string> = {
  morning_ritual: "Ritual da manhã",
  agenda: "Agenda",
  body: "Corpo",
  other: "Outro",
};
function LoadingFloor() {
  const c = useColors();
  return <Panel>
    <View style={{ gap: 12 }} accessibilityLabel="Carregando o piso de hoje" testID="floor-today-loading">
      <View style={{ height: 9, width: 95, borderRadius: 8, backgroundColor: c.secondary, opacity: 0.7 }} />
      <View style={{ height: 24, width: "70%", borderRadius: 8, backgroundColor: c.secondary, opacity: 0.7 }} />
      <View style={{ height: 58, borderRadius: 12, backgroundColor: c.secondary, opacity: 0.6 }} />
      <View style={{ height: 58, borderRadius: 12, backgroundColor: c.secondary, opacity: 0.6 }} />
      <View style={{ height: 48, borderRadius: 12, backgroundColor: c.secondary, opacity: 0.6 }} />
    </View>
  </Panel>;
}

export function FloorToday({ participantId, firstName, onOpenLua }: { participantId: string; firstName?: string; onOpenLua?: (prompt: string) => void }) {
  const c = useColors();
  const queryClient = useQueryClient();
  const queryKey = getGetParticipantFloorTodayQueryKey(participantId);
  const { data, isLoading, isError, refetch } = useGetParticipantFloorToday(participantId, {
    query: { enabled: Boolean(participantId), queryKey },
  });
  const update = useUpdateParticipantFloorToday();
  const evaluateSuggestion = useEvaluateParticipantFloorSuggestion();
  const respondSuggestion = useRespondToParticipantFloorSuggestion();
  const [saveFailure, setSaveFailure] = useState<FloorCheckinDraft | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isEvaluatingSuggestion, setIsEvaluatingSuggestion] = useState(false);
  const [suggestionError, setSuggestionError] = useState<string | null>(null);
  const [suggestionStatus, setSuggestionStatus] = useState<string | null>(null);
  const reducedMotion = useReducedMotion();
  const flameScale = useSharedValue(1);
  const priorFlame = useRef<ParticipantFloorToday["flame"] | null>(null);
  const flameStyle = useAnimatedStyle(() => ({ transform: [{ scale: flameScale.value }] }));
  const confirmedRef = useRef<ParticipantFloorToday | null>(null);
  const draftRef = useRef<FloorCheckinDraft | null>(null);
  const sendingDraftRef = useRef<FloorCheckinDraft | null>(null);
  const inFlightRef = useRef(false);
  const pauseAfterErrorRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushRef = useRef<() => void>(() => {});
  const evaluatedDateRef = useRef<string | null>(null);
  const respondingRef = useRef(false);

  useEffect(() => {
    if (!data?.canCheckIn || data.suggestion || evaluatedDateRef.current === data.date) return;
    evaluatedDateRef.current = data.date;
    setIsEvaluatingSuggestion(true);
    evaluateSuggestion.mutate({ id: participantId }, {
      onSuccess: (result) => {
        if (result.suggestion) {
          queryClient.setQueryData<ParticipantFloorToday>(queryKey, (current) => current ? { ...current, suggestion: result.suggestion } : current);
        }
        setIsEvaluatingSuggestion(false);
      },
      onError: () => setIsEvaluatingSuggestion(false),
    });
  }, [data?.canCheckIn, data?.date, data?.suggestion, evaluateSuggestion, participantId, queryClient, queryKey]);

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    if (draftRef.current && !inFlightRef.current) flushRef.current();
  }, []);

  useEffect(() => {
    if (data?.flame === "rekindled" && priorFlame.current && priorFlame.current !== "rekindled" && !reducedMotion) {
      flameScale.value = withSequence(
        withTiming(1.14, { duration: 180 }),
        withTiming(1, { duration: 340 }),
      );
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
    }
    if (data) priorFlame.current = data.flame;
  }, [data?.flame, flameScale, reducedMotion]);

  useEffect(() => {
    if (!data) return;
    if (!inFlightRef.current && !draftRef.current) confirmedRef.current = data;
    const localDraft = draftRef.current ?? (inFlightRef.current ? sendingDraftRef.current : null);
    if (localDraft && !floorDraftMatches(data, localDraft)) {
      queryClient.setQueryData(queryKey, applyFloorDraft(data, localDraft));
    }
  }, [data, queryClient, queryKey]);

  const scheduleFlush = (delay = 400) => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      flushRef.current();
    }, delay);
  };
  const isConflict = (error: unknown) =>
    typeof error === "object" && error !== null && "status" in error && (error as { status?: number }).status === 409;
  const commitSaved = (result: ParticipantFloorToday) => {
    confirmedRef.current = result;
    const latestDraft = draftRef.current;
    queryClient.setQueryData(queryKey, latestDraft ? applyFloorDraft(result, latestDraft) : result);
    setSaveFailure(null);
    pauseAfterErrorRef.current = false;
  };

  flushRef.current = async () => {
    if (inFlightRef.current || pauseAfterErrorRef.current) return;
    const draft = draftRef.current;
    const base = confirmedRef.current ?? data;
    if (!draft || !base) return;
    draftRef.current = null;
    sendingDraftRef.current = draft;
    inFlightRef.current = true;
    setIsSaving(true);
    const send = (version: number, value: FloorCheckinDraft) => update.mutateAsync({
      id: participantId,
      data: { version, state: value.state, completedItemIds: value.completedItemIds },
    });
    try {
      commitSaved(await send(base.version, draft));
    } catch (error) {
      if (isConflict(error)) {
        try {
          const refreshed = await refetch();
          if (!refreshed.data) throw error;
          confirmedRef.current = refreshed.data;
          const pending = draftRef.current ?? draft;
          draftRef.current = null;
          sendingDraftRef.current = pending;
          queryClient.setQueryData(queryKey, applyFloorDraft(refreshed.data, pending));
          try {
            commitSaved(await send(refreshed.data.version, pending));
          } catch {
            const latest = draftRef.current ?? pending;
            draftRef.current = null;
            queryClient.setQueryData(queryKey, applyFloorDraft(confirmedRef.current ?? refreshed.data, latest));
            setSaveFailure(latest);
            pauseAfterErrorRef.current = true;
          }
        } catch {
          const latest = draftRef.current ?? draft;
          draftRef.current = null;
          if (confirmedRef.current) queryClient.setQueryData(queryKey, applyFloorDraft(confirmedRef.current, latest));
          setSaveFailure(latest);
          pauseAfterErrorRef.current = true;
        }
      } else {
        const latest = draftRef.current ?? draft;
        draftRef.current = null;
        if (confirmedRef.current) queryClient.setQueryData(queryKey, applyFloorDraft(confirmedRef.current, latest));
        setSaveFailure(latest);
        pauseAfterErrorRef.current = true;
      }
    } finally {
      inFlightRef.current = false;
      sendingDraftRef.current = null;
      setIsSaving(false);
      if (draftRef.current && !pauseAfterErrorRef.current) scheduleFlush();
    }
  };

  const save = (patch: ParticipantFloorTodayInput) => {
    if (!data?.canCheckIn) return;
    const current = queryClient.getQueryData<ParticipantFloorToday>(queryKey) ?? data;
    if (!draftRef.current && !inFlightRef.current && !saveFailure) confirmedRef.current = current;
    const currentDraft = draftRef.current ?? floorDraftFrom(current);
    const nextDraft = mergeFloorDraft(currentDraft, patch);
    draftRef.current = nextDraft;
    queryClient.setQueryData(queryKey, applyFloorDraft(current, nextDraft));
    setSaveFailure(null);
    pauseAfterErrorRef.current = false;
    scheduleFlush();
  };

  const retrySave = () => {
    if (!saveFailure) return;
    const base = confirmedRef.current ?? data;
    if (!base) return;
    draftRef.current = saveFailure;
    queryClient.setQueryData(queryKey, applyFloorDraft(base, saveFailure));
    setSaveFailure(null);
    pauseAfterErrorRef.current = false;
    scheduleFlush(0);
  };

  const respondToSuggestion = (decision: "accepted" | "declined") => {
    const current = queryClient.getQueryData<ParticipantFloorToday>(queryKey) ?? data;
    const suggestion = current?.suggestion;
    if (!suggestion || respondingRef.current) return;
    respondingRef.current = true;
    setSuggestionError(null);
    setSuggestionStatus("Salvando sua escolha…");
    const before = current;
    const optimistic: ParticipantFloorToday = {
      ...current,
      ...(decision === "accepted" ? {
        floorItems: suggestion.items.map((item, position) => ({
          id: `lua-pending-${suggestion.id}-${position}`, text: item.text, pillar: item.pillar, position,
        })),
        completedItemIds: [],
        completed: false,
        flame: "ready",
      } : {}),
      suggestion: null,
    };
    queryClient.setQueryData(queryKey, optimistic);
    respondSuggestion.mutate({ id: participantId, suggestionId: suggestion.id, data: { decision } }, {
      onSuccess: () => {
        setSuggestionStatus(decision === "accepted" ? "Pronto. Seu piso foi atualizado com cuidado." : "Tudo bem. Seu piso continua como está.");
        void queryClient.invalidateQueries({ queryKey });
        void queryClient.invalidateQueries({ queryKey: getGetWeeklyFloorSummaryQueryKey() });
      },
      onError: () => {
        queryClient.setQueryData(queryKey, before);
        setSuggestionStatus(null);
        setSuggestionError("Não conseguimos salvar sua escolha. A proposta continua aqui para você tentar de novo.");
        void queryClient.invalidateQueries({ queryKey });
      },
      onSettled: () => { respondingRef.current = false; },
    });
  };

  if (isLoading) return <LoadingFloor />;
  if (isError || !data) return (
    <Panel>
      <Body>Seu dia continua aqui. Não conseguimos abrir este espaço agora.</Body>
      <Pressable accessibilityRole="button" testID="floor-today-retry" onPress={() => { void refetch(); }} style={{ minHeight: 48, justifyContent: "center" }}>
        <Body>Toque para tentar de novo</Body>
      </Pressable>
    </Panel>
  );

  const completed = new Set(data.completedItemIds);
  const flameLabel = data.flame === "rekindled" ? "Reacendida" : data.flame === "lit" ? "Acesa" : "Pronta para acender";
  const todayLabel = new Intl.DateTimeFormat("pt-BR", {
    weekday: "long", day: "numeric", month: "long", timeZone: "America/Sao_Paulo",
  }).format(new Date(`${data.date.slice(0, 10)}T12:00:00-03:00`));
  const completedCount = data.completedItemIds.length;
  return (
    <View style={{ padding: 18, borderWidth: 1, borderColor: "#3F3A36", backgroundColor: "#211E1C", borderRadius: 18 }}>
      <View style={{ gap: 20, paddingBottom: 98 }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <View style={{ flex: 1, gap: 6 }}>
            <Text style={{ color: c.mutedForeground, fontFamily: "monospace", fontSize: 11, letterSpacing: 1.2, textTransform: "uppercase" }}>{todayLabel}</Text>
            <Text style={{ color: "#F0ECE6", fontFamily: "Fraunces_500Medium", fontSize: 20, lineHeight: 26 }}>{firstName ? `Bom dia, ${firstName}` : "Bom dia"}</Text>
          </View>
          <View style={{ width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: "#322D2A", borderWidth: 1, borderColor: "#3F3A36" }}>
            {firstName ? <Text style={{ color: "#F7BC50", fontFamily: "Fraunces_500Medium", fontSize: 17 }}>{firstName.charAt(0).toLocaleUpperCase()}</Text> : <Ionicons name="person-outline" size={18} color="#BCB2A9" />}
          </View>
        </View>

        <View style={{ alignItems: "center", paddingVertical: 7, gap: 7, overflow: "hidden", borderRadius: 22, backgroundColor: "#211E1C" }}>
          <View pointerEvents="none" style={{ position: "absolute", width: 86, height: 86, borderRadius: 43, top: -24, right: -18, backgroundColor: "rgba(242, 129, 54, 0.14)" }} />
          <View style={{ width: 112, height: 112, borderRadius: 56, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(247,188,80,0.07)", borderWidth: 1, borderColor: "rgba(247,188,80,0.25)", shadowColor: "#F7BC50", shadowOpacity: 0.12, shadowRadius: 20, elevation: 3 }}>
            <Animated.View style={flameStyle}>
              <Ionicons name="flame" size={52} color="#F7BC50" />
            </Animated.View>
          </View>
          <Text style={{ color: "#F0ECE6", fontFamily: "Fraunces_500Medium", fontSize: 26 }}>{flameLabel}</Text>
          <Text style={{ color: "#BCB2A9", fontFamily: "Manrope_400Regular", fontSize: 13 }}>Seu piso te espera, no seu ritmo.</Text>
          {data.floorItems.length > 0 && <View style={{ alignItems: "center", paddingTop: 7, gap: 8 }}>
            <View style={{ flexDirection: "row", gap: 6 }}>
              {data.floorItems.map((item) => <View key={`progress-${item.id}`} style={{ width: 28, height: 6, borderRadius: 4, backgroundColor: completed.has(item.id) ? "#F7BC50" : "#51473F" }} />)}
            </View>
            <Text style={{ color: "#F7BC50", fontFamily: "monospace", fontSize: 11 }}>{completedCount} de {data.floorItems.length}</Text>
          </View>}
        </View>

        <View style={{ padding: 16, gap: 4, backgroundColor: "#211E1C", borderWidth: 1, borderColor: "#3F3A36", borderRadius: 18 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 9, marginBottom: 2 }}>
            <View style={{ width: 32, height: 32, alignItems: "center", justifyContent: "center", borderRadius: 16, borderWidth: 1, borderColor: "#67412B", backgroundColor: "#30251F" }}>
              <Ionicons name="moon" size={17} color="#F7BC50" />
            </View>
            <Text style={{ color: "#F7BC50", fontFamily: "monospace", fontSize: 11, letterSpacing: 1.3 }}>LUA</Text>
          </View>
          <FloorFriendMessage
            participantId={participantId}
            date={data.date}
            returnMessage={data.flame === "rekindled" ? floorReturnMessage(data.date) : undefined}
            onOpenLua={onOpenLua}
          />
        </View>

        <View style={{ gap: 12 }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <View style={{ gap: 2 }}>
              <Text style={{ color: "#BCB2A9", fontFamily: "monospace", fontSize: 11, letterSpacing: 1.3 }}>SEU PISO</Text>
              <Text style={{ color: "#F0ECE6", fontFamily: "Fraunces_500Medium", fontSize: 21 }}>Pequenos passos</Text>
            </View>
          </View>

      <View testID={data.floorItems.length === 0 ? "floor-today-empty" : undefined}>
        {data.canCheckIn && <SelfFloorEditor participantId={participantId} adjustmentOpen={data.adjustmentOpen} adjustmentEndsOn={data.adjustmentEndsOn} onOpenLua={onOpenLua} />}
      </View>

      {data.floorItems.length > 0 && (
        <View style={{ gap: 8 }} accessibilityLabel="Seus passos de hoje">
          {data.floorItems.map((item) => {
            const checked = completed.has(item.id);
            return (
              <Pressable
                key={item.id}
                accessibilityRole="checkbox"
                accessibilityState={{ checked, disabled: !data.canCheckIn }}
                accessibilityLabel={`${checked ? "Desmarcar" : "Marcar como feito"}: ${item.text}`}
                disabled={!data.canCheckIn}
                testID={`floor-today-item-${item.id}`}
                onPress={() => {
                  const current = draftRef.current ?? floorDraftFrom(queryClient.getQueryData<ParticipantFloorToday>(queryKey) ?? data);
                  const nextIds = current.completedItemIds.includes(item.id)
                    ? current.completedItemIds.filter((id) => id !== item.id)
                    : [...current.completedItemIds, item.id];
                  if (!reducedMotion) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
                  save({ completedItemIds: nextIds });
                }}
                style={({ pressed }) => ({
                  minHeight: 64, flexDirection: "row", alignItems: "center", gap: 12,
                  borderWidth: 1, borderColor: checked ? "#F7BC50" : "#3F3A36",
                  borderRadius: 18, backgroundColor: checked ? "#302A20" : "#211E1C",
                  paddingHorizontal: 14, opacity: pressed ? 0.78 : 1,
                })}
              >
                <View style={{ width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: checked ? "#F7BC50" : "#322D2A" }}>
                  <Ionicons name={checked ? "checkmark" : "ellipse-outline"} size={checked ? 17 : 19} color={checked ? "#211E1C" : "#BCB2A9"} />
                </View>
                <View style={{ flex: 1, gap: 3 }}>
                  <Text style={{ color: checked ? "#BCB2A9" : "#F0ECE6", fontSize: 14, fontFamily: "Manrope_600SemiBold" }}>{item.text}</Text>
                  <Text style={{ color: checked ? "#F7BC50" : "#BCB2A9", fontFamily: "Manrope_500Medium", fontSize: 10 }}>{floorPillarLabels[item.pillar] ?? item.pillar.replace(/_/g, " ")}</Text>
                </View>
              </Pressable>
            );
          })}
        </View>
      )}
        </View>

      {isEvaluatingSuggestion && !data.suggestion && (
        <View style={{ gap: 8 }} accessibilityLabel="Preparando uma sugestão da Lua" testID="floor-suggestion-loading">
          <View style={{ height: 10, width: 140, borderRadius: 8, backgroundColor: c.secondary, opacity: 0.7 }} />
          <View style={{ height: 46, borderRadius: 12, backgroundColor: c.secondary, opacity: 0.55 }} />
        </View>
      )}
      {data.suggestion && (
        <View style={{ borderWidth: 1, borderColor: `${c.primary}66`, borderRadius: c.radius, backgroundColor: c.secondary, padding: 14, gap: 9 }} testID="floor-suggestion">
          <Text style={{ color: c.primary, fontFamily: "Manrope_700Bold", fontSize: 11, letterSpacing: 1 }}>UMA IDEIA DA LUA</Text>
          <Body>{data.suggestion.message}</Body>
          {data.suggestion.items.map((item, index) => <View key={`${item.pillar}-${index}`} style={{ flexDirection: "row", gap: 8 }}>
            <Text style={{ color: c.primary }}>•</Text><Body>{item.text}</Body>
          </View>)}
          <Action title="Sim, quero assim" onPress={() => respondToSuggestion("accepted")} />
          <Action title="Manter como está" secondary onPress={() => respondToSuggestion("declined")} />
          {suggestionError && <Body muted>{suggestionError}</Body>}
        </View>
      )}
      {!!suggestionStatus && !data.suggestion && <Text accessibilityRole="status" style={{ color: c.mutedForeground, fontSize: 12 }}>{suggestionStatus}</Text>}

      <View style={{ gap: 9, borderTopWidth: 1, borderColor: "#3F3A36", paddingTop: 16 }}>
        <Text style={{ color: "#F0ECE6", fontFamily: "Fraunces_500Medium", fontSize: 20 }}>Como você está chegando hoje?</Text>
        <View style={{ flexDirection: "row", gap: 9 }}>
        {actions.slice(0, 2).map((action) => {
          const selected = data.state === action.value;
          return (
            <Pressable
              key={action.value}
              accessibilityRole="button"
              accessibilityState={{ selected, disabled: !data.canCheckIn }}
              disabled={!data.canCheckIn}
              testID={`floor-today-state-${action.value}`}
              onPress={() => save({ state: action.value })}
              style={({ pressed }) => ({
                 minHeight: 48, flex: 1, alignItems: "center", justifyContent: "center", borderWidth: 1,
                 borderColor: selected ? "rgba(247,188,80,0.6)" : "#3F3A36", borderRadius: 16,
                 backgroundColor: selected ? "rgba(247,188,80,0.14)" : "#211E1C", paddingHorizontal: 10,
                opacity: pressed ? 0.78 : 1,
              })}
            >
              <Text style={{ color: selected ? "#F7BC50" : "#F0ECE6", fontFamily: "Manrope_600SemiBold", fontSize: 13 }}>{action.label}</Text>
            </Pressable>
          );
        })}
        </View>
        {actions.slice(2).map((action) => {
          const selected = data.state === action.value;
          return <Pressable key={action.value} accessibilityRole="button" accessibilityState={{ selected, disabled: !data.canCheckIn }} disabled={!data.canCheckIn}
            testID={`floor-today-state-${action.value}`} onPress={() => save({ state: action.value })}
            style={({ pressed }) => ({ minHeight: 48, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: selected ? "rgba(247,188,80,0.6)" : "#3F3A36", borderRadius: 16, backgroundColor: selected ? "rgba(247,188,80,0.14)" : "#211E1C", opacity: pressed ? 0.78 : 1 })}>
            <Text style={{ color: selected ? "#F7BC50" : "#F0ECE6", fontFamily: "Manrope_600SemiBold", fontSize: 13 }}>Quero conversar com alguém</Text>
          </Pressable>;
        })}
        {data.state && <Text accessibilityRole="text" style={{ color: c.mutedForeground, fontSize: 12 }}>
          {data.state === "want_to_talk" ? "Avisei a sua mentoria. Alguém vai te procurar." : "Obrigada por compartilhar. Você pode mudar sua resposta quando quiser."}
        </Text>}
      </View>
      {isSaving && <Body muted>Salvando seu ritmo de hoje…</Body>}
      {saveFailure && (
        <View style={{ gap: 6 }} accessibilityRole="alert" testID="floor-today-save-error">
          <Body muted>Não conseguimos confirmar a atualização. Seu último toque continua aqui.</Body>
          <Pressable accessibilityRole="button" testID="floor-today-save-retry" onPress={retrySave} style={{ minHeight: 44, justifyContent: "center" }}>
            <Body>Tentar novamente</Body>
          </Pressable>
        </View>
      )}
      {data.completed && <Body muted>Você esteve aqui hoje. Isso já importa.</Body>}
      </View>
    </View>
  );
}
