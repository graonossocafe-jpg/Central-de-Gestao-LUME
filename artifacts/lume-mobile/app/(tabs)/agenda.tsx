import React from "react";
import { Text, View } from "react-native";
import { useGetDashboard } from "@workspace/api-client-react";
import { Action, Body, Page, Panel, Title, dateLabel } from "@/components/lume";
import { useColors } from "@/hooks/useColors";

export default function Agenda() {
  const c = useColors();
  const dashboard = useGetDashboard({ query: { refetchInterval: 30000 } });

  return (
    <Page
      eyebrow="AGENDA"
      title="Encontros"
      refreshing={dashboard.isRefetching}
      onRefresh={() => { void dashboard.refetch(); }}
    >
      {dashboard.isLoading ? (
        <View accessibilityLabel="Carregando encontros" testID="agenda-loading" style={{ gap: 12 }}>
          <View style={{ height: 86, borderRadius: 18, backgroundColor: "#211E1C", borderWidth: 1, borderColor: "#3F3A36" }} />
          <View style={{ height: 86, borderRadius: 18, backgroundColor: "#211E1C", borderWidth: 1, borderColor: "#3F3A36", opacity: 0.72 }} />
        </View>
      ) : dashboard.error ? (
        <Panel>
          <Text style={{ color: "#F0ECE6", fontFamily: "Fraunces_500Medium", fontSize: 20 }}>Não conseguimos abrir sua agenda.</Text>
          <Body muted>{dashboard.error instanceof Error ? dashboard.error.message : "Tente novamente em instantes."}</Body>
          <Action title="Tentar novamente" secondary onPress={() => { void dashboard.refetch(); }} />
        </Panel>
      ) : dashboard.data?.upcomingMeetings.length ? (
        <View style={{ gap: 10 }} accessibilityLabel="Próximos encontros" testID="agenda-meetings">
          {dashboard.data.upcomingMeetings.map((meeting) => (
            <View key={meeting.id} style={{ flexDirection: "row", gap: 13, padding: 16, borderWidth: 1, borderColor: "#3F3A36", borderRadius: 18, backgroundColor: "#211E1C" }}>
              <View style={{ width: 58, minHeight: 62, alignItems: "center", justifyContent: "center", borderRadius: 16, backgroundColor: "#30251F", borderWidth: 1, borderColor: "#67412B" }}>
                <Text style={{ color: "#F7BC50", fontFamily: "Manrope_700Bold", fontSize: 15 }}>{new Date(meeting.startsAt).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" })}</Text>
              </View>
              <View style={{ flex: 1, justifyContent: "center", gap: 5 }}>
                <Text style={{ color: "#BCB2A9", fontFamily: "Manrope_600SemiBold", fontSize: 11, textTransform: "capitalize" }}>{dateLabel(meeting.startsAt)}</Text>
                <Title small>{meeting.title}</Title>
                <Body muted>{meeting.mentor} · {meeting.duration} min</Body>
              </View>
            </View>
          ))}
        </View>
      ) : (
        <Panel>
          <View style={{ width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", backgroundColor: "#322D2A", borderWidth: 1, borderColor: "#3F3A36" }}>
            <Text style={{ color: c.mutedForeground, fontFamily: "Manrope_700Bold", fontSize: 18 }}>·</Text>
          </View>
          <Text style={{ color: "#F0ECE6", fontFamily: "Fraunces_500Medium", fontSize: 21 }}>Nenhum encontro registrado.</Text>
          <Body muted>Os encontros da Central LUME aparecem aqui quando estiverem confirmados.</Body>
        </Panel>
      )}
    </Page>
  );
}
