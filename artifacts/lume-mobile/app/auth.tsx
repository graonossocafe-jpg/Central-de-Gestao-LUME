import React, { useState, useEffect } from "react";
import { View, Platform } from "react-native";
import { useAuth, useClerk, useSignIn, useSignUp, useSSO } from "@clerk/expo";
import * as WebBrowser from "expo-web-browser";
import * as AuthSession from "expo-auth-session";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KeyboardAwareScrollViewCompat } from "@/components/KeyboardAwareScrollViewCompat";
import { Action, Body, Field, Title, Tag, message } from "@/components/lume";
import { useColors } from "@/hooks/useColors";
import { useCreatePublicTrialSignup } from "@workspace/api-client-react";
WebBrowser.maybeCompleteAuthSession();

type MembershipTenure = "new" | "one_to_three_months" | "over_three_months";
const TENURE_OPTIONS: Array<{ value: MembershipTenure; label: string }> = [
  { value: "new", label: "Entrei agora" },
  { value: "one_to_three_months", label: "De 1 a 3 meses" },
  { value: "over_three_months", label: "Há mais de 3 meses" },
];

export default function Auth() {
  const c = useColors(); const insets = useSafeAreaInsets();
  const { signIn, errors: inErrors, fetchStatus: inStatus } = useSignIn();
  const { signUp, errors: upErrors, fetchStatus: upStatus } = useSignUp();
  const { isSignedIn } = useAuth(); const { startSSOFlow } = useSSO(); const { setActive } = useClerk();
  const trialSignup = useCreatePublicTrialSignup();
  const [signup, setSignup] = useState<boolean>(false);
  const [email, setEmail] = useState<string>(""); const [password, setPassword] = useState<string>("");
  const [name, setName] = useState<string>(""); const [whatsapp, setWhatsapp] = useState<string>("");
  const [membershipTenure, setMembershipTenure] = useState<MembershipTenure | "">("");
  const [code, setCode] = useState<string>(""); const [verify, setVerify] = useState<boolean>(false);
  const [publicSignup, setPublicSignup] = useState<boolean>(false);
  const [error, setError] = useState<string>(""); const [busy, setBusy] = useState<boolean>(false);
  useEffect(() => { if (isSignedIn) router.replace("/"); }, [isSignedIn]);
  useEffect(() => { if (Platform.OS !== "android") return; void WebBrowser.warmUpAsync(); return () => { void WebBrowser.coolDownAsync(); }; }, []);
  const finish = async () => {
    const options = { navigate: async ({ session }: { session: { currentTask?: unknown } | null }) => { if (session?.currentTask) { setError("Sua conta tem uma etapa adicional de verificação. Conclua-a pela central web."); return; } router.replace("/"); } };
    if (signup) await signUp.finalize(options); else await signIn.finalize(options);
  };
  const submit = async () => {
    setError(""); setBusy(true);
    try {
      if (publicSignup) {
        if (name.trim().length < 2 || !email.trim() || !whatsapp.trim() || !membershipTenure) {
          setError("Preencha nome, e-mail, WhatsApp e há quanto tempo faz parte da LUME.");
          return;
        }
        const result = await trialSignup.mutateAsync({
          data: { name: name.trim(), email: email.trim().toLowerCase(), whatsapp: whatsapp.trim(), membershipTenure },
        });
        await setActive({ session: result.sessionId });
        router.replace("/");
      } else if (verify) {
        const result = signup ? await signUp.verifications.verifyEmailCode({ code }) : await signIn.mfa.verifyEmailCode({ code });
        if (result.error) { setError(result.error.message ?? "Confira o código informado."); return; }
        if ((signup ? signUp.status : signIn.status) === "complete") await finish();
        else setError("Confira o código ou conclua os requisitos adicionais pela central web.");
      } else if (signup) {
        const { error: failure } = await signUp.password({ emailAddress: email.trim(), password });
        if (failure) { setError(failure.message ?? "Confira os dados de cadastro."); return; }
        const result = await signUp.verifications.sendEmailCode();
        if (result.error) { setError(result.error.message ?? "Não foi possível enviar o código."); return; }
        setVerify(true);
      } else {
        const { error: failure } = await signIn.password({ emailAddress: email.trim(), password });
        if (failure) { setError(failure.message ?? "Confira seu e-mail e senha."); return; }
        if (signIn.status === "complete") await finish();
        else if (signIn.status === "needs_client_trust") { await signIn.mfa.sendEmailCode(); setVerify(true); }
        else setError("Sua conta exige verificação adicional. Você pode concluí-la pela central web.");
      }
    } catch (e) {
      const serverMessage = (e as { data?: { error?: string } })?.data?.error;
      setError(serverMessage ?? message(e));
    } finally { setBusy(false); }
  };
  const google = async () => {
    setBusy(true); setError("");
    try {
      const { createdSessionId, setActive } = await startSSOFlow({ strategy: "oauth_google", redirectUrl: AuthSession.makeRedirectUri({ scheme: "lume-mobile" }) });
      if (createdSessionId && setActive) { await setActive({ session: createdSessionId }); router.replace("/"); }
      else setError("O acesso não foi concluído. Tente novamente ou entre por e-mail.");
    } catch (e) { setError(message(e)); } finally { setBusy(false); }
  };
  const fieldErrors = signup ? upErrors : inErrors;
  const fieldMessage = Object.values(fieldErrors.fields ?? {}).map((e) => e?.message).filter(Boolean).join(" ");
  return <KeyboardAwareScrollViewCompat style={{ flex: 1, backgroundColor: c.background }} contentContainerStyle={{ padding: 26, paddingTop: (Platform.OS === "web" ? 67 : insets.top) + 24, paddingBottom: insets.bottom + 40, gap: 20 }} bottomOffset={60}>
    <Action title="Voltar" secondary onPress={() => router.back()} />
    <Tag>Central LUME · Acesso seguro</Tag>
    <Title>{publicSignup ? "Comece sua caminhada." : verify ? "Confirme que é você." : signup ? "Sua caminhada começa aqui." : "Bom ter você de volta."}</Title>
    <Body muted>{publicSignup ? "Crie sua conta e entre agora. Seu teste grátis dura 15 dias." : "Use a mesma conta na web e no aplicativo. Seu espaço pessoal não é compartilhado automaticamente."}</Body>
    {publicSignup ? <>
      <Field label="Nome" value={name} onChangeText={setName} autoComplete="name" />
      <Field label="E-mail" keyboardType="email-address" autoCapitalize="none" autoComplete="email" value={email} onChangeText={setEmail} />
      <Field label="WhatsApp" keyboardType="phone-pad" value={whatsapp} onChangeText={setWhatsapp} placeholder="(11) 99999-9999" />
      <Body>Há quanto tempo você faz parte da LUME?</Body>
      {TENURE_OPTIONS.map((option) => <Action key={option.value} title={option.label} secondary={membershipTenure !== option.value} onPress={() => setMembershipTenure(option.value)} />)}
      {!!error && <Body>{error}</Body>}
      <Action title={busy ? "Criando sua conta…" : "Avançar"} disabled={busy || trialSignup.isPending} onPress={() => { void submit(); }} />
      <Action title="Já tenho conta" secondary onPress={() => { setPublicSignup(false); setSignup(false); setError(""); }} />
      <Action title="Tenho convite ou código" secondary onPress={() => { setPublicSignup(false); setSignup(true); setVerify(false); setError(""); }} />
    </> : <>
      {verify
        ? <Field label="Código recebido por e-mail" keyboardType="number-pad" value={code} onChangeText={setCode} autoComplete="one-time-code" />
        : <><Field label="E-mail" keyboardType="email-address" autoCapitalize="none" autoComplete="email" value={email} onChangeText={setEmail} /><Field label="Senha" secureTextEntry autoComplete={signup ? "new-password" : "current-password"} value={password} onChangeText={setPassword} /></>}
      {!!(error || fieldMessage) && <Body>{error || fieldMessage}</Body>}
      <Action title={busy ? "Aguarde…" : verify ? "Confirmar código" : signup ? "Criar conta com código" : "Entrar"} disabled={busy || inStatus === "fetching" || upStatus === "fetching"} onPress={() => { void submit(); }} />
      {verify
        ? <><Action title="Enviar novo código" secondary disabled={busy} onPress={() => { void (signup ? signUp.verifications.sendEmailCode() : signIn.mfa.sendEmailCode()).catch((e) => setError(message(e))); }} /><Action title="Recomeçar" secondary onPress={() => { setVerify(false); void signIn.reset(); }} /></>
        : <><Action title="Continuar com Google" secondary disabled={busy} onPress={() => { void google(); }} />
          {signup
            ? <><Action title="Já tenho conta" secondary onPress={() => { setSignup(false); setError(""); }} /><Action title="Criar conta grátis por 15 dias" secondary onPress={() => { setSignup(false); setPublicSignup(true); setError(""); }} /></>
            : <><Action title="Criar conta grátis por 15 dias" secondary onPress={() => { setPublicSignup(true); setSignup(false); setError(""); }} /><Action title="Tenho convite ou código" secondary onPress={() => { setSignup(true); setError(""); }} /></>}
        </>}
      <Action title="Recuperar acesso pela central web" secondary onPress={() => { const domain = process.env.EXPO_PUBLIC_DOMAIN; if (!domain) { setError("Endereço da central indisponível."); return; } void WebBrowser.openBrowserAsync(`https://${domain}/sign-in`).catch((e) => setError(message(e))); }} />
      <View nativeID="clerk-captcha" />
    </>}
  </KeyboardAwareScrollViewCompat>;
}
