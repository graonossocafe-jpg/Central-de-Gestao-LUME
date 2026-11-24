import React, { useState } from "react";
import { router } from "expo-router";
import { useListParticipants } from "@workspace/api-client-react";
import { Page, Body, Panel, Title, Tag, Field, Action, Status, productNames } from "@/components/lume";
export default function People() {
  const [search, setSearch] = useState<string>(""); const q = useListParticipants({ search });
  return <Page eyebrow="Acompanhamento autorizado" title="Iluminados"><Action title="Voltar" secondary onPress={() => router.back()} /><Field label="Buscar participante" value={search} onChangeText={setSearch} /><Status loading={q.isLoading} error={q.error} retry={() => { void q.refetch(); }} />
    {q.data?.map((p) => <Panel key={p.id}><Title small>{p.name}</Title><Tag>{productNames[p.confirmedProductId ?? p.productId]} · {p.confirmedProductId ? "Confirmado" : "Pendente"}</Tag><Body>{p.goal || "Objetivo ainda não registrado."}</Body><Body muted>{p.mentor || "Mentor a definir"}</Body><Body muted>{p.sessionsDone}/{p.sessionsTotal} individuais realizados</Body></Panel>)}
    {q.data?.length === 0 && <Body muted>Nenhum cadastro neste escopo de acesso.</Body>}
  </Page>;
}
