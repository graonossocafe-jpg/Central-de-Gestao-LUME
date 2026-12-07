import React, { useEffect, useState } from "react";
import { View } from "react-native";
import { useGetGame, type GetGamePeriod } from "@workspace/api-client-react";
import { Page, Panel, Title, Body, Status, Action, Tag } from "@/components/lume";

function monthLabel(value: string) {
  const parsed = new Date(`${value}-01T12:00:00`);
  return Number.isNaN(parsed.getTime()) ? value : new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric" }).format(parsed);
}

export default function Game() {
  const [period, setPeriod] = useState<GetGamePeriod>("round");
  const [roundReference, setRoundReference] = useState<string>();
  const [monthReference, setMonthReference] = useState<string>();
  const [yearReference, setYearReference] = useState<string>();
  const params = {
    period,
    ...(period === "round" && roundReference ? { reference: roundReference } : {}),
    ...(period === "monthly" && monthReference ? { reference: monthReference } : {}),
    ...(period === "yearly" && yearReference ? { reference: yearReference } : {}),
  };
  const q = useGetGame(params);
  useEffect(() => {
    if (q.data?.period === "round" && !roundReference &&
      q.data.availableRounds.some((round) => round.key === q.data?.reference)) {
      setRoundReference(q.data.reference);
    }
    if (q.data?.period === "monthly" && !monthReference) setMonthReference(q.data.reference);
    if (q.data?.period === "yearly" && !yearReference) setYearReference(q.data.reference);
  }, [q.data?.period, q.data?.reference, monthReference, yearReference, roundReference]);
  const selectedRound = q.data?.availableRounds.find((round) => round.key === q.data.reference);
  return <Page eyebrow="LUME Game" title="Seu ranking na Central">
    <Body muted>Consulte os pontos conciliados pela Gestão sem sair da Central.</Body>
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      <Action title="Rodadas" secondary={period !== "round"} onPress={() => setPeriod("round")} />
      <Action title="Mensal" secondary={period !== "monthly"} onPress={() => setPeriod("monthly")} />
      <Action title="Anual" secondary={period !== "yearly"} onPress={() => setPeriod("yearly")} />
      <Action title="Acumulado" secondary={period !== "perpetual"} onPress={() => setPeriod("perpetual")} />
    </View>
    {period === "round" && q.data?.availableRounds.length ? <View style={{ gap: 8 }}>
      <Body muted>O início é exclusivo e o dia final é inclusivo; o dia de virada não se repete.</Body>
      <View style={{ gap: 8 }}>
        {q.data.availableRounds.map((round) => {
          const selected = (roundReference ?? q.data.reference) === round.key;
          const status = round.status === "verified" ? "Verificada" : round.status === "partial" ? "Parcial" : "Em apuração";
          return <Panel key={round.key}>
            <Title small>{round.label}</Title>
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <Tag>{status}</Tag>
              <Body>{new Intl.NumberFormat("pt-BR").format(round.points)} pontos · {round.participants} pessoas</Body>
            </View>
            <Action title={selected ? "Rodada em exibição" : "Abrir rodada"} secondary={!selected} disabled={selected} onPress={() => setRoundReference(round.key)} />
          </Panel>;
        })}
      </View>
    </View> : null}
    {period === "round" && q.data && !q.data.availableRounds.length && <Body muted>Nenhuma rodada foi importada neste espaço.</Body>}
    {(period === "monthly" || period === "yearly") && q.data && <View style={{ gap: 8 }}>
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
      <Tag>{selectedRound?.label ?? (period === "round" ? "Aguardando rodada" : q.data.reference)}</Tag>
      {selectedRound && <Tag>{selectedRound.status === "verified" ? "Verificada" : selectedRound.status === "partial" ? "Apuração parcial" : "Em apuração"}</Tag>}
      <Title small>{q.data.ranking.length ? "Ranking LUME Game" : "Placar em preparação"}</Title>
      <Body muted>{q.data.migrationStatus}</Body>
      <Body muted>Saldo de abertura de 2026 entra no Anual de 2026 e no Acumulado, nunca no Mensal.</Body>
      {q.data.ranking.length === 0
        ? <Body muted>Ainda não há lançamentos conciliados para este período.</Body>
        : q.data.ranking.map((r) => <Body key={r.participantId}>{r.position}. {r.name} · {new Intl.NumberFormat("pt-BR").format(r.points)} pontos</Body>)}
    </Panel>}
    {q.data?.availableRounds.length ? <Panel>
      <Title small>Histórico de rodadas</Title>
      {q.data.availableRounds.map((round) => {
        const selected = period === "round" && (roundReference ?? q.data.reference) === round.key;
        const status = round.status === "verified" ? "Verificada" : round.status === "partial" ? "Parcial" : "Em apuração";
        return <View key={round.key} style={{ gap: 8, borderTopWidth: 1, borderTopColor: "rgba(255,255,255,0.12)", paddingTop: 12 }}>
          <Body>{round.label}</Body>
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <Tag>{status}</Tag>
            <Body>{new Intl.NumberFormat("pt-BR").format(round.points)} pontos · {round.participants} pessoas</Body>
          </View>
          <Action title={selected ? "Rodada em exibição" : "Abrir rodada"} secondary={!selected} disabled={selected} onPress={() => { setPeriod("round"); setRoundReference(round.key); }} />
        </View>;
      })}
    </Panel> : null}
  </Page>;
}
