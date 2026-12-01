import { useEffect, useMemo, useRef, useState, type TouchEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useLocation } from 'wouter';
import { ArrowLeft, ArrowRight, Check, ChevronLeft, ChevronRight, ExternalLink, Flame, LockKeyhole, Sparkles } from 'lucide-react';
import { getGetMeQueryKey, getGetWelcomeQueryKey, useCompleteWelcome, useCompleteWelcomeTest, useGetWelcome, useListProducts, useUpdateWelcome } from '@workspace/api-client-react';
import type { WelcomeProfile, WelcomeResponse } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { ErrorState, ListSkeleton } from '@/components/lume-ui';
import { WelcomeBrand, WelcomeFrame, ChoiceCard, FieldLabel } from '@/components/welcome-ui';

const prompts = [
  ['Como podemos te chamar?', 'Informe seu nome e, se quiser, como prefere ser chamado.'],
  ['Quantos anos você tem?', 'Informe sua idade em anos completos.'],
  ['Hoje, com o que você trabalha?', 'Pode responder como estudante, aposentado ou em transição profissional.'],
  ['Como você se identifica neste campo?', 'Escolha a opção que faz sentido para você.'],
  ['Qual é o seu WhatsApp?', 'A equipe usará este contato para acompanhar sua jornada.'],
  ['Qual jornada você adquiriu?', 'Esta resposta será conferida pela equipe e não libera acessos.'],
  ['Qual mentor te convidou para a LUME?', 'Se não souber, ou se entrou diretamente, escolha essa opção.'],
  ['Como você conheceu a LUME?', 'Escolha a principal fonte.'],
  ['Revise seus dados e conheça os testes', 'Confira as respostas antes de finalizar.'],
];
type ProfileForm = Pick<WelcomeProfile, 'name' | 'preferredName' | 'age' | 'profession' | 'identityField' | 'phone' | 'reportedProductId' | 'planUnsure' | 'invitedByType' | 'invitedByMentorId' | 'source' | 'sourceDetails' | 'referrerName'>;
const blank: ProfileForm = { name: '', preferredName: '', age: null, profession: '', identityField: null, phone: '', reportedProductId: null, planUnsure: false, invitedByType: null, invitedByMentorId: null, source: null, sourceDetails: '', referrerName: '' };
const sourceOptions = [
  ['instagram', 'Instagram'],
  ['youtube', 'YouTube'],
  ['google', 'Pesquisa no Google'],
  ['referral', 'Indicação de amigo ou familiar'],
  ['mentor_invitation', 'Convite de um mentor da LUME'],
  ['whatsapp', 'Grupo ou mensagem no WhatsApp'],
  ['event', 'Evento, palestra ou encontro presencial'],
  ['vitor', 'Já conhecia o Vitor'],
  ['other', 'Outro'],
] as const;

export default function BoasVindas() {
  const [, setLocation] = useLocation();
  const qc = useQueryClient();
  const welcomeQuery = useGetWelcome();
  const productsQuery = useListProducts();
  const update = useUpdateWelcome();
  const complete = useCompleteWelcome({ mutation: {
    onSuccess: async (fresh) => {
      qc.setQueryData(getGetWelcomeQueryKey(), fresh);
      await qc.invalidateQueries({ queryKey: getGetMeQueryKey() });
      setLocation('/app');
    },
    onError: () => setError('Não foi possível concluir agora. Tente novamente em instantes.'),
  } });
  const completeTest = useCompleteWelcomeTest({ mutation: {
    onSuccess: async (fresh) => { qc.setQueryData(getGetWelcomeQueryKey(), fresh); await qc.invalidateQueries({ queryKey: getGetWelcomeQueryKey() }); },
    onError: () => setError('O link abriu, mas não foi possível atualizar o status do teste.'),
  } });
  const [form, setForm] = useState<ProfileForm>(blank);
  const [step, setStep] = useState(0);
  const [productIndex, setProductIndex] = useState(0);
  const [error, setError] = useState('');
  const initialized = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const swipeStart = useRef<{ x: number; y: number } | null>(null);
  const latest = useRef(form);
  latest.current = form;
  const welcome = welcomeQuery.data as WelcomeResponse | undefined;
  const profile = welcome?.profile;
  const products = productsQuery.data ?? [];
  const chosenName = form.preferredName.trim() || form.name.trim().split(/\s+/)[0];
  const activeProductIndex = Math.min(productIndex, Math.max(0, products.length - 1));
  const activeProduct = products[activeProductIndex];

  useEffect(() => {
    if (profile && !initialized.current) {
      initialized.current = true;
      const { name, preferredName, age, profession, identityField, phone, reportedProductId, planUnsure, invitedByType, invitedByMentorId, source, sourceDetails, referrerName } = profile;
      setForm({ name, preferredName, age, profession, identityField, phone, reportedProductId, planUnsure, invitedByType, invitedByMentorId, source, sourceDetails, referrerName });
      setStep(Math.min(8, Math.max(0, profile.currentStep || 0)));
    }
  }, [profile]);

  useEffect(() => {
    if (step !== 5 || !form.reportedProductId) return;
    const selectedIndex = products.findIndex((product) => product.id === form.reportedProductId);
    if (selectedIndex >= 0) setProductIndex(selectedIndex);
  }, [form.reportedProductId, products, step]);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const persist = (patch: Partial<ProfileForm>, currentStep = step) => {
    const body = { ...patch, currentStep };
    update.mutate({ data: body }, {
      onSuccess: (fresh) => { qc.setQueryData(getGetWelcomeQueryKey(), fresh); },
      onError: () => setError('Não conseguimos salvar agora. Suas respostas continuam nesta tela; tente novamente.'),
    });
  };
  const setField = <K extends keyof ProfileForm>(key: K, value: ProfileForm[K]) => {
    const next = { ...latest.current, [key]: value };
    latest.current = next;
    setForm(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => persist({ [key]: value } as Partial<ProfileForm>), 550);
    setError('');
  };
  const setInvitation = (invitedByType: ProfileForm['invitedByType'], invitedByMentorId: string | null) => {
    const next = { ...latest.current, invitedByType, invitedByMentorId };
    latest.current = next;
    setForm(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => persist({ invitedByType, invitedByMentorId }), 550);
    setError('');
  };
  const chooseProduct = (reportedProductId: NonNullable<ProfileForm['reportedProductId']>) => {
    const next = { ...latest.current, reportedProductId, planUnsure: false };
    latest.current = next;
    setForm(next);
    persist({ reportedProductId, planUnsure: false });
    setError('');
  };
  const chooseUnsurePlan = () => {
    const next = { ...latest.current, reportedProductId: null, planUnsure: true };
    latest.current = next;
    setForm(next);
    persist({ reportedProductId: null, planUnsure: true });
    setError('');
  };
  const moveProduct = (direction: -1 | 1) => {
    setProductIndex((current) => Math.max(0, Math.min(products.length - 1, current + direction)));
  };
  const finishProductSwipe = (event: TouchEvent<HTMLDivElement>) => {
    const start = swipeStart.current;
    swipeStart.current = null;
    if (!start) return;
    const dx = event.changedTouches[0].clientX - start.x;
    const dy = event.changedTouches[0].clientY - start.y;
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy)) moveProduct(dx < 0 ? 1 : -1);
  };
  const canContinue = useMemo(() => {
    if (step === 0) return !!form.name.trim();
    if (step === 1) return form.age !== null && Number.isInteger(form.age) && form.age >= 0;
    if (step === 2) return !!form.profession.trim();
    if (step === 3) return !!form.identityField;
    if (step === 4) return !!form.phone.trim();
    if (step === 5) return form.planUnsure || !!form.reportedProductId;
    if (step === 6) return !!form.invitedByType && (form.invitedByType !== 'mentor' || !!form.invitedByMentorId);
    return step !== 7 || (!!form.source && (form.source !== 'other' || !!form.sourceDetails.trim()));
  }, [form, step]);
  const advance = () => {
    if (!canContinue) { setError('Preencha ou selecione uma opção para continuar.'); return; }
    if (timer.current) clearTimeout(timer.current);
    if (step < 8) {
      const next = step + 1;
      setStep(next);
      persist(latest.current, next);
    } else {
      complete.mutate();
    }
  };
  const back = () => { if (step > 0) { const prev = step - 1; setStep(prev); persist(latest.current, prev); } };
  const launchTest = (url: string) => {
    if (!/^https:\/\//i.test(url)) return;
    const opened = window.open(url, '_blank');
    if (!opened) {
      setError('O navegador bloqueou a nova janela. Permita a abertura do link e tente novamente.');
      return;
    }
    opened.opener = null;
  };
  if (welcomeQuery.isLoading) return <WelcomeFrame><WelcomeBrand /><ListSkeleton rows={5} /></WelcomeFrame>;
  if (welcomeQuery.isError || !welcome) return <WelcomeFrame><WelcomeBrand /><ErrorState onRetry={() => welcomeQuery.refetch()} message="Não foi possível abrir seu espaço de boas-vindas." /></WelcomeFrame>;
  if (!welcome.required && profile?.completedAt) return <WelcomeFrame><WelcomeBrand /><div className="panel p-7 text-center"><div className="mx-auto mb-4 grid h-12 w-12 place-items-center rounded-full bg-[hsl(145_35%_20%)] text-[hsl(145_50%_72%)]"><Check /></div><h1 className="font-display text-3xl">Que bom ter você por aqui.</h1><p className="mx-auto mt-3 max-w-md text-sm text-muted-foreground">Seu perfil de chegada já está registrado. Você pode seguir para a Central.</p><Button className="mt-6" onClick={() => setLocation('/app')}>Entrar na Central</Button></div></WelcomeFrame>;
  const activeMentors = welcome.mentors.filter((mentor) => mentor.active);
  const bigFive = welcome.bigFive.url;
  const predominance = welcome.predominance.url;
  const bigInstructions = welcome.bigFive.instructions;
  const predInstructions = welcome.predominance.instructions;
  const testImage = welcome.bigFive.exampleImageUrl;
  const predImage = welcome.predominance.exampleImageUrl;
  const activeProductSelected = !!activeProduct && !form.planUnsure && form.reportedProductId === activeProduct.id;
  const productTone = activeProduct?.id === 'black'
    ? 'border-[hsl(43_75%_55%/.58)] bg-[radial-gradient(500px_260px_at_90%_0%,hsl(43_80%_55%/.16),transparent),hsl(24_8%_8%)] shadow-[inset_0_1px_0_hsl(43_75%_55%/.28)]'
    : activeProduct?.id === 'circulo'
      ? 'border-[hsl(var(--silver)/.5)] bg-[radial-gradient(450px_220px_at_90%_0%,hsl(210_12%_70%/.11),transparent),hsl(24_8%_9%)]'
      : 'border-[hsl(var(--ember)/.38)] bg-[radial-gradient(420px_200px_at_90%_0%,hsl(var(--ember)/.13),transparent),hsl(var(--card))]';

  return <WelcomeFrame>
    <WelcomeBrand />
    <div className="mb-8">
      <div className="mb-3 flex items-center justify-between"><span className="eyebrow">Chegada · etapa {step + 1} de 9</span><span className="font-mono text-xs text-muted-foreground" data-testid="welcome-progress-label">{Math.round(((step + 1) / 9) * 100)}%</span></div>
      <div className="h-1.5 overflow-hidden rounded-full bg-secondary"><div className="h-full rounded-full bg-gradient-to-r from-[hsl(var(--ember))] to-[hsl(var(--amber))] transition-[width] duration-500" style={{ width: `${((step + 1) / 9) * 100}%` }} /></div>
    </div>
    <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_260px]">
      <section key={step} className="rise min-w-0">
        <p className="eyebrow text-amber">Um passo de cada vez</p>
        <h1 className="font-display mt-2 text-3xl leading-tight sm:text-4xl" data-testid="welcome-step-title">{prompts[step][0]}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{prompts[step][1]}</p>
        {step > 0 && chosenName && <p className="mt-2 text-sm text-amber">Olá, {chosenName}.</p>}
        <div className="mt-7 space-y-5">
          {step === 0 && <><div><FieldLabel>Nome completo</FieldLabel><Input data-testid="input-welcome-name" autoFocus value={form.name} maxLength={160} onChange={(e) => setField('name', e.target.value)} placeholder="Seu nome" /></div><div><FieldLabel note="Opcional">Como prefere ser chamado?</FieldLabel><Input data-testid="input-welcome-preferred-name" value={form.preferredName} maxLength={80} onChange={(e) => setField('preferredName', e.target.value)} placeholder="Apelido ou nome curto" /></div></>}
          {step === 1 && <div className="max-w-xs"><FieldLabel>Idade</FieldLabel><Input data-testid="input-welcome-age" type="number" min="0" max="130" value={form.age ?? ''} onChange={(e) => setField('age', e.target.value === '' ? null : Math.max(0, Number(e.target.value)))} placeholder="Sua idade" /></div>}
          {step === 2 && <div><FieldLabel>Profissão ou área</FieldLabel><Textarea data-testid="input-welcome-profession" rows={4} maxLength={200} value={form.profession} onChange={(e) => setField('profession', e.target.value)} placeholder="Pode responder com suas próprias palavras" /></div>}
          {step === 3 && <div className="grid gap-2 sm:grid-cols-3">{[['masculino', 'Masculino'], ['feminino', 'Feminino'], ['outro', 'Outro']].map(([value, label]) => <ChoiceCard key={value} testId={`choice-identity-${value}`} selected={form.identityField === value} onClick={() => setField('identityField', value as ProfileForm['identityField'])}><span className="font-medium">{label}</span></ChoiceCard>)}</div>}
          {step === 4 && <div className="max-w-md"><FieldLabel note="Inclua DDD e o código do país, por exemplo +55.">Qual é o seu WhatsApp?</FieldLabel><Input data-testid="input-welcome-phone" type="tel" autoComplete="tel" maxLength={40} value={form.phone} onChange={(e) => setField('phone', e.target.value)} placeholder="+55 (11) 99999-9999" /><p className="mt-2 text-xs leading-relaxed text-muted-foreground">A equipe usará este contato para acompanhar sua jornada.</p></div>}
          {step === 5 && <div className="space-y-4">
            <div
              role="group"
              aria-label="Planos LUME. Deslize para navegar ou use os botões."
              onTouchStart={(event) => { const touch = event.changedTouches[0]; swipeStart.current = { x: touch.clientX, y: touch.clientY }; }}
              onTouchEnd={finishProductSwipe}
              data-testid="welcome-product-carousel"
            >
              {productsQuery.isLoading ? <ListSkeleton rows={2} /> : activeProduct ? <>
                <div className="mb-3 flex items-center justify-between">
                  <Button variant="outline" size="icon" aria-label="Plano anterior" data-testid="button-product-previous" disabled={activeProductIndex === 0} onClick={() => moveProduct(-1)}><ChevronLeft className="h-4 w-4" /></Button>
                  <span className="font-mono text-xs text-muted-foreground" aria-live="polite">Plano {activeProductIndex + 1} de {products.length}</span>
                  <Button variant="outline" size="icon" aria-label="Próximo plano" data-testid="button-product-next" disabled={activeProductIndex >= products.length - 1} onClick={() => moveProduct(1)}><ChevronRight className="h-4 w-4" /></Button>
                </div>
                <button
                  type="button"
                  aria-pressed={activeProductSelected}
                  data-testid={`button-select-product-${activeProduct.id}`}
                  onClick={() => chooseProduct(activeProduct.id as NonNullable<ProfileForm['reportedProductId']>)}
                  className={`relative block min-h-64 w-full rounded-2xl border p-5 text-left outline-none transition-[transform,box-shadow,border-color,background-color] duration-300 ease-out focus-visible:ring-2 focus-visible:ring-[hsl(var(--amber))] focus-visible:ring-offset-2 focus-visible:ring-offset-background sm:p-6 ${productTone} ${activeProductSelected ? 'scale-[1.01] border-[hsl(var(--amber)/.75)] shadow-[0_0_34px_hsl(var(--amber)/.14),inset_0_0_0_1px_hsl(var(--amber)/.24)]' : 'hover:-translate-y-0.5 hover:shadow-[0_8px_28px_hsl(var(--ember)/.1)]'}`}
                  data-product-id={activeProduct.id}
                >
                  <div className="flex items-start justify-between gap-3">
                    <Flame className={`h-6 w-6 ${activeProduct.id === 'black' ? 'flicker text-[hsl(43_85%_62%)]' : activeProduct.id === 'circulo' ? 'text-[hsl(var(--silver))]' : 'text-amber'}`} />
                    {activeProduct.id === 'black' && <span className="rounded-full border border-[hsl(43_75%_55%/.5)] bg-[hsl(43_75%_55%/.1)] px-2.5 py-1 text-[10px] font-bold tracking-[.2em] text-[hsl(43_85%_70%)]">BLACK</span>}
                    {activeProduct.id === 'circulo' && <span className="rounded-full border border-[hsl(var(--silver)/.4)] px-2.5 py-1 text-[10px] font-semibold tracking-[.12em] text-[hsl(var(--silver))]">CÍRCULO</span>}
                  </div>
                  <h2 className={`font-display mt-5 text-2xl sm:text-3xl ${activeProduct.id === 'black' ? 'text-[hsl(43_85%_76%)]' : activeProduct.id === 'circulo' ? 'text-[hsl(var(--silver))]' : ''}`}>{activeProduct.name}</h2>
                  <p className="mt-3 min-h-16 text-sm leading-relaxed text-muted-foreground">{activeProduct.description}</p>
                  <span className={`mt-5 inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-sm font-medium transition-all duration-300 ${activeProductSelected ? 'border-[hsl(var(--amber)/.55)] bg-[hsl(var(--amber)/.14)] text-amber' : 'border-border bg-background/30'}`}>
                    {activeProductSelected && <Check className="h-4 w-4" />}
                    {activeProductSelected ? 'Plano selecionado' : 'Esse é meu plano'}
                  </span>
                  <div className={`grid transition-[grid-template-rows,opacity] duration-500 ease-out ${activeProductSelected ? 'mt-5 grid-rows-[1fr] opacity-100' : 'mt-0 grid-rows-[0fr] opacity-0'}`} aria-hidden={!activeProductSelected}>
                    <div className="overflow-hidden">
                      <div className="border-t border-border/70 pt-4">
                        <p className="eyebrow">Tudo sobre este plano</p>
                        <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
                          <div><dt className="text-xs text-muted-foreground">Ecossistema</dt><dd className="mt-1">{activeProduct.ecosystemMonths} meses</dd></div>
                          <div><dt className="text-xs text-muted-foreground">Upgrade</dt><dd className="mt-1">{activeProduct.upgradeMonths} meses</dd></div>
                          <div><dt className="text-xs text-muted-foreground">Programa</dt><dd className="mt-1">{activeProduct.programDuration}</dd></div>
                          <div><dt className="text-xs text-muted-foreground">Sessões individuais</dt><dd className="mt-1">{activeProduct.individualSessions ? `${activeProduct.individualSessions}${activeProduct.extraOnboarding ? ' + 1 onboarding extra' : ''}` : 'Nenhuma'}</dd></div>
                        </dl>
                        {activeProduct.benefits.length > 0 && <ul className="mt-4 space-y-1.5 text-sm text-foreground/85">{activeProduct.benefits.map((benefit) => <li key={benefit} className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-amber" />{benefit}</li>)}</ul>}
                      </div>
                    </div>
                  </div>
                </button>
              </> : <div className="rounded-xl border border-border p-4 text-sm text-muted-foreground">A lista oficial de planos não está disponível agora. Escolha “Não tenho certeza” para continuar sem bloquear seu cadastro.</div>}
            </div>
            <ChoiceCard testId="choice-plan-unsure" selected={form.planUnsure} onClick={chooseUnsurePlan}><span className="font-medium">Não tenho certeza</span><span className="mt-1 block text-sm text-muted-foreground">A equipe poderá conferir essa informação depois.</span></ChoiceCard>
            <p className="text-xs text-muted-foreground">Toque em qualquer parte do cartão para selecionar e abrir os detalhes. A escolha será registrada como plano informado; a revisão não cria matrícula nem libera acessos exclusivos.</p>
          </div>}
          {step === 6 && <><div className="space-y-2">{activeMentors.map((mentor) => <ChoiceCard key={mentor.id} testId={`choice-mentor-${mentor.id}`} selected={form.invitedByType === 'mentor' && form.invitedByMentorId === mentor.id} onClick={() => setInvitation('mentor', mentor.id)}><div className="flex items-center gap-3">{mentor.photoUrl && /^https:\/\//i.test(mentor.photoUrl) ? <img src={mentor.photoUrl} alt="" className="h-10 w-10 rounded-full object-cover" /> : <span className="grid h-10 w-10 place-items-center rounded-full bg-secondary text-sm">{mentor.name.slice(0, 1)}</span>}<span className="font-medium">{mentor.name}</span></div></ChoiceCard>)}{[['unknown', 'Não sei'], ['direct', 'Entrei sem convite']].map(([value, label]) => <ChoiceCard key={value} testId={`choice-invited-${value}`} selected={form.invitedByType === value} onClick={() => setInvitation(value as ProfileForm['invitedByType'], null)}><span className="font-medium">{label}</span></ChoiceCard>)}</div><p className="text-xs leading-relaxed text-muted-foreground">A pessoa que convidou não se torna automaticamente responsável pelo seu acompanhamento.</p></>}
          {step === 7 && <><div className="grid gap-2 sm:grid-cols-2">{sourceOptions.map(([value, label]) => <ChoiceCard key={value} testId={`choice-source-${value}`} selected={form.source === value} onClick={() => setField('source', value)}><span className="font-medium">{label}</span></ChoiceCard>)}</div>{form.source === 'other' && <div><FieldLabel>Conte um pouco mais</FieldLabel><Input data-testid="input-welcome-source-details" maxLength={500} value={form.sourceDetails} onChange={(e) => setField('sourceDetails', e.target.value)} placeholder="Onde conheceu a LUME?" /></div>}{form.source === 'referral' && <div><FieldLabel note="Opcional">Nome de quem indicou</FieldLabel><Input data-testid="input-welcome-referrer-name" maxLength={160} value={form.referrerName} onChange={(e) => setField('referrerName', e.target.value)} placeholder="Nome" /></div>}</>}
          {step === 8 && <div className="space-y-4">
            <div className="rounded-xl border border-border bg-card/70 p-4"><p className="eyebrow">Suas respostas</p><dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm"><dt className="text-muted-foreground">Nome</dt><dd data-testid="review-welcome-name">{form.name}</dd><dt className="text-muted-foreground">Como prefere ser chamado</dt><dd>{form.preferredName || form.name.split(/\s+/)[0]}</dd><dt className="text-muted-foreground">Idade</dt><dd>{form.age ?? '—'}</dd><dt className="text-muted-foreground">Profissão</dt><dd>{form.profession || '—'}</dd><dt className="text-muted-foreground">Identificação</dt><dd>{form.identityField || '—'}</dd><dt className="text-muted-foreground">WhatsApp</dt><dd>{form.phone || '—'}</dd><dt className="text-muted-foreground">Plano informado</dt><dd>{form.planUnsure ? 'Não tenho certeza' : products.find((product) => product.id === form.reportedProductId)?.name ?? '—'}</dd><dt className="text-muted-foreground">Mentor que convidou</dt><dd>{form.invitedByType === 'mentor' ? welcome.mentors.find((mentor) => mentor.id === form.invitedByMentorId)?.name ?? '—' : form.invitedByType === 'unknown' ? 'Não sei informar' : form.invitedByType === 'direct' ? 'Entrei sem convite' : '—'}</dd><dt className="text-muted-foreground">Como conheceu</dt><dd>{sourceOptions.find(([value]) => value === form.source)?.[1] ?? '—'}</dd>{form.source === 'other' && <><dt className="text-muted-foreground">Detalhe</dt><dd>{form.sourceDetails || '—'}</dd></>}{form.source === 'referral' && <><dt className="text-muted-foreground">Quem indicou</dt><dd>{form.referrerName || 'Não informado'}</dd></>}</dl></div>
            <p className="text-sm text-muted-foreground">Os testes abaixo são opcionais neste momento. Você pode entrar no painel mesmo quando algum link ainda não estiver configurado.</p>
            {[{ key: 'big-five' as const, title: 'Big Five', url: bigFive, instructions: bigInstructions, image: testImage, completed: !!welcome.bigFive.completedAt }, { key: 'predominance' as const, title: 'Teste de predominância', url: predominance, instructions: predInstructions, image: predImage, completed: !!welcome.predominance.completedAt }].map((test) => <article key={test.key} className="rounded-xl border border-border bg-card/65 p-4" data-testid={`welcome-test-${test.key}`}><div className="flex items-start justify-between gap-3"><div><h2 className="font-medium">{test.title}</h2><p className="mt-1 text-xs text-muted-foreground">{test.completed ? 'Marcado como concluído' : test.url && /^https:\/\//i.test(test.url) ? 'Disponível quando você quiser' : 'Pendente · link ainda não configurado'}</p></div>{test.completed && <Check className="h-4 w-4 text-amber" />}</div>{test.instructions && <p className="mt-3 whitespace-pre-wrap text-sm text-muted-foreground">{test.instructions}</p>}{test.image && /^https:\/\//i.test(test.image) && <img src={test.image} alt={`Exemplo de ${test.title}`} className="mt-3 max-h-48 w-full rounded-lg border border-border object-contain" />}{test.url && /^https:\/\//i.test(test.url) ? <div className="mt-4 flex flex-wrap gap-2"><Button variant="outline" size="sm" disabled={completeTest.isPending} onClick={() => launchTest(test.url)} data-testid={`button-open-test-${test.key}`}>Abrir teste <ExternalLink className="ml-2 h-3.5 w-3.5" /></Button>{!test.completed && <Button size="sm" disabled={completeTest.isPending} onClick={() => completeTest.mutate({ testKey: test.key })} data-testid={`button-complete-test-${test.key}`}>{completeTest.isPending ? 'Salvando…' : 'Informar que concluí'}</Button>}</div> : <p className="mt-3 text-xs text-muted-foreground">Quando o link estiver configurado, o teste aparecerá aqui. Você pode continuar para o painel.</p>}</article>)}
            <div className="flex gap-3 rounded-xl border border-[hsl(var(--amber)/.2)] bg-[hsl(var(--amber)/.06)] p-3 text-xs leading-relaxed text-muted-foreground"><LockKeyhole className="mt-0.5 h-4 w-4 shrink-0 text-amber" />Suas respostas pessoais ficam visíveis somente para a administração.</div>
          </div>}
        </div>
        {error && <p role="alert" data-testid="status-welcome-error" className="mt-5 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive-foreground">{error}</p>}
        <div className="mt-8 flex items-center justify-between gap-3 border-t border-border/70 pt-5">
          <Button variant="ghost" onClick={back} disabled={step === 0 || update.isPending} data-testid="button-welcome-back"><ArrowLeft className="mr-2 h-4 w-4" />Voltar</Button>
          <Button onClick={advance} disabled={(!canContinue && step < 8) || update.isPending || complete.isPending} data-testid="button-welcome-continue">{complete.isPending ? 'Concluindo…' : step === 8 ? 'Concluir e entrar' : 'Continuar'}{step < 8 && <ArrowRight className="ml-2 h-4 w-4" />}</Button>
        </div>
      </section>
      <aside className="hidden rounded-2xl border border-border/70 bg-card/50 p-5 lg:block"><div className="mb-4 grid h-10 w-10 place-items-center rounded-xl bg-[hsl(var(--ember)/.12)] text-amber"><Sparkles className="h-5 w-5" /></div><p className="font-display text-xl">Chegue como você é.</p><p className="mt-2 text-sm leading-relaxed text-muted-foreground">Este espaço é privado. Suas respostas ficam salvas enquanto você avança, e você pode voltar para ajustar o que quiser.</p><div className="ember-line my-5" /><p className="eyebrow">Sua chegada</p><ol className="mt-3 space-y-2">{prompts.map(([, title], i) => <li key={title} className={`flex items-center gap-2 text-xs ${i === step ? 'text-amber' : i < step ? 'text-foreground' : 'text-muted-foreground/60'}`}><span className="grid h-5 w-5 place-items-center rounded-full border border-current font-mono text-[10px]">{i < step ? '✓' : i + 1}</span>{title}</li>)}</ol></aside>
    </div>
  </WelcomeFrame>;
}
