import { useMemo, useState } from 'react';
import { Link } from 'wouter';
import { ArrowUpRight, CalendarClock, Flame as FlameIcon, Plus, Sparkles, X } from 'lucide-react';
import { useGetDashboard, useGetMe, useGetParticipant, useListTasks, useUpdateParticipant, useListWelcomeSubmissions, getGetParticipantQueryKey, getListTasksQueryKey, getListWelcomeSubmissionsQueryKey, type ParticipantInputProductId, type Task } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState, Flame, Initials, PageHeader, Pill, ProductBadge, Section, Stat } from '@/components/lume-ui';
import { TaskDialog } from '@/components/dialogs';
import { useMode, isAdmin, isStaff, fAgo, fDateTime, fDate, isOverdue, PRIORITY, TASK_STATUS, MEETING_TYPE, PRODUCT_LABEL, useMutationFeedback } from '@/lib/lume';
import { cn } from '@/lib/utils';
import { saoPauloToday, sortActiveDeterminants } from '@/lib/determinant-tasks';
import { LuaDemoHome, LuaExperience } from '@/components/lua-experience';
import { taskAgendaLabel, taskAgendaValue } from '@/lib/task-agenda';
import { FloorToday } from '@/components/floor-today';
import { WeeklyCommitment } from '@/components/weekly-commitment';

function greeting() { const h = new Date().getHours(); return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite'; }
type MembershipTenure = 'new' | 'one_to_three_months' | 'over_three_months';
const TENURE_OPTIONS: Array<{ value: MembershipTenure; label: string }> = [
  { value: 'new', label: 'Entrei agora' },
  { value: 'one_to_three_months', label: 'De 1 a 3 meses' },
  { value: 'over_three_months', label: 'Há mais de 3 meses' },
];

export default function Dashboard() {
  const { demo } = useMode();
  if (import.meta.env.DEV && demo && new URLSearchParams(window.location.search).get('lua-demo') === '1') {
    return <LuaDemoHome />;
  }
  return <DashboardHome />;
}

function DashboardHome() {
  const { data: me, isLoading: meLoading } = useGetMe();
  if (meLoading) return <DashSkeleton />;
  if (me && !isStaff(me)) return <ParticipantHome />;
  return <StaffHome />;
}

function DashSkeleton() {
  return (
    <div className="space-y-6">
      <Skeleton className="h-16 w-2/3 rounded-xl bg-secondary/70" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-28 rounded-2xl bg-secondary/70" />)}</div>
      <div className="grid gap-4 lg:grid-cols-3"><Skeleton className="h-80 rounded-2xl bg-secondary/70 lg:col-span-2" /><Skeleton className="h-80 rounded-2xl bg-secondary/70" /></div>
    </div>
  );
}

function StaffHome() {
  const { base } = useMode();
  const { data: me } = useGetMe();
  const { data, isLoading, isError, refetch } = useGetDashboard();
  const welcomeSubmissions = useListWelcomeSubmissions({
    query: { enabled: isAdmin(me), queryKey: getListWelcomeSubmissionsQueryKey() },
  });
  const [newTask, setNewTask] = useState(false);
  if (isLoading) return <DashSkeleton />;
  if (isError || !data) return <ErrorState onRetry={() => refetch()} />;
  const totalProducts = data.productCounts.reduce((a, p) => a + p.count, 0) || 1;
  const feed = data.activity.slice(0, 8);
  const pendingWelcome = (welcomeSubmissions.data ?? []).filter((submission) =>
    !submission.profile.completedAt || !submission.profile.participantId || !submission.profile.planReviewedAt,
  );

  return (
    <div>
      <LuaExperience />
      <PageHeader eyebrow={`${fDate(new Date().toISOString(), "EEEE, d 'de' MMMM")} · atualizado ${fAgo(data.updatedAt)}`}
        title={<>{greeting()}, <span className="italic text-amber">{me?.name.split(' ')[0] ?? 'equipe'}</span>.</>}
        lead="O que foi prometido, o que está marcado e quem precisa de você hoje.">
        <Button data-testid="button-new-task" onClick={() => setNewTask(true)}><Plus className="mr-1.5 h-4 w-4" />Nova tarefa</Button>
      </PageHeader>

      <div className="rise grid grid-cols-2 gap-3 lg:grid-cols-4" style={{ animationDelay: '60ms' }}>
        <Stat label="Iluminados ativos" value={data.activeParticipants} hint={<>{data.pendingApprovals} pendentes de aprovação</>} />
        <Stat label="Encontros na semana" value={data.meetingsThisWeek} hint={<>{data.completedMeetings} realizados no total</>} tone="gold" />
        <Stat label="Tarefas abertas" value={data.openTasks} hint={<span className={data.overdueTasks ? 'text-[hsl(24_95%_66%)]' : ''}>{data.overdueTasks} com prazo vencido</span>} />
        <Stat label="Pedem contato" value={data.needsContact} hint="sem contato registrado" tone="ember" />
      </div>

      {isAdmin(me) && (
        <Section className="rise mt-5" title={`Boas-vindas · ${pendingWelcome.length} para revisar`}
          aside={<Link href={`${base}/cadastros-boas-vindas`} data-testid="link-review-welcome" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-amber">Abrir revisão <ArrowUpRight className="h-3.5 w-3.5" /></Link>}>
          {welcomeSubmissions.isLoading ? <div className="text-sm text-muted-foreground">Carregando cadastros…</div>
            : welcomeSubmissions.isError ? <ErrorState message="Não foi possível carregar os cadastros." onRetry={() => welcomeSubmissions.refetch()} />
            : pendingWelcome.length === 0 ? <EmptyState title="Nenhum cadastro novo para revisar">Novas contas aparecem aqui assim que iniciam as boas-vindas.</EmptyState>
            : <ul className="divide-y divide-border">
              {pendingWelcome.slice(0, 4).map(({ profile, email, accountName }) => (
                <li key={profile.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5" data-testid={`row-welcome-review-${profile.id}`}>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">{profile.preferredName || profile.name || accountName}</div>
                    <div className="truncate text-xs text-muted-foreground">{email}</div>
                  </div>
                  <Pill tone={profile.completedAt ? 'amber' : 'muted'}>{!profile.completedAt ? 'em preenchimento' : !profile.participantId ? 'aguardando vínculo' : 'plano aguardando revisão'}</Pill>
                </li>
              ))}
            </ul>}
        </Section>
      )}

      <div className="mt-5 grid gap-4 lg:grid-cols-3">
        <Section className="rise lg:col-span-2" title="Prioridades" aside={<Link href={`${base}/quadro`} className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-amber">Abrir quadro <ArrowUpRight className="h-3.5 w-3.5" /></Link>}>
          {data.priorities.length === 0 ? <EmptyState title="Nenhuma prioridade aberta">Quando houver tarefas de alta prioridade ou com prazo perto, elas aparecem aqui.</EmptyState> : (
            <ul className="divide-y divide-border">
              {data.priorities.map((t) => (
                <li key={t.id} className="flex items-start gap-3 py-3" data-testid={`row-priority-${t.id}`}>
                  {(() => {
                    const agenda = taskAgendaValue(t);
                    const overdue = isOverdue(agenda.date || null, t.status, t.completed);
                    return <>
                  <span className={cn('mt-1.5 h-2 w-2 shrink-0 rounded-full', t.priority === 'high' ? 'bg-[hsl(var(--ember))]' : t.priority === 'medium' ? 'bg-[hsl(var(--amber))]' : 'bg-muted-foreground/50')} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{t.title}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      <span>{TASK_STATUS[t.status]}</span><span>{PRIORITY[t.priority]}</span>
                      {t.participantName && t.participantId && <Link href={`${base}/iluminados/${t.participantId}`} className="hover:text-amber">{t.participantName}</Link>}
                      {agenda.date && <span className={overdue ? 'text-[hsl(24_95%_66%)]' : ''}>{taskAgendaLabel(t, (date) => fDate(date, 'd MMM'))}</span>}
                    </div>
                  </div>
                  {overdue && <Pill tone="ember">vencida</Pill>}
                    </>;
                  })()}
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section className="rise" title="Dose do dia">
          {data.dose ? <p className="font-display text-lg leading-snug">{data.dose}</p> : (
            <div className="flex items-start gap-3">
              <Flame className="h-8 w-8 shrink-0 opacity-60" lit={false} />
              <div>
                <div className="font-medium">Curadoria em preparação</div>
                <p className="mt-1 text-sm text-muted-foreground">A dose diária oficial ainda não foi publicada pela curadoria. Nada é gerado automaticamente aqui.</p>
              </div>
            </div>
          )}
          <div className="ember-line my-5" />
          <div className="eyebrow mb-3">Distribuição por produto</div>
          <div className="space-y-3">
            {data.productCounts.map((p) => (
              <div key={p.id}>
                <div className="flex items-center justify-between text-sm"><ProductBadge id={p.id} /><span className="font-mono text-xs tabular-nums">{p.count}</span></div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-secondary">
                  <div className={cn('h-full rounded-full', p.id === 'circulo' ? 'bg-[hsl(var(--silver))]' : p.id === 'black' ? 'bg-[hsl(var(--gold))]' : 'bg-[hsl(var(--amber))]')} style={{ width: `${(p.count / totalProducts) * 100}%` }} />
                </div>
              </div>
            ))}
          </div>
        </Section>

        <Section className="rise lg:col-span-2" title="Próximos encontros" aside={<Link href={`${base}/agenda`} className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-amber">Agenda <ArrowUpRight className="h-3.5 w-3.5" /></Link>}>
          {data.upcomingMeetings.length === 0 ? <EmptyState title="Agenda livre">Nenhum encontro marcado à frente.</EmptyState> : (
            <ul className="grid gap-2 sm:grid-cols-2">
              {data.upcomingMeetings.map((m) => (
                <li key={m.id} className="rounded-xl border border-border bg-background/40 p-3" data-testid={`card-meeting-${m.id}`}>
                  <div className="flex items-center gap-2 text-xs text-amber"><CalendarClock className="h-3.5 w-3.5" />{fDateTime(m.startsAt)}</div>
                  <div className="mt-1.5 truncate text-sm font-medium">{m.title}</div>
                  <div className="mt-1 flex items-center justify-between text-xs text-muted-foreground">
                    <Link href={`${base}/iluminados/${m.participantId}`} className="hover:text-foreground">{m.participantName}</Link>
                    <span>{MEETING_TYPE[m.type] ?? m.type} · {m.duration} min</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section className="rise" title="Pedem atenção">
          {data.attention.length === 0 ? <EmptyState title="Ninguém esquecido">Todos têm contato recente.</EmptyState> : (
            <ul className="space-y-1">
              {data.attention.map((p) => (
                <li key={p.id}>
                  <Link href={`${base}/iluminados/${p.id}`} className="flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-secondary/60" data-testid={`link-attention-${p.id}`}>
                    <Initials name={p.name} initials={p.initials} color={p.color} size={32} />
                    <div className="min-w-0 flex-1"><div className="truncate text-sm">{p.name}</div><div className="text-xs text-muted-foreground">último contato {p.lastContact ? fAgo(p.lastContact) : 'nunca registrado'}</div></div>
                    <ProductBadge id={p.productId} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section className="rise lg:col-span-3" title="Movimento recente">
          {feed.length === 0 ? <EmptyState title="Ainda sem histórico" /> : (
            <ol className="relative grid gap-x-8 sm:grid-cols-2">
              {feed.map((a) => (
                <li key={a.id} className="flex gap-3 border-b border-border/60 py-2.5 last:border-0">
                  <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber/70" />
                  <div className="min-w-0"><div className="text-sm">{a.title}</div><div className="truncate text-xs text-muted-foreground">{a.description} · {a.author} · {fAgo(a.createdAt)}</div></div>
                </li>
              ))}
            </ol>
          )}
        </Section>
      </div>
      <TaskDialog open={newTask} onOpenChange={setNewTask} />
    </div>
  );
}

function DeterminantsSection({ determinants, isLoading, isError, onRetry, pointB, base, previewNote }: {
  determinants: Task[];
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
  pointB?: string | null;
  base: string;
  previewNote?: string;
}) {
  return (
    <Section className="rise mt-4" title="Determinantes">
      {previewNote && <p className="mb-3 text-xs text-muted-foreground" data-testid="text-determinant-preview-note">{previewNote}</p>}
      {isLoading ? (
        <div className="space-y-2" aria-label="Carregando tarefas determinantes">
          <Skeleton className="h-20 rounded-xl" />
          <Skeleton className="h-20 rounded-xl" />
        </div>
      ) : isError ? (
        <ErrorState message="Não foi possível carregar suas tarefas determinantes." onRetry={onRetry} />
      ) : determinants.length === 0 ? (
        <EmptyState title="Nenhuma tarefa determinante">
          Marque uma tarefa como determinante no quadro para vê-la aqui
        </EmptyState>
      ) : (
        <ul className="grid gap-2">
          {determinants.map((task) => (
            <li key={task.id} data-testid={`determinant-task-${task.id}`} className="flex flex-col gap-3 rounded-xl border border-[hsl(var(--amber)/.35)] bg-[hsl(var(--amber)/.035)] p-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <div className="break-words text-sm font-semibold">{task.title}</div>
                {taskAgendaValue(task).date && (
                  <div className="mt-1 text-xs text-muted-foreground">
                    {taskAgendaLabel(task, (date) => fDate(date))}
                  </div>
                )}
                {pointB?.trim() && (
                  <div className="mt-1 break-words text-xs text-amber">
                    Ponto B · {pointB}
                  </div>
                )}
              </div>
              <Link
                href={`${base}/quadro?tarefa=${encodeURIComponent(task.id)}`}
                data-testid={`link-open-determinant-${task.id}`}
                className="inline-flex min-h-11 w-full shrink-0 items-center justify-center gap-1.5 rounded-lg border border-border px-3 text-sm font-medium transition-colors hover:border-[hsl(var(--amber)/.55)] hover:text-amber focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-auto"
              >
                Abrir tarefa <ArrowUpRight className="h-4 w-4" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function LuaOrbPreview({ task, isLoading, isError, onRetry, base }: {
  task: Task | null;
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
  base: string;
}) {
  const [open, setOpen] = useState(false);
  const [action, setAction] = useState<'next' | 'stuck' | null>(null);
  const taskHref = task ? `${base}/quadro?tarefa=${encodeURIComponent(task.id)}` : `${base}/quadro`;

  return (
    <div className="fixed bottom-[calc(env(safe-area-inset-bottom)+6.5rem)] right-4 z-40 sm:bottom-7 sm:right-7" data-testid="lua-orb-preview">
      <Popover open={open} onOpenChange={(next) => { setOpen(next); if (!next) setAction(null); }}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={open ? 'Fechar prévia da Lua' : 'Abrir prévia da Lua'}
            aria-expanded={open}
            data-testid="button-lua-orb"
            className="grid h-12 w-12 place-items-center rounded-full border border-[hsl(var(--amber)/.5)] bg-[hsl(24_9%_13%)] text-amber shadow-[0_0_28px_hsl(var(--amber)/.18),0_8px_22px_hsl(24_55%_2%/.45)] transition hover:scale-105 hover:border-amber focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          >
            <FlameIcon className="h-5 w-5" strokeWidth={1.8} />
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          side="top"
          sideOffset={12}
          collisionPadding={16}
          data-testid="panel-lua-orb"
          className="max-h-[min(72dvh,520px)] w-[min(92vw,360px)] overflow-y-auto rounded-2xl border-border bg-popover p-4 shadow-[0_18px_54px_-20px_hsl(24_50%_2%/.9)]"
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="eyebrow text-amber">Prévia · sem IA</div>
              <h2 className="font-display mt-1 text-xl">Lua</h2>
            </div>
            <button
              type="button"
              aria-label="Fechar painel da Lua"
              data-testid="button-close-lua-preview"
              onClick={() => setOpen(false)}
              className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-muted-foreground transition hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            Exemplo interativo com dados fictícios. Nada é enviado a uma IA ou gravado nas tarefas.
          </p>
          {isLoading ? (
            <div className="mt-4 space-y-2" aria-label="Carregando a tarefa de demonstração">
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-10 rounded-xl" />
            </div>
          ) : isError ? (
            <div className="mt-4 rounded-xl border border-border p-3">
              <p className="text-sm">Não foi possível carregar o exemplo.</p>
              <button type="button" data-testid="button-retry-lua-preview" onClick={onRetry} className="mt-2 text-sm text-amber hover:underline">Tentar novamente</button>
            </div>
          ) : !task ? (
            <div className="mt-4 rounded-xl border border-border bg-background/50 p-3">
              <p className="text-sm font-medium">Nenhuma Determinante ativa neste cenário.</p>
              <Link href={taskHref} onClick={() => setOpen(false)} data-testid="link-open-boards-from-lua" className="mt-3 inline-flex min-h-10 items-center gap-2 rounded-lg border border-border px-3 text-sm font-medium hover:border-[hsl(var(--amber)/.55)] hover:text-amber">
                Abrir Quadros <ArrowUpRight className="h-4 w-4" />
              </Link>
            </div>
          ) : (
            <>
              <div className="mt-4 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  aria-pressed={action === 'next'}
                  data-testid="button-lua-next"
                  onClick={() => setAction('next')}
                  className="min-h-11 rounded-lg border border-border px-3 text-left text-xs font-semibold transition hover:border-[hsl(var(--amber)/.55)] hover:text-amber focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-[hsl(var(--amber)/.55)] aria-pressed:bg-[hsl(var(--amber)/.08)]"
                >
                  O que faço agora?
                </button>
                <button
                  type="button"
                  aria-pressed={action === 'stuck'}
                  data-testid="button-lua-stuck"
                  onClick={() => setAction('stuck')}
                  className="min-h-11 rounded-lg border border-border px-3 text-left text-xs font-semibold transition hover:border-[hsl(var(--amber)/.55)] hover:text-amber focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-[hsl(var(--amber)/.55)] aria-pressed:bg-[hsl(var(--amber)/.08)]"
                >
                  Travei
                </button>
              </div>
              {action && (
                <div className="mt-3 rounded-xl border border-[hsl(var(--amber)/.28)] bg-background/55 p-3" aria-live="polite" data-testid={`lua-response-${action}`}>
                  <div className="eyebrow text-amber">{action === 'next' ? 'Determinante escolhida pela regra de prazos' : 'Primeiro passo · exemplo de demonstração'}</div>
                  <p className="mt-1.5 text-sm font-semibold">{task.title}</p>
                  {action === 'stuck' && (
                    <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                      Exemplo de demonstração: abra este card e anote a próxima ação concreta que cabe em dez minutos.
                    </p>
                  )}
                  <Link href={taskHref} onClick={() => setOpen(false)} data-testid="link-open-task-from-lua" className="mt-3 inline-flex min-h-10 items-center gap-2 rounded-lg bg-primary px-3 text-sm font-semibold text-primary-foreground transition hover:brightness-110">
                    Abrir tarefa <ArrowUpRight className="h-4 w-4" />
                  </Link>
                </div>
              )}
            </>
          )}
        </PopoverContent>
      </Popover>
    </div>
  );
}

function LuaOrbHomePreview({ scenario }: { scenario: 'determinante' | 'sem-determinante' }) {
  const { base } = useMode();
  const visibleTasks = useListTasks(undefined, { query: { queryKey: getListTasksQueryKey(), staleTime: 60_000 } });
  const previewTasks = useMemo(() => {
    const tasks = visibleTasks.data ?? [];
    if (scenario === 'sem-determinante') return [];
    return tasks.map((task) => ({
      ...task,
      isDeterminant: !task.completed && task.status !== 'done' && task.status !== 'not_done',
    }));
  }, [scenario, visibleTasks.data]);
  const determinants = sortActiveDeterminants(previewTasks, saoPauloToday());
  const selectedTask = determinants[0] ?? null;

  return (
    <div data-testid="lua-orb-home-preview">
      <PageHeader eyebrow="Prévia · conta Iluminado fictícia" title="Um passo de cada vez." lead="Esta tela existe somente para testar a estrutura da Lua no ambiente demonstrativo." />
      <div className="panel mb-4 p-4" data-testid="lua-preview-banner">
        <p className="text-sm font-medium text-amber">Demonstração isolada</p>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">As marcações de Determinante são simuladas apenas nesta tela. Nenhuma tarefa, permissão ou conta será alterada.</p>
      </div>
      <DeterminantsSection
        determinants={selectedTask ? [selectedTask] : []}
        isLoading={visibleTasks.isLoading}
        isError={visibleTasks.isError}
        onRetry={() => { void visibleTasks.refetch(); }}
        base={base}
        previewNote="Cenário de demonstração; a tela real continua usando somente marcações salvas."
      />
      <LuaOrbPreview
        task={selectedTask}
        isLoading={visibleTasks.isLoading}
        isError={visibleTasks.isError}
        onRetry={() => { void visibleTasks.refetch(); }}
        base={base}
      />
    </div>
  );
}

function ParticipantHome() {
  const { base } = useMode();
  const { data: me } = useGetMe();
  const pid = me?.participantId ?? '';
  const { data, isLoading, isError, refetch } = useGetParticipant(pid, { query: { enabled: !!pid, queryKey: getGetParticipantQueryKey(pid) } });
  const visibleTasks = useListTasks(undefined, { query: { enabled: !!pid, queryKey: getListTasksQueryKey() } });
  const update = useUpdateParticipant();
  const fb = useMutationFeedback();
  const [newTask, setNewTask] = useState(false);
  const [tenureChoice, setTenureChoice] = useState<MembershipTenure | ''>('');

  if (!pid) return (
    <div>
      <PageHeader eyebrow="Seu acesso" title="Conta criada. Ainda sem registro." />
      <EmptyState title="Seu registro de iluminado ainda não existe">Assim que a equipe vincular sua conta, sua jornada aparece aqui.</EmptyState>
    </div>
  );
  if (isLoading) return <DashSkeleton />;
  if (isError || !data) return <ErrorState onRetry={() => refetch()} />;
  const p = data.participant;
  const pending = p.status === 'pending';
  const determinants = sortActiveDeterminants(visibleTasks.data ?? [], saoPauloToday());
  const hasIndividualBalance = !!p.sessionEnrollmentId && (p.sessionEnrollmentProductId === 'circulo' || p.sessionEnrollmentProductId === 'black');
  const welcomeStatusLabel = p.welcomeMeetingStatus === 'available'
    ? 'Um encontro individual de boas-vindas está disponível para agendamento pela equipe.'
    : p.welcomeMeetingStatus === 'scheduled'
      ? 'Seu encontro individual de boas-vindas está agendado.'
      : p.welcomeMeetingStatus === 'used' ? 'Seu encontro individual de boas-vindas foi realizado.' : '';

  return (
    <div>
      <LuaExperience />
      <PageHeader eyebrow={pending ? 'Aguardando confirmação da equipe' : 'Sua jornada'} title={<>{greeting()}, <span className="italic text-amber">{p.name.split(' ')[0]}</span>.</>}
        lead={pending ? 'Seu acesso está pendente. Nada foi aprovado ou contratado automaticamente: a equipe confirma seu produto e registra sua matrícula.' : 'Sua intenção, seus compromissos e seus próximos encontros.'}>
        <Button data-testid="button-new-task" onClick={() => setNewTask(true)}><Plus className="mr-1.5 h-4 w-4" />Nova tarefa</Button>
      </PageHeader>
      {p.confirmedProductId === 'jornada' && <>
        <div className="rise mb-5"><FloorToday key={p.id} participantId={p.id} /></div>
        <div className="rise mb-5"><WeeklyCommitment participantId={p.id} /></div>
      </>}
      {!p.membershipTenure && (
        <Section className="rise mb-4" title="Há quanto tempo você faz parte da LUME?">
          <p className="mb-3 text-sm text-muted-foreground">Sua resposta fica salva no seu cadastro e ajuda a equipe a confirmar os benefícios de entrada.</p>
          <div className="grid gap-2 sm:grid-cols-3">
            {TENURE_OPTIONS.map((option) => (
              <button key={option.value} type="button" data-testid={`button-dashboard-tenure-${option.value}`} aria-pressed={tenureChoice === option.value}
                onClick={() => setTenureChoice(option.value)}
                className={cn('min-h-11 rounded-xl border px-4 py-3 text-left text-sm transition-colors', tenureChoice === option.value ? 'border-[hsl(var(--amber)/.65)] bg-[hsl(var(--amber)/.08)] text-foreground' : 'border-border text-muted-foreground hover:border-[hsl(var(--amber)/.4)] hover:text-foreground')}>
                {option.label}
              </button>
            ))}
          </div>
          <Button className="mt-3" disabled={!tenureChoice || update.isPending} data-testid="button-save-tenure"
            onClick={() => {
              if (!tenureChoice) return;
              update.mutate({ id: p.id, data: { version: p.version, membershipTenure: tenureChoice } },
                { onSuccess: () => fb.done('Resposta salva'), onError: fb.fail });
            }}>
            {update.isPending ? 'Salvando…' : 'Salvar resposta'}
          </Button>
        </Section>
      )}
      {pending && (
        <Section className="rise mb-4" title="Qual produto você contratou?">
          <p className="mb-3 text-sm text-muted-foreground">Informe o produto que você adquiriu. Isso é apenas uma informação para a equipe conferir; não concede acesso por si só.</p>
          <div className="grid gap-2 sm:grid-cols-3">
            {Object.entries(PRODUCT_LABEL).map(([id, label]) => (
              <button key={id} data-testid={`button-report-${id}`} disabled={update.isPending}
                onClick={() => update.mutate({ id: p.id, data: { version: p.version, productId: id as ParticipantInputProductId } }, { onSuccess: () => fb.done('Produto informado', 'A equipe vai conferir e confirmar.'), onError: fb.fail })}
                className={cn('lift rounded-xl border p-4 text-left', p.productId === id ? 'border-[hsl(var(--amber)/.6)] bg-[hsl(var(--amber)/.06)]' : 'border-border')}>
                <ProductBadge id={id} /><div className="font-display mt-2 text-xl">{label}</div>
                <div className="mt-1 text-xs text-muted-foreground">{p.productId === id ? 'Informado por você' : 'Selecionar'}</div>
              </button>
            ))}
          </div>
        </Section>
      )}
      <div className="grid gap-4 lg:grid-cols-3">
        <Section className="rise lg:col-span-2" title="Ponto A → Ponto B">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-border p-3"><div className="eyebrow">Hoje</div><p className="mt-1 text-sm">{p.pointA || 'Ainda não descrito.'}</p></div>
            <div className="rounded-xl border border-[hsl(var(--amber)/.3)] p-3"><div className="eyebrow text-amber">Destino</div><p className="mt-1 text-sm">{p.pointB || 'Ainda não descrito.'}</p></div>
          </div>
          <Link href={`${base}/iluminados/${p.id}`} className="mt-4 inline-flex items-center gap-1 text-sm text-amber">Abrir meu registro <ArrowUpRight className="h-4 w-4" /></Link>
        </Section>
        {hasIndividualBalance && <Section className="rise" title="Sessões individuais">
          <div className="font-display text-4xl tabular-nums">{p.sessionsDone}<span className="text-muted-foreground">/{p.sessionsTotal}</span></div>
          <p className="mt-1 text-xs text-muted-foreground">realizadas na matrícula de {PRODUCT_LABEL[p.sessionEnrollmentProductId!] ?? p.sessionEnrollmentProductId}</p>
          <div className="mt-3 text-xs text-muted-foreground">Ecossistema: {p.ecosystemStart ? `${fDate(p.ecosystemStart)} → ${fDate(p.ecosystemEnd)}` : 'aguardando matrícula'}</div>
        </Section>}
        {welcomeStatusLabel && <Section className="rise" title="Encontro de boas-vindas"><p className="text-sm text-muted-foreground">{welcomeStatusLabel}</p></Section>}
        <Section className="rise lg:col-span-3" title="Próximos encontros">
          {data.meetings.filter((m) => m.status === 'scheduled' || m.status === 'rescheduled').length === 0 ? <EmptyState title="Nenhum encontro marcado" /> : (
            <ul className="grid gap-2 sm:grid-cols-2">
              {data.meetings.filter((m) => m.status === 'scheduled' || m.status === 'rescheduled').map((m) => (
                <li key={m.id} className="rounded-xl border border-border p-3"><div className="text-xs text-amber">{fDateTime(m.startsAt)}</div><div className="mt-1 text-sm">{m.title}</div></li>
              ))}
            </ul>
          )}
        </Section>
      </div>
      <DeterminantsSection
        determinants={determinants}
        isLoading={visibleTasks.isLoading}
        isError={visibleTasks.isError}
        onRetry={() => { void visibleTasks.refetch(); }}
        pointB={p.pointB}
        base={base}
      />
      <TaskDialog open={newTask} onOpenChange={setNewTask} participantId={p.id} />
    </div>
  );
}
