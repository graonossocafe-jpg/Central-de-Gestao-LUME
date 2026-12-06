import React from "react";
import { Platform, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import { isLiquidGlassAvailable } from "expo-glass-effect";
import { Tabs } from "expo-router";
import { NativeTabs } from "expo-router/unstable-native-tabs";
import { useColors } from "@/hooks/useColors";

function NativeLayout() {
  return <NativeTabs>
    <NativeTabs.Trigger name="index"><NativeTabs.Trigger.Icon sf={{ default: "house", selected: "house.fill" }} /><NativeTabs.Trigger.Label>Início</NativeTabs.Trigger.Label></NativeTabs.Trigger>
    <NativeTabs.Trigger name="inbox"><NativeTabs.Trigger.Icon sf="tray" /><NativeTabs.Trigger.Label>Entrada</NativeTabs.Trigger.Label></NativeTabs.Trigger>
    <NativeTabs.Trigger name="quadro"><NativeTabs.Trigger.Icon sf="checklist" /><NativeTabs.Trigger.Label>Meu quadro</NativeTabs.Trigger.Label></NativeTabs.Trigger>
    <NativeTabs.Trigger name="game"><NativeTabs.Trigger.Icon sf="trophy" /><NativeTabs.Trigger.Label>Game</NativeTabs.Trigger.Label></NativeTabs.Trigger>
    <NativeTabs.Trigger name="comunidade"><NativeTabs.Trigger.Icon sf="person.2" /><NativeTabs.Trigger.Label>Comunidade</NativeTabs.Trigger.Label></NativeTabs.Trigger>
    <NativeTabs.Trigger name="perfil"><NativeTabs.Trigger.Icon sf="person.crop.circle" /><NativeTabs.Trigger.Label>Perfil</NativeTabs.Trigger.Label></NativeTabs.Trigger>
  </NativeTabs>;
}
export default function Layout() {
  const c = useColors();
  if (Platform.OS === "ios" && isLiquidGlassAvailable()) return <NativeLayout />;
  return <Tabs screenOptions={{ headerShown: false, tabBarActiveTintColor: c.primary, tabBarInactiveTintColor: c.mutedForeground, tabBarLabelStyle: { fontFamily: "Manrope_500Medium", fontSize: 10 }, tabBarStyle: { position: "absolute", backgroundColor: Platform.OS === "ios" ? "transparent" : c.background, borderTopColor: c.border, borderTopWidth: 1, elevation: 0, ...(Platform.OS === "web" ? { height: 84 } : {}) }, tabBarBackground: Platform.OS === "ios" ? () => <BlurView intensity={90} tint="dark" style={StyleSheet.absoluteFill} /> : undefined }}>
    <Tabs.Screen name="index" options={{ title: "Início", tabBarIcon: () => <Ionicons name="home-outline" color={c.primary} size={23} /> }} />
    <Tabs.Screen name="inbox" options={{ title: "Entrada", tabBarIcon: () => <Ionicons name="mail-outline" color={c.primary} size={23} /> }} />
    <Tabs.Screen name="quadro" options={{ title: "Meu quadro", tabBarIcon: () => <Ionicons name="checkbox-outline" color={c.primary} size={23} /> }} />
    <Tabs.Screen name="game" options={{ title: "Game", tabBarIcon: () => <Ionicons name="trophy-outline" color={c.primary} size={23} /> }} />
    <Tabs.Screen name="comunidade" options={{ title: "Comunidade", tabBarIcon: () => <Ionicons name="people-outline" color={c.primary} size={23} /> }} />
    <Tabs.Screen name="perfil" options={{ title: "Perfil", tabBarIcon: () => <Ionicons name="person-circle-outline" color={c.primary} size={23} /> }} />
  </Tabs>;
}
