import React from "react";
import { Platform, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import { isLiquidGlassAvailable } from "expo-glass-effect";
import { Tabs } from "expo-router";
import { NativeTabs } from "expo-router/native-tabs";
import { useGetMe } from "@workspace/api-client-react";

function NativeLayout({ isParticipant }: { isParticipant: boolean }) {
  return <NativeTabs
    backgroundColor="#161413"
    tintColor="#F7BC50"
    iconColor={{ default: "#BCB2A9", selected: "#F7BC50" }}
    labelStyle={{
      default: { color: "#BCB2A9", fontFamily: "Manrope_500Medium", fontSize: 10 },
      selected: { color: "#F7BC50", fontFamily: "Manrope_600SemiBold", fontSize: 10 },
    }}
  >
    <NativeTabs.Trigger name="index"><NativeTabs.Trigger.Icon sf={{ default: "house", selected: "house.fill" }} /><NativeTabs.Trigger.Label>{isParticipant ? "Hoje" : "Início"}</NativeTabs.Trigger.Label></NativeTabs.Trigger>
    <NativeTabs.Trigger name="inbox" hidden={isParticipant}><NativeTabs.Trigger.Icon sf="tray" /><NativeTabs.Trigger.Label>Entrada</NativeTabs.Trigger.Label></NativeTabs.Trigger>
    <NativeTabs.Trigger name="quadro"><NativeTabs.Trigger.Icon sf="checklist" /><NativeTabs.Trigger.Label>{isParticipant ? "Tarefas" : "Meu quadro"}</NativeTabs.Trigger.Label></NativeTabs.Trigger>
    <NativeTabs.Trigger name="agenda" hidden={!isParticipant}><NativeTabs.Trigger.Icon sf="calendar" /><NativeTabs.Trigger.Label>Agenda</NativeTabs.Trigger.Label></NativeTabs.Trigger>
    <NativeTabs.Trigger name="game" hidden={isParticipant}><NativeTabs.Trigger.Icon sf="trophy" /><NativeTabs.Trigger.Label>Game</NativeTabs.Trigger.Label></NativeTabs.Trigger>
    <NativeTabs.Trigger name="comunidade" hidden={isParticipant}><NativeTabs.Trigger.Icon sf="person.2" /><NativeTabs.Trigger.Label>Comunidade</NativeTabs.Trigger.Label></NativeTabs.Trigger>
    <NativeTabs.Trigger name="perfil"><NativeTabs.Trigger.Icon sf="person.crop.circle" /><NativeTabs.Trigger.Label>{isParticipant ? "Eu" : "Perfil"}</NativeTabs.Trigger.Label></NativeTabs.Trigger>
  </NativeTabs>;
}
export default function Layout() {
  const role = useGetMe().data?.role;
  const isParticipant = role == null || role === "participant";
  if (Platform.OS === "ios" && isLiquidGlassAvailable()) return <NativeLayout isParticipant={isParticipant} />;
  return <Tabs screenOptions={{ headerShown: false, tabBarActiveTintColor: "#F7BC50", tabBarInactiveTintColor: "#BCB2A9", tabBarLabelStyle: { fontFamily: "Manrope_500Medium", fontSize: 10 }, tabBarStyle: { position: "absolute", backgroundColor: Platform.OS === "ios" ? "transparent" : "#161413", borderTopColor: "#3F3A36", borderTopWidth: 1, elevation: 0, ...(Platform.OS === "web" ? { height: 84 } : {}) }, tabBarBackground: Platform.OS === "ios" ? () => <BlurView intensity={90} tint="dark" style={StyleSheet.absoluteFill} /> : undefined }}>
      <Tabs.Screen name="index" options={{ title: isParticipant ? "Hoje" : "Início", tabBarIcon: ({ color }) => <Ionicons name="home-outline" color={typeof color === "string" ? color : "#F28136"} size={23} /> }} />
      <Tabs.Screen name="inbox" options={{ href: isParticipant ? null : undefined, title: "Entrada", tabBarIcon: ({ color }) => <Ionicons name="mail-outline" color={typeof color === "string" ? color : "#F28136"} size={23} /> }} />
      <Tabs.Screen name="quadro" options={{ title: isParticipant ? "Tarefas" : "Meu quadro", tabBarIcon: ({ color }) => <Ionicons name="checkbox-outline" color={typeof color === "string" ? color : "#F28136"} size={23} /> }} />
      <Tabs.Screen name="agenda" options={{ href: isParticipant ? undefined : null, title: "Agenda", tabBarIcon: ({ color }) => <Ionicons name="calendar-outline" color={typeof color === "string" ? color : "#F28136"} size={23} /> }} />
      <Tabs.Screen name="game" options={{ href: isParticipant ? null : undefined, title: "Game", tabBarIcon: ({ color }) => <Ionicons name="trophy-outline" color={typeof color === "string" ? color : "#F28136"} size={23} /> }} />
      <Tabs.Screen name="comunidade" options={{ href: isParticipant ? null : undefined, title: "Comunidade", tabBarIcon: ({ color }) => <Ionicons name="people-outline" color={typeof color === "string" ? color : "#F28136"} size={23} /> }} />
      <Tabs.Screen name="perfil" options={{ title: isParticipant ? "Eu" : "Perfil", tabBarIcon: ({ color }) => <Ionicons name="person-circle-outline" color={typeof color === "string" ? color : "#F28136"} size={23} /> }} />
  </Tabs>;
}
