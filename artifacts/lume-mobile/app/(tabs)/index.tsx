import React, { useState } from "react";
import { View, Text, Pressable } from "react-native";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { getListTasksQueryKey, useGetDashboard, useGetLuaStatus, useGetMe, useGetParticipant, useListTasks, useUpdateTask, useUpdateParticipant } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Page, Panel, Title, Body, Tag, Status, Action, dateLabel, common } from "@/components/lume";
import { useColors } from "@/hooks/useColors";
import { Alert } from "react-native";
import { saoPauloToday, sortActiveDeterminants } from "@workspace/api-client-react";
import { LuaOrb, LuaPanel } from "@/components/lua";
import { FloorToday } from "@/components/floor-today";
import { WeeklyCommitment } from "@/components/weekly-commitment";
import { CareUrgentAlerts } from "@/components/care-urgent-alerts";

type MembershipTenure = "new" | "one_to_three_months" | "over_three_months";
const TENURE_OPTIONS: Array<{ value: MembershipTenure; label: string }> = [
  { value: "new", label: "Entrei agora" },
  { value: "one_to_three_months", label: "De 1 a 3 meses" },
  { value: "over_three_months", label: "Há mais de 3 meses" },
];

export default function Home() {
  const c = useColors(); const client = useQueryClient();
  const [luaOpen, setLuaOpen] = useState(false);
  const [luaPrompt, setLuaPrompt] = useState<string | undefined>();
  const [tenureChoice, setTenureChoice] = useState<MembershipTenure | "">("");
  const me = useGetMe(); const q = useGetDashboard({ query: { refetchInterval: 30000 } });
  const isIlluminado = me.data?.role === "participant";
  const luaStatus = useGetLuaStatus({ query: { enabled: isIlluminado, retry: false } });
  const participantId = me.data?.participantId ?? "";
  const participant = useGetParticipant(participantId, { query: { enabled: isIlluminado && !!participantId } });
  const visibleTasks = useListTasks(undefined, { query: { enabled: isIlluminado && !!participantId, queryKey: getListTasksQueryKey() } });
  const determinants = sortActiveDeterminants(visibleTasks.data ?? [], saoPauloToday());
  const mutation = useUpdateTask({ mutation: { onSuccess: () => { void client.invalidateQueries(); }, onError: () => Alert.alert("Não foi possível salvar", "Atualize os registros e tente novamente.") } });
  const tenureMutation = useUpdateParticipant({ mutation: { onSuccess: () => { void client.invalidateQueries(); setTenureChoice(""); }, onError: () => Alert.alert("Não foi possível salvar", "Tente novamente quando a conexão estiver disponível.") } });
  return <>
    <Page eyebrow="Hoje" title={`Um passo de cada vez${me.data?.name ? `, ${me.data.name.split(" ")[0]}` : ""}.`} refreshing={q.isRefetching} onRefresh={() => { void q.refetch(); }}>
    <Body muted>{new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "long", day: "numeric", month: "long" })}</Body>
    <Status loading={q.isLoading && !(isIlluminado && participant.data?.participant.confirmedProductId === "jornada")} error={q.error} retry={() => { void q.refetch(); }} />
    {["admin", "mentor"].includes(me.data?.role ?? "") && <CareUrgentAlerts />}
    {isIlluminado && participant.data?.participant.confirmedProductId === "jornada" && !!participantId && <FloorToday key={participantId} participantId={participantId} onOpenLua={(prompt) => { setLuaPrompt(prompt); setLuaOpen(true); }} />}
    {isIlluminado && participant.data?.participant.confirmedProductId === "jornada" && !!participantId && <WeeklyCommitment participantId={participantId} />}
    {["admin", "operational", "mentor"].includes(me.data?.role ?? "") && <Panel>
      <Title small>Jornada de Ascensão</Title>
      <Body muted>Prepare o encontro com os dados da semana, sem rótulos.</Body>
      <Action title="Resumo semanal do piso" secondary onPress={() => router.push("/floor-summary")} />
    </Panel>}
    {q.data && <>
      {isIlluminado && participant.data && !participant.data.participant.membershipTenure && <Panel><Title small>Há quanto tempo você faz parte da LUME?</Title><Body muted>Essa resposta fica salva no seu cadastro.</Body>{TENURE_OPTIONS.map((option) => <Action key={option.value} title={option.label} secondary={tenureChoice !== option.value} onPress={() => setTenureChoice(option.value)} />)}<Action title={tenureMutation.isPending ? "Salvando…" : "Salvar resposta"} disabled={!tenureChoice || tenureMutation.isPending} onPress={() => { if (!tenureChoice || !participant.data) return; tenureMutation.mutate({ id: participant.data.participant.id, data: { version: participant.data.participant.version, membershipTenure: tenureChoice } }); }} /></Panel>}
      <Panel><View style={common.spaced}><Tag>Presença antes da pressa</Tag><Ionicons name="flame" color={c.primary} size={30} /></View><Title small>O que merece sua atenção hoje?</Title><Body muted>Seus próximos passos vêm dos registros da central.</Body></Panel>
      <View style={{ flexDirection: "row", gap: 12 }}><View style={{ flex: 1 }}><Panel><Title>{String(q.data.openTasks)}</Title><Body muted>tarefas abertas</Body></Panel></View><View style={{ flex: 1 }}><Panel><Title>{String(q.data.meetingsThisWeek)}</Title><Body muted>encontros na semana</Body></Panel></View></View>
      <View style={common.spaced}><Title small>Próximos passos</Title><View style={{ flexDirection: "row", gap: 12 }}><Pressable onPress={() => router.push("/inbox")} accessibilityRole="link"><Text style={{ color: c.primary }}>Entrada</Text></Pressable><Pressable onPress={() => router.push("/quadro")} accessibilityRole="link"><Text style={{ color: c.primary }}>Meu quadro</Text></Pressable></View></View>
      {q.data.priorities.length === 0 && <Body muted>Nenhuma tarefa registrada. Escolha seu próximo passo no quadro.</Body>}
      {q.data.priorities.slice(0, 4).map((t) => <Panel key={t.id}><View style={common.row}><Pressable accessibilityRole="checkbox" accessibilityState={{ checked: t.completed }} accessibilityLabel={t.completed ? `Reabrir ${t.title}` : `Concluir ${t.title}`} disabled={mutation.isPending} onPress={() => mutation.mutate({ id: t.id, data: { version: t.version, completed: !t.completed } })}><Ionicons name={t.completed ? "checkmark-circle" : "ellipse-outline"} size={24} color={t.completed ? c.success : c.primary} /></Pressable><View style={{ flex: 1, gap: 5 }}><Body>{t.title}</Body><Text style={{ color: c.mutedForeground, fontSize: 11 }}>{t.assignee} {t.dueDate ? `· ${dateLabel(t.dueDate)}` : ""}</Text></View></View></Panel>)}
      <Title small>Na sua agenda</Title><Body muted>Somente encontros da central. Google Agenda desconectado.</Body>
      {q.data.upcomingMeetings.length === 0 ? <Panel><Body muted>Nenhum encontro registrado.</Body></Panel> : q.data.upcomingMeetings.map((m) => <Panel key={m.id}><Tag>{dateLabel(m.startsAt)} · {new Date(m.startsAt).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" })}</Tag><Body>{m.title}</Body><Body muted>{m.mentor} · {m.duration} min</Body></Panel>)}
      <Panel><Tag>Dose de Ascensão</Tag><Title small>Curadoria em preparação</Title><Body muted>As reflexões aprovadas pela LUME aparecerão aqui. Nenhuma mensagem oficial publicada nesta entrega.</Body></Panel>
    </>}
    {isIlluminado && !!participantId && <>
      <Title small>Determinantes</Title>
      <Status
        loading={visibleTasks.isLoading}
        error={visibleTasks.error}
        retry={() => { void visibleTasks.refetch(); }}
      />
      {!visibleTasks.isLoading && !visibleTasks.error && determinants.length === 0 && (
        <Panel><Body muted>Marque uma tarefa como determinante no quadro para vê-la aqui</Body></Panel>
      )}
      {!visibleTasks.isLoading && !visibleTasks.error && determinants.map((task) => (
        <Panel key={task.id}>
          <Tag>Determinante</Tag>
          <Body>{task.title}</Body>
          {task.dueDate && <Body muted>{`Prazo · ${dateLabel(task.dueDate)}${task.dueTime ? ` · ${task.dueTime}` : ""}`}</Body>}
          {!!participant.data?.participant.pointB?.trim() && <Body muted>{`Ponto B · ${participant.data.participant.pointB}`}</Body>}
          <Action title="Abrir tarefa" secondary onPress={() => router.push({ pathname: "/task", params: { id: task.id } })} />
        </Panel>
      ))}
    </>}
    {isIlluminado && luaStatus.data?.enabled === true && <View style={{ height: 65 }} />}
    <Action title="Conhecer os produtos" secondary onPress={() => router.push("/products")} />
    </Page>
    {isIlluminado && luaStatus.data?.enabled === true && (
      <>
        <LuaOrb onPress={() => setLuaOpen(true)} />
        <LuaPanel
          visible={luaOpen}
          initialPrompt={luaPrompt}
          onClose={() => setLuaOpen(false)}
          onOpenTask={(id) => {
            setLuaOpen(false);
            router.push({ pathname: "/task", params: { id } });
          }}
        />
      </>
    )}
  </>;
}
