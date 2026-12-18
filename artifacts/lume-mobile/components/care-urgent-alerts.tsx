import React from "react";
import { Pressable, Text, View } from "react-native";
import { useQueryClient } from "@tanstack/react-query";
import {
  getListLumeNotificationsQueryKey,
  useClaimLumeCareIncident,
  useGetMe,
  useListLumeNotifications,
} from "@workspace/api-client-react";
import { Panel, Title, Body } from "@/components/lume";
import { useColors } from "@/hooks/useColors";

export function CareUrgentAlerts() {
  const colors = useColors();
  const client = useQueryClient();
  const me = useGetMe();
  const allowed = me.data?.role === "admin" || me.data?.role === "mentor";
  const query = useListLumeNotifications({ query: { enabled: allowed, queryKey: getListLumeNotificationsQueryKey() } });
  const claim = useClaimLumeCareIncident();
  const urgent = (query.data ?? []).filter((notification) => notification.kind === "care_urgent");
  if (!allowed || (!urgent.length && !query.isLoading && !query.isError)) return null;
  return <Panel>
    <Title small>Alertas de cuidado</Title>
    {query.isLoading ? <View style={{ height: 52, borderRadius: 12, backgroundColor: colors.secondary, opacity: 0.65 }} accessibilityLabel="Carregando alertas" />
      : query.isError ? <Pressable onPress={() => { void query.refetch(); }} style={{ minHeight: 44, justifyContent: "center" }}><Body>Não foi possível carregar os alertas. Tentar novamente.</Body></Pressable>
        : urgent.map((notification) => <View key={notification.id} style={{ gap: 8, borderWidth: 1, borderColor: colors.destructive, borderRadius: 14, padding: 12 }}>
          <Text style={{ color: colors.foreground, fontFamily: "Manrope_600SemiBold", fontSize: 14 }}>A equipe foi chamada para apoiar uma pessoa</Text>
          <Text style={{ color: colors.mutedForeground, fontSize: 11 }}>{new Date(notification.createdAt).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}</Text>
          {notification.careStatus === "open" ? <Pressable
            onPress={() => claim.mutate({ id: notification.id }, { onSuccess: () => { void client.invalidateQueries({ queryKey: getListLumeNotificationsQueryKey() }); } })}
            accessibilityRole="button"
            style={{ minHeight: 46, justifyContent: "center", alignItems: "center", borderRadius: 12, backgroundColor: colors.destructive }}
          ><Text style={{ color: colors.primaryForeground, fontSize: 12, fontWeight: "700" }}>
            {claim.isError && claim.variables?.id === notification.id ? "Tentar novamente" : "Vi e vou falar com a pessoa"}
          </Text></Pressable>
            : <Body muted>{`${notification.claimedByName ?? "Alguém da equipe"} assumiu${notification.claimedAt ? ` · ${new Date(notification.claimedAt).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" })}` : ""}.`}</Body>}
        </View>)}
  </Panel>;
}
