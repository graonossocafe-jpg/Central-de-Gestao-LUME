import React, { type ReactNode } from "react";
import { View, Text, Pressable, StyleSheet, Platform, ActivityIndicator, TextInput, type TextInputProps, RefreshControl } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { useColors } from "@/hooks/useColors";
import { useAuth } from "@clerk/expo";
import { router } from "expo-router";
import { KeyboardAwareScrollViewCompat } from "@/components/KeyboardAwareScrollViewCompat";

export const productNames: Record<string, string> = { jornada: "Jornada de Ascensão", circulo: "Círculo dos Iluminados", black: "LUME Black" };
export const taskLabels = { later: "Próximas semanas", week: "Nesta semana", progress: "Em andamento", done: "Concluído", not_done: "Não realizado" };
export const dateLabel = (value: string) => new Date(value.length === 10 ? `${value}T12:00:00-03:00` : value).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "short" });
export const message = (error: unknown) => error instanceof Error ? error.message : "Não foi possível concluir. Tente novamente.";

export function Title({ children, small = false }: { children: ReactNode; small?: boolean }) {
  const c = useColors();
  return <Text style={{ fontFamily: "Fraunces_500Medium", color: c.foreground, fontSize: small ? 23 : 34, lineHeight: small ? 30 : 42 }}>{children}</Text>;
}
export function Body({ children, muted = false }: { children: ReactNode; muted?: boolean }) {
  const c = useColors();
  return <Text style={{ fontFamily: "Manrope_400Regular", color: muted ? c.mutedForeground : c.foreground, fontSize: 14, lineHeight: 22 }}>{children}</Text>;
}
export function Panel({ children }: { children: ReactNode }) {
  const c = useColors();
  return <View style={{ padding: 18, borderWidth: 1, borderColor: c.border, backgroundColor: c.card, borderRadius: c.radius, gap: 10 }}>{children}</View>;
}
export function Action({ title, onPress, secondary = false, disabled = false, icon }: { title: string; onPress: () => void; secondary?: boolean; disabled?: boolean; icon?: keyof typeof Ionicons.glyphMap }) {
  const c = useColors();
  return <Pressable accessibilityRole="button" accessibilityLabel={title} testID={`button-${title}`} disabled={disabled} onPress={onPress} style={({ pressed }) => ({ opacity: disabled ? .4 : pressed ? .7 : 1, minHeight: 48, paddingHorizontal: 17, paddingVertical: 12, borderRadius: c.radius, backgroundColor: secondary ? c.secondary : c.primary, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 9 })}>
    {icon && <Ionicons name={icon} size={19} color={secondary ? c.foreground : c.primaryForeground} />}
    <Text style={{ color: secondary ? c.foreground : c.primaryForeground, fontFamily: "Manrope_700Bold", fontSize: 14 }}>{title}</Text>
  </Pressable>;
}
export function Field({ label, ...props }: TextInputProps & { label: string }) {
  const c = useColors();
  return <View style={{ gap: 8 }}><Body>{label}</Body><TextInput {...props} accessibilityLabel={label} testID={`input-${label}`} placeholderTextColor={c.mutedForeground} style={[{ minHeight: 50, color: c.foreground, borderColor: c.input, borderWidth: 1, borderRadius: c.radius, backgroundColor: c.background, padding: 13, fontFamily: "Manrope_400Regular", fontSize: 15 }, props.multiline && { minHeight: 100, textAlignVertical: "top" }]} /></View>;
}
export function Tag({ children }: { children: ReactNode }) {
  const c = useColors(); return <Text style={{ alignSelf: "flex-start", borderWidth: 1, borderColor: c.border, borderRadius: 30, paddingHorizontal: 10, paddingVertical: 4, color: c.accentForeground, fontSize: 11, fontFamily: "Manrope_600SemiBold" }}>{children}</Text>;
}
export function Page({ title, eyebrow, children, refreshing, onRefresh }: { title: string; eyebrow?: string; children: ReactNode; refreshing?: boolean; onRefresh?: () => void }) {
  const c = useColors(); const insets = useSafeAreaInsets(); const { isSignedIn } = useAuth();
  return <View style={{ flex: 1, backgroundColor: c.background }}><KeyboardAwareScrollViewCompat keyboardShouldPersistTaps="handled" bottomOffset={60} refreshControl={onRefresh ? <RefreshControl tintColor={c.primary} refreshing={!!refreshing} onRefresh={onRefresh} /> : undefined} contentContainerStyle={{ paddingHorizontal: 22, paddingTop: (Platform.OS === "web" ? 67 : insets.top) + 18, paddingBottom: 115 + (Platform.OS === "web" ? 34 : insets.bottom), gap: 20 }}>
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
      <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}><Image source={require("@/assets/images/lume-icon.png")} style={{ width: 30, height: 30, borderRadius: 7 }} /><Text style={{ color: c.foreground, fontFamily: "Manrope_700Bold", fontSize: 17, letterSpacing: 3 }}>LUME</Text></View>
      {!isSignedIn ? <Pressable accessibilityRole="button" testID="sign-in" onPress={() => router.push("/auth")}><Text style={{ color: c.primary, fontFamily: "Manrope_600SemiBold" }}>Entrar</Text></Pressable> : <Ionicons name="flame-outline" size={22} color={c.primary} />}
    </View>
    {!isSignedIn && <Tag>Demonstração isolada · dados fictícios</Tag>}
    <View style={{ gap: 5 }}>{eyebrow && <Text style={{ fontFamily: "Manrope_600SemiBold", fontSize: 10, letterSpacing: 2, textTransform: "uppercase", color: c.primary }}>{eyebrow}</Text>}<Title>{title}</Title></View>
    {children}
  </KeyboardAwareScrollViewCompat></View>;
}
export function Status({ loading, error, retry }: { loading?: boolean; error?: unknown; retry?: () => void }) {
  const c = useColors();
  if (loading) return <ActivityIndicator color={c.primary} style={{ marginVertical: 30 }} />;
  if (error) return <Panel><Body>Não conseguimos carregar os registros.</Body><Body muted>{message(error)}</Body>{retry && <Action title="Tentar novamente" onPress={retry} secondary />}</Panel>;
  return null;
}
export const common = StyleSheet.create({ row: { flexDirection: "row", gap: 12, alignItems: "center" }, spaced: { flexDirection: "row", gap: 12, justifyContent: "space-between", alignItems: "center" } });
