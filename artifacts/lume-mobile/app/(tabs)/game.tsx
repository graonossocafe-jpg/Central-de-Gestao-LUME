import React, { useState } from "react";
import { Linking, View } from "react-native";
import { useGetGame } from "@workspace/api-client-react";
import { Page, Panel, Title, Body, Status, Action, Tag } from "@/components/lume";

const OFFICIAL_SCOREBOARD_URL = "https://lume-rank-hub.lovable.app/";

export default function Game() {
  const [period, setPeriod] = useState<"monthly" | "yearly" | "perpetual">("monthly");
  const [linkError, setLinkError] = useState("");
  const q = useGetGame({ period });
  const openOfficial = async () => {
    setLinkError("");
    try {
      await Linking.openURL(OFFICIAL_SCOREBOARD_URL);
    } catch {
      setLinkError("Não foi possível abrir o placar oficial neste momento.");
    }
  };
  return <Page eyebrow="LUME Game" title="Constância em movimento">
    <Panel>
      <View style={{ gap: 5 }}>
        <Tag>Placar oficial</Tag>
        <Body muted>Durante a migração, consulte o ranking oficial no site do LUME Game.</Body>
      </View>
      <Action title="Abrir placar oficial" icon="open-outline" onPress={openOfficial} />
      {!!linkError && <Body muted>{linkError}</Body>}
    </Panel>
    <Body muted>Apenas lançamentos validados pela Gestão entram no placar da Central.</Body>
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      <Action title="Mensal" secondary={period !== "monthly"} onPress={() => setPeriod("monthly")} />
      <Action title="Anual" secondary={period !== "yearly"} onPress={() => setPeriod("yearly")} />
      <Action title="Acumulado" secondary={period !== "perpetual"} onPress={() => setPeriod("perpetual")} />
    </View>
    <Status loading={q.isLoading} error={q.error} retry={() => { void q.refetch(); }} />
    {q.data && <Panel>
      <Tag>{q.data.reference}</Tag>
      <Title small>{q.data.ranking.length ? "Placar validado" : "Placar em preparação"}</Title>
      <Body muted>{q.data.migrationStatus}</Body>
      <Body muted>Saldo de abertura entra no Anual e no Acumulado, nunca no Mensal.</Body>
      {q.data.ranking.length === 0
        ? <Body muted>Ainda não há lançamentos conciliados para este período.</Body>
        : q.data.ranking.map((r) => <Body key={r.participantId}>{r.position}. {r.name} · {new Intl.NumberFormat("pt-BR").format(r.points)} pontos</Body>)}
    </Panel>}
  </Page>;
}
