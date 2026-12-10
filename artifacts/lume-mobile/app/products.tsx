import React, { useState } from "react";
import { Alert } from "react-native";
import { router } from "expo-router";
import { useListProducts, useGetMe, useGetParticipant, useUpdateParticipant } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Page, Body, Panel, Title, Action, Tag, Status, message } from "@/components/lume";
export default function Products() {
  const q = useListProducts(); const me = useGetMe(); const client = useQueryClient();
  const detail = useGetParticipant(me.data?.participantId ?? "", { query: { enabled: !!me.data?.participantId } });
  const [feedback, setFeedback] = useState<string>("");
  const update = useUpdateParticipant({ mutation: { onSuccess: () => { void client.invalidateQueries(); setFeedback("Pacote informado salvo. A liberação depende da conferência da equipe."); }, onError: (e) => setFeedback(message(e)) } });
  return <Page eyebrow="Ecossistema LUME" title="Três formas de caminhar."><Action title="Voltar" secondary onPress={() => router.back()} /><Body muted>Na primeira entrada, 15 meses de ecossistema. Em upgrade, 12 meses com datas confirmadas por Gean, sem soma automática ao saldo anterior.</Body><Status loading={q.isLoading} error={q.error} retry={() => { void q.refetch(); }} />{!!feedback && <Panel><Body>{feedback}</Body></Panel>}
     {q.data?.map((p) => <Panel key={p.id}><Tag>{p.id === "black" ? "BLACK · dourado" : p.id === "circulo" ? "Círculo · prateado" : "LUME"}</Tag><Title small>{p.name}</Title><Body muted>{p.description}</Body><Body>{p.programDuration}</Body>{(p.id === "circulo" || p.id === "black") && p.individualSessions > 0 && <Body>{`${p.individualSessions} encontros individuais${p.extraOnboarding ? " + onboarding extra" : ""}`}</Body>}{p.benefits.map((b) => <Body key={b}>· {b}</Body>)}<Tag>Oferta v{p.version}</Tag>
    {detail.data && <Action title={detail.data.participant.productId === p.id ? "Pacote informado" : "Informar este pacote"} secondary disabled={update.isPending || detail.data.participant.productId === p.id} onPress={() => update.mutate({ id: detail.data!.participant.id, data: { version: detail.data!.participant.version, productId: p.id as "jornada" | "circulo" | "black" } })} />}</Panel>)}
    <Body muted>Sem preços inventados. Selecionar o pacote não equivale a pagamento, contratação confirmada ou acesso liberado.</Body></Page>;
}
