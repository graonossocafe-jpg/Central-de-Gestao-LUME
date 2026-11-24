import React, { useState } from "react";
import { View, ScrollView, Pressable, Text } from "react-native";
import { useListTasks } from "@workspace/api-client-react";
import { router } from "expo-router";
import { Page, Body, Panel, Tag, Status, Action, taskLabels, dateLabel } from "@/components/lume";
import { useColors } from "@/hooks/useColors";

export default function Board() {
  const c = useColors(); const [status, setStatus] = useState<keyof typeof taskLabels>("week");
  const q = useListTasks(undefined, { query: { refetchInterval: 30000 } });
  const rows = q.data?.filter((t) => t.status === status) ?? [];
  return <Page eyebrow="Intenção em ação" title="Meu quadro" refreshing={q.isRefetching} onRefresh={() => { void q.refetch(); }}>
    <Body muted>Um quadro, vários próximos passos. O prazo e o dia planejado são informações diferentes.</Body>
    <Action title="Nova tarefa" icon="add-outline" onPress={() => router.push("/task")} />
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
      {(Object.keys(taskLabels) as (keyof typeof taskLabels)[]).map((s) => <Pressable key={s} accessibilityRole="tab" accessibilityState={{ selected: s === status }} onPress={() => setStatus(s)} style={{ paddingHorizontal: 14, paddingVertical: 10, borderRadius: 30, backgroundColor: s === status ? c.accent : c.card, borderColor: c.border, borderWidth: 1 }}><Text style={{ color: s === status ? c.accentForeground : c.mutedForeground, fontSize: 12 }}>{taskLabels[s]}</Text></Pressable>)}
    </ScrollView>
    <Status loading={q.isLoading} error={q.error} retry={() => { void q.refetch(); }} />
    {q.data && rows.length === 0 && <Panel><Body>Nenhuma tarefa nesta etapa.</Body><Body muted>Você pode criar um passo novo ou mover uma tarefa de outra etapa.</Body></Panel>}
    {rows.map((t) => <Pressable key={t.id} accessibilityRole="button" accessibilityLabel={`Editar ${t.title}`} onPress={() => router.push({ pathname: "/task", params: { id: t.id } })}><Panel><Tag>{t.visibility === "private" ? "Privada" : t.visibility === "shared" ? "Acompanhamento compartilhado" : "Equipe"}</Tag><Body>{t.title}</Body>{!!t.description && <Body muted>{t.description}</Body>}<View style={{ gap: 4 }}><Body muted>{t.assignee}{t.participantName ? ` · ${t.participantName}` : ""}</Body>{t.dueDate && <Body muted>Prazo: {dateLabel(t.dueDate)}</Body>}</View></Panel></Pressable>)}
  </Page>;
}
