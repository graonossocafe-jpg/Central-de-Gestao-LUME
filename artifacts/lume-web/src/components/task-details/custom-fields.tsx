import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getListBoardRoomsQueryKey,
  getListTasksQueryKey,
  useUpdateBoard,
  useUpdateTask,
  type Board,
  type BoardCustomFieldType,
  type Task,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useMutationFeedback, uuid } from "@/lib/lume";

const FIELD_TYPES: Record<BoardCustomFieldType, string> = {
  text: "Texto",
  number: "Número",
  date: "Data",
  checkbox: "Caixa de seleção",
};

export function TaskCustomFields({ board, task }: { board: Board; task: Task }) {
  const feedback = useMutationFeedback();
  const queryClient = useQueryClient();
  const updateBoard = useUpdateBoard();
  const updateTask = useUpdateTask();
  const [name, setName] = useState("");
  const [type, setType] = useState<BoardCustomFieldType>("text");
  const [values, setValues] = useState(task.customFieldValues ?? {});

  useEffect(() => setValues(task.customFieldValues ?? {}), [task.customFieldValues]);

  const createField = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || updateBoard.isPending) return;
    const field = { id: uuid(), name: trimmed, type };
    updateBoard.mutate({
      id: board.id,
      data: { version: board.version, customFields: [...board.customFields, field] },
    }, {
      onSuccess: () => {
        setName("");
        feedback.done("Campo personalizado adicionado.");
        void queryClient.invalidateQueries({ queryKey: getListBoardRoomsQueryKey() });
      },
      onError: feedback.fail,
    });
  };

  const saveValue = (fieldId: string, value: string | number | boolean | null) => {
    const next = { ...values, [fieldId]: value };
    setValues(next);
    updateTask.mutate({
      id: task.id,
      data: { version: task.version, customFieldValues: next },
    }, {
      onSuccess: (updated) => {
        setValues(updated.customFieldValues);
        void queryClient.invalidateQueries({ queryKey: getListTasksQueryKey() });
      },
      onError: (error) => {
        setValues(task.customFieldValues ?? {});
        feedback.fail(error);
      },
    });
  };

  return (
    <section id="task-custom-fields" className="space-y-3" data-testid="section-task-custom-fields">
      <div className="flex items-center justify-between gap-3">
        <h3 className="eyebrow">Campos personalizados</h3>
        <span className="font-mono text-[10px] text-muted-foreground">{board.customFields.length}/30</span>
      </div>
      {board.customFields.length ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {board.customFields.map((field) => {
            const value = values[field.id];
            return (
              <label key={field.id} className="min-w-0 space-y-1.5 text-sm">
                <span className="text-xs text-muted-foreground">{field.name}</span>
                {field.type === "checkbox" ? (
                  <span className="flex min-h-10 items-center gap-2 rounded-md border border-input px-3">
                    <input type="checkbox" checked={value === true} disabled={updateTask.isPending} onChange={(event) => saveValue(field.id, event.target.checked)} />
                    <span>{value === true ? "Sim" : "Não"}</span>
                  </span>
                ) : (
                  <Input
                    type={field.type}
                    value={typeof value === "string" || typeof value === "number" ? String(value) : ""}
                    disabled={updateTask.isPending}
                    aria-label={field.name}
                    data-testid={`input-custom-field-${field.id}`}
                    onChange={(event) => {
                      const nextValue = event.target.value;
                      setValues((current) => ({ ...current, [field.id]: field.type === "number" && nextValue ? Number(nextValue) : nextValue || null }));
                    }}
                    onBlur={(event) => {
                      const nextValue = event.target.value;
                      saveValue(field.id, field.type === "number" && nextValue ? Number(nextValue) : nextValue || null);
                    }}
                  />
                )}
              </label>
            );
          })}
        </div>
      ) : <p className="text-xs text-muted-foreground">Crie campos reutilizáveis para organizar os cartões deste quadro.</p>}
      {board.customFields.length < 30 && (
        <form onSubmit={createField} className="flex flex-wrap gap-2 rounded-lg border border-dashed border-border p-2.5">
          <Input value={name} onChange={(event) => setName(event.target.value)} maxLength={80} placeholder="Nome do campo" aria-label="Nome do campo personalizado" className="min-w-[140px] flex-1" />
          <select aria-label="Tipo do campo personalizado" value={type} onChange={(event) => setType(event.target.value as BoardCustomFieldType)} className="h-10 rounded-md border border-input bg-background px-2 text-sm">
            {Object.entries(FIELD_TYPES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
          <Button type="submit" size="sm" variant="outline" disabled={!name.trim() || updateBoard.isPending} data-testid="button-create-custom-field">
            {updateBoard.isPending ? "Salvando…" : "Criar campo"}
          </Button>
        </form>
      )}
    </section>
  );
}
