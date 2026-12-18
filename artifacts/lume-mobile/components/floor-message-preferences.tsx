import React, { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetParticipantFloorMessagePreferenceQueryKey,
  useGetParticipantFloorMessagePreference,
  useUpdateParticipantFloorMessagePreference,
} from "@workspace/api-client-react";
import { Body, Panel, Title } from "@/components/lume";
import { useColors } from "@/hooks/useColors";

const choices = [
  { mode: "daily" as const, label: "Todos os dias" },
  { mode: "weekdays" as const, label: "Só em dias úteis" },
  { mode: "pause_7_days" as const, label: "Pausar por 7 dias" },
];

function localToday(): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date()).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function FloorMessagePreferences({ participantId }: { participantId: string }) {
  const colors = useColors();
  const client = useQueryClient();
  const queryKey = getGetParticipantFloorMessagePreferenceQueryKey(participantId);
  const query = useGetParticipantFloorMessagePreference(participantId, { query: { queryKey, enabled: Boolean(participantId) } });
  const update = useUpdateParticipantFloorMessagePreference();
  const [saving, setSaving] = useState(false);

  const choose = (mode: typeof choices[number]["mode"]) => {
    const previous = client.getQueryData(queryKey);
    const pauseUntil = mode === "pause_7_days"
      ? (() => { const date = new Date(`${localToday()}T00:00:00.000Z`); date.setUTCDate(date.getUTCDate() + 7); return date.toISOString().slice(0, 10); })()
      : null;
    client.setQueryData(queryKey, { participantId, mode: mode === "pause_7_days" ? "paused" : mode, pausedUntil: pauseUntil });
    setSaving(true);
    update.mutate({ id: participantId, data: { mode } }, {
      onSuccess: (result) => client.setQueryData(queryKey, result),
      onError: () => client.setQueryData(queryKey, previous),
      onSettled: () => setSaving(false),
    });
  };

  return <Panel>
    <Title small>Mensagens da Lua</Title>
    <Body muted>Você escolhe quando quer receber um recado por aqui.</Body>
    {query.isLoading ? <View style={{ height: 42, borderRadius: 12, backgroundColor: colors.secondary, opacity: 0.65 }} accessibilityLabel="Carregando preferência" />
      : query.isError || !query.data ? <Pressable onPress={() => { void query.refetch(); }} style={{ minHeight: 44, justifyContent: "center" }}><Body>Não foi possível carregar. Tentar de novo.</Body></Pressable>
        : <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {choices.map((choice) => {
            const selected = choice.mode === "pause_7_days" ? query.data.mode === "paused" : query.data.mode === choice.mode;
            return <Pressable key={choice.mode} onPress={() => choose(choice.mode)} accessibilityRole="button"
              accessibilityState={{ selected }} testID={`floor-message-preference-${choice.mode}`}
              style={({ pressed }) => ({
                minHeight: 46, justifyContent: "center", paddingHorizontal: 12, borderRadius: 12, borderWidth: 1,
                borderColor: selected ? colors.primary : colors.border,
                backgroundColor: selected ? colors.secondary : pressed ? colors.secondary : "transparent",
              })}>
              <Text style={{ color: selected ? colors.primary : colors.foreground, fontSize: 12, fontWeight: "600" }}>{choice.label}</Text>
            </Pressable>;
          })}
        </View>}
    {saving && <Body muted>Salvando sua preferência…</Body>}
    {query.data?.mode === "paused" && query.data.pausedUntil && <Body muted>{`Pausa até ${new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "numeric", month: "long" }).format(new Date(`${query.data.pausedUntil}T12:00:00-03:00`))}.`}</Body>}
    {update.isError && <Body>Não foi possível salvar. Escolha novamente para tentar.</Body>}
  </Panel>;
}
