import React, { useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetMyBetaConsentQueryKey,
  useAcceptMyBetaConsent,
  type BetaConsentStatus,
} from "@workspace/api-client-react";
import { useColors } from "@/hooks/useColors";

function Bullet({ text, color }: { text: string; color: string }) {
  return (
    <View style={styles.bulletRow}>
      <Text style={[styles.bulletDot, { color }]}>•</Text>
      <Text style={[styles.body, { color, flex: 1 }]}>{text}</Text>
    </View>
  );
}

export function BetaConsentScreen({
  term,
  readOnly = false,
  onClose,
}: {
  term: BetaConsentStatus;
  readOnly?: boolean;
  onClose?: () => void;
}) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const [error, setError] = useState("");
  const accept = useAcceptMyBetaConsent({
    mutation: {
      onSuccess: (updated) => {
        setError("");
        qc.setQueryData(getGetMyBetaConsentQueryKey(), updated);
        void qc.invalidateQueries();
      },
      onError: () => {
        setError("Não foi possível registrar seu aceite agora. Tente novamente em instantes.");
      },
    },
  });

  const contactEmail = term.contactEmail.trim();
  const dataController = term.dataController.trim();
  const betaEndDate = term.betaEndDate.trim() || "31/01/2027";

  return (
    <View style={[styles.root, { backgroundColor: c.background }]} testID="screen-beta-consent">
      <ScrollView
        contentContainerStyle={{
          paddingTop: Math.max(insets.top, 20) + 12,
          paddingBottom: Math.max(insets.bottom, 20) + 28,
          paddingHorizontal: 22,
          gap: 20,
        }}
        showsVerticalScrollIndicator={false}
      >
        <View style={{ gap: 8 }}>
          <Text style={[styles.eyebrow, { color: c.accent }]}>CENTRAL LUME · BETA</Text>
          <Text style={[styles.title, { color: c.foreground }]} testID="heading-beta-consent">
            Bem-vindo ao beta da Central LUME
          </Text>
        </View>

        <View style={{ gap: 10 }}>
          <Text style={[styles.body, { color: c.foreground }]}>
            Que bom ter você aqui. A Central é um espaço para te ajudar a cuidar do seu piso, voltar a ele quando a vida desorganizar e ficar perto do seu mentor. Você está entre as primeiras pessoas a usar, e o que você sentir aqui vai moldar o que ela vai ser.
          </Text>
          <Text style={[styles.body, { color: c.mutedForeground }]}>
            Antes de começar, queremos te contar com clareza como cuidamos das suas informações.
          </Text>
        </View>

        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: c.foreground }]}>O que a Central guarda</Text>
          <Bullet color={c.foreground} text="Seu piso, seus check-ins diários e seu compromisso da semana." />
          <Bullet color={c.foreground} text="Suas tarefas e as conversas por escrito com a Lua." />
          <Bullet color={c.foreground} text="Quando você volta ao piso depois de alguns dias fora, para mostrar sua evolução." />
        </View>

        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: c.foreground }]}>Quem vê</Text>
          <Bullet color={c.foreground} text="Você, sempre." />
          <Bullet color={c.foreground} text="Seu mentor e a equipe de operação da LUME veem um resumo semanal do seu piso e dos seus check-ins, para saber onde estar presente." />
          <Bullet color={c.foreground} text="Ninguém além da equipe LUME tem acesso aos seus dados." />
        </View>

        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: c.foreground }]}>A Lua e a inteligência artificial</Text>
          <Text style={[styles.body, { color: c.foreground }]}>
            A Lua usa a tecnologia da OpenAI para conversar com você. Para responder, o que você escreve, as fotos que envia e o que fala nas ligações passam pelos servidores da OpenAI.
          </Text>
          <Bullet color={c.foreground} text="Seu nome não é enviado nas mensagens automáticas da Lua." />
          <Bullet color={c.foreground} text="As fotos são apagadas depois que a Lua as lê." />
          <Bullet color={c.foreground} text="As ligações de voz não são gravadas e a conversa falada não é guardada. Fica registrado só que houve uma ligação e quanto tempo durou." />
          <Bullet color={c.foreground} text="A Lua sugere, mas quem decide é você. Ela nunca muda seu piso ou suas tarefas sem o seu toque de confirmação." />
        </View>

        <View style={[styles.careCard, { backgroundColor: c.card, borderColor: c.accent }]}>
          <Text style={[styles.sectionTitle, { color: c.foreground }]}>A Lua não substitui cuidado profissional</Text>
          <Text style={[styles.body, { color: c.foreground }]}>
            A Lua é uma companhia para o dia a dia. Ela não é psicóloga, médica nem terapeuta, e não faz diagnóstico.
          </Text>
          <Text style={[styles.body, { color: c.foreground }]}>
            Se em algum momento você disser algo que mostre que não está bem, a Lua vai te mostrar onde buscar ajuda e vai avisar a equipe LUME, para que alguém fale com você. Fazemos isso por cuidado.
          </Text>
          <Text style={[styles.bodyStrong, { color: c.foreground }]}>
            Se você estiver em sofrimento agora, ligue para o CVV no 188 (24 horas, gratuito) ou acesse cvv.org.br. Em emergência, ligue para o SAMU no 192.
          </Text>
        </View>

        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: c.foreground }]}>Você está no controle</Text>
          <Bullet color={c.foreground} text="Pode pausar as mensagens da Lua quando quiser, nas configurações." />
          {contactEmail ? (
            <Bullet
              color={c.foreground}
              text={`Pode pedir para ver, corrigir ou apagar seus dados a qualquer momento, escrevendo para ${contactEmail}.`}
            />
          ) : null}
          <Bullet color={c.foreground} text="Pode sair do beta quando quiser, sem nenhuma consequência na sua Jornada." />
        </View>

        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: c.foreground }]}>Sobre ser beta</Text>
          <Text style={[styles.body, { color: c.foreground }]}>
            A Central está em teste até {betaEndDate}. Pode ter algum erro ou mudança no caminho. Durante o beta, o uso é gratuito e faz parte da sua Jornada. A gente pode te chamar para uma conversa rápida sobre a sua experiência, e ouvir você é a parte mais importante disso tudo.
          </Text>
          {dataController ? (
            <Text style={[styles.meta, { color: c.mutedForeground }]}>
              Responsável pelos dados: {dataController}.
            </Text>
          ) : null}
        </View>

        {error ? <Text style={[styles.error, { color: c.destructive }]}>{error}</Text> : null}

        {readOnly ? (
          <View style={{ gap: 10, paddingTop: 6 }}>
            <Text style={[styles.meta, { color: c.mutedForeground }]}>
              {term.acceptedAt
                ? `Aceito em ${new Date(term.acceptedAt).toLocaleString("pt-BR")} · versão ${term.termVersion}`
                : `Versão ${term.termVersion}`}
            </Text>
            <Pressable
              accessibilityRole="button"
              testID="button-close-beta-consent"
              onPress={onClose}
              style={[styles.secondaryBtn, { borderColor: c.border, backgroundColor: c.card }]}
            >
              <Text style={[styles.secondaryBtnText, { color: c.foreground }]}>Fechar</Text>
            </Pressable>
          </View>
        ) : (
          <Pressable
            accessibilityRole="button"
            disabled={accept.isPending}
            testID="button-accept-beta-consent"
            onPress={() => accept.mutate()}
            style={[styles.primaryBtn, { backgroundColor: c.primary, opacity: accept.isPending ? 0.65 : 1 }]}
          >
            {accept.isPending ? (
              <ActivityIndicator color={c.primaryForeground} />
            ) : (
              <Text style={[styles.primaryBtnText, { color: c.primaryForeground }]}>Entendi e quero participar</Text>
            )}
          </Pressable>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  eyebrow: { fontFamily: "Manrope_600SemiBold", fontSize: 11, letterSpacing: 1.6 },
  title: { fontFamily: "Fraunces_500Medium", fontSize: 28, lineHeight: 34 },
  section: { gap: 8 },
  sectionTitle: { fontFamily: "Fraunces_500Medium", fontSize: 19, lineHeight: 25 },
  body: { fontFamily: "Manrope_400Regular", fontSize: 15, lineHeight: 23 },
  bodyStrong: { fontFamily: "Manrope_600SemiBold", fontSize: 15, lineHeight: 23 },
  meta: { fontFamily: "Manrope_400Regular", fontSize: 13, lineHeight: 19 },
  bulletRow: { flexDirection: "row", gap: 8, alignItems: "flex-start" },
  bulletDot: { fontFamily: "Manrope_700Bold", fontSize: 16, lineHeight: 22 },
  careCard: { borderWidth: 1, borderRadius: 18, padding: 16, gap: 10 },
  error: { fontFamily: "Manrope_500Medium", fontSize: 14, lineHeight: 20 },
  primaryBtn: { minHeight: 54, borderRadius: 16, alignItems: "center", justifyContent: "center", paddingHorizontal: 20, marginTop: 6 },
  primaryBtnText: { fontFamily: "Manrope_700Bold", fontSize: 16 },
  secondaryBtn: { minHeight: 48, borderRadius: 14, borderWidth: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 20 },
  secondaryBtnText: { fontFamily: "Manrope_600SemiBold", fontSize: 15 },
});
