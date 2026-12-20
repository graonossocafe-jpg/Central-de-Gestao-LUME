import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Pencil, Plus, Search, ShieldCheck, UserRound, UserRoundPlus, X } from 'lucide-react';
import { getListParticipantsQueryKey, getListWelcomeMentorsQueryKey, getListWelcomeSubmissionsQueryKey, useApproveWelcomeSubmission, useCreateWelcomeMentor, useGetMe, useLinkWelcomeSubmission, useListParticipants, useListProducts, useListWelcomeMentors, useListWelcomeSubmissions, useReviewWelcomePlan, useUpdateWelcomeMentor } from '@workspace/api-client-react';
import type { Product, WelcomeMentor, WelcomeSubmission } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ErrorState, EmptyState, ListSkeleton, PageHeader, Pill } from '@/components/lume-ui';
import { NoAccess } from '@/pages/states';
import { WelcomeBrand, WelcomeFrame } from '@/components/welcome-ui';

type Tab = 'submissions' | 'mentors';
const fmtDate = (value: string) => new Intl.DateTimeFormat('pt-BR', { dateStyle: 'medium' }).format(new Date(value));

/** One tap: the account becomes an active Iluminado with a current enrollment, whatever is still pending. */
function ApproveNow({ submission }: { submission: WelcomeSubmission }) {
  const qc = useQueryClient();
  const approve = useApproveWelcomeSubmission();
  const [done, setDone] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const approved = Boolean(submission.profile.participantId && submission.profile.planReviewedAt);
  if (done || approved) return <span className="inline-flex items-center gap-1 text-xs font-medium text-[hsl(145_45%_68%)]" data-testid={`status-approved-${submission.profile.id}`}><Check className="h-3.5 w-3.5" />{done ?? 'Aprovado'}</span>;
  return <span className="inline-flex items-center gap-2">
    {failed && <span className="text-xs text-destructive-foreground" role="alert">Não deu, tenta de novo</span>}
    <Button size="sm" data-testid={`button-approve-${submission.profile.id}`} disabled={approve.isPending} onClick={(event) => {
      event.preventDefault();
      event.stopPropagation();
      setFailed(false);
      approve.mutate({ id: submission.profile.id }, {
        onSuccess: async (result) => {
          setDone(`Aprovado · ${result.productName}`);
          await Promise.all([qc.invalidateQueries({ queryKey: getListWelcomeSubmissionsQueryKey() }), qc.invalidateQueries({ queryKey: getListParticipantsQueryKey() })]);
        },
        onError: () => setFailed(true),
      });
    }}>{approve.isPending ? 'Aprovando…' : 'Aprovar agora'}</Button>
  </span>;
}
function SubmissionDetails({ submission, products }: { submission: WelcomeSubmission; products: Product[] }) {
  const p = submission.profile;
  const productName = (id: string | null) => id ? products.find((product) => product.id === id)?.name ?? id : '—';
  const rows = [
    ['Nome', p.name], ['Como prefere ser chamado', p.preferredName || '—'], ['Idade', p.age === null ? '—' : String(p.age)], ['Profissão', p.profession || '—'],
    ['Identificação', p.identityField || '—'], ['WhatsApp', p.phone || '—'], ['Plano informado', p.planUnsure ? 'Não tem certeza' : productName(p.reportedProductId)],
    ['Plano revisado pela equipe', p.reviewedProductId ? productName(p.reviewedProductId) : 'Aguardando conferência'],
    ['Plano conferido em', p.planReviewedAt ? fmtDate(p.planReviewedAt) : '—'],
    ['Convite', p.invitedByType === 'mentor' ? p.invitedByMentorName || 'Mentor' : p.invitedByType === 'unknown' ? 'Não sabe' : p.invitedByType === 'direct' ? 'Entrou sem convite' : '—'],
    ['Origem', p.source || '—'], ['Detalhe da origem', p.sourceDetails || '—'], ['Indicação', p.referrerName || '—'],
    ['Etapa do fluxo', p.completedAt ? 'Concluído' : `${Math.min(p.currentStep + 1, 9)} de 9`],
    ['Mindset', submission.bigFiveResult ? 'Captura enviada' : 'Pendente'],
    ['Diagnóstico de propósito', submission.predominanceResult ? 'Captura enviada' : 'Pendente'],
  ];
  return <dl className="grid gap-x-5 gap-y-3 sm:grid-cols-2">{rows.map(([label, value]) => <div key={label}><dt className="eyebrow">{label}</dt><dd className="mt-1 break-words text-sm" data-testid={`submission-answer-${label.toLowerCase().replaceAll(' ', '-')}`}>{value}</dd></div>)}</dl>;
}

function TestResultReview({ title, result }: { title: string; result: WelcomeSubmission['bigFiveResult'] }) {
  return <article className="rounded-xl border border-border bg-background/45 p-3" data-testid={`admin-test-result-${title === 'Mindset' ? 'mindset' : 'purpose'}`}>
    <div className="flex items-center justify-between gap-2"><h3 className="font-medium">{title}</h3><Pill tone={result ? 'ok' : 'amber'}>{result ? 'Enviado' : 'Pendente'}</Pill></div>
    {result ? <><a href={result.downloadUrl} target="_blank" rel="noreferrer" className="mt-3 block overflow-hidden rounded-lg border border-border bg-black/20" aria-label={`Abrir print: ${title}`}><img src={result.downloadUrl} alt={`Print de resultado: ${title}`} className="max-h-[360px] w-full object-contain" /></a><div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground"><span className="max-w-full truncate">{result.name}</span><span>{new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(result.uploadedAt))}</span></div></>
      : <p className="mt-3 text-sm text-muted-foreground">A captura final ainda não foi enviada.</p>}
  </article>;
}

function LinkSubmission({
  submission, participants, participantsLoading, participantsError,
}: {
  submission: WelcomeSubmission;
  participants: { id: string; name: string; email: string }[];
  participantsLoading: boolean;
  participantsError: boolean;
}) {
  const qc = useQueryClient();
  const mutation = useLinkWelcomeSubmission();
  const [participantId, setParticipantId] = useState(submission.suggestedParticipantId ?? '');
  const [message, setMessage] = useState('');
  const alreadyLinked = !!submission.profile.participantId;
  return <div className="mt-4 rounded-xl border border-border bg-background/50 p-3">
    {alreadyLinked ? <div className="flex items-center gap-2 text-sm text-[hsl(145_45%_68%)]"><Check className="h-4 w-4" />Vinculado a um cadastro existente</div> : <>
      <p className="text-xs text-muted-foreground">Vincule a conta a um cadastro existente. Esta ação não cria um novo registro.</p>
      {participantsLoading ? <p className="mt-2 text-xs text-muted-foreground">Carregando cadastros existentes…</p>
        : participantsError ? <p className="mt-2 text-xs text-destructive-foreground" role="alert">Não foi possível carregar os cadastros para vincular.</p>
        : participants.length === 0 ? <p className="mt-2 text-xs text-muted-foreground">Ainda não há cadastros existentes para vincular.</p>
        : <div className="mt-2 flex flex-col gap-2 sm:flex-row"><select data-testid={`select-existing-participant-${submission.profile.id}`} value={participantId} onChange={(e) => setParticipantId(e.target.value)} className="h-10 min-w-0 flex-1 rounded-md border border-input bg-card px-3 text-sm"><option value="">Escolha um cadastro existente</option>{participants.map((p) => <option key={p.id} value={p.id}>{p.name}{p.email ? ` · ${p.email}` : ''}</option>)}</select><Button data-testid={`button-link-submission-${submission.profile.id}`} disabled={!participantId || mutation.isPending} onClick={() => mutation.mutate({ id: submission.profile.id, data: { participantId } }, { onSuccess: async () => { setMessage('Conta vinculada ao cadastro existente.'); await Promise.all([qc.invalidateQueries({ queryKey: getListWelcomeSubmissionsQueryKey() }), qc.invalidateQueries({ queryKey: getListParticipantsQueryKey() })]); }, onError: () => setMessage('Não foi possível vincular. Verifique se o cadastro continua disponível.') })}>{mutation.isPending ? 'Vinculando…' : 'Vincular'}</Button></div>}
      {message && <p role="status" className="mt-2 text-xs text-muted-foreground" data-testid={`status-link-${submission.profile.id}`}>{message}</p>}
    </>}
  </div>;
}

function PlanReview({
  submission, products, productsLoading, productsError,
}: {
  submission: WelcomeSubmission;
  products: Product[];
  productsLoading: boolean;
  productsError: boolean;
}) {
  const qc = useQueryClient();
  const mutation = useReviewWelcomePlan();
  const profile = submission.profile;
  const [selected, setSelected] = useState(profile.reviewedProductId ?? profile.reportedProductId ?? '');
  const [message, setMessage] = useState('');
  const alreadyReviewed = !!profile.planReviewedAt;
  const changed = !!selected && selected !== profile.reviewedProductId;
  const reportedProduct = profile.planUnsure ? 'Não tenho certeza' : products.find((product) => product.id === profile.reportedProductId)?.name ?? profile.reportedProductId ?? 'Não informado';
  const submit = () => mutation.mutate(
    { id: profile.id, data: { reviewedProductId: selected as 'jornada' | 'circulo' | 'black' } },
    {
      onSuccess: async () => {
        setMessage('Revisão salva. Nenhuma matrícula ou acesso foi alterado.');
        await qc.invalidateQueries({ queryKey: getListWelcomeSubmissionsQueryKey() });
      },
      onError: () => setMessage('Não foi possível salvar a conferência do plano.'),
    },
  );

  return <div className="mt-4 rounded-xl border border-border bg-background/50 p-3" data-testid={`plan-review-${profile.id}`}>
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div><p className="eyebrow">Conferência do plano</p><p className="mt-1 text-sm">Informado: <span className="font-medium">{reportedProduct}</span></p></div>
      <Pill tone={alreadyReviewed ? 'ok' : 'amber'}>{alreadyReviewed ? 'Revisado' : 'Pendente'}</Pill>
    </div>
    {productsLoading ? <p className="mt-3 text-xs text-muted-foreground">Carregando produtos cadastrados…</p>
      : productsError ? <p className="mt-3 text-xs text-destructive-foreground" role="alert">Não foi possível carregar o catálogo para revisar o plano.</p>
      : <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <select data-testid={`select-reviewed-product-${profile.id}`} value={selected} onChange={(event) => setSelected(event.target.value)} className="h-10 min-w-0 flex-1 rounded-md border border-input bg-card px-3 text-sm">
          <option value="">Selecione o plano conferido</option>
          {products.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}
        </select>
        <Button data-testid={`button-review-product-${profile.id}`} disabled={!changed || mutation.isPending} onClick={submit}>
          {mutation.isPending ? 'Salvando…' : alreadyReviewed && !changed ? 'Plano conferido' : alreadyReviewed ? 'Salvar correção' : selected === profile.reportedProductId ? 'Confirmar plano informado' : 'Registrar plano conferido'}
        </Button>
      </div>}
    <p className="mt-2 text-xs leading-relaxed text-muted-foreground">Esta conferência não cria matrícula nem libera acessos exclusivos.</p>
    {message && <p role="status" className="mt-2 text-xs text-muted-foreground" data-testid={`status-plan-review-${profile.id}`}>{message}</p>}
  </div>;
}

function MentorRow({ mentor }: { mentor: WelcomeMentor }) {
  const qc = useQueryClient();
  const update = useUpdateWelcomeMentor();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(mentor.name);
  const [photoUrl, setPhotoUrl] = useState(mentor.photoUrl);
  const [error, setError] = useState('');
  const save = (data: { name?: string; photoUrl?: string; active?: boolean }) => update.mutate({ id: mentor.id, data }, { onSuccess: async () => { setEditing(false); setError(''); await qc.invalidateQueries({ queryKey: getListWelcomeMentorsQueryKey() }); }, onError: () => setError('Não foi possível atualizar este mentor.') });
  return <article className="rounded-xl border border-border bg-card/60 p-4" data-testid={`mentor-row-${mentor.id}`}>
    <div className="flex flex-wrap items-center gap-3">
      {mentor.photoUrl && /^https:\/\//i.test(mentor.photoUrl) ? <img src={mentor.photoUrl} alt="" className="h-11 w-11 rounded-full border border-border object-cover" /> : <span className="grid h-11 w-11 place-items-center rounded-full bg-secondary text-sm"><UserRound className="h-5 w-5" /></span>}
      <div className="min-w-0 flex-1"><p className="font-medium" data-testid={`mentor-name-${mentor.id}`}>{mentor.name}</p><Pill tone={mentor.active ? 'ok' : 'muted'}>{mentor.active ? 'Ativo' : 'Desativado'}</Pill></div>
      <Button size="sm" variant="outline" onClick={() => setEditing((v) => !v)} data-testid={`button-edit-mentor-${mentor.id}`}><Pencil className="mr-2 h-3.5 w-3.5" />{editing ? 'Fechar' : 'Editar'}</Button>
      <Button size="sm" variant={mentor.active ? 'ghost' : 'outline'} disabled={update.isPending} onClick={() => save({ active: !mentor.active })} data-testid={`button-toggle-mentor-${mentor.id}`}>{mentor.active ? 'Desativar' : 'Ativar'}</Button>
    </div>
    {editing && <div className="mt-4 grid gap-3 border-t border-border pt-4 sm:grid-cols-2"><label className="text-xs text-muted-foreground">Nome<Input className="mt-1" data-testid={`input-mentor-name-${mentor.id}`} value={name} maxLength={160} onChange={(e) => setName(e.target.value)} /></label><label className="text-xs text-muted-foreground">URL da foto (HTTPS)<Input className="mt-1" data-testid={`input-mentor-photo-${mentor.id}`} value={photoUrl} maxLength={2000} onChange={(e) => setPhotoUrl(e.target.value)} placeholder="https://…" /></label><div className="sm:col-span-2 flex justify-end"><Button size="sm" disabled={!name.trim() || update.isPending || (!!photoUrl && !/^https:\/\//i.test(photoUrl))} onClick={() => save({ name: name.trim(), photoUrl })} data-testid={`button-save-mentor-${mentor.id}`}>Salvar mentor</Button></div></div>}
    {error && <p className="mt-2 text-xs text-destructive-foreground" role="alert">{error}</p>}
  </article>;
}

export default function BoasVindasAdmin() {
  const meQuery = useGetMe();
  const admin = meQuery.data?.role === 'admin';
  const [tab, setTab] = useState<Tab>('submissions');
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPhoto, setNewPhoto] = useState('');
  const [formError, setFormError] = useState('');
  const qc = useQueryClient();
  const submissionsQuery = useListWelcomeSubmissions({ query: { enabled: admin, queryKey: getListWelcomeSubmissionsQueryKey() } });
  const mentorsQuery = useListWelcomeMentors({ query: { enabled: admin, queryKey: getListWelcomeMentorsQueryKey() } });
  const participantsQuery = useListParticipants(undefined, { query: { enabled: admin, queryKey: getListParticipantsQueryKey() } });
  const productsQuery = useListProducts({ query: { enabled: admin } });
  const createMentor = useCreateWelcomeMentor();
  const submissions = submissionsQuery.data ?? [];
  const participants = participantsQuery.data ?? [];
  const products = productsQuery.data ?? [];
  const mentors = mentorsQuery.data ?? [];
  const filtered = useMemo(() => submissions.filter((s) => `${s.profile.name} ${s.email} ${s.accountName}`.toLowerCase().includes(search.toLowerCase())), [submissions, search]);
  const saveNewMentor = () => createMentor.mutate({ data: { name: newName.trim(), photoUrl: newPhoto.trim() } }, { onSuccess: async () => { setNewName(''); setNewPhoto(''); setAdding(false); await qc.invalidateQueries({ queryKey: getListWelcomeMentorsQueryKey() }); }, onError: () => setFormError('Não foi possível adicionar este mentor.') });
  if (meQuery.isLoading) return <WelcomeFrame><WelcomeBrand admin /><ListSkeleton rows={4} /></WelcomeFrame>;
  if (!admin) return <NoAccess />;
  if (submissionsQuery.isError && tab === 'submissions') return <WelcomeFrame><WelcomeBrand admin /><ErrorState onRetry={() => submissionsQuery.refetch()} message="Não foi possível carregar os cadastros." /></WelcomeFrame>;
  if (mentorsQuery.isError && tab === 'mentors') return <WelcomeFrame><WelcomeBrand admin /><ErrorState onRetry={() => mentorsQuery.refetch()} message="Não foi possível carregar o diretório de mentores." /></WelcomeFrame>;

  return <WelcomeFrame>
    <WelcomeBrand admin />
    <PageHeader eyebrow="Boas-vindas · administração" title="Acompanhe cada chegada" lead="Revise os cadastros com cuidado e mantenha o diretório de mentores atualizado." />
    <div className="mb-5 flex gap-2 border-b border-border">
      <button type="button" data-testid="tab-welcome-submissions" onClick={() => setTab('submissions')} className={`border-b-2 px-3 py-3 text-sm ${tab === 'submissions' ? 'border-[hsl(var(--ember))] text-foreground' : 'border-transparent text-muted-foreground'}`}>Cadastros <span className="ml-1 font-mono text-xs">{submissions.length}</span></button>
      <button type="button" data-testid="tab-welcome-mentors" onClick={() => setTab('mentors')} className={`border-b-2 px-3 py-3 text-sm ${tab === 'mentors' ? 'border-[hsl(var(--ember))] text-foreground' : 'border-transparent text-muted-foreground'}`}>Diretório de mentores <span className="ml-1 font-mono text-xs">{mentors.length}</span></button>
    </div>
    {tab === 'submissions' && <section>
      <div className="mb-4 flex items-center gap-2"><div className="relative flex-1"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input data-testid="input-search-welcome-submissions" className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar nome ou e-mail" /></div><span className="eyebrow">{filtered.length} registros</span></div>
      {submissionsQuery.isLoading ? <ListSkeleton rows={5} /> : filtered.length === 0 ? <EmptyState title={search ? 'Nenhum resultado para esta busca' : 'Nenhum cadastro para revisar'}>{search ? 'Tente outro nome ou e-mail.' : 'Novas chegadas aparecerão aqui para revisão administrativa.'}</EmptyState> :
        <div className="space-y-3">{filtered.map((s) => <details key={s.profile.id} className="group rounded-2xl border border-border bg-card/55 p-4 open:border-[hsl(var(--ember)/.35)]" data-testid={`submission-card-${s.profile.id}`}><summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-4 gap-y-2"><span className="grid h-10 w-10 place-items-center rounded-full bg-[hsl(var(--ember)/.12)] text-amber">{s.profile.name.slice(0, 1)}</span><span className="min-w-0 flex-1"><span className="block truncate font-medium">{s.profile.preferredName || s.profile.name}</span><span className="block truncate text-xs text-muted-foreground">{s.email} · conta {s.accountName || 'sem nome'}</span></span><Pill tone={(s.profile.participantId && s.profile.planReviewedAt) || (s.profile.completedAt && s.bigFiveResult && s.predominanceResult) ? 'ok' : 'amber'}>{s.profile.participantId && s.profile.planReviewedAt ? 'Aprovado' : !s.profile.completedAt ? 'Em preenchimento' : !s.bigFiveResult || !s.predominanceResult ? 'Testes pendentes' : !s.profile.participantId ? 'Vínculo pendente' : !s.profile.planReviewedAt ? 'Plano pendente' : 'Revisado'}</Pill><span className="text-xs text-muted-foreground">{fmtDate(s.profile.createdAt)}</span><ApproveNow submission={s} /></summary><div className="mt-5 border-t border-border pt-4"><div className="mb-4 flex items-center gap-2 text-xs text-muted-foreground"><ShieldCheck className="h-4 w-4 text-amber" />Respostas e capturas privadas: visíveis para a pessoa e para a administração.</div><SubmissionDetails submission={s} products={products} /><div className="mt-5 grid gap-3 lg:grid-cols-2"><TestResultReview title="Mindset" result={s.bigFiveResult} /><TestResultReview title="Diagnóstico de propósito" result={s.predominanceResult} /></div><PlanReview submission={s} products={products} productsLoading={productsQuery.isLoading} productsError={productsQuery.isError} /><LinkSubmission submission={s} participants={participants} participantsLoading={participantsQuery.isLoading} participantsError={participantsQuery.isError} /></div></details>)}</div>}
    </section>}
    {tab === 'mentors' && <section>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3"><p className="text-sm text-muted-foreground">Mentores ativos aparecem como opção na etapa de convite. Ser indicado não define responsabilidade pelo acompanhamento.</p><Button onClick={() => { setAdding((v) => !v); setFormError(''); }} data-testid="button-add-welcome-mentor">{adding ? <X className="mr-2 h-4 w-4" /> : <Plus className="mr-2 h-4 w-4" />}{adding ? 'Cancelar' : 'Adicionar mentor'}</Button></div>
      {adding && <div className="mb-4 rounded-2xl border border-[hsl(var(--ember)/.3)] bg-card/75 p-4"><div className="mb-3 flex items-center gap-2 font-medium"><UserRoundPlus className="h-4 w-4 text-amber" />Novo mentor</div><div className="grid gap-3 sm:grid-cols-2"><label className="text-xs text-muted-foreground">Nome<Input data-testid="input-new-mentor-name" className="mt-1" value={newName} maxLength={160} onChange={(e) => setNewName(e.target.value)} placeholder="Nome do mentor" /></label><label className="text-xs text-muted-foreground">URL da foto · HTTPS<Input data-testid="input-new-mentor-photo" className="mt-1" value={newPhoto} maxLength={2000} onChange={(e) => setNewPhoto(e.target.value)} placeholder="https://…" /></label></div>{formError && <p className="mt-2 text-xs text-destructive-foreground">{formError}</p>}<div className="mt-3 flex justify-end"><Button disabled={!newName.trim() || createMentor.isPending || (!!newPhoto && !/^https:\/\//i.test(newPhoto))} onClick={saveNewMentor} data-testid="button-save-new-mentor">{createMentor.isPending ? 'Adicionando…' : 'Adicionar ao diretório'}</Button></div></div>}
      {mentorsQuery.isLoading ? <ListSkeleton rows={4} /> : mentors.length === 0 ? <EmptyState title="Diretório ainda vazio">Adicione mentores para que possam ser selecionados no fluxo de chegada.</EmptyState> : <div className="space-y-3">{mentors.map((mentor) => <MentorRow key={mentor.id} mentor={mentor} />)}</div>}
    </section>}
  </WelcomeFrame>;
}
