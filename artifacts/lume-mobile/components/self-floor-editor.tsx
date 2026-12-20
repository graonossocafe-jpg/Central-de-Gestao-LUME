import React, { useEffect, useState } from "react";
import { Modal, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useQueryClient } from "@tanstack/react-query";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  getGetParticipantFloorQueryKey,
  getGetParticipantFloorTodayQueryKey,
  useCreateParticipantFloorIncreaseIntent,
  useGetParticipantFloor,
  useSetParticipantOwnFloor,
  type FloorIncreaseIntent,
  type ParticipantFloor,
} from "@workspace/api-client-react";
import { Ionicons } from "@expo/vector-icons";
import Svg, { Circle } from "react-native-svg";
import { useColors } from "@/hooks/useColors";
import { useReducedMotion } from "react-native-reanimated";
import { KeyboardAwareScrollViewCompat } from "@/components/KeyboardAwareScrollViewCompat";

type Pillar = "morning_ritual" | "agenda" | "body" | "other";
type DraftItem = { id?: string; text: string; pillar: Pillar };
const pillars: Array<{ id: Pillar; label: string }> = [
  { id: "morning_ritual", label: "Ritual da manhã" },
  { id: "agenda", label: "Agenda" },
  { id: "body", label: "Corpo" },
];
const examples: DraftItem[] = [
  { text: "Beber um copo de água ao acordar", pillar: "morning_ritual" },
  { text: "Olhar a agenda por 1 minuto", pillar: "agenda" },
  { text: "Alongar 2 minutos", pillar: "body" },
];
const increasePause = "Pisos que crescem rápido demais costumam ficar pesados nos dias difíceis. A recomendação da LUME é subir quando a Lua sugerir ou combinando com seu mentor. Se você sente que está pronto, tudo bem: o piso é seu.";
const dayMonth = (value: string) => {
  const date = new Date(`${value.slice(0, 10)}T12:00:00Z`);
  return new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", timeZone: "America/Sao_Paulo" }).format(date);
};

export function SelfFloorEditor({ participantId, adjustmentOpen, adjustmentEndsOn, onOpenLua }: {
  participantId: string;
  adjustmentOpen: boolean;
  adjustmentEndsOn: string | null;
  onOpenLua?: (prompt: string) => void;
}) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const client = useQueryClient();
  const profileKey = getGetParticipantFloorQueryKey(participantId);
  const todayKey = getGetParticipantFloorTodayQueryKey(participantId);
  const profile = useGetParticipantFloor(participantId, { query: { enabled: !!participantId, queryKey: profileKey } });
  const saveFloor = useSetParticipantOwnFloor();
  const createIntent = useCreateParticipantFloorIncreaseIntent();
  const [items, setItems] = useState<DraftItem[]>([]);
  const [dirty, setDirty] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [pauseOpen, setPauseOpen] = useState(false);
  const [selectedPillar, setSelectedPillar] = useState<Pillar>("morning_ritual");
  const [intent, setIntent] = useState<FloorIncreaseIntent | null>(null);
  const [now, setNow] = useState(Date.now());
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const data = profile.data;
  const isFirstFloor = Boolean(data && data.items.length === 0);
  const freeWeek = adjustmentOpen || Boolean(data && !data.startedOn);
  const seconds = intent ? Math.max(0, Math.ceil((new Date(intent.confirmAt).getTime() - now) / 1000)) : 0;
  const expired = Boolean(intent && now >= new Date(intent.expiresAt).getTime());
  const canSave = dirty && !saveFloor.isPending && !items.some((item) => !item.text.trim()) &&
    !(items.some((item) => !item.id) && !freeWeek && (!intent || seconds > 0 || expired));

  useEffect(() => {
    if (data && !dirty) setItems(data.items.map(({ id, text, pillar }) => ({ id, text, pillar: pillar as Pillar })));
  }, [data, dirty]);
  useEffect(() => {
    if (!intent) return;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [intent]);

  const changeItem = (index: number, patch: Partial<DraftItem>) => {
    setItems((current) => current.map((item, i) => i === index ? { ...item, ...patch } : item));
    setDirty(true);
    setStatus("");
    setError("");
  };
  const moveItem = (index: number, direction: -1 | 1) => {
    setItems((current) => {
      const destination = index + direction;
      if (destination < 0 || destination >= current.length) return current;
      const next = [...current];
      [next[index], next[destination]] = [next[destination], next[index]];
      return next;
    });
    setDirty(true);
  };
  const addItem = () => {
    if (items.length >= 3) return;
    if (!freeWeek && !intent) {
      setPauseOpen(true);
      setStatus("");
      return;
    }
    setItems((current) => [...current, { text: "", pillar: "morning_ritual" }]);
    setDirty(true);
  };
  const cancelIncrease = () => {
    const next = items.filter((item) => item.id || item.text.trim());
    const unchanged = Boolean(data && next.length === data.items.length && next.every((item, index) => {
      const original = data.items[index];
      return item.id === original.id && item.text === original.text && item.pillar === original.pillar;
    }));
    setItems(next);
    setDirty(!unchanged);
    setIntent(null);
    setPauseOpen(false);
  };
  const requestIncrease = async () => {
    setError("");
    try {
      const next = await createIntent.mutateAsync({ id: participantId });
      setIntent(next);
      setNow(Date.now());
      if (items.length <= (data?.items.length ?? items.length)) setItems((current) => [...current, { text: "", pillar: "morning_ritual" }]);
      setDirty(true);
    } catch {
      setError("Não foi possível iniciar a pausa agora. Tente novamente.");
    }
  };
  const continueIncrease = () => {
    if (intent && !expired && seconds === 0) {
      setPauseOpen(false);
      return;
    }
    void requestIncrease();
  };
  const save = async () => {
    if (!data || saveFloor.isPending || items.length < 1 || items.length > 3 || items.some((item) => !item.text.trim())) return;
    const increase = !freeWeek && items.some((item) => !item.id);
    if (increase && (!intent || seconds > 0 || expired)) return;
    setError("");
    setStatus("");
    try {
      const saved = await saveFloor.mutateAsync({
        id: participantId,
        data: {
          version: data.version,
          items: items.map(({ id, text, pillar }) => ({ ...(id ? { id } : {}), text: text.trim(), pillar })),
          ...(increase && !freeWeek && intent ? { intentToken: intent.token } : {}),
        },
      });
      client.setQueryData<ParticipantFloor>(profileKey, saved);
      await client.invalidateQueries({ queryKey: todayKey });
      setItems(saved.items.map(({ id, text, pillar }) => ({ id, text, pillar: pillar as Pillar })));
      setDirty(false);
      setIntent(null);
      setPauseOpen(false);
      setEditorOpen(true);
      setStatus(increase ? "Piso atualizado. Siga no seu ritmo." : freeWeek ? "Piso salvo. Você pode ajustar livremente durante sua semana de ajuste." : "Piso ajustado. Um piso menor é melhor que nenhum.");
    } catch {
      setError("Não foi possível salvar seu piso. Tente novamente; seu progresso continua aqui.");
      void profile.refetch();
    }
  };
  const openLua = () => {
    const prompt = "Quero conversar sobre meu piso diário e encontrar um aumento que caiba nos meus dias difíceis.";
    cancelIncrease();
    onOpenLua?.(prompt);
  };
  const baseText = { color: c.foreground, fontFamily: "Manrope_500Medium" as const };

  if (profile.isLoading) return <View style={{ marginTop: 8, gap: 9 }} accessibilityLabel="Carregando seu piso">
    <View style={{ height: 12, width: 130, borderRadius: 7, backgroundColor: c.secondary, opacity: 0.75 }} />
    <View style={{ height: 54, borderRadius: 12, backgroundColor: c.secondary, opacity: 0.55 }} />
  </View>;
  if (profile.isError || !data) return <View style={{ marginTop: 8, padding: 12, borderWidth: 1, borderColor: c.border, borderRadius: c.radius }} accessibilityRole="alert" testID="self-floor-error">
    <Text style={{ ...baseText, color: c.mutedForeground, fontSize: 13 }}>Não conseguimos abrir as escolhas do seu piso.</Text>
    <Pressable accessibilityRole="button" testID="self-floor-retry" onPress={() => { void profile.refetch(); }} style={{ minHeight: 44, justifyContent: "center" }}>
      <Text style={{ ...baseText, color: c.primary }}>Tentar novamente</Text>
    </Pressable>
  </View>;
  return <>
    <View style={{ marginTop: 4, paddingTop: 12, borderTopWidth: 1, borderColor: "#3F3A36", gap: 10 }} testID="self-floor-editor">
    {data.items.length > 0 && <Pressable accessibilityRole="button" accessibilityState={{ expanded: editorOpen }} testID="self-floor-toggle" onPress={() => setEditorOpen((open) => !open)}
      style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 4 }}>
      <Text style={{ ...baseText, color: "#F28136", fontFamily: "Manrope_700Bold", fontSize: 13 }}>Ajustar meu piso</Text>
    </Pressable>}
    </View>

    <Modal visible={isFirstFloor || editorOpen} animationType={reducedMotion ? "none" : "slide"} presentationStyle="fullScreen" onRequestClose={() => setEditorOpen(false)} statusBarTranslucent>
      <View style={{ flex: 1, backgroundColor: "#161413", paddingTop: insets.top }}>
        <View style={{ minHeight: 62, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, borderBottomWidth: 1, borderColor: "#3F3A36" }}>
          <View style={{ gap: 2 }}>
            <Text style={{ color: "#BCB2A9", fontFamily: "monospace", fontSize: 11, letterSpacing: 1.5 }}>{isFirstFloor ? "SEU PRIMEIRO PISO" : "AJUSTAR PISO"}</Text>
            <Text style={{ color: "#F0ECE6", fontFamily: "Fraunces_500Medium", fontSize: 22 }}>Seu piso</Text>
          </View>
          {!isFirstFloor && <Pressable accessibilityRole="button" accessibilityLabel="Fechar editor do piso" testID="self-floor-close" onPress={() => setEditorOpen(false)} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: 22, backgroundColor: "#322D2A" }}>
            <Ionicons name="close" size={21} color="#F0ECE6" />
          </Pressable>}
        </View>
        <KeyboardAwareScrollViewCompat keyboardShouldPersistTaps="handled" bottomOffset={68} contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 20, paddingBottom: 24, gap: 14 }}>
    {(isFirstFloor || editorOpen) && <>
    <View style={{ gap: 4 }}>
       <Text style={{ color: "#F0ECE6", fontFamily: "Fraunces_500Medium", fontSize: isFirstFloor ? 34 : 27, lineHeight: isFirstFloor ? 42 : 35 }}>{isFirstFloor ? "Monte seu piso" : "Ajustar meu piso"}</Text>
       {isFirstFloor && <Text style={{ ...baseText, color: "#BCB2A9", fontSize: 14, lineHeight: 22 }}>Escolha algo tão pequeno que dê para fazer até no seu pior dia.</Text>}
    </View>
    {freeWeek && adjustmentEndsOn && <View style={{ padding: 13, borderWidth: 1, borderColor: "#67412B", borderRadius: 18, backgroundColor: "#211E1C" }}>
      <Text style={{ ...baseText, color: "#BCB2A9", fontSize: 12, lineHeight: 18 }} testID="self-floor-free-week">Semana de ajuste: até {dayMonth(adjustmentEndsOn)} você pode mudar livremente.</Text>
    </View>}
    <View style={{ gap: 8 }}>
      <Text style={{ color: "#BCB2A9", fontFamily: "monospace", fontSize: 11, letterSpacing: 1.2 }}>ESCOLHIDOS · {items.length} DE 3</Text>
    {items.map((item, index) => <View key={item.id ?? `new-${index}`} style={{ padding: 14, borderWidth: 1, borderColor: "#3F3A36", borderRadius: 18, backgroundColor: "#211E1C", gap: 11 }} testID={`self-floor-item-${index}`}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Text style={{ color: c.mutedForeground, fontFamily: "Manrope_600SemiBold", fontSize: 11 }}>Comportamento {index + 1}</Text>
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          {freeWeek && <>
            <Pressable accessibilityRole="button" accessibilityLabel={`Mover comportamento ${index + 1} para cima`} accessibilityState={{ disabled: index === 0 }} disabled={index === 0} testID={`self-floor-move-up-${index}`} onPress={() => moveItem(index, -1)}
              style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center", opacity: index === 0 ? 0.35 : 1 }}>
              <Ionicons name="chevron-up" size={18} color={c.mutedForeground} />
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={`Mover comportamento ${index + 1} para baixo`} accessibilityState={{ disabled: index === items.length - 1 }} disabled={index === items.length - 1} testID={`self-floor-move-down-${index}`} onPress={() => moveItem(index, 1)}
              style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center", opacity: index === items.length - 1 ? 0.35 : 1 }}>
              <Ionicons name="chevron-down" size={18} color={c.mutedForeground} />
            </Pressable>
          </>}
          <Pressable accessibilityRole="button" accessibilityLabel={`Remover comportamento ${index + 1}`} accessibilityState={{ disabled: items.length <= 1 }} disabled={items.length <= 1} testID={`self-floor-remove-${index}`}
            onPress={() => { setItems((current) => current.filter((_, i) => i !== index)); setDirty(true); setStatus(""); }}
             style={{ width: 40, height: 40, alignItems: "center", justifyContent: "center", borderRadius: 20, backgroundColor: "#322D2A", opacity: items.length <= 1 ? 0.35 : 1 }}>
            <Ionicons name="trash-outline" size={18} color={c.mutedForeground} />
          </Pressable>
        </View>
      </View>
      <TextInput accessibilityLabel={`Comportamento ${index + 1}`} testID={`self-floor-input-${index}`} value={item.text} maxLength={120} onChangeText={(text) => changeItem(index, { text })}
        placeholder="Escreva um passo pequeno e concreto" placeholderTextColor={c.mutedForeground} returnKeyType="done"
         style={{ minHeight: 52, borderWidth: 1, borderColor: "#3F3A36", borderRadius: 16, backgroundColor: "#161413", paddingHorizontal: 14, color: "#F0ECE6", fontFamily: "Manrope_500Medium", fontSize: 14 }} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, padding: 4, borderRadius: 18, backgroundColor: "#161413" }}>
        {pillars.map((pillar) => <Pressable key={pillar.id} accessibilityRole="button" accessibilityState={{ selected: item.pillar === pillar.id }} testID={`self-floor-pillar-${index}-${pillar.id}`} onPress={() => changeItem(index, { pillar: pillar.id })}
           style={({ pressed }) => ({ minHeight: 40, paddingHorizontal: 12, justifyContent: "center", borderWidth: 1, borderColor: item.pillar === pillar.id ? "#F28136" : "#3F3A36", borderRadius: 14, backgroundColor: item.pillar === pillar.id || pressed ? "#322D2A" : "transparent" })}>
           <Text style={{ color: item.pillar === pillar.id ? "#F28136" : "#BCB2A9", fontFamily: "Manrope_600SemiBold", fontSize: 11 }}>{pillar.label}</Text>
        </Pressable>)}
      </View>
    </View>)}
    {isFirstFloor && items.length < 3 && <Pressable accessibilityRole="button" testID="self-floor-add" onPress={addItem}
      style={{ minHeight: 54, justifyContent: "center", alignItems: "center", flexDirection: "row", gap: 7, borderWidth: 1, borderStyle: "dashed", borderColor: "#67412B", borderRadius: 18 }}>
      <Ionicons name="add" size={18} color="#F7BC50" /><Text style={{ ...baseText, color: "#F7BC50", fontSize: 13 }}>Escrever o meu</Text>
    </Pressable>}
    </View>
    {isFirstFloor && items.length < 3 && <View style={{ gap: 10 }}>
      <Text style={{ color: "#BCB2A9", fontFamily: "monospace", fontSize: 11, letterSpacing: 1.2 }}>IDEIAS PEQUENAS</Text>
      <View style={{ flexDirection: "row", gap: 5, padding: 4, borderRadius: 18, backgroundColor: "#161413" }}>
        {pillars.map((pillar) => <Pressable key={pillar.id} accessibilityRole="button" accessibilityState={{ selected: selectedPillar === pillar.id }} testID={`self-floor-idea-pillar-${pillar.id}`} onPress={() => setSelectedPillar(pillar.id)}
          style={{ minHeight: 44, flex: 1, justifyContent: "center", alignItems: "center", borderRadius: 14, backgroundColor: selectedPillar === pillar.id ? "#322D2A" : "transparent" }}>
          <Text style={{ color: selectedPillar === pillar.id ? "#F7BC50" : "#BCB2A9", fontFamily: "Manrope_600SemiBold", fontSize: 10 }}>{pillar.id === "morning_ritual" ? "Manhã" : pillar.label}</Text>
        </Pressable>)}
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {examples.filter((example) => example.pillar === selectedPillar).map((example) => <Pressable key={example.pillar} accessibilityRole="button" testID={`self-floor-example-${example.pillar}`} onPress={() => {
          setItems((current) => current.length < 3 ? [...current, { ...example }] : current);
          setDirty(true);
          setStatus("");
        }} style={({ pressed }) => ({ minHeight: 48, maxWidth: 310, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 13, borderRadius: 24, borderWidth: 1, borderColor: "#67412B", backgroundColor: pressed ? "#322D2A" : "#211E1C" })}>
          <Ionicons name="add" size={18} color="#F7BC50" />
          <Text style={{ ...baseText, flexShrink: 1, fontSize: 12, lineHeight: 17 }}>{example.text}</Text>
        </Pressable>)}
      </ScrollView>
    </View>}
    {!!intent && <View accessibilityLiveRegion="polite" testID="self-floor-intent-countdown" style={{ gap: 5 }}>
      <Text style={{ ...baseText, color: c.mutedForeground, fontSize: 12, lineHeight: 18 }}>
        {expired ? "Esta pausa expirou. Para aumentar, comece uma nova pausa consciente." : seconds > 0 ? `Sua pausa está acontecendo. Você poderá confirmar em ${seconds} ${seconds === 1 ? "segundo" : "segundos"}.` : "Sua pausa terminou. Se ainda fizer sentido, você pode confirmar o novo piso."}
      </Text>
      {expired && <Pressable accessibilityRole="button" testID="self-floor-restart-intent" onPress={() => { setIntent(null); setPauseOpen(true); }} style={{ minHeight: 42, justifyContent: "center" }}>
        <Text style={{ ...baseText, color: c.primary, fontFamily: "Manrope_700Bold", fontSize: 12 }}>Iniciar nova pausa</Text>
      </Pressable>}
    </View>}
    {!isFirstFloor && <View style={{ gap: 8 }}>
      <Pressable accessibilityRole="button" disabled={items.length >= 3} testID="self-floor-add" onPress={addItem}
        style={{ minHeight: 52, justifyContent: "center", alignItems: "center", flexDirection: "row", gap: 7, borderWidth: 1, borderStyle: "dashed", borderColor: "#51473F", borderRadius: 16, opacity: items.length >= 3 ? 0.4 : 1 }}>
        <Ionicons name="add" size={18} color={c.foreground} /><Text style={{ ...baseText, fontSize: 13 }}>Adicionar comportamento</Text>
      </Pressable>
    </View>}
    {!!status && <Text accessibilityRole="text" accessibilityLiveRegion="polite" testID="self-floor-status" style={{ ...baseText, color: c.mutedForeground, fontSize: 12, lineHeight: 18 }}>{status}</Text>}
    {!!error && <Text accessibilityRole="alert" testID="self-floor-save-error" style={{ ...baseText, color: c.destructive, fontSize: 12, lineHeight: 18 }}>{error}</Text>}
    </>}
        </KeyboardAwareScrollViewCompat>
        {(isFirstFloor || editorOpen) && items.length > 0 && !pauseOpen && <View style={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: Math.max(insets.bottom, 18), borderTopWidth: 1, borderColor: "#3F3A36", backgroundColor: "#161413" }}>
          <Pressable accessibilityRole="button" disabled={!canSave} testID="self-floor-save" onPress={() => { void save(); }}
            style={{ minHeight: 52, justifyContent: "center", alignItems: "center", borderRadius: 16, backgroundColor: "#F28136", opacity: canSave ? 1 : 0.45 }}>
            <Text style={{ color: "#211E1C", fontFamily: "Manrope_700Bold", fontSize: 14 }}>{saveFloor.isPending ? "Salvando…" : isFirstFloor ? "Acender meu piso" : intent && items.some((item) => !item.id) ? "Confirmar novo piso" : "Salvar piso"}</Text>
          </Pressable>
          {(isFirstFloor || freeWeek) && <Text style={{ color: "#BCB2A9", fontFamily: "Manrope_400Regular", fontSize: 11, textAlign: "center" }}>{isFirstFloor ? "Na primeira semana você ajusta livremente." : adjustmentEndsOn ? `Semana de ajuste: até ${dayMonth(adjustmentEndsOn)}.` : "Na primeira semana você ajusta livremente."}</Text>}
        </View>}
        {pauseOpen && <View pointerEvents="box-none" style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, justifyContent: "flex-end", zIndex: 20, elevation: 20 }} accessibilityLabel="Pausa antes de aumentar" testID="self-floor-conscious-pause">
          <View pointerEvents="none" style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "rgba(10, 8, 6, 0.68)" }} />
          <View style={{ paddingHorizontal: 22, paddingTop: 20, paddingBottom: Math.max(insets.bottom, 22), borderTopLeftRadius: 28, borderTopRightRadius: 28, borderTopWidth: 1, borderColor: "#3F3A36", backgroundColor: "#211E1C", gap: 11 }}>
            <View style={{ width: 42, height: 4, borderRadius: 2, backgroundColor: "#51473F", alignSelf: "center" }} />
            <Text style={{ color: "#F7BC50", fontFamily: "monospace", fontSize: 11, letterSpacing: 1.3 }}>AUMENTAR O PISO</Text>
            <Text style={{ color: "#F0ECE6", fontFamily: "Fraunces_500Medium", fontSize: 26, lineHeight: 32 }}>Antes de aumentar, respira um pouco.</Text>
            <Text style={{ ...baseText, color: "#BCB2A9", fontSize: 12, lineHeight: 18 }}>{increasePause}</Text>
            <View style={{ width: 112, height: 112, borderRadius: 56, alignSelf: "center", alignItems: "center", justifyContent: "center", backgroundColor: "#161413" }}>
              <Svg width={112} height={112} style={{ position: "absolute" }}>
                <Circle cx={56} cy={56} r={49} fill="none" stroke="#322D2A" strokeWidth={5} />
                <Circle
                  cx={56}
                  cy={56}
                  r={49}
                  fill="none"
                  stroke="#F7BC50"
                  strokeWidth={5}
                  strokeLinecap="round"
                  strokeDasharray={2 * Math.PI * 49}
                  strokeDashoffset={2 * Math.PI * 49 * (1 - (intent && !expired ? Math.max(0, Math.min(1, (20 - seconds) / 20)) : 0))}
                  transform="rotate(-90 56 56)"
                />
              </Svg>
              <Text style={{ color: "#F7BC50", fontFamily: "Fraunces_500Medium", fontSize: 33 }}>{intent ? seconds : 20}</Text>
              <Text style={{ color: "#BCB2A9", fontFamily: "Manrope_600SemiBold", fontSize: 9, letterSpacing: 1 }}>{seconds === 1 ? "SEGUNDO" : "SEGUNDOS"}</Text>
            </View>
            <Pressable accessibilityRole="button" disabled={createIntent.isPending || Boolean(intent && !expired && seconds > 0)} testID="self-floor-continue-increase" onPress={continueIncrease}
              style={{ minHeight: 52, justifyContent: "center", alignItems: "center", borderRadius: 16, backgroundColor: "#F28136", opacity: createIntent.isPending || Boolean(intent && !expired && seconds > 0) ? 0.5 : 1 }}>
              <Text style={{ color: "#211E1C", fontFamily: "Manrope_700Bold", fontSize: 13 }}>{createIntent.isPending ? "Preparando sua pausa…" : intent && !expired ? seconds > 0 ? `Você pode confirmar em ${seconds}s` : "Adicionar ao meu piso" : expired ? "Iniciar nova pausa" : "Começar pausa de 20s"}</Text>
            </Pressable>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
              <Pressable accessibilityRole="button" testID="self-floor-talk-lua" onPress={openLua} style={{ minHeight: 48, flex: 1, justifyContent: "center", paddingHorizontal: 10, borderRadius: 16, borderWidth: 1, borderColor: "#3F3A36" }}>
                <Text style={{ ...baseText, textAlign: "center", fontSize: 12 }}>Prefiro conversar com a Lua</Text>
              </Pressable>
              <Pressable accessibilityRole="button" testID="self-floor-not-now" onPress={cancelIncrease} style={{ minHeight: 48, justifyContent: "center", paddingHorizontal: 10 }}>
                <Text style={{ ...baseText, color: "#BCB2A9", textAlign: "center", fontSize: 12 }}>Agora não</Text>
              </Pressable>
            </View>
          </View>
        </View>}
      </View>
    </Modal>
  </>;
}
