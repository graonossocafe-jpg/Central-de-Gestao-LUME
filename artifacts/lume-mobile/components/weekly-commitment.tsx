import React, { useRef, useState } from "react";
import { Text, View } from "react-native";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetParticipantFloorTodayQueryKey,
  getGetWeeklyFloorSummaryQueryKey,
  useGetParticipantFloorToday,
  useSetParticipantWeeklyFloorCommitment,
  type ParticipantFloorToday,
} from "@workspace/api-client-react";
import { Action, Body, Field, Panel, Title } from "@/components/lume";
import { useColors } from "@/hooks/useColors";

export function WeeklyCommitment({ participantId }: { participantId: string }) {
  const c = useColors();
  const client = useQueryClient();
  const queryKey = getGetParticipantFloorTodayQueryKey(participantId);
  const query = useGetParticipantFloorToday(participantId, { query: { enabled: Boolean(participantId), queryKey } });
  const save = useSetParticipantWeeklyFloorCommitment();
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const savingRef = useRef(false);
  const value = draft ?? query.data?.weeklyCommitment?.text ?? "";

  if (query.isLoading) return <Panel>
    <View style={{ gap: 10 }} accessibilityLabel="Carregando o compromisso da semana">
      <View style={{ height: 11, width: 180, borderRadius: 8, backgroundColor: c.secondary }} />
      <View style={{ height: 42, borderRadius: 8, backgroundColor: c.secondary, opacity: 0.7 }} />
    </View>
  </Panel>;
  if (query.isError || !query.data) return <Panel>
    <Title small>Seu compromisso desta semana</Title>
    <Body muted>Não conseguimos carregar agora.</Body>
    <Action title="Tentar carregar de novo" secondary onPress={() => { void query.refetch(); }} />
  </Panel>;

  const submit = async () => {
    const text = value.trim();
    if (!query.data.canCheckIn || text.length < 2 || savingRef.current) return;
    savingRef.current = true;
    setError(null);
    try {
      const saved = await save.mutateAsync({
        id: participantId,
        data: { version: query.data.weeklyCommitment?.version ?? 0, text },
      });
      client.setQueryData<ParticipantFloorToday>(queryKey, (current) => current ? { ...current, weeklyCommitment: saved } : current);
      setDraft(null);
      void client.invalidateQueries({ queryKey: getGetWeeklyFloorSummaryQueryKey() });
    } catch {
      setError("Não conseguimos salvar agora. Seu texto ficou aqui; tente novamente.");
    } finally {
      savingRef.current = false;
    }
  };

  return <Panel>
    <Text style={{ color: c.primary, fontFamily: "Manrope_700Bold", fontSize: 11, letterSpacing: 1 }}>ENCONTRO DE SEGUNDA</Text>
    <Title small>Seu compromisso desta semana</Title>
    {query.data.weeklyCommitment ? <>
      <Body>{query.data.weeklyCommitment.text}</Body>
      <Body muted>{`Combinado com ${query.data.weeklyCommitment.authorName}`}</Body>
    </> : <Body muted>Na segunda a gente combina o seu.</Body>}
    {query.data.canCheckIn && <>
      <Field label="Seu compromisso desta semana" value={value} maxLength={160} multiline placeholder="Um passo que faz sentido para você" onChangeText={setDraft} />
      <Action title={save.isPending ? "Salvando…" : query.data.weeklyCommitment ? "Atualizar compromisso" : "Salvar compromisso"} onPress={() => void submit()} disabled={value.trim().length < 2} />
    </>}
    {error && <Text accessibilityRole="alert" style={{ color: c.destructive, fontSize: 12 }}>{error}</Text>}
  </Panel>;
}
