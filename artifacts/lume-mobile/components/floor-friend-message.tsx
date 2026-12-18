import React, { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from "react-native-reanimated";
import { useQueryClient } from "@tanstack/react-query";
import {
  floorDailyMessage,
  getGetParticipantFloorDailyMessageQueryKey,
  getGetParticipantFloorTodayQueryKey,
  getListLumeNotificationsQueryKey,
  useGetLuaStatus,
  useGetParticipantFloorDailyMessage,
  usePrepareParticipantFloorDailyMessage,
  useRespondToParticipantFloorDailyMessage,
  type FloorDailyMessage,
} from "@workspace/api-client-react";
import { useColors } from "@/hooks/useColors";

const replies = {
  done: "Que bom saber. Obrigada por me contar.",
  not_yet: "Tudo bem. Ainda tem semana pela frente.",
  want_to_talk: "Avisei a sua mentoria. Alguém vai te procurar.",
} as const;

type Reply = keyof typeof replies;

export function FloorFriendMessage({
  participantId,
  date,
  returnMessage,
  onOpenLua,
}: {
  participantId: string;
  date: string;
  returnMessage?: string;
  onOpenLua?: (prompt: string) => void;
}) {
  const colors = useColors();
  const client = useQueryClient();
  const queryKey = getGetParticipantFloorDailyMessageQueryKey(participantId);
  const todayKey = getGetParticipantFloorTodayQueryKey(participantId);
  const [message, setMessage] = useState(() => floorDailyMessage(date));
  const [reply, setReply] = useState<Reply | null>(null);
  const [failedReply, setFailedReply] = useState<Reply | null>(null);
  const [replyError, setReplyError] = useState(false);
  const preparedDate = useRef<string | null>(null);
  const opacity = useSharedValue(1);
  const reducedMotion = useReducedMotion();
  const animatedStyle = useAnimatedStyle(() => ({ opacity: opacity.value }));
  const { data } = useGetParticipantFloorDailyMessage(participantId, {
    query: { enabled: Boolean(participantId), queryKey, staleTime: 86400000 },
  });
  const luaStatus = useGetLuaStatus({ query: { retry: false } });
  const prepare = usePrepareParticipantFloorDailyMessage();
  const respond = useRespondToParticipantFloorDailyMessage();

  useEffect(() => {
    if (!data) return;
    if (data.shouldPrepare && preparedDate.current !== data.date) {
      preparedDate.current = data.date;
      prepare.mutate({ id: participantId }, {
        onSuccess: (result) => client.setQueryData(queryKey, result),
      });
    }
    setReply(data.response);
    if (data.message) {
      setMessage(data.message);
      if (!reducedMotion) {
        opacity.value = 0;
        opacity.value = withTiming(1, { duration: 240 });
      }
    }
  }, [client, data, opacity, participantId, prepare, queryKey, reducedMotion]);

  const submitReply = (next: Reply, retry = false) => {
    if (!data?.id || data.id === "pending" || data.id === "paused" || (data.response && !retry)) return;
    const previous = client.getQueryData<FloorDailyMessage>(queryKey);
    setReply(next);
    setReplyError(false);
    setFailedReply(null);
    client.setQueryData<FloorDailyMessage>(queryKey, (current) => current ? { ...current, response: next } : current);
    if (next === "want_to_talk") {
      client.setQueryData(todayKey, (current: any) => current ? { ...current, state: "want_to_talk", version: current.version + 1 } : current);
    }
    respond.mutate({ id: participantId, messageId: data.id, data: { response: next } }, {
      onSuccess: (result) => {
        client.setQueryData(queryKey, result.message);
        if (next === "want_to_talk") {
          void client.invalidateQueries({ queryKey: todayKey });
          void client.invalidateQueries({ queryKey: getListLumeNotificationsQueryKey() });
        }
      },
      onError: () => {
        client.setQueryData(queryKey, previous);
        setReply(previous?.response ?? null);
        setFailedReply(next);
        setReplyError(true);
      },
    });
  };

  const shownMessage = returnMessage ?? (data?.message ?? message);
  const controlsVisible = data?.message !== null && Boolean(data?.id && data.id !== "pending" && data.id !== "paused");
  return <View style={{ gap: 10, marginTop: 8 }} accessibilityLiveRegion="polite" testID="floor-friend-message">
    <Animated.Text style={[{ color: colors.mutedForeground, fontSize: 14, lineHeight: 21 }, animatedStyle]} testID="floor-friend-message-text">
      {shownMessage}
    </Animated.Text>
    {controlsVisible && (reply
      ? <View style={{ gap: 5 }}>
          <Text accessibilityRole="text" style={{ color: replyError ? colors.destructive : colors.mutedForeground, fontSize: 12 }}>{replyError ? "Não consegui enviar agora. Tente de novo." : replies[reply]}</Text>
          {replyError && failedReply && <Pressable onPress={() => submitReply(failedReply, true)} accessibilityRole="button" style={{ minHeight: 40, justifyContent: "center" }}>
            <Text style={{ color: colors.primary, fontSize: 13 }}>Tentar novamente</Text>
          </Pressable>}
        </View>
      : <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {([
            ["done", "Deu certo"],
            ["not_yet", "Ainda não"],
            ["want_to_talk", "Quero conversar"],
          ] as Array<[Reply, string]>).map(([value, label]) => <Pressable
            key={value}
            onPress={() => submitReply(value)}
            accessibilityRole="button"
            accessibilityState={{ selected: reply === value }}
            testID={`floor-message-reply-${value}`}
            style={({ pressed }) => ({
              minHeight: 42, justifyContent: "center", paddingHorizontal: 13,
              borderRadius: 22, borderWidth: 1, borderColor: colors.border,
              backgroundColor: pressed ? colors.secondary : "transparent",
            })}
          ><Text style={{ color: colors.foreground, fontSize: 12, fontWeight: "600" }}>{label}</Text></Pressable>)}
          {luaStatus.data?.enabled && onOpenLua && <Pressable
            accessibilityRole="link"
            onPress={() => onOpenLua(`A mensagem que recebi foi: “${shownMessage}”. Quero responder com minhas palavras.`)}
            style={{ minHeight: 42, justifyContent: "center", paddingHorizontal: 8 }}
          ><Text style={{ color: colors.primary, fontSize: 12, textDecorationLine: "underline" }}>Responder com minhas palavras</Text></Pressable>}
        </View>
    )}
  </View>;
}
