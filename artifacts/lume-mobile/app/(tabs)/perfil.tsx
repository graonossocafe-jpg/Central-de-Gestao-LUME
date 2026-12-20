import React, { useState } from "react";
import { View, Alert, Modal } from "react-native";
import { getGetMyBetaConsentQueryKey, useGetMe, useGetMyBetaConsent, useGetParticipant } from "@workspace/api-client-react";
import { useClerk, useAuth } from "@clerk/expo";
import { router } from "expo-router";
import { Page, Body, Panel, Title, Tag, Status, Action, productNames, dateLabel } from "@/components/lume";
import { FloorMessagePreferences } from "@/components/floor-message-preferences";
import { BetaConsentScreen } from "@/components/beta-consent";
export default function Profile() {
  const me = useGetMe(); const { isSignedIn } = useAuth(); const { signOut } = useClerk();
  const q = useGetParticipant(me.data?.participantId ?? "", { query: { enabled: !!me.data?.participantId } });
  const consent = useGetMyBetaConsent({
    query: { enabled: isSignedIn && me.data?.role === "participant", queryKey: getGetMyBetaConsentQueryKey() },
  });
  const [termOpen, setTermOpen] = useState(false);
  const hasIndividualPlan = (productId: string) => productId === "circulo" || productId === "black";
  const welcomeLabel = q.data?.participant.welcomeMeetingStatus === "available"
    ? "Um encontro individual de boas-vindas está disponível para agendamento pela equipe."
    : q.data?.participant.welcomeMeetingStatus === "scheduled" ? "Seu encontro individual de boas-vindas está agendado."
      : q.data?.participant.welcomeMeetingStatus === "used" ? "Seu encontro individual de boas-vindas foi realizado." : "";
  return <Page eyebrow="Minha identidade" title={me.data?.name ?? "Seu espaço LUME"}>
    <Status loading={me.isLoading} error={me.error} retry={() => { void me.refetch(); }} />
    <Panel><Title small>{isSignedIn ? "Uma conta. A mesma caminhada." : "Explore sem misturar os dados."}</Title><Body muted>{isSignedIn ? "Web e aplicativo consultam a mesma identidade e os mesmos serviços. Seu pacote informado não libera acesso sem conferência da equipe." : "Este é um ambiente demonstrativo isolado, com registros fictícios. Entre para acessar sua conta real."}</Body><Tag>{me.data?.demo ? "Demonstração" : me.data?.role === "admin" ? "Administração" : me.data?.role === "mentor" ? "Mentoria" : "Iluminado"}</Tag></Panel>
     {q.data && <Panel><Title small>Minha participação</Title><Body>{productNames[q.data.participant.confirmedProductId ?? q.data.participant.productId]}</Body><Tag>{q.data.participant.confirmedProductId ? "Pacote confirmado" : "Aguardando conferência"}</Tag>{q.data.enrollments.map((e) => <View key={e.id} style={{ gap: 5 }}><Body>Ecossistema: {dateLabel(e.ecosystemStart)} a {dateLabel(e.ecosystemEnd)}</Body>{hasIndividualPlan(e.productId) && <Body muted>{e.sessionsDone} de {e.sessionsTotal} sessões individuais realizadas.{e.extraOnboarding ? " Onboarding extra separado." : ""}</Body>}</View>)}{welcomeLabel ? <Body muted>{welcomeLabel}</Body> : null}</Panel>}
      {me.data?.role === "participant" && me.data.participantId && q.data?.participant.confirmedProductId === "jornada" && <FloorMessagePreferences participantId={me.data.participantId} />}
      <Panel>
        <Title small>Outros espaços</Title>
        <Body muted>Seus caminhos de participação continuam por aqui.</Body>
        <Action title="Entrada" secondary icon="mail-outline" onPress={() => router.push("/inbox")} />
        <Action title="Game" secondary icon="trophy-outline" onPress={() => router.push("/game")} />
        <Action title="Comunidade" secondary icon="people-outline" onPress={() => router.push("/comunidade")} />
      </Panel>
    {isSignedIn && me.data?.role === "participant" && consent.data && (
      <Action title="Ver termo do beta" secondary icon="document-text-outline" onPress={() => setTermOpen(true)} />
    )}
    <Action title="Catálogo e pacote informado" icon="layers-outline" onPress={() => router.push("/products")} />
    {me.data && ["admin", "mentor", "operational"].includes(me.data.role) && <Action title="Iluminados" secondary icon="people-outline" onPress={() => router.push("/people")} />}
    {isSignedIn ? <Action title="Sair da conta" secondary icon="log-out-outline" onPress={() => { void signOut().then(() => router.replace("/")).catch(() => Alert.alert("Não foi possível sair", "Tente novamente.")); }} /> : <Action title="Entrar ou criar conta" onPress={() => router.push("/auth")} />}
    <Body muted>Marca provisória. Publicação nas lojas e validação em dispositivos reais ainda pendentes.</Body>
    <Modal visible={termOpen} animationType="slide" onRequestClose={() => setTermOpen(false)}>
      {consent.data ? <BetaConsentScreen term={consent.data} readOnly onClose={() => setTermOpen(false)} /> : null}
    </Modal>
  </Page>;
}
