import React from "react";
import { View, Text, Pressable } from "react-native";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useGetDashboard, useGetMe, useUpdateTask } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Page, Panel, Title, Body, Tag, Status, Action, dateLabel, common } from "@/components/lume";
import { useColors } from "@/hooks/useColors";
import { Alert } from "react-native";

export default function Home() {
  const c = useColors(); const client = useQueryClient();
  const me = useGetMe(); const q = useGetDashboard({ query: { refetchInterval: 30000 } });
  const mutation = useUpdateTask({ mutation: { onSuccess: () => { void client.invalidateQueries(); }, onError: () => Alert.alert("Não foi possível salvar", "Atualize os registros e tente novamente.") } });
  return <Page eyebrow="Hoje com a Lua" title={`Um passo de cada vez${me.data?.name ? `, ${me.data.name.split(" ")[0]}` : ""}.`} refreshing={q.isRefetching} onRefresh={() => { void q.refetch(); }}>
    <Body muted>{new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "long", day: "numeric", month: "long" })}</Body>
    <Status loading={q.isLoading} error={q.error} retry={() => { void q.refetch(); }} />
    {q.data && <>
      <Panel><View style={common.spaced}><Tag>Presença antes da pressa</Tag><Ionicons name="flame" color={c.primary} size={30} /></View><Title small>O que merece sua atenção hoje?</Title><Body muted>Seus próximos passos vêm dos registros da central. A Lua IA ainda não está ativa.</Body></Panel>
      <View style={{ flexDirection: "row", gap: 12 }}><View style={{ flex: 1 }}><Panel><Title>{String(q.data.openTasks)}</Title><Body muted>tarefas abertas</Body></Panel></View><View style={{ flex: 1 }}><Panel><Title>{String(q.data.meetingsThisWeek)}</Title><Body muted>encontros na semana</Body></Panel></View></View>
      <View style={common.spaced}><Title small>Próximos passos</Title><Pressable onPress={() => router.push("/quadro")} accessibilityRole="link"><Text style={{ color: c.primary }}>Meu quadro</Text></Pressable></View>
      {q.data.priorities.length === 0 && <Body muted>Nenhuma tarefa registrada. Escolha seu próximo passo no quadro.</Body>}
      {q.data.priorities.slice(0, 4).map((t) => <Panel key={t.id}><View style={common.row}><Pressable accessibilityRole="checkbox" accessibilityState={{ checked: false }} accessibilityLabel={`Concluir ${t.title}`} disabled={mutation.isPending} onPress={() => mutation.mutate({ id: t.id, data: { version: t.version, status: "done" } })}><Ionicons name="ellipse-outline" size={24} color={c.primary} /></Pressable><View style={{ flex: 1, gap: 5 }}><Body>{t.title}</Body><Text style={{ color: c.mutedForeground, fontSize: 11 }}>{t.assignee} {t.dueDate ? `· ${dateLabel(t.dueDate)}` : ""}</Text></View></View></Panel>)}
      <Title small>Na sua agenda</Title><Body muted>Somente encontros da central. Google Agenda desconectado.</Body>
      {q.data.upcomingMeetings.length === 0 ? <Panel><Body muted>Nenhum encontro registrado.</Body></Panel> : q.data.upcomingMeetings.map((m) => <Panel key={m.id}><Tag>{dateLabel(m.startsAt)} · {new Date(m.startsAt).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" })}</Tag><Body>{m.title}</Body><Body muted>{m.mentor} · {m.duration} min</Body></Panel>)}
      <Panel><Tag>Dose de Ascensão</Tag><Title small>Curadoria em preparação</Title><Body muted>As reflexões aprovadas pela LUME aparecerão aqui. Nenhuma mensagem oficial publicada nesta entrega.</Body></Panel>
    </>}
    <Action title="Conhecer os produtos" secondary onPress={() => router.push("/products")} />
  </Page>;
}
