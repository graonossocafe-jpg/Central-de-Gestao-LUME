import React, { useEffect, useRef, useState, type ReactNode } from "react";
import { useAuth } from "@clerk/expo";
import { useQueryClient } from "@tanstack/react-query";
import { getGetMeQueryKey, getGetMyBetaConsentQueryKey, setDemoMode, setAuthTokenGetter, useGetMe, useGetMyBetaConsent } from "@workspace/api-client-react";
import { ActivityIndicator, View } from "react-native";
import { useColors } from "@/hooks/useColors";
import { clearLastBoardSelection } from "@/lib/last-board-selection";
import { Action, Body, Title } from "@/components/lume";
import { BetaConsentScreen } from "@/components/beta-consent";

export function ApiBridge({ children }: { children: ReactNode }) {
  const { isLoaded, isSignedIn, userId, getToken, signOut } = useAuth();
  const client = useQueryClient(); const c = useColors();
  const key = isLoaded ? userId ?? "demo" : "loading";
  const [bound, setBound] = useState<string>("");
  const previousUserId = useRef<string | null>(null);
  const viewer = useGetMe({
    query: {
      enabled: isLoaded && isSignedIn && bound === key,
      queryKey: getGetMeQueryKey(),
    },
  });
  const isParticipant = isSignedIn && viewer.data?.role === "participant" && !viewer.data.trialExpired;
  const consent = useGetMyBetaConsent({
    query: {
      enabled: isParticipant,
      queryKey: getGetMyBetaConsentQueryKey(),
      staleTime: 0,
      refetchInterval: 60_000,
      refetchOnMount: "always",
    },
  });
  useEffect(() => {
    if (!isLoaded) return;
    const previous = previousUserId.current;
    if (previous && (!isSignedIn || (userId && userId !== previous))) {
      void clearLastBoardSelection().catch((error) => {
        console.warn("Could not clear the saved board selection after account change.", error);
      });
      if (!isSignedIn || userId) previousUserId.current = null;
    }
    if (isSignedIn && userId) previousUserId.current = userId;
    setDemoMode(!isSignedIn);
    setAuthTokenGetter(isSignedIn ? () => getToken() : null);
    client.clear();
    setBound(key);
  }, [key, isLoaded, isSignedIn, getToken, client]);
  if (!isLoaded || bound !== key || (isSignedIn && viewer.isLoading) || (isParticipant && consent.isLoading)) {
    return <View style={{ flex: 1, backgroundColor: c.background, justifyContent: "center" }}><ActivityIndicator color={c.primary} /></View>;
  }
  if (viewer.data?.trialExpired) {
    return <View style={{ flex: 1, backgroundColor: c.background, justifyContent: "center", padding: 28, gap: 14 }}>
      <Title>Seu teste grátis terminou</Title>
      <Body muted>Seus dados continuam preservados. A Central não fará cobranças automáticas.</Body>
      <Action title="Sair da conta" secondary onPress={() => { void signOut(); }} />
    </View>;
  }
  if (isParticipant && (consent.isError || !consent.data)) {
    return <View style={{ flex: 1, backgroundColor: c.background, justifyContent: "center", padding: 28, gap: 14 }}>
      <Title>Não foi possível carregar o termo do beta</Title>
      <Body muted>Verifique sua conexão e tente novamente.</Body>
      <Action title="Tentar novamente" onPress={() => { void consent.refetch(); }} />
    </View>;
  }
  if (isParticipant && consent.data?.required && !consent.data.accepted) {
    return <BetaConsentScreen term={consent.data} />;
  }
  return children;
}
