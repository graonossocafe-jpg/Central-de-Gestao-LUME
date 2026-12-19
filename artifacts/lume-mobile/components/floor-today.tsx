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

export function FloorToday({ participantId, onOpenLua }: { participantId: string; onOpenLua?: (prompt: string) => void }) {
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
  return (
    <Panel>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 14 }}>
        <View style={{ flex: 1, gap: 5 }}>
          <Text style={{ color: c.primary, fontFamily: "Manrope_700Bold", fontSize: 11, letterSpacing: 1.1 }}>PISO DE HOJE</Text>
          <Title small>Um dia de cada vez.</Title>
          <FloorFriendMessage
            participantId={participantId}
            date={data.date}
            returnMessage={data.flame === "rekindled" ? floorReturnMessage(data.date) : undefined}
            onOpenLua={onOpenLua}
          />
        </View>
        <View style={{ alignItems: "center", gap: 4 }}>
          <Animated.View style={flameStyle}>
            <Ionicons name="flame" size={26} color={c.primary} />
          </Animated.View>
          <Text style={{ color: c.mutedForeground, fontSize: 11, fontFamily: "Manrope_600SemiBold" }}>{flameLabel}</Text>
        </View>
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
                  minHeight: 60, flexDirection: "row", alignItems: "center", gap: 12,
                  borderWidth: 1, borderColor: checked ? c.primary : c.border,
                  borderRadius: c.radius, backgroundColor: checked ? c.secondary : c.background,
                  paddingHorizontal: 14, opacity: pressed ? 0.78 : 1,
                })}
              >
                <Ionicons name={checked ? "checkmark-circle" : "ellipse-outline"} size={24} color={checked ? c.primary : c.mutedForeground} />
                <Text style={{ flex: 1, color: checked ? c.mutedForeground : c.foreground, fontSize: 15, fontFamily: "Manrope_500Medium" }}>{item.text}</Text>
              </Pressable>
            );
          })}
        </View>
      )}
      <View testID={data.floorItems.length === 0 ? "floor-today-empty" : undefined}>
        {data.canCheckIn && <SelfFloorEditor participantId={participantId} adjustmentOpen={data.adjustmentOpen} adjustmentEndsOn={data.adjustmentEndsOn} onOpenLua={onOpenLua} />}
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

      <View style={{ gap: 8, borderTopWidth: 1, borderColor: c.border, paddingTop: 12 }}>
        <Body>Como você está chegando hoje?</Body>
        {actions.map((action) => {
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
                minHeight: 48, justifyContent: "center", borderWidth: 1,
                borderColor: selected ? c.primary : c.border, borderRadius: c.radius,
                backgroundColor: selected ? c.secondary : c.background, paddingHorizontal: 14,
                opacity: pressed ? 0.78 : 1,
              })}
            >
              <Text style={{ color: selected ? c.primary : c.foreground, fontFamily: "Manrope_600SemiBold", fontSize: 14 }}>{action.label}</Text>
            </Pressable>
          );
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
    </Panel>
  );
}
