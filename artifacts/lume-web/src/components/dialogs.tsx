import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { addDays, addMonths, format, startOfMonth } from 'date-fns';
import { useQueryClient } from '@tanstack/react-query';
import {
  getGetDashboardQueryKey, getGetTaskDetailsQueryKey, getListBoardRoomsQueryKey, getListTasksQueryKey, useCreateTask, useUpdateTask, useCreateMeeting, useUpdateMeeting, useCreateParticipant, useUpdateParticipant,
  useCreateEnrollment, useCreateContact, useListParticipants, useGetParticipant, useListProducts, useGetMe, getListParticipantsQueryKey,
  useListBoardMembers, useListBoardLabels,
  getGetParticipantQueryKey,
  type Task, type Meeting, type Participant, type TaskInputStatus, type TaskInputPriority, type TaskInputVisibility,
  type MeetingInputType, type ParticipantInputProductId, type EnrollmentInputMode, type ContactInputType, type MeetingUpdateStatus,
} from '@workspace/api-client-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Field } from '@/components/lume-ui';
import { TaskAgendaField } from '@/components/task-agenda-field';
import { isTaskAgendaValid, taskAgendaValue, type TaskAgendaValue } from '@/lib/task-agenda';
import { RichDescriptionField } from '@/components/task-details/rich-description-field';
import { ChannelPicker } from '@/components/follow-up/audience';
import type { Channel } from '@/lib/follow-up';
import {
  TASK_STATUS, PRIORITY, VISIBILITY, MEETING_TYPE, PRODUCT_LABEL, ENROLL_MODE, CONTACT_TYPE, MEETING_STATUS,
  useMutationFeedback, uuid, fDate, isStaff,
} from '@/lib/lume';

export function Sel({ value, onChange, options, testId, placeholder }: { value: string; onChange: (v: string) => void; options: Record<string, string>; testId?: string; placeholder?: string }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger data-testid={testId} className="bg-background/60"><SelectValue placeholder={placeholder} /></SelectTrigger>
      <SelectContent>{Object.entries(options).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
    </Select>
  );
}

function Shell({ open, onOpenChange, title, desc, children, footer, wide }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; desc?: string; children: ReactNode; footer: ReactNode; wide?: boolean }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={`max-h-[92dvh] overflow-y-auto border-border bg-popover ${wide ? 'sm:max-w-2xl' : 'sm:max-w-lg'}`}>
        <DialogHeader>
          <DialogTitle className="font-display text-2xl font-normal">{title}</DialogTitle>
          {desc && <DialogDescription>{desc}</DialogDescription>}
        </DialogHeader>
        <div className="space-y-4">{children}</div>
        <DialogFooter className="gap-2">{footer}</DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const dOnly = (v?: string | null) => (v ? v.slice(0, 10) : '');
type TaskDraft = {
  title: string;
  description: string;
  status: string;
  priority: string;
  dueDate: string;
  dueTime: string;
  plannedDate: string;
  plannedTime: string;
  agendaDate: string;
  agendaTime: string;
  agendaFrequency: TaskAgendaValue['frequency'];
  agendaInterval: number;
  agendaUnit: TaskAgendaValue['unit'];
  agendaWeekdays: number[];
  visibility: string;
  participantId: string;
  assigneeIds: string[];
  labelIds: string[];
};
const sameIds = (a: string[], b: string[]) => a.length === b.length && a.every((id, index) => id === b[index]);
const hasTaskDraftChanges = (draft: TaskDraft, saved: TaskDraft) =>
  (!!draft.title.trim() && draft.title.trim() !== saved.title) ||
  draft.description !== saved.description ||
  draft.status !== saved.status ||
  draft.priority !== saved.priority ||
  draft.dueDate !== saved.dueDate ||
  draft.dueTime !== saved.dueTime ||
  draft.plannedDate !== saved.plannedDate ||
  draft.plannedTime !== saved.plannedTime ||
  draft.agendaDate !== saved.agendaDate ||
  draft.agendaTime !== saved.agendaTime ||
  draft.agendaFrequency !== saved.agendaFrequency ||
  draft.agendaInterval !== saved.agendaInterval ||
  draft.agendaUnit !== saved.agendaUnit ||
  !sameIds(draft.agendaWeekdays.map(String), saved.agendaWeekdays.map(String)) ||
  draft.visibility !== saved.visibility ||
  draft.participantId !== saved.participantId ||
  !sameIds(draft.assigneeIds, saved.assigneeIds) ||
  !sameIds(draft.labelIds, saved.labelIds);

/* ---------------- Task ---------------- */
export function TaskDialog({ open, onOpenChange, task, participantId, participantName, boardId, sectionId, initialStatus, embedded = false }: { open: boolean; onOpenChange: (o: boolean) => void; task?: Task | null; participantId?: string; participantName?: string; boardId?: string; sectionId?: string; initialStatus?: TaskInputStatus; embedded?: boolean }) {
  const fb = useMutationFeedback();
  const queryClient = useQueryClient();
  const { data: me } = useGetMe();
  const staff = isStaff(me);
  const isParticipant = me?.role === 'participant';
  const isDeliveredTask = !!task?.deliveryState;
  const create = useCreateTask();
  const update = useUpdateTask();
  const patchTaskCaches = useCallback((updated: Task) => {
    queryClient.setQueriesData<Task[]>({ queryKey: getListTasksQueryKey() }, (current) =>
      current?.map((item) => item.id === updated.id ? updated : item),
    );
  }, [queryClient]);
  const currentBoardId = boardId ?? task?.boardId ?? '';
  const boardMembers = useListBoardMembers(currentBoardId, { query: { enabled: open && !!currentBoardId } });
  const boardLabels = useListBoardLabels(currentBoardId, { query: { enabled: open && !!currentBoardId } });
  const [f, setF] = useState<TaskDraft>({ title: '', description: '', status: 'week', priority: 'medium', dueDate: '', dueTime: '', plannedDate: '', plannedTime: '', agendaDate: '', agendaTime: '', agendaFrequency: 'none', agendaInterval: 1, agendaUnit: 'days', agendaWeekdays: [], visibility: 'private', participantId: '', assigneeIds: [], labelIds: [] });
  const [sendToInbox, setSendToInbox] = useState(false);
  const deliveryRequestId = useRef('');
  const [assigneesChanged, setAssigneesChanged] = useState(false);
  const [saveState, setSaveState] = useState<'saved' | 'pending' | 'saving' | 'error'>('saved');
  const draftRef = useRef<TaskDraft>(f);
  const savedDraftRef = useRef<TaskDraft>(f);
  const versionRef = useRef(task?.version);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const saveDraftRef = useRef<() => Promise<boolean>>(async () => true);
  useEffect(() => {
    if (!open) return;
    setSendToInbox(false);
    deliveryRequestId.current = typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const agenda = task ? taskAgendaValue(task) : { date: '', time: '', frequency: 'none' as const, interval: 1, unit: 'days' as const, weekdays: [] };
    const initial: TaskDraft = task
      ? { title: task.title, description: task.description, status: task.status, priority: task.priority, dueDate: dOnly(task.dueDate), dueTime: task.dueTime ?? '', plannedDate: dOnly(task.plannedDate), plannedTime: task.plannedTime ?? '', agendaDate: agenda.date, agendaTime: agenda.time, agendaFrequency: agenda.frequency, agendaInterval: agenda.interval, agendaUnit: agenda.unit, agendaWeekdays: agenda.weekdays, visibility: task.visibility, participantId: task.participantId ?? '', assigneeIds: task.assigneeIds ?? [], labelIds: task.labels?.map((label) => label.id) ?? [] }
      : { title: '', description: '', status: initialStatus ?? 'week', priority: 'medium', dueDate: '', dueTime: '', plannedDate: '', plannedTime: '', agendaDate: '', agendaTime: '', agendaFrequency: 'none', agendaInterval: 1, agendaUnit: 'days', agendaWeekdays: [], visibility: 'private', participantId: participantId ?? (!staff && me?.participantId ? me.participantId : ''), assigneeIds: [], labelIds: [] };
    setAssigneesChanged(false);
    draftRef.current = initial;
    savedDraftRef.current = initial;
    versionRef.current = task?.version;
    setSaveState('saved');
    setF(initial);
  }, [open, task?.id, participantId, staff, me?.participantId, initialStatus]);
  const applyDraft = (next: TaskDraft) => {
    draftRef.current = next;
    setF(next);
    if (embedded && task) setSaveState('pending');
  };
  const set = (k: 'title' | 'description' | 'status' | 'priority' | 'dueDate' | 'dueTime' | 'plannedDate' | 'plannedTime' | 'visibility' | 'participantId') => (v: string) => applyDraft({ ...draftRef.current, [k]: v });
  const setAgenda = (agenda: TaskAgendaValue) => applyDraft({
    ...draftRef.current,
    agendaDate: agenda.date,
    agendaTime: agenda.time,
    agendaFrequency: agenda.frequency,
    agendaInterval: agenda.interval,
    agendaUnit: agenda.unit,
    agendaWeekdays: agenda.weekdays,
  });
  const canShareToBoard = staff || !!boardMembers.data?.members.some((member) => member.userId === me?.id);
  const roomMembers = boardMembers.data?.members.filter((member) =>
    boardMembers.data?.ownerOnlyAssignees ? member.isOwner : member.source === 'room' || member.isOwner,
  ) ?? [];
  const roomMemberIds = new Set(roomMembers.map((member) => member.userId));
  const previousAssigneesOutsideRoom = (task?.assignees ?? []).filter((member) =>
    f.assigneeIds.includes(member.id) && !roomMemberIds.has(member.id),
  );
  const visOptions = canShareToBoard
    ? me?.participantId ? VISIBILITY : { private: VISIBILITY.private, team: VISIBILITY.team }
    : me?.participantId ? { private: VISIBILITY.private, shared: VISIBILITY.shared } : { private: VISIBILITY.private };
  const toggleId = (key: 'assigneeIds' | 'labelIds', id: string) => {
    if (key === 'assigneeIds') setAssigneesChanged(true);
    const current = draftRef.current;
      const next = current[key].includes(id) ? current[key].filter((value) => value !== id) : [...current[key], id];
      const needsTeamVisibility = key === 'assigneeIds' && next.some((userId) => userId !== me?.id);
      applyDraft({
        ...current,
        [key]: next,
        ...(needsTeamVisibility && current.visibility !== 'team' ? { visibility: 'team' } : {}),
      });
  };
  const pending = create.isPending || update.isPending;
  const draftAgenda = (draft: TaskDraft): TaskAgendaValue => ({
    date: draft.agendaDate,
    time: draft.agendaTime,
    frequency: draft.agendaFrequency,
    interval: draft.agendaInterval,
    unit: draft.agendaUnit,
    weekdays: draft.agendaWeekdays,
  });
  const agendaValid = isTaskAgendaValid(draftAgenda(f));
  const agendaChangedFrom = (left: TaskDraft, right: TaskDraft) =>
    left.agendaDate !== right.agendaDate || left.agendaTime !== right.agendaTime ||
    left.agendaFrequency !== right.agendaFrequency || left.agendaInterval !== right.agendaInterval ||
    left.agendaUnit !== right.agendaUnit || !sameIds(left.agendaWeekdays.map(String), right.agendaWeekdays.map(String));

  const submit = () => {
    if (!f.title.trim() || !agendaValid) return;
    const close = () => onOpenChange(false);
    if (task) {
      const dashboardNeedsRefresh = f.status !== task.status || f.priority !== task.priority ||
        f.agendaDate !== taskAgendaValue(task).date;
      const agendaPatch = agendaChangedFrom(f, savedDraftRef.current) ? {
        agendaDate: f.agendaDate || null,
        agendaTime: f.agendaTime || null,
        agendaFrequency: f.agendaFrequency,
        agendaInterval: f.agendaInterval,
        agendaUnit: f.agendaUnit,
        agendaWeekdays: f.agendaWeekdays,
      } : {};
      update.mutate({ id: task.id, data: { version: task.version, title: f.title.trim(), description: f.description, ...(f.status !== task.status ? { status: f.status as TaskInputStatus } : {}), priority: f.priority as TaskInputPriority, ...(f.visibility !== task.visibility ? { visibility: f.visibility as TaskInputVisibility } : {}), ...agendaPatch, ...(!assigneesChanged ? {} : { assigneeIds: f.assigneeIds }), labelIds: f.labelIds } },
          { onSuccess: async (updated) => {
            patchTaskCaches(updated);
           await Promise.all([
             queryClient.invalidateQueries({ queryKey: getGetTaskDetailsQueryKey(task.id) }),
              ...(dashboardNeedsRefresh ? [queryClient.invalidateQueries({ queryKey: getGetDashboardQueryKey() })] : []),
              ...(updated.participantId ? [queryClient.invalidateQueries({ queryKey: getGetParticipantQueryKey(updated.participantId) })] : []),
           ]);
           fb.done('Tarefa atualizada');
           close();
         }, onError: fb.fail });
    } else {
          create.mutate({ data: { title: f.title.trim(), description: f.description, status: f.status as TaskInputStatus, priority: f.priority as TaskInputPriority, agendaDate: f.agendaDate || null, agendaTime: f.agendaTime || null, agendaFrequency: f.agendaFrequency, agendaInterval: f.agendaInterval, agendaUnit: f.agendaUnit, agendaWeekdays: f.agendaWeekdays, assigneeIds: f.assigneeIds, labelIds: f.labelIds, visibility: f.visibility as TaskInputVisibility, participantId: f.participantId || null, ...(sendToInbox ? { sendToInbox: true, deliveryRequestId: deliveryRequestId.current } : {}), ...(!sendToInbox && boardId ? { boardId } : {}), ...(!sendToInbox && sectionId ? { sectionId } : {}) } },
          { onSuccess: async () => {
           await Promise.all([
             queryClient.invalidateQueries({ queryKey: getListTasksQueryKey() }),
              queryClient.invalidateQueries({ queryKey: getGetDashboardQueryKey() }),
             ...(participantId ? [queryClient.invalidateQueries({ queryKey: getGetParticipantQueryKey(participantId) })] : []),
           ]);
           fb.done(sendToInbox ? `Tarefa enviada para a Entrada de ${participantName ?? 'quem recebe'}` : 'Tarefa criada');
           close();
         }, onError: fb.fail });
    }
  };
  const saveDraft = useCallback((): Promise<boolean> => {
    if (!embedded || !task) return Promise.resolve(true);
    const operation = saveQueueRef.current.then(async () => {
      const draft = draftRef.current;
      const saved = savedDraftRef.current;
      if (!hasTaskDraftChanges(draft, saved)) {
        setSaveState('saved');
        return true;
      }
       if (!isTaskAgendaValid(draftAgenda(draft))) {
         setSaveState('pending');
         return false;
       }
      const data = {
        version: versionRef.current ?? task.version,
        ...(draft.title.trim() && draft.title.trim() !== saved.title ? { title: draft.title.trim() } : {}),
        ...(draft.description !== saved.description ? { description: draft.description } : {}),
        ...(draft.status !== saved.status ? { status: draft.status as TaskInputStatus } : {}),
        ...(draft.priority !== saved.priority ? { priority: draft.priority as TaskInputPriority } : {}),
        ...(draft.visibility !== saved.visibility ? { visibility: draft.visibility as TaskInputVisibility } : {}),
        ...(agendaChangedFrom(draft, saved) ? {
          agendaDate: draft.agendaDate || null,
          agendaTime: draft.agendaTime || null,
          agendaFrequency: draft.agendaFrequency,
          agendaInterval: draft.agendaInterval,
          agendaUnit: draft.agendaUnit,
          agendaWeekdays: draft.agendaWeekdays,
        } : {}),
        ...(!sameIds(draft.assigneeIds, saved.assigneeIds) ? { assigneeIds: draft.assigneeIds } : {}),
        ...(!sameIds(draft.labelIds, saved.labelIds) ? { labelIds: draft.labelIds } : {}),
      };
      if (Object.keys(data).length === 1) {
        setSaveState('saved');
        return true;
      }
      setSaveState('saving');
      try {
         const updated = await update.mutateAsync({ id: task.id, data });
        versionRef.current = updated.version;
         patchTaskCaches(updated);
        const nextSaved = { ...draft, title: draft.title.trim() || saved.title };
        savedDraftRef.current = nextSaved;
       const dashboardNeedsRefresh = draft.status !== saved.status || draft.priority !== saved.priority ||
          draft.agendaDate !== saved.agendaDate;
       void Promise.all([
          queryClient.invalidateQueries({ queryKey: getGetTaskDetailsQueryKey(task.id) }),
          ...(dashboardNeedsRefresh ? [queryClient.invalidateQueries({ queryKey: getGetDashboardQueryKey() })] : []),
        ]).catch(() => undefined);
        setSaveState(hasTaskDraftChanges(draftRef.current, nextSaved) ? 'pending' : 'saved');
        return true;
      } catch {
        setSaveState('error');
        return false;
      }
    });
    saveQueueRef.current = operation.then(() => undefined, () => undefined);
    return operation;
  }, [embedded, patchTaskCaches, queryClient, task, update.mutateAsync]);
  saveDraftRef.current = saveDraft;
  useEffect(() => {
    if (!embedded || !open || !task) return;
    if (!hasTaskDraftChanges(f, savedDraftRef.current)) {
      setSaveState('saved');
      return;
    }
    const timer = setTimeout(() => { void saveDraft(); }, 600);
    return () => clearTimeout(timer);
  }, [embedded, f, open, saveDraft, task]);
  useEffect(() => {
    if (!embedded || !open || !task) return;
    return () => { void saveDraftRef.current(); };
  }, [embedded, open, task?.id]);

  const formFields = <>
      <Field label="Título"><Input data-testid="input-task-title" value={f.title} onChange={(e) => set('title')(e.target.value)} maxLength={250} placeholder="Ex.: Enviar plano de 30 dias" /></Field>
      <RichDescriptionField key={`${open}:${task?.id ?? 'new'}`} testId="input-task-description" value={f.description} onChange={set('description')} />
       <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {!(sectionId && !task) && !isParticipant && !isDeliveredTask && <Field label="Etapa"><Sel testId="select-task-status" value={f.status} onChange={set('status')} options={TASK_STATUS} /></Field>}
        <Field label="Prioridade"><Sel testId="select-task-priority" value={f.priority} onChange={set('priority')} options={PRIORITY} /></Field>
      </div>
       <TaskAgendaField value={draftAgenda(f)} onChange={setAgenda} testId="task-agenda-editor" />
      {currentBoardId && <div className="grid gap-4 md:grid-cols-2">
        <fieldset className="min-w-0 space-y-2 rounded-xl border border-border p-3">
          <legend className="px-1 text-sm font-medium">Responsáveis pela tarefa</legend>
          <p className="text-xs text-muted-foreground">{boardMembers.data?.ownerOnlyAssignees
            ? "Em uma sala pessoal, só a pessoa responsável pela sala pode ser escolhida."
            : "Só integrantes desta sala podem ser responsáveis."}</p>
          {!boardMembers.data ? <p className="text-xs text-muted-foreground">Carregando membros…</p> : boardMembers.data.members.length === 0 ? (
            <p className="text-xs text-muted-foreground">Adicione pessoas pela opção “Pessoas e etiquetas” do quadro.</p>
          ) : <div className="max-h-36 space-y-1 overflow-y-auto">
            {roomMembers.map((member) => <label key={member.userId} className="flex items-center gap-2 rounded-md px-1 py-1.5 text-sm hover:bg-secondary/60">
              <input type="checkbox" checked={f.assigneeIds.includes(member.userId)} onChange={() => toggleId('assigneeIds', member.userId)} />
              <span className="min-w-0 truncate">{member.name}{member.isOwner ? " · responsável pela sala" : ""}</span>
            </label>)}
            {previousAssigneesOutsideRoom.map((member) => <label key={member.id} className="flex items-center gap-2 rounded-md border border-amber/30 bg-amber/5 px-1 py-1.5 text-sm">
              <input type="checkbox" checked onChange={() => toggleId('assigneeIds', member.id)} />
              <span className="min-w-0 truncate">{member.nickname?.trim() || member.name} · fora da sala — desmarque para remover</span>
            </label>)}
            {roomMembers.length === 0 && <p className="px-1 py-2 text-xs text-muted-foreground">Adicione integrantes à sala para delegar esta tarefa.</p>}
          </div>}
        </fieldset>
        <fieldset className="min-w-0 space-y-2 rounded-xl border border-border p-3">
          <legend className="px-1 text-sm font-medium">Etiquetas</legend>
          <p className="text-xs text-muted-foreground">Marque todas as que ajudam a identificar a tarefa.</p>
          {!boardLabels.data ? <p className="text-xs text-muted-foreground">Carregando etiquetas…</p> : boardLabels.data.length === 0 ? (
            <p className="text-xs text-muted-foreground">Crie etiquetas em “Pessoas e etiquetas”.</p>
          ) : <div className="max-h-36 space-y-1 overflow-y-auto">
            {boardLabels.data.map((label) => <label key={label.id} className="flex items-center gap-2 rounded-md px-1 py-1.5 text-sm hover:bg-secondary/60">
              <input type="checkbox" checked={f.labelIds.includes(label.id)} onChange={() => toggleId('labelIds', label.id)} />
              <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: label.color }} />
              <span className="min-w-0 truncate">{label.name}</span>
            </label>)}
          </div>}
        </fieldset>
      </div>}
      {!task && staff && participantId && participantName && (
        <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[hsl(var(--amber)/.3)] bg-[hsl(var(--amber)/.05)] p-3">
          <input
            type="checkbox"
            data-testid="checkbox-send-task-to-inbox"
            checked={sendToInbox}
            onChange={(event) => setSendToInbox(event.target.checked)}
            className="mt-1 h-4 w-4 accent-[hsl(var(--amber))]"
          />
          <span className="min-w-0">
            <span className="block text-sm font-medium">Enviar para a Entrada de {participantName}</span>
            <span className="mt-0.5 block text-xs text-muted-foreground">O mesmo card ficará na Entrada e no acompanhamento desta ficha.</span>
          </span>
        </label>
      )}
      {!task && (
        <div className="grid grid-cols-1 gap-3">
          {sendToInbox
            ? <p className="rounded-lg border border-border bg-background/50 px-3 py-2 text-xs text-muted-foreground">Apenas o destinatário e mentores autorizados acompanham esta tarefa.</p>
            : <Field label="Visibilidade" hint={staff ? undefined : 'Tarefas pessoais começam privadas.'}><Sel testId="select-task-visibility" value={f.visibility} onChange={set('visibility')} options={visOptions} /></Field>}
        </div>
      )}
    </>;
  const footer = <><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancelar</Button><Button data-testid="button-save-task" disabled={pending || !f.title.trim() || !agendaValid} onClick={submit}>{pending ? 'Salvando…' : 'Salvar tarefa'}</Button></>;

  if (embedded) {
    if (!open) return null;
    const statusText = !agendaValid
      ? 'Escolha a data inicial e complete a frequência da Agenda.'
      : !f.title.trim() && savedDraftRef.current.title
      ? 'O título não pode ficar vazio; o anterior será mantido.'
      : {
      saved: 'Todas as alterações estão salvas',
      pending: 'Salvando automaticamente…',
      saving: 'Salvando…',
      error: 'Não foi possível salvar. Tente novamente.',
      }[saveState];
    return (
      <div
        className="space-y-4"
        data-testid="task-editor-inline"
        onBlurCapture={(event) => {
          const nextFocus = event.relatedTarget;
          if (!(nextFocus instanceof Node) || !event.currentTarget.contains(nextFocus)) void saveDraft();
        }}
      >
        {formFields}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
          <span role="status" aria-live="polite" data-testid="task-autosave-status" className={`text-xs ${saveState === 'error' ? 'text-destructive' : 'text-muted-foreground'}`}>{statusText}</span>
          <Button variant="ghost" onClick={() => { void saveDraft().then((saved) => { if (saved) onOpenChange(false); }); }}>Voltar ao cartão</Button>
        </div>
      </div>
    );
  }

  return (
    <Shell open={open} onOpenChange={onOpenChange} title={task ? 'Editar tarefa' : 'Nova tarefa'} desc="A Agenda reúne a data e a frequência deste cartão." footer={footer}>
      {formFields}
    </Shell>
  );
}

/* ---------------- Meeting create ---------------- */
export function MeetingDialog({ open, onOpenChange, participantId }: { open: boolean; onOpenChange: (o: boolean) => void; participantId?: string }) {
  const fb = useMutationFeedback();
  const create = useCreateMeeting();
  const [requestId, setRequestId] = useState('');
  const [f, setF] = useState({ title: '', participantId: participantId ?? '', enrollmentId: '', type: participantId ? 'individual' : 'group', startsAt: '', duration: '60', mentor: '' });
  useEffect(() => { if (open) { setRequestId(uuid()); setF({ title: '', participantId: participantId ?? '', enrollmentId: '', type: participantId ? 'individual' : 'group', startsAt: '', duration: '60', mentor: '' }); } }, [open, participantId]);
  const { data: people } = useListParticipants(undefined, { query: { enabled: open && !participantId, queryKey: getListParticipantsQueryKey() } });
  const pid = f.participantId;
  const { data: detail } = useGetParticipant(pid, { query: { enabled: open && !!pid, queryKey: getGetParticipantQueryKey(pid) } });
  const enrollments = detail?.enrollments ?? [];
  const needsEnroll = f.type === 'individual' || f.type === 'onboarding' || f.type === 'welcome_individual';
  const eligibleEnrollments = f.type === 'individual'
    ? enrollments.filter((e) => e.sessionsTotal > 0 && (e.productId === 'circulo' || e.productId === 'black'))
    : f.type === 'onboarding' ? enrollments.filter((e) => e.extraOnboarding)
      : f.type === 'welcome_individual' ? enrollments.filter((e) => e.id === detail?.participant.welcomeMeetingEnrollmentId)
        : enrollments;
  const typeOptions = Object.fromEntries(Object.entries(MEETING_TYPE).filter(([type]) => {
    if (type === 'individual') return enrollments.some((e) => e.sessionsTotal > 0 && (e.productId === 'circulo' || e.productId === 'black'));
    if (type === 'onboarding') return enrollments.some((e) => e.extraOnboarding);
    if (type === 'black_group') return enrollments.some((e) => e.productId === 'black');
    if (type === 'welcome_individual') return detail?.participant.welcomeMeetingStatus === 'available';
    return true;
  }));
  const set = (k: keyof typeof f) => (v: string) => setF((s) => ({ ...s, [k]: v }));
  const setType = (type: string) => setF((s) => ({ ...s, type, enrollmentId: '' }));
  useEffect(() => {
    if (!open || !pid || !detail || f.type !== 'individual') return;
    if (!enrollments.some((e) => e.sessionsTotal > 0 && (e.productId === 'circulo' || e.productId === 'black'))) {
      setF((state) => ({ ...state, type: detail.participant.welcomeMeetingStatus === 'available' ? 'welcome_individual' : 'group', enrollmentId: '' }));
    }
  }, [open, pid, detail, enrollments, f.type]);
  const dur = Number(f.duration);
  const valid = f.title.trim() && pid && f.startsAt && dur >= 10 && dur <= 480 && (!needsEnroll || f.enrollmentId);

  const submit = () => {
    if (!valid) return;
    create.mutate({ data: { title: f.title.trim(), participantId: pid, enrollmentId: f.enrollmentId || null, type: f.type as MeetingInputType, startsAt: new Date(f.startsAt).toISOString(), duration: dur, mentor: f.mentor || undefined, requestId } },
      { onSuccess: () => { fb.done('Encontro agendado'); onOpenChange(false); }, onError: fb.fail });
  };

  return (
    <Shell open={open} onOpenChange={onOpenChange} title="Novo encontro" desc="Sessões regulares exigem matrícula Círculo ou Black. Boas-vindas é um benefício único da Jornada; onboarding extra é separado."
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancelar</Button><Button data-testid="button-save-meeting" disabled={!valid || create.isPending} onClick={submit}>{create.isPending ? 'Agendando…' : 'Agendar'}</Button></>}>
      <Field label="Título"><Input data-testid="input-meeting-title" value={f.title} onChange={(e) => set('title')(e.target.value)} maxLength={250} placeholder="Ex.: Sessão 4 — Ponto B" /></Field>
      {!participantId && (
        <Field label="Iluminado"><Sel testId="select-meeting-participant" value={f.participantId} onChange={(v) => setF((s) => ({ ...s, participantId: v, enrollmentId: '', type: 'group' }))} placeholder="Escolha" options={Object.fromEntries((people ?? []).map((p) => [p.id, p.name]))} /></Field>
      )}
      <div className="grid grid-cols-2 gap-3">
        <Field label="Tipo"><Sel testId="select-meeting-type" value={f.type} onChange={setType} options={typeOptions} /></Field>
        <Field label="Duração (min)"><Input type="number" min={10} max={480} data-testid="input-meeting-duration" value={f.duration} onChange={(e) => set('duration')(e.target.value)} /></Field>
        <Field label="Início"><Input type="datetime-local" data-testid="input-meeting-start" value={f.startsAt} onChange={(e) => set('startsAt')(e.target.value)} /></Field>
        <Field label="Mentor"><Input data-testid="input-meeting-mentor" value={f.mentor} onChange={(e) => set('mentor')(e.target.value)} maxLength={120} /></Field>
      </div>
      {needsEnroll && pid && (
        <Field label="Matrícula" hint={eligibleEnrollments.length ? undefined : f.type === 'welcome_individual' ? 'O benefício de boas-vindas não está disponível nesta matrícula.' : 'Não há matrícula elegível para este tipo de encontro.'}>
          <Sel testId="select-meeting-enrollment" value={f.enrollmentId} onChange={set('enrollmentId')} placeholder="Escolha a matrícula"
            options={Object.fromEntries(eligibleEnrollments.map((e) => [e.id, `${e.productName} v${e.productVersion} · ${fDate(e.ecosystemStart, 'MM/yyyy')}–${fDate(e.ecosystemEnd, 'MM/yyyy')}${f.type === 'welcome_individual' ? ' · boas-vindas disponível' : f.type === 'individual' ? ` · ${e.sessionsDone}/${e.sessionsTotal}` : ' · onboarding extra'}`]))} />
        </Field>
      )}
    </Shell>
  );
}

/* ---------------- Meeting update (reschedule / summary / complete) ---------------- */
export type MeetingUpdateKind = 'reschedule' | 'summary' | 'complete';
export function MeetingUpdateDialog({ meeting, kind, onClose }: { meeting: Meeting | null; kind: MeetingUpdateKind | null; onClose: () => void }) {
  const fb = useMutationFeedback();
  const update = useUpdateMeeting();
  const [f, setF] = useState({ title: '', duration: '60', date: '', time: '', summary: '', comment: '' });
  const [channel, setChannel] = useState<Channel | ''>('');
  const [lastId, setLastId] = useState<string | null>(null);
  useEffect(() => {
    if (!meeting || meeting.id === lastId) return;
    const d = new Date(meeting.startsAt);
    setLastId(meeting.id); setChannel('');
    setF({ title: meeting.title, duration: String(meeting.duration), date: format(d, 'yyyy-MM-dd'), time: format(d, 'HH:mm'), summary: meeting.summary ?? '', comment: '' });
  }, [meeting, lastId]);
  const set = (k: keyof typeof f) => (v: string) => setF((s) => ({ ...s, [k]: v }));
  const open = !!meeting && !!kind;
  const welcome = meeting?.type === 'welcome_individual';
  const dur = Number(f.duration);
  const valid = kind === 'reschedule' ? !!(f.title.trim() && f.date && f.time && dur >= 10 && dur <= 480)
    : kind === 'complete' ? !!(f.comment.trim() && channel) : true;
  const close = () => { setLastId(null); onClose(); };
  const submit = () => {
    if (!meeting || !valid) return;
    const data = kind === 'reschedule'
      ? { version: meeting.version, ...(meeting.status !== 'completed' ? { status: 'rescheduled' as MeetingUpdateStatus } : {}), title: f.title.trim(), duration: dur, startsAt: new Date(`${f.date}T${f.time}`).toISOString() }
      : kind === 'complete'
        ? { version: meeting.version, status: 'completed' as MeetingUpdateStatus, comment: f.comment.trim(), commentChannel: channel as Channel, ...(f.summary !== meeting.summary ? { summary: f.summary } : {}) }
        : { version: meeting.version, summary: f.summary };
    update.mutate({ id: meeting.id, data }, { onSuccess: () => { fb.done(kind === 'reschedule' ? 'Encontro remarcado' : kind === 'complete' ? welcome ? 'Encontro de boas-vindas realizado' : 'Sessão marcada como realizada' : 'Resumo salvo'); close(); }, onError: fb.fail });
  };
  const title = kind === 'reschedule' ? 'Remarcar encontro' : kind === 'complete' ? welcome ? 'Concluir encontro de boas-vindas' : 'Concluir sessão individual' : 'Resumo do encontro';
  return (
    <Shell wide={kind === 'complete'} open={open} onOpenChange={(o) => !o && close()} title={title} desc={meeting ? `${meeting.title} · ${meeting.participantName}` : undefined}
      footer={<><Button variant="ghost" onClick={onClose}>Cancelar</Button><Button data-testid="button-save-meeting-update" disabled={update.isPending || !valid} onClick={submit}>{update.isPending ? 'Salvando…' : kind === 'complete' ? 'Marcar realizada' : 'Salvar'}</Button></>}>
      {kind === 'reschedule' ? (
        <>
          <Field label="Título"><Input data-testid="input-reschedule-title" value={f.title} maxLength={250} onChange={(e) => set('title')(e.target.value)} /></Field>
          <div className="grid grid-cols-3 gap-3">
            <Field label="Data"><Input type="date" data-testid="input-reschedule-date" value={f.date} onChange={(e) => set('date')(e.target.value)} /></Field>
            <Field label="Hora"><Input type="time" data-testid="input-reschedule-time" value={f.time} onChange={(e) => set('time')(e.target.value)} /></Field>
            <Field label="Duração (min)"><Input type="number" min={10} max={480} data-testid="input-reschedule-duration" value={f.duration} onChange={(e) => set('duration')(e.target.value)} /></Field>
          </div>
        </>
      ) : kind === 'complete' ? (
        <>
          <Field label={welcome ? 'Comentário do encontro (obrigatório)' : 'Comentário da sessão (obrigatório)'}><Textarea data-testid="input-complete-comment" rows={4} maxLength={10000} value={f.comment} onChange={(e) => set('comment')(e.target.value)} /></Field>
          <div><div className="eyebrow mb-2">Quem vê este comentário</div><ChannelPicker value={channel} onChange={setChannel} idPrefix="complete" /></div>
          <Field label="Resumo operacional (opcional)"><Textarea data-testid="input-complete-summary" rows={3} maxLength={5000} value={f.summary} onChange={(e) => set('summary')(e.target.value)} /></Field>
        </>
      ) : <Field label="Resumo operacional" hint="Registre combinados e próximos passos. Não registre notas clínicas aqui."><Textarea data-testid="input-meeting-summary" rows={6} maxLength={5000} value={f.summary} onChange={(e) => set('summary')(e.target.value)} /></Field>}
    </Shell>
  );
}

/** Non-completion status changes. Individual completion must go through MeetingUpdateDialog kind="complete". */
export function useMeetingStatus() {
  const fb = useMutationFeedback();
  const update = useUpdateMeeting();
  return (m: Meeting, status: MeetingUpdateStatus) =>
    update.mutate({ id: m.id, data: { version: m.version, status } }, { onSuccess: () => fb.done(`Encontro marcado como ${MEETING_STATUS[status].toLowerCase()}`), onError: fb.fail });
}

/* ---------------- Participant create ---------------- */
export function ParticipantCreateDialog({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; onCreated?: (p: Participant) => void }) {
  const fb = useMutationFeedback();
  const create = useCreateParticipant();
  const [f, setF] = useState({ name: '', email: '', productId: 'circulo', goal: '', mentor: '' });
  useEffect(() => { if (open) setF({ name: '', email: '', productId: 'circulo', goal: '', mentor: '' }); }, [open]);
  const set = (k: keyof typeof f) => (v: string) => setF((s) => ({ ...s, [k]: v }));
  const valid = f.name.trim().length >= 2 && /.+@.+\..+/.test(f.email);
  const submit = () => create.mutate({ data: { name: f.name.trim(), email: f.email.trim(), productId: f.productId as ParticipantInputProductId, goal: f.goal || undefined, mentor: f.mentor || undefined } },
    { onSuccess: (p) => { fb.done('Iluminado registrado como pendente', 'Nenhuma aprovação ou pacote foi concedido automaticamente.'); onOpenChange(false); onCreated?.(p); }, onError: fb.fail });
  return (
    <Shell open={open} onOpenChange={onOpenChange} title="Novo iluminado" desc="O registro nasce pendente. Produto aqui é o produto informado; a matrícula é um passo separado, feito pela administração."
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancelar</Button><Button data-testid="button-save-participant" disabled={!valid || create.isPending} onClick={submit}>{create.isPending ? 'Registrando…' : 'Registrar'}</Button></>}>
      <Field label="Nome"><Input data-testid="input-participant-name" value={f.name} onChange={(e) => set('name')(e.target.value)} maxLength={120} /></Field>
      <Field label="E-mail"><Input type="email" data-testid="input-participant-email" value={f.email} onChange={(e) => set('email')(e.target.value)} maxLength={200} /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Produto informado"><Sel testId="select-participant-product" value={f.productId} onChange={set('productId')} options={PRODUCT_LABEL} /></Field>
        <Field label="Mentor"><Input data-testid="input-participant-mentor" value={f.mentor} onChange={(e) => set('mentor')(e.target.value)} maxLength={120} /></Field>
      </div>
      <Field label="Intenção inicial"><Textarea data-testid="input-participant-goal" rows={3} value={f.goal} onChange={(e) => set('goal')(e.target.value)} maxLength={2000} /></Field>
    </Shell>
  );
}

/* ---------------- Participant edit ---------------- */
export function ParticipantEditDialog({ open, onOpenChange, participant, staff }: { open: boolean; onOpenChange: (o: boolean) => void; participant: Participant; staff: boolean }) {
  const fb = useMutationFeedback();
  const update = useUpdateParticipant();
  const [f, setF] = useState({ name: '', goal: '', pointA: '', pointB: '', mentor: '', productId: '' });
  useEffect(() => { if (open) setF({ name: participant.name, goal: participant.goal, pointA: participant.pointA, pointB: participant.pointB, mentor: participant.mentor, productId: participant.productId }); }, [open, participant]);
  const set = (k: keyof typeof f) => (v: string) => setF((s) => ({ ...s, [k]: v }));
  const submit = () => update.mutate({ id: participant.id, data: { version: participant.version, name: f.name.trim(), goal: f.goal, pointA: f.pointA, pointB: f.pointB, ...(staff ? { mentor: f.mentor } : {}), productId: f.productId as ParticipantInputProductId } },
    { onSuccess: () => { fb.done('Registro atualizado'); onOpenChange(false); }, onError: fb.fail });
  return (
    <Shell wide open={open} onOpenChange={onOpenChange} title="Editar registro" desc="Mudar o produto informado não concede pacote nem matrícula."
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancelar</Button><Button data-testid="button-save-edit" disabled={update.isPending || f.name.trim().length < 2} onClick={submit}>{update.isPending ? 'Salvando…' : 'Salvar'}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Nome"><Input data-testid="input-edit-name" value={f.name} onChange={(e) => set('name')(e.target.value)} maxLength={120} /></Field>
        <Field label="Produto informado"><Sel testId="select-edit-product" value={f.productId} onChange={set('productId')} options={PRODUCT_LABEL} /></Field>
      </div>
      {staff && <Field label="Mentor"><Input data-testid="input-edit-mentor" value={f.mentor} onChange={(e) => set('mentor')(e.target.value)} maxLength={120} /></Field>}
      <Field label="Objetivo"><Textarea data-testid="input-edit-goal" rows={2} value={f.goal} onChange={(e) => set('goal')(e.target.value)} maxLength={2000} /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Ponto A — onde está hoje"><Textarea data-testid="input-edit-pointa" rows={3} value={f.pointA} onChange={(e) => set('pointA')(e.target.value)} maxLength={2000} /></Field>
        <Field label="Ponto B — onde quer chegar"><Textarea data-testid="input-edit-pointb" rows={3} value={f.pointB} onChange={(e) => set('pointB')(e.target.value)} maxLength={2000} /></Field>
      </div>
    </Shell>
  );
}

/* ---------------- Enrollment ---------------- */
export function EnrollmentDialog({ open, onOpenChange, participant }: { open: boolean; onOpenChange: (o: boolean) => void; participant: Participant }) {
  const fb = useMutationFeedback();
  const create = useCreateEnrollment();
  const { data: products } = useListProducts();
  const nextMonth = format(startOfMonth(addMonths(new Date(), 1)), 'yyyy-MM-dd');
  const [step, setStep] = useState<'form' | 'preview'>('form');
  const [requestId, setRequestId] = useState('');
  const [f, setF] = useState({ productId: participant.productId, mode: 'initial', start: nextMonth, programStart: '', programEnd: '', contractReference: '', reason: '' });
  const [customEnd, setCustomEnd] = useState('');
  useEffect(() => { if (open) { setStep('form'); setCustomEnd(''); setRequestId(uuid()); setF({ productId: participant.productId, mode: 'initial', start: nextMonth, programStart: '', programEnd: '', contractReference: '', reason: '' }); } }, [open, participant.productId, nextMonth]);
  const set = (k: keyof typeof f) => (v: string) => setF((s) => ({ ...s, [k]: v }));
  const product = products?.find((p) => p.id === f.productId);
  const months = product ? (f.mode === 'upgrade' ? product.upgradeMonths : product.ecosystemMonths) : f.mode === 'upgrade' ? 12 : 15;
  const proposedEnd = useMemo(() => {
    if (!f.start) return '';
    const s = new Date(`${f.start}T12:00:00`);
    return format(addDays(addMonths(s, months), -1), 'yyyy-MM-dd');
  }, [f.start, months]);
  const end = customEnd || proposedEnd;
  const startNorm = f.start;
  const valid = startNorm && end && f.contractReference.trim() && f.reason.trim();
  const submit = () => create.mutate({ id: participant.id, data: { productId: f.productId as ParticipantInputProductId, mode: f.mode as EnrollmentInputMode, ecosystemStart: startNorm, ecosystemEnd: end, programStart: f.programStart || null, programEnd: f.programEnd || null, contractReference: f.contractReference.trim(), reason: f.reason.trim(), requestId } },
    { onSuccess: () => { fb.done('Matrícula registrada', 'Contratos anteriores foram preservados.'); onOpenChange(false); }, onError: fb.fail });

  return (
    <Shell wide open={open} onOpenChange={onOpenChange} title={step === 'form' ? 'Nova matrícula' : 'Confirme a proposta'}
      desc={step === 'form' ? `Para ${participant.name}. Proposta por mês calendário: inicial ${product?.ecosystemMonths ?? 15} meses, upgrade ${product?.upgradeMonths ?? 12} meses.` : 'Nada é gravado até você confirmar. Revise datas, contrato e motivo.'}
      footer={step === 'form'
        ? <><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancelar</Button><Button data-testid="button-preview-enrollment" disabled={!valid} onClick={() => setStep('preview')}>Ver proposta</Button></>
        : <><Button variant="ghost" onClick={() => setStep('form')}>Voltar e ajustar</Button><Button data-testid="button-confirm-enrollment" disabled={create.isPending} onClick={submit}>{create.isPending ? 'Registrando…' : 'Confirmar matrícula'}</Button></>}>
      {step === 'form' ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Produto"><Sel testId="select-enroll-product" value={f.productId} onChange={set('productId')} options={PRODUCT_LABEL} /></Field>
            <Field label="Modalidade"><Sel testId="select-enroll-mode" value={f.mode} onChange={set('mode')} options={ENROLL_MODE} /></Field>
            <Field label="Início do ecossistema" hint="Sugestão: primeiro dia do próximo mês. Gean pode ajustar antes de confirmar."><Input type="date" data-testid="input-enroll-start" value={f.start} onChange={(e) => set('start')(e.target.value)} /></Field>
            <Field label="Fim do ecossistema" hint="Proposta por meses calendário; ajustes ficam associados ao motivo."><Input type="date" data-testid="input-enroll-end" value={end} onChange={(e) => setCustomEnd(e.target.value)} /></Field>
            <Field label="Início do programa (opcional)"><Input type="date" data-testid="input-enroll-program-start" value={f.programStart} onChange={(e) => set('programStart')(e.target.value)} /></Field>
            <Field label="Fim do programa (opcional)"><Input type="date" data-testid="input-enroll-program-end" value={f.programEnd} onChange={(e) => set('programEnd')(e.target.value)} /></Field>
          </div>
          <Field label="Referência do contrato"><Input data-testid="input-enroll-contract" value={f.contractReference} onChange={(e) => set('contractReference')(e.target.value)} maxLength={500} placeholder="Ex.: Contrato 2025-118 assinado em 12/03" /></Field>
          <Field label="Motivo"><Textarea data-testid="input-enroll-reason" rows={2} value={f.reason} onChange={(e) => set('reason')(e.target.value)} maxLength={1000} /></Field>
        </>
      ) : (
        <div className="space-y-3 text-sm">
          <div className="rounded-xl border border-[hsl(var(--amber)/.3)] bg-[hsl(var(--amber)/.05)] p-4">
            <div className="eyebrow">Ecossistema</div>
            <div className="font-display mt-1 text-2xl">{fDate(startNorm)} → {fDate(end)}</div>
            <div className="mt-1 text-muted-foreground">{months} meses · {PRODUCT_LABEL[f.productId]} · {ENROLL_MODE[f.mode]}</div>
          </div>
          <dl className={`grid gap-3 ${(f.productId === 'circulo' || f.productId === 'black') && product?.individualSessions ? 'grid-cols-2' : 'grid-cols-1 sm:grid-cols-2'}`}>
            <div><dt className="eyebrow">Programa</dt><dd>{f.programStart ? `${fDate(f.programStart)} → ${fDate(f.programEnd)}` : 'Não informado'}</dd></div>
            {(f.productId === 'circulo' || f.productId === 'black') && !!product?.individualSessions && <div><dt className="eyebrow">Sessões individuais</dt><dd>{`${product.individualSessions}${product.extraOnboarding ? ' + 1 onboarding extra' : ''}`}</dd></div>}
            <div><dt className="eyebrow">Contrato</dt><dd className="break-words">{f.contractReference}</dd></div>
            <div><dt className="eyebrow">Motivo</dt><dd className="break-words">{f.reason}</dd></div>
          </dl>
          <p className="font-mono text-[11px] text-muted-foreground">requestId {requestId}</p>
        </div>
      )}
    </Shell>
  );
}

/* ---------------- Contact ---------------- */
export function ContactDialog({ open, onOpenChange, participantId }: { open: boolean; onOpenChange: (o: boolean) => void; participantId: string }) {
  const fb = useMutationFeedback();
  const create = useCreateContact();
  const [type, setType] = useState('attempted_call');
  const [summary, setSummary] = useState('');
  useEffect(() => { if (open) { setType('attempted_call'); setSummary(''); } }, [open]);
  return (
    <Shell open={open} onOpenChange={onOpenChange} title="Registrar contato" desc="Tentativa não é ligação realizada. Mantenha a distinção."
      footer={<><Button variant="ghost" onClick={() => onOpenChange(false)}>Cancelar</Button><Button data-testid="button-save-contact" disabled={!summary.trim() || create.isPending}
        onClick={() => create.mutate({ data: { participantId, type: type as ContactInputType, summary: summary.trim() } }, { onSuccess: () => { fb.done('Contato registrado'); onOpenChange(false); }, onError: fb.fail })}>
        {create.isPending ? 'Salvando…' : 'Registrar'}</Button></>}>
      <Field label="Tipo"><Sel testId="select-contact-type" value={type} onChange={setType} options={CONTACT_TYPE} /></Field>
      <Field label="Resumo"><Textarea data-testid="input-contact-summary" rows={4} maxLength={3000} value={summary} onChange={(e) => setSummary(e.target.value)} /></Field>
    </Shell>
  );
}
