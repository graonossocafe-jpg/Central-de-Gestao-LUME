import React, { useEffect, useRef, useState, type ReactNode } from "react";
import { useAuth } from "@clerk/expo";
import { useQueryClient } from "@tanstack/react-query";
import { getGetMeQueryKey, setDemoMode, setAuthTokenGetter, useGetMe } from "@workspace/api-client-react";
import { ActivityIndicator, View } from "react-native";
import { useColors } from "@/hooks/useColors";
import { clearLastBoardSelection } from "@/lib/last-board-selection";
import { Action, Body, Title } from "@/components/lume";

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
  if (!isLoaded || bound !== key) return <View style={{ flex: 1, backgroundColor: c.background, justifyContent: "center" }}><ActivityIndicator color={c.primary} /></View>;
  if (viewer.data?.trialExpired) {
    return <View style={{ flex: 1, backgroundColor: c.background, justifyContent: "center", padding: 28, gap: 14 }}>
      <Title>Seu teste grátis terminou</Title>
      <Body muted>Seus dados continuam preservados. A Central não fará cobranças automáticas.</Body>
      <Action title="Sair da conta" secondary onPress={() => { void signOut(); }} />
    </View>;
  }
  return children;
}
