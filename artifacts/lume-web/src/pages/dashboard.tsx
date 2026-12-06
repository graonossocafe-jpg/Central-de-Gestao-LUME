import { useState } from 'react';
import { Link } from 'wouter';
import { ArrowUpRight, CalendarClock, Plus, Sparkles } from 'lucide-react';
import { useGetDashboard, useGetMe, useGetParticipant, useListActivity, useListTasks, useUpdateParticipant, useListWelcomeSubmissions, getGetParticipantQueryKey, getListTasksQueryKey, getListWelcomeSubmissionsQueryKey, type ParticipantInputProductId } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState, Flame, Initials, PageHeader, Pill, ProductBadge, Section, Stat } from '@/components/lume-ui';
import { TaskDialog } from '@/components/dialogs';
import { useMode, isAdmin, isStaff, fAgo, fDateTime, fDate, isOverdue, PRIORITY, TASK_STATUS, MEETING_TYPE, PRODUCT_LABEL, useMutationFeedback } from '@/lib/lume';
import { cn } from '@/lib/utils';
import { saoPauloToday, sortActiveDeterminants } from '@/lib/determinant-tasks';

function greeting() { const h = new Date().getHours(); return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite'; }

export default function Dashboard() {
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
  const { data: activity } = useListActivity();
  const welcomeSubmissions = useListWelcomeSubmissions({
    query: { enabled: isAdmin(me), queryKey: getListWelcomeSubmissionsQueryKey() },
  });
  const [newTask, setNewTask] = useState(false);
  if (isLoading) return <DashSkeleton />;
  if (isError || !data) return <ErrorState onRetry={() => refetch()} />;
  const totalProducts = data.productCounts.reduce((a, p) => a + p.count, 0) || 1;
  const feed = (activity ?? data.activity).slice(0, 8);
  const pendingWelcome = (welcomeSubmissions.data ?? []).filter((submission) =>
    !submission.profile.completedAt || !submission.profile.participantId || !submission.profile.planReviewedAt,
  );

  return (
    <div>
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
                  <span className={cn('mt-1.5 h-2 w-2 shrink-0 rounded-full', t.priority === 'high' ? 'bg-[hsl(var(--ember))]' : t.priority === 'medium' ? 'bg-[hsl(var(--amber))]' : 'bg-muted-foreground/50')} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{t.title}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      <span>{TASK_STATUS[t.status]}</span><span>{PRIORITY[t.priority]}</span>
                      {t.participantName && t.participantId && <Link href={`${base}/iluminados/${t.participantId}`} className="hover:text-amber">{t.participantName}</Link>}
                      {t.dueDate && <span className={isOverdue(t.dueDate, t.status, t.completed) ? 'text-[hsl(24_95%_66%)]' : ''}>prazo {fDate(t.dueDate, 'd MMM')}</span>}
                    </div>
                  </div>
                  {isOverdue(t.dueDate, t.status, t.completed) && <Pill tone="ember">vencida</Pill>}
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

function ParticipantHome() {
  const { base } = useMode();
  const { data: me } = useGetMe();
  const pid = me?.participantId ?? '';
  const { data, isLoading, isError, refetch } = useGetParticipant(pid, { query: { enabled: !!pid, queryKey: getGetParticipantQueryKey(pid) } });
  const visibleTasks = useListTasks(undefined, { query: { enabled: !!pid, queryKey: getListTasksQueryKey() } });
  const update = useUpdateParticipant();
  const fb = useMutationFeedback();
  const [newTask, setNewTask] = useState(false);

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

  return (
    <div>
      <PageHeader eyebrow={pending ? 'Aguardando confirmação da equipe' : 'Sua jornada'} title={<>{greeting()}, <span className="italic text-amber">{p.name.split(' ')[0]}</span>.</>}
        lead={pending ? 'Seu acesso está pendente. Nada foi aprovado ou contratado automaticamente: a equipe confirma seu produto e registra sua matrícula.' : 'Sua intenção, seus compromissos e seus próximos encontros.'}>
        <Button data-testid="button-new-task" onClick={() => setNewTask(true)}><Plus className="mr-1.5 h-4 w-4" />Nova tarefa</Button>
      </PageHeader>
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
        <Section className="rise" title="Sessões">
          <div className="font-display text-4xl tabular-nums">{p.sessionsDone}<span className="text-muted-foreground">/{p.sessionsTotal}</span></div>
          <p className="mt-1 text-xs text-muted-foreground">{p.sessionsTotal ? 'individuais realizadas' : 'Sem sessões individuais no pacote atual.'}</p>
          <div className="mt-3 text-xs text-muted-foreground">Ecossistema: {p.ecosystemStart ? `${fDate(p.ecosystemStart)} → ${fDate(p.ecosystemEnd)}` : 'aguardando matrícula'}</div>
        </Section>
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
      <Section className="rise mt-4" title="Determinantes">
        {visibleTasks.isLoading ? (
          <div className="space-y-2" aria-label="Carregando tarefas determinantes">
            <Skeleton className="h-20 rounded-xl" />
            <Skeleton className="h-20 rounded-xl" />
          </div>
        ) : visibleTasks.isError ? (
          <ErrorState message="Não foi possível carregar suas tarefas determinantes." onRetry={() => visibleTasks.refetch()} />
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
                  {task.dueDate && (
                    <div className="mt-1 text-xs text-muted-foreground">
                      Prazo · {fDate(task.dueDate)}{task.dueTime ? ` · ${task.dueTime}` : ''}
                    </div>
                  )}
                  {p.pointB?.trim() && (
                    <div className="mt-1 break-words text-xs text-amber">
                      Ponto B · {p.pointB}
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
      <TaskDialog open={newTask} onOpenChange={setNewTask} participantId={p.id} />
    </div>
  );
}
