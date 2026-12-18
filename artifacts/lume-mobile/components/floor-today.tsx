import React, { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useQueryClient } from "@tanstack/react-query";
import { Ionicons } from "@expo/vector-icons";
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withSequence, withTiming } from "react-native-reanimated";
import {
  getGetParticipantFloorTodayQueryKey,
  useGetParticipantFloorToday,
  useUpdateParticipantFloorToday,
  type ParticipantFloorToday,
  type ParticipantFloorTodayInput,
  type ParticipantFloorTodayState,
} from "@workspace/api-client-react";
import { Body, Panel, Title } from "@/components/lume";
import { useColors } from "@/hooks/useColors";

const actions: Array<{ value: Exclude<ParticipantFloorTodayState, null>; label: string }> = [
  { value: "well", label: "Tô bem" },
  { value: "difficult", label: "Foi difícil" },
  { value: "want_to_talk", label: "Quero conversar" },
];
const notes = [
  "Não precisa fazer tudo. Um passo que cabe já conta.",
  "Que bom que você chegou. Vamos no ritmo de hoje.",
  "Seu dia não precisa ser perfeito para ter um começo.",
  "Pode escolher só o que faz sentido agora.",
  "Voltar já é um jeito de cuidar de você.",
];
const noteForDate = (date: string) => notes[(Number(date.slice(-2)) || 1) % notes.length];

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

export function FloorToday({ participantId }: { participantId: string }) {
  const c = useColors();
  const queryClient = useQueryClient();
  const queryKey = getGetParticipantFloorTodayQueryKey(participantId);
  const { data, isLoading, isError, refetch } = useGetParticipantFloorToday(participantId, {
    query: { enabled: Boolean(participantId), queryKey },
  });
  const update = useUpdateParticipantFloorToday();
  const [saveFailure, setSaveFailure] = useState<ParticipantFloorTodayInput | null>(null);
  const reducedMotion = useReducedMotion();
  const flameScale = useSharedValue(1);
  const priorFlame = useRef<ParticipantFloorToday["flame"] | null>(null);
  const flameStyle = useAnimatedStyle(() => ({ transform: [{ scale: flameScale.value }] }));

  useEffect(() => {
    if (data?.flame === "rekindled" && priorFlame.current && priorFlame.current !== "rekindled" && !reducedMotion) {
      flameScale.value = withSequence(
        withTiming(1.14, { duration: 180 }),
        withTiming(1, { duration: 340 }),
      );
    }
    if (data) priorFlame.current = data.flame;
  }, [data?.flame, data, flameScale, reducedMotion]);

  const save = (input: ParticipantFloorTodayInput) => {
    if (!data || !data.canCheckIn || update.isPending) return;
    const confirmed = queryClient.getQueryData<ParticipantFloorToday>(queryKey) ?? data;
    const selected = input.completedItemIds ?? confirmed.completedItemIds;
    const complete = confirmed.floorItems.length > 0 && confirmed.floorItems.every((item) => selected.includes(item.id));
    const optimistic: ParticipantFloorToday = {
      ...confirmed,
      ...(input.state !== undefined ? { state: input.state } : {}),
      ...(input.completedItemIds !== undefined ? { completedItemIds: input.completedItemIds } : {}),
      completed: complete,
      flame: complete ? "lit" : "low",
    };
    queryClient.setQueryData(queryKey, optimistic);
    setSaveFailure(null);
    update.mutate(
      { id: participantId, data: { version: confirmed.version, ...input } },
      {
        onSuccess: (saved) => {
          setSaveFailure(null);
          queryClient.setQueryData(queryKey, saved);
        },
        onError: () => {
          queryClient.setQueryData(queryKey, confirmed);
          void queryClient.invalidateQueries({ queryKey });
          setSaveFailure(input);
        },
      },
    );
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
  const flameLabel = data.flame === "rekindled" ? "Reacendida" : data.flame === "lit" ? "Acesa" : "Baixa";
  return (
    <Panel>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 14 }}>
        <View style={{ flex: 1, gap: 5 }}>
          <Text style={{ color: c.primary, fontFamily: "Manrope_700Bold", fontSize: 11, letterSpacing: 1.1 }}>PISO DE HOJE</Text>
          <Title small>Um dia de cada vez.</Title>
          <Body muted>{noteForDate(data.date)}</Body>
        </View>
        <View style={{ alignItems: "center", gap: 4 }}>
          <Animated.View style={flameStyle}>
            <Ionicons name="flame" size={26} color={data.flame === "low" ? c.mutedForeground : c.primary} />
          </Animated.View>
          <Text style={{ color: c.mutedForeground, fontSize: 11, fontFamily: "Manrope_600SemiBold" }}>{flameLabel}</Text>
        </View>
      </View>

      {data.floorItems.length === 0 ? (
        <View style={{ borderWidth: 1, borderStyle: "dashed", borderColor: c.border, borderRadius: c.radius, padding: 14, gap: 5 }} testID="floor-today-empty">
          <Body>Seu piso está sendo combinado com você.</Body>
          <Body muted>Hoje, você pode só dizer como está chegando.</Body>
        </View>
      ) : (
        <View style={{ gap: 8 }} accessibilityLabel="Seus passos de hoje">
          {data.floorItems.map((item) => {
            const checked = completed.has(item.id);
            return (
              <Pressable
                key={item.id}
                accessibilityRole="checkbox"
                accessibilityState={{ checked, disabled: !data.canCheckIn || update.isPending }}
                accessibilityLabel={`${checked ? "Desmarcar" : "Marcar como feito"}: ${item.text}`}
                disabled={!data.canCheckIn || update.isPending}
                testID={`floor-today-item-${item.id}`}
                onPress={() => {
                  const nextIds = checked
                    ? data.completedItemIds.filter((id) => id !== item.id)
                    : [...data.completedItemIds, item.id];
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

      <View style={{ gap: 8, borderTopWidth: 1, borderColor: c.border, paddingTop: 12 }}>
        <Body>Como você está chegando hoje?</Body>
        {actions.map((action) => {
          const selected = data.state === action.value;
          return (
            <Pressable
              key={action.value}
              accessibilityRole="button"
              accessibilityState={{ selected, disabled: !data.canCheckIn || update.isPending }}
              disabled={!data.canCheckIn || update.isPending}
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
      </View>
      {saveFailure && (
        <View style={{ gap: 6 }} accessibilityRole="alert" testID="floor-today-save-error">
          <Body muted>Não conseguimos salvar. Seus passos voltaram ao que estava confirmado.</Body>
          <Pressable accessibilityRole="button" testID="floor-today-save-retry" onPress={() => save(saveFailure)} style={{ minHeight: 44, justifyContent: "center" }}>
            <Body>Tentar novamente</Body>
          </Pressable>
        </View>
      )}
      {data.completed && <Body muted>Você esteve aqui hoje. Isso já importa.</Body>}
    </Panel>
  );
}
