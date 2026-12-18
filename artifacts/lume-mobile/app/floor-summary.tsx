import React, { useRef, useState } from "react";
import { Text, View } from "react-native";
import { Stack } from "expo-router";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetWeeklyFloorSummaryQueryKey,
  useGetMe,
  useGetWeeklyFloorSummary,
  useSetParticipantWeeklyFloorCommitment,
  type FloorWeeklyCommitment,
} from "@workspace/api-client-react";
import { Action, Body, Field, Page, Panel, Status, Tag, Title } from "@/components/lume";
import { useColors } from "@/hooks/useColors";

function commitmentResponseLabel(status: string) {
  if (status === "pending") return "Aguardando a escolha da pessoa";
  if (status === "accepted") return "Aceita";
  if (status === "declined") return "Preferiu manter como estava";
  if (status === "stale") return "Deixou de ser atual após uma mudança no piso";
  return "Sem resposta";
}

function CommitmentEditor({ participantId, commitment }: { participantId: string; commitment: FloorWeeklyCommitment | null }) {
  const c = useColors();
  const client = useQueryClient();
  const mutation = useSetParticipantWeeklyFloorCommitment();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(commitment?.text ?? "");
  const [error, setError] = useState("");
  const inFlight = useRef(false);

  const save = () => {
    const value = text.trim();
    if (value.length < 2 || inFlight.current) return;
    inFlight.current = true;
    setError("");
    mutation.mutate({ id: participantId, data: { version: commitment?.version ?? 0, text: value } }, {
      onSuccess: () => {
        setEditing(false);
        void client.invalidateQueries({ queryKey: getGetWeeklyFloorSummaryQueryKey() });
      },
      onError: () => setError("Não foi possível salvar. Tente novamente quando a conexão voltar."),
      onSettled: () => { inFlight.current = false; },
    });
  };

  if (!editing) return <View style={{ gap: 7 }}>
    {commitment ? <><Body>{commitment.text}</Body><Body muted>{`Registrado por ${commitment.authorName}`}</Body></> : <Body muted>Na segunda a gente combina o seu.</Body>}
    <Action title={commitment ? "Editar compromisso" : "Registrar compromisso"} secondary onPress={() => setEditing(true)} />
  </View>;
  return <View style={{ gap: 8 }}>
    <Field label="Compromisso desta semana" value={text} maxLength={160} multiline placeholder="Um passo possível para esta semana" onChangeText={setText} />
    <Action title={mutation.isPending ? "Salvando…" : "Salvar compromisso"} disabled={text.trim().length < 2} onPress={save} />
    <Action title="Cancelar" secondary onPress={() => { setEditing(false); setText(commitment?.text ?? ""); setError(""); }} />
    {!!error && <Text accessibilityRole="alert" style={{ color: c.destructive, fontSize: 12 }}>{error}</Text>}
  </View>;
}

export default function FloorSummaryPage() {
  const c = useColors();
  const me = useGetMe();
  const allowed = ["admin", "operational", "mentor"].includes(me.data?.role ?? "");
  const query = useGetWeeklyFloorSummary({ query: { enabled: allowed } });

  if (!allowed) return <Page eyebrow="Jornada de Ascensão" title="Piso da semana">
    <Stack.Screen options={{ headerShown: false }} />
    <Panel><Body>Esta visão está disponível para administração, operação e mentores atribuídos.</Body></Panel>
  </Page>;

  return <Page eyebrow="Jornada de Ascensão" title="Piso da semana" refreshing={query.isRefetching} onRefresh={() => { void query.refetch(); }}>
    <Stack.Screen options={{ headerShown: false }} />
    <Body muted>{query.data ? `Últimos 7 dias desde ${query.data.lastSevenStart} · semana iniciada em ${query.data.weekStart}.` : "Números e combinados para preparar o encontro."}</Body>
    <Status loading={query.isLoading} error={query.error} retry={() => { void query.refetch(); }} />
    {query.data?.participants.length === 0 && <Panel><Body muted>Nenhuma matrícula vigente na Jornada está disponível nesta visão.</Body></Panel>}
    {query.data?.participants.map((person) => (
      <Panel key={person.participantId}>
        <Title small>{person.name}</Title>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <Tag>{`Piso cumprido · ${person.daysCompleted}/7 dias`}</Tag>
          <Tag>{`Retornos · ${person.returnsThisWeek}`}</Tag>
          <Tag>{`Foi difícil · ${person.difficultCount}`}</Tag>
          <Tag>{`Quero conversar · ${person.wantToTalkCount}`}</Tag>
        </View>
        <View style={{ gap: 8, borderTopWidth: 1, borderColor: c.border, paddingTop: 12 }}>
          <Body>Seu compromisso desta semana</Body>
          <CommitmentEditor key={`${person.participantId}-${person.commitment?.version ?? 0}`} participantId={person.participantId} commitment={person.commitment} />
        </View>
        <View style={{ gap: 7, borderTopWidth: 1, borderColor: c.border, paddingTop: 12 }}>
          <Body>Última sugestão de ajuste do piso</Body>
          {person.lastSuggestion ? <>
            <Body>{`${person.lastSuggestion.action === "mais_leve" ? "Mais leve" : "Próximo passo"} · ${commitmentResponseLabel(person.lastSuggestion.status)}`}</Body>
            <Body muted>{person.lastSuggestion.message}</Body>
            {person.lastSuggestion.items.map((item, index) => <Body key={`${item.pillar}-${index}`}>{`• ${item.text}`}</Body>)}
          </> : <Body muted>Nenhuma sugestão recente.</Body>}
        </View>
      </Panel>
    ))}
  </Page>;
}
