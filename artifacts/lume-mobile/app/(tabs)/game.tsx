import React, { useState } from "react";
import { View } from "react-native";
import { useGetGame } from "@workspace/api-client-react";
import { Page, Panel, Title, Body, Status, Action, Tag } from "@/components/lume";
export default function Game() {
  const [period, setPeriod] = useState<"monthly" | "yearly" | "perpetual">("monthly");
  const q = useGetGame({ period });
  return <Page eyebrow="LUME Game" title="Constância em movimento">
    <Body muted>Sua constância merece o topo. Apenas lançamentos validados entram no placar.</Body>
    <View style={{ gap: 8 }}><Action title="Mensal" secondary={period !== "monthly"} onPress={() => setPeriod("monthly")} /><Action title="Anual" secondary={period !== "yearly"} onPress={() => setPeriod("yearly")} /><Action title="Perpétuo" secondary={period !== "perpetual"} onPress={() => setPeriod("perpetual")} /></View>
    <Status loading={q.isLoading} error={q.error} retry={() => { void q.refetch(); }} />
    {q.data && <><Tag>{q.data.reference}</Tag><Panel><Title small>{q.data.ranking.length ? "Placar validado" : "Placar em preparação"}</Title><Body muted>{q.data.migrationStatus}</Body>{q.data.ranking.map((r) => <Body key={r.participantId}>{r.position}. {r.name} · {r.points} pontos</Body>)}</Panel><Title small>Regras recuperadas</Title><Body muted>Referências do documento mestre, ainda sujeitas à publicação de limites e critérios.</Body>{q.data.rules.map((r) => <Panel key={r.id}><Tag>{r.points} pontos</Tag><Body>{r.title}</Body><Body muted>{r.description}</Body></Panel>)}</>}
  </Page>;
}
