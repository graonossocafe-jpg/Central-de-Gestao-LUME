import { useEffect, useRef, useState } from "react";
import type { Board, Task, TaskUpdatePriority, TaskUpdateStatus } from "@workspace/api-client-react";
import { getGetTaskDetailsQueryKey, getListTasksQueryKey, useUpdateTask } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import {
  CalendarDays, CheckSquare2, MessageSquare, Paperclip, Pencil, Plus,
  SlidersHorizontal, Tag, Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { TaskDetailsPanel } from "@/components/task-details/details-panel";
import { TaskChecklists } from "@/components/task-details/checklist";
import { TaskComments } from "@/components/task-details/comments";
import { TaskAttachments } from "@/components/task-details/attachments";
import { TaskCustomFields } from "@/components/task-details/custom-fields";
import { TaskQuickActions, type TaskQuickAction } from "@/components/task-details/quick-actions";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { PRIORITY, TASK_STATUS, VISIBILITY, fDate, useMutationFeedback } from "@/lib/lume";

type AddAction = TaskQuickAction | "checklist" | "attachment" | "custom-fields";

function TaskDescriptionEditor({ task }: { task: Task }) {
  const [editing, setEditing] = useState(false);
  const [description, setDescription] = useState(task.description ?? "");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const versionRef = useRef(task.version);
  const savedDescriptionRef = useRef(task.description ?? "");
  const savingRef = useRef(false);
  const updateTask = useUpdateTask();
  const queryClient = useQueryClient();
  const feedback = useMutationFeedback();

  useEffect(() => {
    if (task.version !== versionRef.current) {
      versionRef.current = task.version;
      if (!editing && !savingRef.current) {
        savedDescriptionRef.current = task.description ?? "";
        setDescription(task.description ?? "");
      }
    }
  }, [editing, task.description, task.version]);

  useEffect(() => {
    if (editing) textareaRef.current?.focus();
  }, [editing]);

  const save = async (nextDescription = description) => {
    if (savingRef.current) return;
    if (nextDescription === savedDescriptionRef.current) {
      setEditing(false);
      setSaveError(false);
      return;
    }

    savingRef.current = true;
    setSaving(true);
    setSaveError(false);
    try {
      const updated = await updateTask.mutateAsync({
        id: task.id,
        data: { version: versionRef.current, description: nextDescription },
      });
      versionRef.current = updated.version;
      savedDescriptionRef.current = nextDescription;
      setDescription(nextDescription);
      setEditing(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: getListTasksQueryKey() }),
        queryClient.invalidateQueries({ queryKey: getGetTaskDetailsQueryKey(task.id) }),
      ]);
    } catch (error) {
      setSaveError(true);
      feedback.fail(error);
      void queryClient.invalidateQueries({ queryKey: getListTasksQueryKey() });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <section className="space-y-2">
      <h2 className="eyebrow">Descrição</h2>
      {editing ? (
        <div className="space-y-1.5">
          <Textarea
            ref={textareaRef}
            data-testid="input-task-inline-description"
            aria-label="Descrição do cartão"
            value={description}
            onChange={(event) => { setDescription(event.target.value); setSaveError(false); }}
            onBlur={() => { void save(description); }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void save(description);
              }
            }}
            rows={3}
            maxLength={5000}
            className="min-h-24 resize-y bg-background/30 text-sm leading-relaxed"
            placeholder="Escreva os detalhes do cartão…"
          />
          <p role="status" aria-live="polite" className="text-[11px] text-muted-foreground">
            {saving ? "Salvando…" : saveError ? "Não foi possível salvar. Suas anotações continuam aqui; edite e tente novamente." : "Enter salva · Shift+Enter cria uma nova linha"}
          </p>
        </div>
      ) : (
        <button
          type="button"
          data-testid="text-task-detail-description"
          aria-label={description ? "Editar descrição" : "Adicionar descrição"}
          title="Clique para escrever ou editar"
          onClick={() => setEditing(true)}
          className="block min-h-16 w-full rounded-md border border-border bg-background/30 p-3 text-left text-sm leading-relaxed whitespace-pre-wrap break-words transition-colors hover:border-[hsl(var(--amber)/.45)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {description || <span className="text-muted-foreground">Clique aqui para adicionar uma descrição…</span>}
        </button>
      )}
    </section>
  );
}

function TaskTitleEditor({ task }: { task: Task }) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(task.title);
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const versionRef = useRef(task.version);
  const savedTitleRef = useRef(task.title);
  const savingRef = useRef(false);
  const updateTask = useUpdateTask();
  const queryClient = useQueryClient();
  const feedback = useMutationFeedback();

  useEffect(() => {
    if (task.version !== versionRef.current) {
      if (task.title !== savedTitleRef.current && editing) return;
      versionRef.current = task.version;
      if (!editing && !savingRef.current) {
        savedTitleRef.current = task.title;
        setTitle(task.title);
      }
    }
  }, [editing, task.title, task.version]);

  useEffect(() => {
    if (editing) inputRef.current?.focus();
  }, [editing]);

  const save = async (nextTitle = title) => {
    if (savingRef.current) return;
    const cleanTitle = nextTitle.trim();
    if (!cleanTitle) {
      setTitle(savedTitleRef.current);
      setEditing(false);
      return;
    }
    if (cleanTitle === savedTitleRef.current) {
      setEditing(false);
      return;
    }

    savingRef.current = true;
    setSaving(true);
    try {
      const updated = await updateTask.mutateAsync({
        id: task.id,
        data: { version: versionRef.current, title: cleanTitle },
      });
      versionRef.current = updated.version;
      savedTitleRef.current = cleanTitle;
      setTitle(cleanTitle);
      setEditing(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: getListTasksQueryKey() }),
        queryClient.invalidateQueries({ queryKey: getGetTaskDetailsQueryKey(task.id) }),
      ]);
    } catch (error) {
      feedback.fail(error);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <div className="min-w-0 flex-1">
      {editing ? (
        <div className="space-y-1">
          <Input
            ref={inputRef}
            data-testid="input-task-inline-title"
            aria-label="Título do cartão"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            onBlur={() => { void save(title); }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void save(title);
              }
            }}
            maxLength={250}
            className="h-auto min-h-10 border-transparent bg-transparent px-1 py-1 font-display text-2xl font-normal shadow-none focus-visible:border-border focus-visible:bg-background/40"
          />
          <p role="status" aria-live="polite" className="px-1 text-[11px] text-muted-foreground">{saving ? "Salvando…" : "Enter salva · clique fora também salva"}</p>
        </div>
      ) : (
        <button
          type="button"
          data-testid="button-edit-task-title"
          aria-label="Editar título do cartão"
          title="Clique para editar o título"
          onClick={() => setEditing(true)}
          className="block max-w-full rounded-sm text-left font-display text-2xl font-normal transition-colors hover:text-amber focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {title}
        </button>
      )}
    </div>
  );
}

function TaskInlineSelect({ task, field, label, options }: {
  task: Task;
  field: "status" | "priority";
  label: string;
  options: Record<string, string>;
}) {
  const [value, setValue] = useState<string>(task[field]);
  const [saving, setSaving] = useState(false);
  const versionRef = useRef(task.version);
  const savedValueRef = useRef<string>(task[field]);
  const updateTask = useUpdateTask();
  const queryClient = useQueryClient();
  const feedback = useMutationFeedback();

  useEffect(() => {
    if (task.version === versionRef.current) return;
    versionRef.current = task.version;
    savedValueRef.current = task[field];
    setValue(task[field]);
  }, [field, task]);

  const change = async (nextValue: string) => {
    if (saving) return;
    setValue(nextValue);
    setSaving(true);
    try {
      const patch = field === "status"
        ? { status: nextValue as TaskUpdateStatus }
        : { priority: nextValue as TaskUpdatePriority };
      const updated = await updateTask.mutateAsync({
        id: task.id,
        data: { version: versionRef.current, ...patch },
      });
      versionRef.current = updated.version;
      savedValueRef.current = nextValue as Task["status"] | Task["priority"];
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: getListTasksQueryKey() }),
        queryClient.invalidateQueries({ queryKey: getGetTaskDetailsQueryKey(task.id) }),
      ]);
    } catch (error) {
      setValue(savedValueRef.current);
      feedback.fail(error);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-w-0">
      <select
        aria-label={label}
        data-testid={`select-task-inline-${field}`}
        value={value}
        onChange={(event) => { void change(event.target.value); }}
        disabled={saving}
        className="block min-h-8 w-full rounded-md border border-border bg-background/50 px-2 py-1 text-sm text-foreground transition-colors hover:border-[hsl(var(--amber)/.45)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-70"
      >
        {Object.entries(options).map(([optionValue, optionLabel]) => <option key={optionValue} value={optionValue}>{optionLabel}</option>)}
      </select>
      {saving && <span role="status" aria-live="polite" className="mt-1 block text-[10px] text-muted-foreground">Salvando…</span>}
    </div>
  );
}

export function TaskDetailsDialog({ task, board, boardName, sectionName, initialAction = null, onClose }: {
  task: Task | null;
  board?: Board | null;
  boardName?: string;
  sectionName?: string;
  initialAction?: TaskQuickAction | "checklist" | null;
  onClose: () => void;
}) {
  const [checklistToken, setChecklistToken] = useState(0);
  const [quickAction, setQuickAction] = useState<TaskQuickAction | null>(null);
  const isInboxDelivery = task?.deliveryState === "inbox" && !task.boardId;
  useEffect(() => {
    if (initialAction === "checklist") {
      setQuickAction(null);
      setChecklistToken((token) => token + 1);
    } else {
      setQuickAction(initialAction);
    }
  }, [task?.id, initialAction]);
  const goTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "center" });
  const add = (action: AddAction) => {
    if (!task) return;
    if (action === "labels" || action === "dates" || action === "members") {
      setQuickAction(action);
    } else if (action === "checklist") {
      setQuickAction(null);
      setChecklistToken((token) => token + 1);
    } else if (action === "attachment") {
      setQuickAction(null);
      document.getElementById(`task-attachment-input-${task.id}`)?.click();
    } else {
      setQuickAction(null);
      goTo("task-custom-fields");
    }
  };
  const toggleQuickAction = (action: TaskQuickAction) => {
    setQuickAction((current) => current === action ? null : action);
  };

  return (
    <Dialog open={!!task} onOpenChange={(open) => !open && onClose()}>
      <DialogContent data-testid="dialog-task-details" className="flex max-h-[92dvh] w-[calc(100vw-2rem)] max-w-5xl flex-col overflow-hidden border-border bg-popover p-0 sm:max-w-5xl">
        {task && <>
          <div className="shrink-0 border-b border-border px-5 py-4">
            <DialogHeader>
              <div className="flex items-start gap-3">
                <span className={`mt-2 h-3 w-3 shrink-0 rounded-full border-2 ${task.completed ? "border-emerald-400 bg-emerald-400" : "border-muted-foreground/60"}`} aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <DialogTitle className="min-w-0 break-words font-display text-2xl font-normal">
                    <TaskTitleEditor task={task} />
                  </DialogTitle>
                  <DialogDescription>Cartão{isInboxDelivery ? " · Entrada" : ""}{boardName ? ` · ${boardName}` : ""}{sectionName ? ` · ${sectionName}` : ""}</DialogDescription>
                </div>
              </div>
            </DialogHeader>
          </div>

          <TaskDetailsPanel taskId={task.id}>
            {(details) => (
              <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto md:grid-cols-[minmax(0,1.12fr)_minmax(300px,0.88fr)] md:overflow-hidden">
                <main className="min-w-0 space-y-5 border-b border-border p-4 sm:p-5 md:overflow-y-auto md:border-b-0 md:border-r">
                  <Popover open={!!quickAction} onOpenChange={(open) => !open && setQuickAction(null)}>
                    <PopoverAnchor asChild>
                      <div className="flex flex-wrap items-center gap-2">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button size="sm" className="h-8" data-testid="button-add-card-action"><Plus className="mr-1.5 h-4 w-4" />Adicionar</Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="start" className="w-64">
                            <DropdownMenuLabel className="text-center font-medium">Adicionar ao cartão</DropdownMenuLabel>
                            <DropdownMenuSeparator />
                            {board && <DropdownMenuItem onSelect={() => add("labels")}><Tag className="mr-2 h-4 w-4" /><span className="flex-1">Etiquetas</span><span className="text-[11px] text-muted-foreground">Marcar ou criar</span></DropdownMenuItem>}
                            <DropdownMenuItem onSelect={() => add("dates")}><CalendarDays className="mr-2 h-4 w-4" /><span className="flex-1">Datas</span><span className="text-[11px] text-muted-foreground">Calendário e horário</span></DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => add("checklist")}><CheckSquare2 className="mr-2 h-4 w-4" /><span className="flex-1">Checklist</span><span className="text-[11px] text-muted-foreground">Adicionar subtarefas</span></DropdownMenuItem>
                            {board && <DropdownMenuItem onSelect={() => add("members")}><Users className="mr-2 h-4 w-4" /><span className="flex-1">Membros</span><span className="text-[11px] text-muted-foreground">Escolher responsáveis</span></DropdownMenuItem>}
                            <DropdownMenuItem onSelect={() => add("attachment")}><Paperclip className="mr-2 h-4 w-4" /><span className="flex-1">Anexo</span><span className="text-[11px] text-muted-foreground">Arquivo ou documento</span></DropdownMenuItem>
                            {board && <DropdownMenuItem onSelect={() => add("custom-fields")}><SlidersHorizontal className="mr-2 h-4 w-4" /><span className="flex-1">Campos personalizados</span><span className="text-[11px] text-muted-foreground">Dados do cartão</span></DropdownMenuItem>}
                          </DropdownMenuContent>
                        </DropdownMenu>
                        {board && <Button size="sm" variant={quickAction === "labels" ? "secondary" : "outline"} className="h-8" onClick={() => toggleQuickAction("labels")}><Tag className="mr-1.5 h-3.5 w-3.5" />Etiquetas</Button>}
                        <Button size="sm" variant={quickAction === "dates" ? "secondary" : "outline"} className="h-8" onClick={() => toggleQuickAction("dates")}><CalendarDays className="mr-1.5 h-3.5 w-3.5" />Datas</Button>
                        <Button size="sm" variant="outline" className="h-8" onClick={() => add("checklist")}><CheckSquare2 className="mr-1.5 h-3.5 w-3.5" />Checklist</Button>
                        {board && <Button size="sm" variant={quickAction === "members" ? "secondary" : "outline"} className="h-8" onClick={() => toggleQuickAction("members")}><Users className="mr-1.5 h-3.5 w-3.5" />Membros</Button>}
                      </div>
                    </PopoverAnchor>
                    {quickAction && <PopoverContent
                      align="start"
                      side="bottom"
                      className={quickAction === "dates" ? "w-[min(38rem,calc(100vw-2rem))] p-4" : "w-[min(24rem,calc(100vw-2rem))] p-4"}
                    >
                      {task && <TaskQuickActions action={quickAction} task={task} boardId={board?.id ?? task.boardId ?? ""} />}
                    </PopoverContent>}
                  </Popover>

                  {task.labels.length > 0 && <section className="space-y-2" aria-label="Etiquetas do cartão">
                    <h2 className="eyebrow">Etiquetas</h2>
                    <div className="flex flex-wrap gap-2">{task.labels.map((label) => <span key={label.id} className="rounded-md border px-2.5 py-1 text-xs font-semibold shadow-sm" style={{ color: label.color, borderColor: `${label.color}A0`, backgroundColor: `${label.color}28`, boxShadow: `inset 3px 0 0 ${label.color}` }}>{label.name}</span>)}</div>
                  </section>}

                  <TaskDescriptionEditor task={task} />

                  <dl className="grid min-w-0 grid-cols-2 gap-x-4 gap-y-3 rounded-xl border border-border bg-background/30 p-3 text-sm">
                    <div className="min-w-0">
                      <dt className="mb-1 text-xs text-muted-foreground">Etapa</dt>
                      <dd>{isInboxDelivery ? <span className="text-sm text-muted-foreground">Na Entrada</span> : <TaskInlineSelect task={task} field="status" label="Etapa" options={TASK_STATUS} />}</dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="mb-1 text-xs text-muted-foreground">Prioridade</dt>
                      <dd><TaskInlineSelect task={task} field="priority" label="Prioridade" options={PRIORITY} /></dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-xs text-muted-foreground">Prazo</dt>
                      <dd className="mt-1">
                        <button type="button" data-testid="button-edit-task-due-date" onClick={() => setQuickAction("dates")} className="break-words text-left hover:text-amber">
                          {task.dueDate ? `${fDate(task.dueDate)}${task.dueTime ? ` às ${task.dueTime}` : ""}` : <span className="text-muted-foreground">Adicionar prazo</span>}
                        </button>
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-xs text-muted-foreground">Data planejada</dt>
                      <dd className="mt-1">
                        <button type="button" data-testid="button-edit-task-planned-date" onClick={() => setQuickAction("dates")} className="break-words text-left hover:text-amber">
                          {task.plannedDate ? `${fDate(task.plannedDate)}${task.plannedTime ? ` às ${task.plannedTime}` : ""}` : <span className="text-muted-foreground">Adicionar data</span>}
                        </button>
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-xs text-muted-foreground">Responsáveis</dt>
                      <dd className="mt-1">
                        <button type="button" data-testid="button-edit-task-assignees" onClick={() => setQuickAction("members")} className="break-words text-left hover:text-amber">
                          {task.assignees.length ? task.assignees.map((person) => person.nickname?.trim() || person.name).join(", ") : <span className="text-muted-foreground">Adicionar membros</span>}
                        </button>
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-xs text-muted-foreground">Visibilidade</dt>
                      <dd className="mt-1 break-words">{VISIBILITY[task.visibility] ?? task.visibility}</dd>
                    </div>
                  </dl>

                  <TaskChecklists taskId={task.id} items={details.checklistItems} addToken={checklistToken} />
                  <TaskAttachments taskId={task.id} />
                  {board && <TaskCustomFields board={board} task={task} />}
                </main>

                <aside className="min-w-0 bg-background/20 p-4 sm:p-5 md:overflow-y-auto">
                  <div className="mb-4 flex items-center justify-between gap-3">
                    <h2 className="eyebrow flex items-center gap-2"><MessageSquare className="h-3.5 w-3.5" />Comentários e atividade</h2>
                  </div>
                  <div className="mb-4 flex items-start gap-3 rounded-lg border border-border/70 bg-card/50 p-3">
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-secondary text-muted-foreground"><Pencil className="h-3.5 w-3.5" /></span>
                    <div className="min-w-0"><p className="text-sm">Cartão criado</p><time className="text-[11px] text-muted-foreground">{fDate(task.createdAt)}</time></div>
                  </div>
                  <TaskComments taskId={task.id} comments={details.comments} hideHeading />
                </aside>
              </div>
            )}
          </TaskDetailsPanel>
          <DialogFooter className="shrink-0 border-t border-border px-4 py-3 sm:px-5">
            <Button data-testid="button-close-task-details" variant="ghost" onClick={onClose}>Fechar cartão</Button>
          </DialogFooter>
        </>}
      </DialogContent>
    </Dialog>
  );
}
