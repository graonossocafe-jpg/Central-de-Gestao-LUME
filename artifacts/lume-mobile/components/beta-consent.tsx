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
          paddingHorizontal: 20,
          gap: 22,
          flexGrow: 1,
        }}
        showsVerticalScrollIndicator
        contentInsetAdjustmentBehavior="automatic"
      >
        <View style={[styles.headerCard, { backgroundColor: c.card, borderColor: c.border }]}>
          <Text style={[styles.eyebrow, { color: c.accent }]}>CENTRAL LUME · BETA</Text>
          <Text accessibilityRole="header" style={[styles.title, { color: c.foreground }]} testID="heading-beta-consent">
            Bem-vindo ao beta da Central LUME
          </Text>
        </View>

        <View style={[styles.introCopy, { backgroundColor: c.card, borderColor: c.border }]}>
          <Text style={[styles.body, { color: c.foreground }]}>
            Que bom ter você aqui. A Central é um espaço para te ajudar a cuidar do seu piso, voltar a ele quando a vida desorganizar e ficar perto do seu mentor. Você está entre as primeiras pessoas a usar, e o que você sentir aqui vai moldar o que ela vai ser.
          </Text>
          <Text style={[styles.body, { color: c.mutedForeground }]}>
            Antes de começar, queremos te contar com clareza como cuidamos das suas informações.
          </Text>
        </View>

        <View style={styles.section}>
          <Text accessibilityRole="header" style={[styles.sectionTitle, { color: c.foreground }]}>O que a Central guarda</Text>
          <Bullet color={c.foreground} text="Seu piso, seus check-ins diários e seu compromisso da semana." />
          <Bullet color={c.foreground} text="Suas tarefas e as conversas por escrito com a Lua." />
          <Bullet color={c.foreground} text="Lembranças curtas que a Lua anota das conversas, que você vê e apaga quando quiser." />
          <Bullet color={c.foreground} text="Quando você volta ao piso depois de alguns dias fora, para mostrar sua evolução." />
        </View>

        <View style={styles.section}>
          <Text accessibilityRole="header" style={[styles.sectionTitle, { color: c.foreground }]}>Quem vê</Text>
          <Bullet color={c.foreground} text="Você, sempre." />
          <Bullet color={c.foreground} text="Seu mentor e a equipe de operação da LUME veem um resumo semanal do seu piso e dos seus check-ins, para saber onde estar presente." />
          <Bullet color={c.foreground} text="Ninguém além da equipe LUME tem acesso aos seus dados." />
        </View>

        <View style={styles.section}>
          <Text accessibilityRole="header" style={[styles.sectionTitle, { color: c.foreground }]}>A Lua e a inteligência artificial</Text>
          <Text style={[styles.body, { color: c.foreground }]}>
            A Lua usa a tecnologia da OpenAI para conversar com você. Para responder, o que você escreve, as fotos que envia, o que fala nas ligações e nos ditados e as informações do seu espaço que a Lua consulta para te ajudar (suas tarefas, agenda, sessões, piso e as lembranças que ela guardou) passam pelos servidores da OpenAI. Quando ela pesquisa na internet, a pergunta vai para um buscador externo, e a Lua é orientada a não incluir nada que identifique você.
          </Text>
          <Bullet color={c.foreground} text="Nas mensagens automáticas da Lua, seu nome não é enviado. Nas ligações de voz, ela usa só o seu primeiro nome." />
          <Bullet color={c.foreground} text="As fotos são apagadas depois que a Lua as lê." />
          <Bullet color={c.foreground} text="As ligações de voz não são gravadas. Ao final, a Lua guarda um resumo curto do que vocês conversaram, que você pode ver e apagar." />
          <Bullet color={c.foreground} text="A Lua guarda lembranças curtas das conversas para te conhecer melhor. Ela não guarda senhas, documentos nem contatos. Você vê e apaga tudo na Central, em “O que a Lua lembra”." />
          <Bullet color={c.foreground} text="Quando você pede algo claro, como criar uma tarefa, a Lua faz na hora e você pode desfazer em até 24 horas. Para arquivar, editar ou reorganizar seu dia, e para o que ela mesma sugerir, ela sempre pede o seu toque." />
        </View>

        <View style={[styles.careCard, { backgroundColor: c.card, borderColor: c.accent }]}>
          <Text accessibilityRole="header" style={[styles.sectionTitle, { color: c.foreground }]}>Se você falar da sua saúde</Text>
          <Text style={[styles.body, { color: c.foreground }]}>
            Se você contar para a Lua algo da sua saúde, como TDAH, um remédio ou uma crise, ela pode guardar isso como lembrança. Serve só para ela te entender e conversar melhor com você.
          </Text>
          <Text style={[styles.body, { color: c.foreground }]}>
            Ela é orientada a não puxar esse assunto nem te cobrar: a ideia é só falar disso se você falar. Seu mentor e a equipe LUME não veem essas lembranças.
          </Text>
          <Text style={[styles.body, { color: c.foreground }]}>
            Contar é escolha sua. O que você não quiser que ela lembre, você apaga em “O que a Lua lembra”.
          </Text>
          <Text style={[styles.bodyStrong, { color: c.foreground }]}>
            Ao participar, você autoriza a Lua a guardar e usar essas informações para isso, e só para isso.
          </Text>
        </View>

        <View style={[styles.careCard, { backgroundColor: c.card, borderColor: c.accent }]}>
          <Text accessibilityRole="header" style={[styles.sectionTitle, { color: c.foreground }]}>A Lua não substitui cuidado profissional</Text>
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
          <Text accessibilityRole="header" style={[styles.sectionTitle, { color: c.foreground }]}>Você está no controle</Text>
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
          <Text accessibilityRole="header" style={[styles.sectionTitle, { color: c.foreground }]}>Sobre ser beta</Text>
          <Text style={[styles.body, { color: c.foreground }]}>
            A Central está em teste até {betaEndDate}. Pode ter algum erro ou mudança no caminho. Durante o beta, o uso é gratuito e faz parte da sua Jornada. A gente pode te chamar para uma conversa rápida sobre a sua experiência, e ouvir você é a parte mais importante disso tudo.
          </Text>
          {dataController ? (
            <Text style={[styles.meta, { color: c.mutedForeground }]}>
              Responsável pelos dados: {dataController}.
            </Text>
          ) : null}
        </View>

        {error ? <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={[styles.error, { color: c.destructive }]}>{error}</Text> : null}

        {readOnly ? (
          <View style={{ gap: 10, paddingTop: 6 }}>
            <Text style={[styles.meta, { color: c.mutedForeground }]}>
              {term.acceptedAt
                ? `Aceito em ${new Date(term.acceptedAt).toLocaleString("pt-BR")} · versão ${term.termVersion}`
                : `Versão ${term.termVersion}`}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Fechar termo do beta"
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
            accessibilityLabel={accept.isPending ? "Registrando seu aceite" : "Entendi e quero participar"}
            accessibilityState={{ disabled: accept.isPending, busy: accept.isPending }}
            disabled={accept.isPending}
            testID="button-accept-beta-consent"
            onPress={() => accept.mutate()}
            style={[styles.primaryBtn, { backgroundColor: c.primary, opacity: accept.isPending ? 0.65 : 1 }]}
          >
            {accept.isPending ? (
              <ActivityIndicator color={c.primaryForeground} accessibilityLabel="Registrando seu aceite" />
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
  headerCard: { borderWidth: 1, borderRadius: 22, padding: 19, gap: 12 },
  eyebrow: { fontFamily: "Manrope_600SemiBold", fontSize: 11, letterSpacing: 1.6, lineHeight: 17 },
  title: { fontFamily: "Fraunces_500Medium", fontSize: 29, lineHeight: 36, flexShrink: 1 },
  introCopy: { borderWidth: 1, borderRadius: 18, padding: 16, gap: 9 },
  section: { gap: 10, paddingBottom: 20 },
  sectionTitle: { fontFamily: "Fraunces_500Medium", fontSize: 20, lineHeight: 27, marginBottom: 1 },
  body: { fontFamily: "Manrope_400Regular", fontSize: 15, lineHeight: 24, includeFontPadding: true },
  bodyStrong: { fontFamily: "Manrope_600SemiBold", fontSize: 15, lineHeight: 23 },
  meta: { fontFamily: "Manrope_400Regular", fontSize: 13, lineHeight: 19 },
  bulletRow: { flexDirection: "row", gap: 10, alignItems: "flex-start" },
  bulletDot: { fontFamily: "Manrope_700Bold", fontSize: 17, lineHeight: 24 },
  careCard: { borderWidth: 1, borderRadius: 18, padding: 17, gap: 11 },
  error: { fontFamily: "Manrope_500Medium", fontSize: 14, lineHeight: 21, borderWidth: 1, borderColor: "#d96b6b70", borderRadius: 14, padding: 13 },
  primaryBtn: { minHeight: 60, borderRadius: 17, alignItems: "center", justifyContent: "center", paddingHorizontal: 20, marginTop: 4 },
  primaryBtnText: { fontFamily: "Manrope_700Bold", fontSize: 16, textAlign: "center" },
  secondaryBtn: { minHeight: 48, borderRadius: 14, borderWidth: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 20 },
  secondaryBtnText: { fontFamily: "Manrope_600SemiBold", fontSize: 15 },
});
