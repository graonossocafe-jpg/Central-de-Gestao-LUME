import { lazy, Suspense, useEffect, useRef, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ClerkProvider, SignIn, SignUp, Show, useClerk } from '@clerk/react';
import { publishableKeyFromHost } from '@clerk/react/internal';
import { dark } from '@clerk/themes';
import { ptBR } from '@clerk/localizations';
import { Route, Switch, Redirect, useLocation, Router as WouterRouter } from 'wouter';
import { getGetMyBetaConsentQueryKey, getGetWelcomeQueryKey, setDemoMode, useGetMe, useGetMyBetaConsent, useGetWelcome } from '@workspace/api-client-react';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Shell } from '@/components/shell';
import { BetaConsentGate } from '@/components/beta-consent';
import { ErrorState, Flame } from '@/components/lume-ui';
import { ModeContext, type Mode } from '@/lib/lume';
import NotFound from '@/pages/not-found';

const Dashboard = lazy(() => import('@/pages/dashboard'));
const Participants = lazy(() => import('@/pages/participants'));
const ParticipantDetail = lazy(() => import('@/pages/participant-detail'));
const Quadro = lazy(() => import('@/pages/quadro'));
const Agenda = lazy(() => import('@/pages/agenda'));
const Produtos = lazy(() => import('@/pages/produtos'));
const Pulse = lazy(() => import('@/pages/pulse'));
const Game = lazy(() => import('@/pages/game'));
const Configuracoes = lazy(() => import('@/pages/configuracoes'));
const Fases = lazy(() => import('@/pages/fases'));
const PisoSemanal = lazy(() => import('@/pages/floor-weekly-summary'));
const BetaDashboard = lazy(() => import('@/pages/beta'));
const Perfil = lazy(() => import('@/pages/perfil'));
const InvitationLanding = lazy(() => import('@/pages/invitation').then((module) => ({ default: module.InvitationLanding })));
const RedeemInvitation = lazy(() => import('@/pages/invitation').then((module) => ({ default: module.RedeemInvitation })));
const BoasVindas = lazy(() => import('@/pages/boas-vindas'));
const BoasVindasAdmin = lazy(() => import('@/pages/boas-vindas-admin'));
const PublicSignup = lazy(() => import('@/pages/public-signup'));
const McpOAuthConsentPage = lazy(() => import('@/pages/mcp-oauth-consent'));
const Privacidade = lazy(() => import('@/pages/privacidade'));

function RouteLoading() {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="grid min-h-[45vh] place-items-center px-4 py-8">
      <div className="text-center">
        <Flame className="mx-auto h-9 w-9 animate-pulse text-amber" />
        <p className="mt-3 text-sm text-muted-foreground">Preparando sua tela…</p>
      </div>
    </div>
  );
}

const clerkPubKey = publishableKeyFromHost(
  window.location.hostname,
  import.meta.env.VITE_CLERK_PUBLISHABLE_KEY,
);

const clerkProxyUrl = import.meta.env.VITE_CLERK_PROXY_URL;

const basePath = import.meta.env.BASE_URL.replace(/\/$/, '');
// Temporariamente, não bloqueie a entrada na Central por testes ou capturas de boas-vindas.
// O fluxo e os dados já salvos continuam disponíveis para retomada futura.
const WELCOME_ENTRY_GATE_ENABLED = false;
const safeAuthRedirectTarget = () => {
  const target = new URLSearchParams(window.location.search).get('redirect_url');
  if (target === `${basePath}/app/convite`) return target;
  if (!target) return undefined;
  try {
    const parsed = new URL(target, window.location.origin);
    const request = parsed.searchParams.get('request');
    const hasOnlyRequest = [...parsed.searchParams.keys()].every((key) => key === 'request');
    if (parsed.origin === window.location.origin
      && parsed.pathname === `${basePath}/mcp/consent`
      && hasOnlyRequest
      && /^mcp_req_[A-Za-z0-9_-]{43}$/.test(request ?? '')) {
      return `${parsed.pathname}${parsed.search}`;
    }
  } catch {
    return undefined;
  }
  return undefined;
};

function stripBase(rawPath: string): string {
  // A sign-in mounted at "/" can produce "//step"; the browser would read that as another site.
  const path = rawPath.replace(/^\/{2,}/, '/');
  return basePath && path.startsWith(basePath)
    ? path.slice(basePath.length) || '/'
    : path;
}

if (!clerkPubKey) {
  throw new Error('Missing VITE_CLERK_PUBLISHABLE_KEY in .env file');
}

const makeClient = () => new QueryClient({
  defaultOptions: {
    queries: { staleTime: 20_000, refetchOnWindowFocus: true, refetchInterval: 60_000, refetchIntervalInBackground: false, retry: (n, e) => n < 2 && ![401, 403, 404].includes((e as { status?: number })?.status ?? 0) },
  },
});
// Separate caches so demo data never leaks into the real namespace.
const demoClient = makeClient();
const appClient = makeClient();

const clerkAppearance = {
  theme: dark,
  cssLayerName: 'clerk',
  options: {
    logoPlacement: 'inside' as const,
    logoLinkUrl: basePath || '/',
    logoImageUrl: `${window.location.origin}${basePath}/logo.svg`,
  },
  variables: {
    colorPrimary: 'hsl(24 90% 54%)',
    colorForeground: 'hsl(36 22% 90%)',
    colorMutedForeground: 'hsl(30 10% 64%)',
    colorDanger: 'hsl(4 70% 58%)',
    colorBackground: 'hsl(24 7% 10%)',
    colorInput: 'hsl(24 7% 13%)',
    colorInputForeground: 'hsl(36 22% 92%)',
    colorNeutral: 'hsl(36 22% 90%)',
    fontFamily: "'Manrope', system-ui, sans-serif",
    borderRadius: '0.75rem',
  },
  elements: {
    rootBox: 'w-full flex justify-center',
    cardBox: 'bg-[hsl(24_7%_10%)] border border-[hsl(24_6%_18%)] rounded-2xl w-[440px] max-w-full overflow-hidden shadow-[0_30px_80px_-30px_hsl(24_90%_30%/.45)]',
    card: '!shadow-none !border-0 !bg-transparent !rounded-none',
    footer: '!shadow-none !border-0 !bg-transparent !rounded-none',
    headerTitle: "text-[hsl(36_22%_92%)] font-normal text-2xl [font-family:'Fraunces',serif]",
    headerSubtitle: 'text-[hsl(30_10%_64%)]',
    socialButtonsBlockButtonText: 'text-[hsl(36_22%_90%)]',
    formFieldLabel: 'text-[hsl(36_18%_82%)]',
    footerActionLink: 'text-[hsl(38_92%_62%)] hover:text-[hsl(38_92%_70%)]',
    footerActionText: 'text-[hsl(30_10%_64%)]',
    dividerText: 'text-[hsl(30_10%_58%)]',
    identityPreviewEditButton: 'text-[hsl(38_92%_62%)]',
    formFieldSuccessText: 'text-[hsl(150_35%_68%)]',
    alertText: 'text-[hsl(36_22%_90%)]',
    logoBox: 'h-12',
    logoImage: 'h-12 w-12',
    socialButtonsBlockButton: 'border-[hsl(24_6%_20%)] bg-[hsl(24_7%_12%)] hover:bg-[hsl(24_7%_15%)]',
    formButtonPrimary: 'bg-[hsl(24_90%_54%)] text-[hsl(24_20%_7%)] font-semibold',
    formFieldInput: 'bg-[hsl(24_7%_13%)] border-[hsl(24_6%_20%)] text-[hsl(36_22%_92%)]',
    footerAction: 'bg-transparent',
    dividerLine: 'bg-[hsl(24_6%_20%)]',
    alert: 'bg-[hsl(4_40%_14%)] border-[hsl(4_50%_30%)]',
    otpCodeFieldInput: 'bg-[hsl(24_7%_13%)] border-[hsl(24_6%_22%)] text-[hsl(36_22%_92%)]',
    formFieldRow: '',
    main: '',
  },
};

function AuthFrame({ children }: { children: ReactNode }) {
  return (
    <div className="relative flex min-h-[100dvh] flex-col items-center justify-center gap-6 overflow-hidden px-4 py-10">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(500px_300px_at_50%_0%,hsl(24_90%_45%/.16),transparent)]" />
      <div className="relative text-center">
        <Flame className="mx-auto h-10 w-10" />
        <p className="font-display mt-3 text-xl">Central <span className="text-amber">LUME</span></p>
        <p className="mx-auto mt-2 max-w-sm text-sm text-muted-foreground">Gerencie iluminados, quadros e mentorias em um só lugar. Entre com sua conta para continuar.</p>
        <p className="mt-1 text-xs text-muted-foreground">Crie sua conta Iluminado e comece um teste grátis de 15 dias.</p>
      </div>
      <div className="relative w-full">{children}</div>
      <LinkToInvitation />
    </div>
  );
}

function LinkToInvitation() {
  const [, setLocation] = useLocation();
  return <button type="button" className="relative text-sm text-amber hover:underline" onClick={() => setLocation('/convite')} data-testid="link-enter-invitation">Recebi um código de convite</button>;
}

function SignInPage() {
  const redirect = safeAuthRedirectTarget();
  const signUpUrl = redirect
    ? `${basePath}/sign-up?redirect_url=${encodeURIComponent(redirect)}`
    : `${basePath}/cadastro`;
  return <AuthFrame><SignIn routing="path" path={`${basePath}/sign-in`} signUpUrl={signUpUrl} forceRedirectUrl={redirect} /></AuthFrame>;
}

function SignUpPage() {
  const redirect = safeAuthRedirectTarget();
  return <AuthFrame><SignUp routing="path" path={`${basePath}/sign-up`} signInUrl={`${basePath}/sign-in${redirect ? `?redirect_url=${encodeURIComponent(redirect)}` : ''}`} forceRedirectUrl={redirect} /></AuthFrame>;
}

function ClerkQueryClientCacheInvalidator() {
  const { addListener } = useClerk();
  const prevUserIdRef = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    const unsubscribe = addListener(({ user }) => {
      const userId = user?.id ?? null;
      if (prevUserIdRef.current !== undefined && prevUserIdRef.current !== userId) {
        appClient.clear();
      }
      prevUserIdRef.current = userId;
    });
    return unsubscribe;
  }, [addListener]);

  return null;
}

function Area({ mode, children }: { mode: Mode; children: ReactNode }) {
  // Set synchronously during render so child queries carry the right header.
  setDemoMode(mode.demo);
  const [location] = useLocation();
  return (
    <QueryClientProvider client={mode.demo ? demoClient : appClient}>
      <ModeContext.Provider value={mode}>
        {mode.demo
          ? import.meta.env.DEV && new URLSearchParams(window.location.search).get('lua-demo') === '1'
            ? <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>
            : <Shell><ErrorBoundary resetKey={location}>{children}</ErrorBoundary></Shell>
          : <AuthenticatedArea location={location}>{children}</AuthenticatedArea>}
      </ModeContext.Provider>
    </QueryClientProvider>
  );
}

function AuthenticatedArea({ children, location }: { children: ReactNode; location: string }) {
  const me = useGetMe();
  const isParticipant = me.data?.role === 'participant';
  const trialExpired = me.data?.trialExpired ?? false;
  const consent = useGetMyBetaConsent({
    query: {
      enabled: isParticipant && !trialExpired,
      queryKey: getGetMyBetaConsentQueryKey(),
      staleTime: 0,
      refetchInterval: 60_000,
    },
  });
  const welcome = useGetWelcome({
    query: { enabled: WELCOME_ENTRY_GATE_ENABLED && isParticipant && !trialExpired && Boolean(consent.data?.accepted), queryKey: getGetWelcomeQueryKey() },
  });

  if (me.isLoading || (isParticipant && !trialExpired && consent.isLoading) || (WELCOME_ENTRY_GATE_ENABLED && isParticipant && welcome.isLoading)) {
    return <main className="grid min-h-[100dvh] place-items-center bg-background px-4"><div className="text-center"><Flame className="mx-auto h-10 w-10 animate-pulse text-amber" /><p className="mt-3 text-sm text-muted-foreground">Preparando sua Central…</p></div></main>;
  }
  if (me.isError || !me.data) {
    return <main className="mx-auto flex min-h-[100dvh] max-w-xl items-center px-4"><ErrorState message="Não foi possível confirmar sua conta." onRetry={() => me.refetch()} /></main>;
  }
  if (trialExpired) return <TrialEndedPage />;
  if (isParticipant && (consent.isError || !consent.data)) {
    return <main className="mx-auto flex min-h-[100dvh] max-w-xl items-center px-4"><ErrorState message="Não foi possível carregar o termo do beta." onRetry={() => consent.refetch()} /></main>;
  }
  if (isParticipant && consent.data?.required && !consent.data.accepted) {
    return <BetaConsentGate term={consent.data} />;
  }
  if (WELCOME_ENTRY_GATE_ENABLED && isParticipant && welcome.isError) {
    return <main className="mx-auto flex min-h-[100dvh] max-w-xl items-center px-4"><ErrorState message="Não foi possível conferir seu cadastro de chegada." onRetry={() => welcome.refetch()} /></main>;
  }
  if (WELCOME_ENTRY_GATE_ENABLED && isParticipant && welcome.data?.required) {
    return (
      <main className="min-h-[100dvh] bg-background">
        <ErrorBoundary resetKey={location}>
          <Suspense fallback={<RouteLoading />}><BoasVindas /></Suspense>
        </ErrorBoundary>
      </main>
    );
  }
  return <Shell><ErrorBoundary resetKey={location}>{children}</ErrorBoundary></Shell>;
}

function TrialEndedPage() {
  const { signOut } = useClerk();
  return (
    <main className="grid min-h-[100dvh] place-items-center bg-background px-4 py-8">
      <section className="w-full max-w-lg rounded-3xl border border-border bg-card p-6 text-center shadow-2xl shadow-black/25 sm:p-9">
        <Flame className="mx-auto h-10 w-10 text-amber" />
        <h1 className="font-display mt-4 text-3xl" data-testid="text-trial-ended">Seu teste grátis terminou</h1>
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">Seus dados continuam preservados. A Central não fará cobranças automáticas.</p>
        <button type="button" onClick={() => void signOut()} className="mt-6 min-h-11 rounded-xl border border-border px-5 text-sm font-medium hover:bg-secondary" data-testid="button-trial-signout">Sair da conta</button>
      </section>
    </main>
  );
}

function Pages({ base }: { base: '/demo' | '/app' }) {
  return (
    <Suspense fallback={<RouteLoading />}>
      <Switch>
        <Route path={base} component={Dashboard} />
        <Route path={`${base}/iluminados`} component={Participants} />
        <Route path={`${base}/iluminados/:id`} component={ParticipantDetail} />
        {base === '/app' && <Route path="/app/caixa-de-entrada"><Redirect to="/app/quadro" replace /></Route>}
        <Route path={`${base}/quadro`} component={Quadro} />
        {base === '/app' && <Route path="/app/convite" component={RedeemInvitation} />}
        {base === '/app' && <Route path="/app/cadastros-boas-vindas" component={BoasVindasAdmin} />}
        <Route path={`${base}/agenda`} component={Agenda} />
        <Route path={`${base}/produtos`} component={Produtos} />
        <Route path={`${base}/pulse`} component={Pulse} />
        <Route path={`${base}/game`} component={Game} />
        <Route path={`${base}/configuracoes`} component={Configuracoes} />
        <Route path={`${base}/fases`} component={Fases} />
        <Route path={`${base}/piso-semanal`} component={PisoSemanal} />
        {base === '/app' && <Route path="/app/beta" component={BetaDashboard} />}
        {base === '/app' && <Route path="/app/perfil" component={Perfil} />}
        <Route component={NotFound} />
      </Switch>
    </Suspense>
  );
}

function HomeRedirect() {
  return (
    <>
      <Show when="signed-in"><Redirect to="/app" /></Show>
      <Show when="signed-out">
        <AuthFrame><SignIn routing="hash" signUpUrl={`${basePath}/cadastro`} forceRedirectUrl={`${basePath}/app`} /></AuthFrame>
      </Show>
    </>
  );
}

function AppArea() {
  return (
    <>
      <Show when="signed-in"><Area mode={{ base: '/app', demo: false }}><Pages base="/app" /></Area></Show>
      <Show when="signed-out"><Redirect to="/" /></Show>
    </>
  );
}

function ClerkProviderWithRoutes() {
  const [, setLocation] = useLocation();
  return (
    <ClerkProvider
      publishableKey={clerkPubKey}
      proxyUrl={clerkProxyUrl}
      appearance={clerkAppearance}
      signInUrl={`${basePath}/sign-in`}
      signUpUrl={`${basePath}/sign-up`}
      localization={{
        ...ptBR,
        signIn: { ...ptBR.signIn, start: { ...ptBR.signIn?.start, title: 'Bem-vindo de volta', subtitle: 'Entre para acender sua Central LUME' } },
        signUp: { ...ptBR.signUp, start: { ...ptBR.signUp?.start, title: 'Crie sua conta', subtitle: 'Seu acesso começa pendente até a equipe confirmar' } },
      }}
      routerPush={(to) => setLocation(stripBase(to))}
      routerReplace={(to) => setLocation(stripBase(to), { replace: true })}
    >
      <ClerkQueryClientCacheInvalidator />
      <Switch>
        <Route path="/" component={HomeRedirect} />
        <Route path="/cadastro">
          <QueryClientProvider client={appClient}>
            <Suspense fallback={<RouteLoading />}><PublicSignup /></Suspense>
          </QueryClientProvider>
        </Route>
        <Route path="/privacidade">
          <Suspense fallback={<RouteLoading />}><Privacidade /></Suspense>
        </Route>
        <Route path="/sign-in/*?" component={SignInPage} />
        <Route path="/sign-up/*?" component={SignUpPage} />
        <Route path="/convite">
          <QueryClientProvider client={appClient}>
            <Suspense fallback={<RouteLoading />}><InvitationLanding /></Suspense>
          </QueryClientProvider>
        </Route>
        <Route path="/mcp/consent">
          <QueryClientProvider client={appClient}>
            <Suspense fallback={<RouteLoading />}><McpOAuthConsentPage /></Suspense>
          </QueryClientProvider>
        </Route>
        <Route path="/demo/*?">
          {import.meta.env.DEV
            ? <Area mode={{ base: '/demo', demo: true }}><Pages base="/demo" /></Area>
            : <Redirect to="/" replace />}
        </Route>
        <Route path="/app/*?" component={AppArea} />
        {/* Root SignIn owns its multi-step paths, including OAuth callbacks.
            The dedicated /sign-in and /sign-up routes above remain canonical. */}
        <Route path="/*?" component={HomeRedirect} />
      </Switch>
    </ClerkProvider>
  );
}

function App() {
  return (
    <TooltipProvider>
      <WouterRouter base={basePath}>
        <ClerkProviderWithRoutes />
      </WouterRouter>
      <Toaster />
    </TooltipProvider>
  );
}

export default App;
