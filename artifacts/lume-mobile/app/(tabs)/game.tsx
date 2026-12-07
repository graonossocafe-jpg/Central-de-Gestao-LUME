import React, { useEffect, useState } from "react";
import { View } from "react-native";
import { useGetGame } from "@workspace/api-client-react";
import { Page, Panel, Title, Body, Status, Action, Tag } from "@/components/lume";

function monthLabel(value: string) {
  const parsed = new Date(`${value}-01T12:00:00`);
  return Number.isNaN(parsed.getTime()) ? value : new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric" }).format(parsed);
}

export default function Game() {
  const [period, setPeriod] = useState<"monthly" | "yearly" | "perpetual">("monthly");
  const [monthReference, setMonthReference] = useState<string>();
  const [yearReference, setYearReference] = useState<string>();
  const params = {
    period,
    ...(period === "monthly" && monthReference ? { reference: monthReference } : {}),
    ...(period === "yearly" && yearReference ? { reference: yearReference } : {}),
  };
  const q = useGetGame(params);
  useEffect(() => {
    if (q.data?.period === "monthly" && !monthReference) setMonthReference(q.data.reference);
    if (q.data?.period === "yearly" && !yearReference) setYearReference(q.data.reference);
  }, [q.data?.period, q.data?.reference, monthReference, yearReference]);
  return <Page eyebrow="LUME Game" title="Seu ranking na Central">
    <Body muted>Consulte os pontos conciliados pela Gestão sem sair da Central.</Body>
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      <Action title="Mensal" secondary={period !== "monthly"} onPress={() => setPeriod("monthly")} />
      <Action title="Anual" secondary={period !== "yearly"} onPress={() => setPeriod("yearly")} />
      <Action title="Acumulado" secondary={period !== "perpetual"} onPress={() => setPeriod("perpetual")} />
    </View>
    {period !== "perpetual" && q.data && <View style={{ gap: 8 }}>
      <Body muted>{period === "monthly" ? "Mês do ranking" : "Ano do ranking"}</Body>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {(period === "monthly" ? q.data.availableMonths : q.data.availableYears).map((reference) => {
          const selected = period === "monthly" ? (monthReference ?? q.data.reference) === reference : (yearReference ?? q.data.reference) === reference;
          return <Action
            key={reference}
            title={period === "monthly" ? monthLabel(reference) : reference}
            secondary={!selected}
            onPress={() => period === "monthly" ? setMonthReference(reference) : setYearReference(reference)}
          />;
        })}
      </View>
    </View>}
    <Status loading={q.isLoading} error={q.error} retry={() => { void q.refetch(); }} />
    {q.data && <Panel>
      <Tag>{q.data.reference}</Tag>
      <Title small>{q.data.ranking.length ? "Ranking LUME Game" : "Placar em preparação"}</Title>
      <Body muted>{q.data.migrationStatus}</Body>
      <Body muted>Saldo de abertura de 2026 entra no Anual de 2026 e no Acumulado, nunca no Mensal.</Body>
      {q.data.ranking.length === 0
        ? <Body muted>Ainda não há lançamentos conciliados para este período.</Body>
        : q.data.ranking.map((r) => <Body key={r.participantId}>{r.position}. {r.name} · {new Intl.NumberFormat("pt-BR").format(r.points)} pontos</Body>)}
    </Panel>}
  </Page>;
}
