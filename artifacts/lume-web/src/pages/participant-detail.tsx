import { useState } from 'react';
import { Link, useParams } from 'wouter';
import { ArrowLeft, CalendarPlus, Check, ChevronDown, FileSignature, MessageSquarePlus, Pencil, Plus } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { ConversationPanel } from '@/components/follow-up/conversation-panel';
import { MindsetGallery } from '@/components/follow-up/mindset-gallery';
import { AttentionCandle } from '@/components/follow-up/attention-candle';
import { FloorEditor } from '@/components/floor-editor';
import { RegisterMentoringDialog } from '@/components/follow-up/mentoring-dialog';
import { canFollowUp, SESSION_STATUS } from '@/lib/follow-up';
import { useApproveParticipant, useGetMe, useGetParticipant, getGetParticipantQueryKey, getListParticipantsQueryKey } from '@workspace/api-client-react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState, Initials, PageHeader, Pill, ProductBadge, Section } from '@/components/lume-ui';
import { ContactDialog, EnrollmentDialog, MeetingDialog, ParticipantEditDialog, TaskDialog } from '@/components/dialogs';
import { MeetingRow } from '@/pages/agenda';
import { TaskRow } from '@/pages/quadro';
import { NoAccess } from '@/pages/states';
import { useMode, isStaff, isAdmin, PARTICIPANT_STATUS, CONTACT_TYPE, ENROLL_MODE, fDate, fAgo } from '@/lib/lume';

export default function ParticipantDetail() {
  const { id = '' } = useParams<{ id: string }>();
  const { base } = useMode();
  const { data: me } = useGetMe();
  const staff = isStaff(me);
  const allowed = !!me && (staff || me.participantId === id);
  const { data, isLoading, isError, error, refetch } = useGetParticipant(id, { query: { enabled: allowed, queryKey: getGetParticipantQueryKey(id) } });
  const [dlg, setDlg] = useState<null | 'edit' | 'enroll' | 'meeting' | 'contact' | 'task' | 'mentoring'>(null);
  const close = (o: boolean) => !o && setDlg(null);

  if (me && !allowed) return <NoAccess />;
  if (!me || isLoading) return <div className="space-y-4"><Skeleton className="h-24 rounded-2xl bg-secondary/70" /><Skeleton className="h-96 rounded-2xl bg-secondary/70" /></div>;
  if ((error as { status?: number } | null)?.status === 404) return <ErrorState message="Este registro não existe ou foi removido." />;
  if ((error as { status?: number } | null)?.status === 403) return <NoAccess />;
  if (isError || !data) return <ErrorState onRetry={() => refetch()} />;
  const p = data.participant;
  const onboardingDone = p.onboardingProgress;
  const follow = canFollowUp(me, p.id);
  const mentorOrAdmin = me.role === 'admin' || me.role === 'mentor';
  const canManageFloor = isAdmin(me) || me.role === 'operational' || (me.role === 'mentor' && follow);
  const sessStatus = p.sessionEnrollmentStatus ?? 'none';
  const displayedEnrollment = data.enrollments.find(e => e.id === p.sessionEnrollmentId);
  const hasIndividualBalance = !!p.sessionEnrollmentId && (p.sessionEnrollmentProductId === 'circulo' || p.sessionEnrollmentProductId === 'black');
  const hasAnyIndividualEnrollment = data.enrollments.some(e => e.sessionsTotal > 0 && (e.productId === 'circulo' || e.productId === 'black'));
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const enrollState = (e: { ecosystemStart: string; ecosystemEnd: string }) => (e.ecosystemStart.slice(0, 10) > today ? 'future' : e.ecosystemEnd.slice(0, 10) < today ? 'historical' : 'current');
  const tabs: [string, string][] = [['visao', 'Visão'], ...(canManageFloor && p.confirmedProductId === 'jornada' ? [['piso', 'Piso']] as [string, string][] : []), ...(follow ? [['conversa', 'Conversa'], ['mindset', 'Ver mindset']] as [string, string][] : []), ['matriculas', `Matrículas · ${data.enrollments.length}`], ['tarefas', `Tarefas · ${data.tasks.length}`], ['encontros', `Encontros · ${data.meetings.length}`], ['contatos', `Contatos · ${data.contacts.length}`], ['historico', 'Histórico']];

  return (
    <div>
      {staff && <Link href={`${base}/iluminados`} className="mb-4 inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-amber"><ArrowLeft className="h-3.5 w-3.5" />Iluminados</Link>}
      <PageHeader eyebrow={`Registro · desde ${fDate(p.createdAt, 'MMM yyyy')}`}
        title={<span className="flex items-center gap-4"><Initials name={p.name} initials={p.initials} color={p.color} size={52} /><span data-testid="text-participant-name">{p.name}</span><AttentionCandle participantId={p.id} /></span>}
        lead={<span className="flex flex-wrap items-center gap-2"><span>{p.email}</span><Pill tone={p.status === 'active' ? 'ok' : p.status === 'pending' ? 'amber' : 'muted'}>{PARTICIPANT_STATUS[p.status]}</Pill>
          <span className="text-xs">Informado</span><ProductBadge id={p.productId} /><span className="text-xs">Confirmado</span>{p.confirmedProductId ? <ProductBadge id={p.confirmedProductId} /> : <span className="text-xs text-amber">aguardando</span>}</span>}>
        <Button variant="outline" data-testid="button-edit-participant" onClick={() => setDlg('edit')}><Pencil className="mr-1.5 h-4 w-4" />Editar</Button>
        {staff && (mentorOrAdmin ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button variant="outline" data-testid="button-add-contact"><MessageSquarePlus className="mr-1.5 h-4 w-4" />Contato<ChevronDown className="ml-1 h-3.5 w-3.5" /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem data-testid="menu-register-contact" onClick={() => setDlg('contact')}>Registrar contato</DropdownMenuItem>
             {hasAnyIndividualEnrollment && <DropdownMenuItem data-testid="menu-register-mentoring" onClick={() => setDlg('mentoring')}>Registrar mentoria</DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : <Button variant="outline" data-testid="button-add-contact" onClick={() => setDlg('contact')}><MessageSquarePlus className="mr-1.5 h-4 w-4" />Contato</Button>)}
        {staff && <Button variant="outline" data-testid="button-add-meeting" onClick={() => setDlg('meeting')}><CalendarPlus className="mr-1.5 h-4 w-4" />Encontro</Button>}
        {isAdmin(me) && (p.status !== 'active' || !data.enrollments.some((e) => enrollState(e) === 'current')) && <ApproveParticipantButton participantId={p.id} />}
        {isAdmin(me) && <Button data-testid="button-add-enrollment" onClick={() => setDlg('enroll')}><FileSignature className="mr-1.5 h-4 w-4" />Matricular</Button>}
      </PageHeader>

      <div className={`rise mb-5 grid grid-cols-2 gap-3 ${hasIndividualBalance || p.welcomeMeetingStatus ? 'lg:grid-cols-4' : 'lg:grid-cols-3'}`}>
        <div className="panel p-4"><div className="eyebrow">Mentor</div><div className="mt-1.5 text-sm">{p.mentor || 'Não definido'}</div></div>
        {hasIndividualBalance && <div className="panel p-4"><div className="eyebrow">Sessões individuais</div><div className="font-display mt-1 text-2xl tabular-nums">{p.sessionsDone}<span className="text-muted-foreground">/{p.sessionsTotal}</span></div><div data-testid="text-session-status" className={`mt-0.5 text-[11px] ${sessStatus === 'current' ? 'text-amber' : 'text-muted-foreground'}`}>{SESSION_STATUS[sessStatus]}{sessStatus === 'future' ? ' · ainda não vigente' : ''}</div></div>}
        {p.welcomeMeetingStatus && <div className="panel p-4"><div className="eyebrow">Encontro de boas-vindas</div><div className="mt-1.5 text-sm">{p.welcomeMeetingStatus === 'available' ? 'Disponível para agendamento' : p.welcomeMeetingStatus === 'scheduled' ? 'Agendado' : 'Realizado'}</div></div>}
        <div className="panel p-4"><div className="eyebrow">Onboarding</div><div className="mt-2 h-1.5 overflow-hidden rounded-full bg-secondary"><div className="h-full bg-[hsl(var(--ember))]" style={{ width: `${Math.min(100, onboardingDone)}%` }} /></div><div className="mt-1 font-mono text-xs text-muted-foreground">{onboardingDone}%</div></div>
        <div className="panel p-4"><div className="eyebrow">Ecossistema</div><div className="mt-1.5 text-sm">{displayedEnrollment ? `${fDate(displayedEnrollment.ecosystemStart, 'MMM yyyy')} → ${fDate(displayedEnrollment.ecosystemEnd, 'MMM yyyy')}` : 'Sem matrícula'}</div>{sessStatus === 'future' && <div className="mt-1 text-[11px] text-muted-foreground">Vigência ainda não iniciada</div>}</div>
      </div>

      <Tabs defaultValue="visao">
        <TabsList className="mb-4 flex h-auto w-full flex-wrap justify-start gap-1 bg-transparent p-0">
          {tabs.map(([v, l]) => (
            <TabsTrigger key={v} value={v} data-testid={`tab-${v}`} className="rounded-full border border-border px-3.5 py-1.5 text-xs data-[state=active]:border-[hsl(var(--amber)/.5)] data-[state=active]:bg-[hsl(var(--amber)/.08)] data-[state=active]:text-amber">{l}</TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="visao">
          <div className="grid gap-4 md:grid-cols-3">
            <Section title="Objetivo" className="md:col-span-3"><p className="font-display text-xl leading-snug">{p.goal || <span className="text-muted-foreground">Ainda não registrado.</span>}</p></Section>
            <Section title="Ponto A"><p className="text-sm text-foreground/85">{p.pointA || 'Onde está hoje — ainda não descrito.'}</p></Section>
            <div className="hidden items-center justify-center md:flex"><div className="ember-line w-full" /></div>
            <Section title="Ponto B"><p className="text-sm text-foreground/85">{p.pointB || 'Onde quer chegar — ainda não descrito.'}</p></Section>
          </div>
        </TabsContent>

        {canManageFloor && p.confirmedProductId === 'jornada' && <TabsContent value="piso"><FloorEditor participantId={p.id} /></TabsContent>}
        {follow && <TabsContent value="conversa"><ConversationPanel key={p.id} participantId={p.id} me={me} /></TabsContent>}
        {follow && <TabsContent value="mindset"><MindsetGallery key={p.id} participantId={p.id} /></TabsContent>}

        <TabsContent value="matriculas">
          {data.enrollments.length === 0 ? <EmptyState title="Sem matrícula registrada">{isAdmin(me) ? 'Registre a primeira com contrato e motivo.' : 'Somente a administração registra matrículas.'}</EmptyState> : (
            <div className="space-y-3">
              {data.enrollments.map((e, i) => (
                <div key={e.id} className="panel p-4" data-testid={`card-enrollment-${e.id}`}>
                  <div className="flex flex-wrap items-center gap-2"><ProductBadge id={e.productId} /><span className="text-sm">{e.productName} · versão {e.productVersion}</span><Pill>{ENROLL_MODE[e.mode] ?? e.mode}</Pill>{(() => { const st = enrollState(e); return <Pill tone={st === 'current' ? 'ok' : st === 'future' ? 'amber' : 'muted'}>{st === 'current' ? 'Vigente' : st === 'future' ? 'Matrícula futura' : 'Encerrada'}</Pill>; })()}{e.id === p.sessionEnrollmentId && <Pill tone="ember">conta as sessões</Pill>}{i === 0 && <span className="text-[10.5px] text-muted-foreground">mais recente</span>}</div>
                   <div className={`mt-3 grid gap-3 text-sm ${e.sessionsTotal > 0 && (e.productId === 'circulo' || e.productId === 'black') ? 'sm:grid-cols-4' : 'sm:grid-cols-3'}`}>
                    <div><div className="eyebrow">Ecossistema</div>{fDate(e.ecosystemStart)} → {fDate(e.ecosystemEnd)}</div>
                    <div><div className="eyebrow">Programa</div>{e.programStart ? `${fDate(e.programStart)} → ${fDate(e.programEnd)}` : '—'}</div>
                    {e.sessionsTotal > 0 && (e.productId === 'circulo' || e.productId === 'black') && <div><div className="eyebrow">Sessões individuais</div>{e.sessionsDone}/{e.sessionsTotal}{e.extraOnboarding ? ' + onboarding extra' : ''}</div>}
                    <div><div className="eyebrow">Contrato</div><span className="break-words">{e.contractReference}</span></div>
                  </div>
                  <div className="mt-2 text-[11px] text-muted-foreground">Registrada {fAgo(e.createdAt)}</div>
                </div>
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="tarefas">
          <div className="mb-3 flex justify-end"><Button size="sm" data-testid="button-add-task" onClick={() => setDlg('task')}><Plus className="mr-1 h-4 w-4" />Tarefa</Button></div>
          {data.tasks.length === 0 ? <EmptyState title="Nenhuma tarefa vinculada" /> : <div className="space-y-2">{data.tasks.map((t) => <TaskRow key={t.id} task={t} />)}</div>}
        </TabsContent>

        <TabsContent value="encontros">
          {data.meetings.length === 0 ? <EmptyState title="Nenhum encontro" /> : <div className="space-y-2">{data.meetings.map((m) => <MeetingRow key={m.id} meeting={m} canManage={staff} />)}</div>}
        </TabsContent>

        <TabsContent value="contatos">
          {data.contacts.length === 0 ? <EmptyState title="Nenhum contato registrado" /> : (
            <ul className="space-y-2">
              {data.contacts.map((c) => (
                <li key={c.id} className="panel p-4" data-testid={`row-contact-${c.id}`}>
                  <div className="flex items-center justify-between gap-2"><Pill tone={c.type === 'completed_call' ? 'ok' : c.type === 'attempted_call' ? 'amber' : 'muted'}>{CONTACT_TYPE[c.type] ?? c.type}</Pill><span className="text-xs text-muted-foreground">{c.author} · {fAgo(c.createdAt)}</span></div>
                  <p className="mt-2 text-sm">{c.summary}</p>
                </li>
              ))}
            </ul>
          )}
        </TabsContent>

        <TabsContent value="historico">
          {data.activity.length === 0 ? <EmptyState title="Sem histórico" /> : (
            <ol className="relative ml-2 border-l border-border pl-5">
              {data.activity.map((a) => (
                <li key={a.id} className="relative pb-4"><span className="absolute -left-[25px] top-1.5 h-2 w-2 rounded-full bg-[hsl(var(--amber))]" />
                  <div className="text-sm">{a.title}</div><div className="text-xs text-muted-foreground">{a.description} · {a.author} · {fDate(a.createdAt, "d MMM yyyy, HH:mm")}</div></li>
              ))}
            </ol>
          )}
        </TabsContent>
      </Tabs>

      <ParticipantEditDialog open={dlg === 'edit'} onOpenChange={close} participant={p} staff={staff} />
      {isAdmin(me) && <EnrollmentDialog open={dlg === 'enroll'} onOpenChange={close} participant={p} />}
      <MeetingDialog open={dlg === 'meeting'} onOpenChange={close} participantId={p.id} />
      {mentorOrAdmin && <RegisterMentoringDialog key={p.id} open={dlg === 'mentoring'} onOpenChange={close} participantId={p.id} enrollments={data.enrollments} defaultEnrollmentId={p.sessionEnrollmentId} />}
      <ContactDialog open={dlg === 'contact'} onOpenChange={close} participantId={p.id} />
      <TaskDialog open={dlg === 'task'} onOpenChange={close} participantId={p.id} participantName={p.name} />
    </div>
  );
}

/** One tap: active, with a current enrollment (Jornada unless another plan was set), whatever is still pending. */
function ApproveParticipantButton({ participantId }: { participantId: string }) {
  const qc = useQueryClient();
  const approve = useApproveParticipant();
  const [failed, setFailed] = useState(false);
  return <>
    {failed && <span className="self-center text-xs text-destructive-foreground" role="alert">Não deu, tenta de novo</span>}
    <Button data-testid="button-approve-participant" disabled={approve.isPending} onClick={() => {
      setFailed(false);
      approve.mutate({ id: participantId }, {
        onSuccess: async () => {
          await Promise.all([
            qc.invalidateQueries({ queryKey: getGetParticipantQueryKey(participantId) }),
            qc.invalidateQueries({ queryKey: getListParticipantsQueryKey() }),
          ]);
        },
        onError: () => setFailed(true),
      });
    }}><Check className="mr-1.5 h-4 w-4" />{approve.isPending ? 'Aprovando…' : 'Aprovar agora'}</Button>
  </>;
}
