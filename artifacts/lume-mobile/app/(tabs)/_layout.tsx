import React from "react";
import { Platform, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import { isLiquidGlassAvailable } from "expo-glass-effect";
import { Tabs } from "expo-router";
import { NativeTabs } from "expo-router/unstable-native-tabs";

function NativeLayout() {
  return <NativeTabs>
    <NativeTabs.Trigger name="index"><NativeTabs.Trigger.Icon sf={{ default: "house", selected: "house.fill" }} /><NativeTabs.Trigger.Label>Hoje</NativeTabs.Trigger.Label></NativeTabs.Trigger>
    <NativeTabs.Trigger name="quadro"><NativeTabs.Trigger.Icon sf="checklist" /><NativeTabs.Trigger.Label>Tarefas</NativeTabs.Trigger.Label></NativeTabs.Trigger>
    <NativeTabs.Trigger name="agenda"><NativeTabs.Trigger.Icon sf="calendar" /><NativeTabs.Trigger.Label>Agenda</NativeTabs.Trigger.Label></NativeTabs.Trigger>
    <NativeTabs.Trigger name="perfil"><NativeTabs.Trigger.Icon sf="person.crop.circle" /><NativeTabs.Trigger.Label>Eu</NativeTabs.Trigger.Label></NativeTabs.Trigger>
  </NativeTabs>;
}
export default function Layout() {
  if (Platform.OS === "ios" && isLiquidGlassAvailable()) return <NativeLayout />;
  return <Tabs screenOptions={{ headerShown: false, tabBarActiveTintColor: "#F28136", tabBarInactiveTintColor: "#BCB2A9", tabBarLabelStyle: { fontFamily: "Manrope_500Medium", fontSize: 10 }, tabBarStyle: { position: "absolute", backgroundColor: Platform.OS === "ios" ? "transparent" : "#161413", borderTopColor: "#3F3A36", borderTopWidth: 1, elevation: 0, ...(Platform.OS === "web" ? { height: 84 } : {}) }, tabBarBackground: Platform.OS === "ios" ? () => <BlurView intensity={90} tint="dark" style={StyleSheet.absoluteFill} /> : undefined }}>
      <Tabs.Screen name="index" options={{ title: "Hoje", tabBarIcon: ({ color }) => <Ionicons name="home-outline" color={typeof color === "string" ? color : "#F28136"} size={23} /> }} />
      <Tabs.Screen name="quadro" options={{ title: "Tarefas", tabBarIcon: ({ color }) => <Ionicons name="checkbox-outline" color={typeof color === "string" ? color : "#F28136"} size={23} /> }} />
      <Tabs.Screen name="agenda" options={{ title: "Agenda", tabBarIcon: ({ color }) => <Ionicons name="calendar-outline" color={typeof color === "string" ? color : "#F28136"} size={23} /> }} />
      <Tabs.Screen name="perfil" options={{ title: "Eu", tabBarIcon: ({ color }) => <Ionicons name="person-circle-outline" color={typeof color === "string" ? color : "#F28136"} size={23} /> }} />
      <Tabs.Screen name="inbox" options={{ href: null, title: "Entrada" }} />
      <Tabs.Screen name="game" options={{ href: null, title: "Game" }} />
      <Tabs.Screen name="comunidade" options={{ href: null, title: "Comunidade" }} />
  </Tabs>;
}
