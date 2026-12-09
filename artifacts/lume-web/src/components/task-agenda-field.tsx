import { CalendarClock } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TaskDateTimeField } from "@/components/task-date-time-field";
import type { AgendaFrequency, AgendaUnit, TaskAgendaValue } from "@/lib/task-agenda";

const frequencyOptions: { value: AgendaFrequency; label: string }[] = [
  { value: "none", label: "Não repetir" },
  { value: "daily", label: "Diariamente" },
  { value: "weekly", label: "Semanalmente" },
  { value: "fortnightly", label: "Quinzenalmente" },
  { value: "monthly", label: "Mensalmente" },
  { value: "custom", label: "Personalizado" },
];
const unitOptions: { value: AgendaUnit; label: string }[] = [
  { value: "days", label: "Dias" },
  { value: "weeks", label: "Semanas" },
  { value: "months", label: "Meses" },
];
const weekdays = [
  { value: 1, label: "Seg", full: "segunda-feira" },
  { value: 2, label: "Ter", full: "terça-feira" },
  { value: 3, label: "Qua", full: "quarta-feira" },
  { value: 4, label: "Qui", full: "quinta-feira" },
  { value: 5, label: "Sex", full: "sexta-feira" },
  { value: 6, label: "Sáb", full: "sábado" },
  { value: 0, label: "Dom", full: "domingo" },
];

export function TaskAgendaField({
  value,
  onChange,
  testId = "task-agenda",
  inlineCalendar = false,
  disabled = false,
}: {
  value: TaskAgendaValue;
  onChange: (value: TaskAgendaValue) => void;
  testId?: string;
  inlineCalendar?: boolean;
  disabled?: boolean;
}) {
  const change = (patch: Partial<TaskAgendaValue>) => onChange({ ...value, ...patch });
  const toggleWeekday = (day: number) => {
    const next = value.weekdays.includes(day)
      ? value.weekdays.filter((item) => item !== day)
      : [...value.weekdays, day].sort((a, b) => a - b);
    change({ weekdays: next });
  };

  return (
    <section data-testid={testId} aria-label="Agenda da tarefa" className="min-w-0 space-y-3 rounded-xl border border-border bg-background/25 p-3">
      <div className="flex items-start gap-2">
        <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-amber" aria-hidden="true" />
        <div>
          <h3 className="text-sm font-semibold">Agenda</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">Defina uma data e, se necessário, quando ela se repete.</p>
        </div>
      </div>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <div className="min-w-0 space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground">Data e horário</p>
          <TaskDateTimeField
            testId={`${testId}-date`}
            value={value.date}
            time={value.time}
            inlineCalendar={inlineCalendar}
            disabled={disabled}
            onChange={(date) => change({ date, time: date ? value.time : "" })}
            onTimeChange={(time) => change({ time })}
          />
        </div>
        <div className="min-w-0 space-y-1.5">
          <label className="text-xs font-medium text-muted-foreground" htmlFor={`${testId}-frequency`}>Frequência</label>
          <Select value={value.frequency} onValueChange={(frequency) => change({ frequency: frequency as AgendaFrequency })} disabled={disabled}>
            <SelectTrigger id={`${testId}-frequency`} data-testid={`${testId}-frequency`} className="min-h-10 bg-background/60">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {frequencyOptions.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </div>
      {value.frequency === "custom" && (
        <div className="space-y-3 rounded-lg border border-border/70 bg-secondary/20 p-3">
          <div className="grid grid-cols-[minmax(5rem,0.7fr)_minmax(0,1.3fr)] gap-2">
            <div className="space-y-1.5">
              <label htmlFor={`${testId}-interval`} className="text-xs font-medium text-muted-foreground">A cada</label>
              <Input
                id={`${testId}-interval`}
                data-testid={`${testId}-interval`}
                type="number"
                min={1}
                max={999}
                inputMode="numeric"
                value={value.interval}
                disabled={disabled}
                onChange={(event) => change({ interval: Math.max(1, Math.min(999, Number(event.target.value) || 1)) })}
                className="h-10"
              />
            </div>
            <div className="space-y-1.5">
              <label htmlFor={`${testId}-unit`} className="text-xs font-medium text-muted-foreground">Unidade</label>
              <Select value={value.unit} onValueChange={(unit) => change({ unit: unit as AgendaUnit })} disabled={disabled}>
                <SelectTrigger id={`${testId}-unit`} data-testid={`${testId}-unit`} className="min-h-10 bg-background/60"><SelectValue /></SelectTrigger>
                <SelectContent>{unitOptions.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          </div>
          {value.unit === "weeks" && <fieldset className="space-y-2">
            <legend className="text-xs font-medium text-muted-foreground">Repetir nos dias</legend>
            <div className="flex flex-wrap gap-1.5">
              {weekdays.map((day) => {
                const selected = value.weekdays.includes(day.value);
                return <button
                  key={day.value}
                  type="button"
                  aria-label={day.full}
                  aria-pressed={selected}
                  disabled={disabled}
                  onClick={() => toggleWeekday(day.value)}
                  className={`min-h-10 min-w-10 rounded-lg border px-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${selected ? "border-amber/60 bg-amber/15 text-foreground" : "border-border bg-background/60 text-muted-foreground hover:bg-secondary"}`}
                >{day.label}</button>;
              })}
            </div>
            {value.weekdays.length === 0 && <p className="text-xs text-amber">Escolha pelo menos um dia da semana.</p>}
          </fieldset>}
        </div>
      )}
      {value.frequency !== "none" && !value.date && (
        <p role="status" className="rounded-lg border border-amber/30 bg-amber/5 px-3 py-2 text-xs text-amber">
          Escolha a data inicial para ativar esta frequência.
        </p>
      )}
    </section>
  );
}
