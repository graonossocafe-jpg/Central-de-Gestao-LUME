import React, { useEffect, useRef, useState, type ReactNode } from "react";
import { useAuth } from "@clerk/expo";
import { useQueryClient } from "@tanstack/react-query";
import { setDemoMode, setAuthTokenGetter } from "@workspace/api-client-react";
import { ActivityIndicator, View } from "react-native";
import { useColors } from "@/hooks/useColors";
import { clearLastBoardSelection } from "@/lib/last-board-selection";

export function ApiBridge({ children }: { children: ReactNode }) {
  const { isLoaded, isSignedIn, userId, getToken } = useAuth();
  const client = useQueryClient(); const c = useColors();
  const key = isLoaded ? userId ?? "demo" : "loading";
  const [bound, setBound] = useState<string>("");
  const previousUserId = useRef<string | null>(null);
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
  return children;
}
