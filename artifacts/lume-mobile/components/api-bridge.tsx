import React, { useEffect, useState, type ReactNode } from "react";
import { useAuth } from "@clerk/expo";
import { useQueryClient } from "@tanstack/react-query";
import { setDemoMode, setAuthTokenGetter } from "@workspace/api-client-react";
import { ActivityIndicator, View } from "react-native";
import { useColors } from "@/hooks/useColors";

export function ApiBridge({ children }: { children: ReactNode }) {
  const { isLoaded, isSignedIn, userId, getToken } = useAuth();
  const client = useQueryClient(); const c = useColors();
  const key = isLoaded ? userId ?? "demo" : "loading";
  const [bound, setBound] = useState<string>("");
  useEffect(() => {
    if (!isLoaded) return;
    setDemoMode(!isSignedIn);
    setAuthTokenGetter(isSignedIn ? () => getToken() : null);
    client.clear();
    setBound(key);
  }, [key, isLoaded, isSignedIn, getToken, client]);
  if (!isLoaded || bound !== key) return <View style={{ flex: 1, backgroundColor: c.background, justifyContent: "center" }}><ActivityIndicator color={c.primary} /></View>;
  return children;
}
