import { useEffect, useState } from "react";
import { addDays, format } from "date-fns";
import { ptBR } from "date-fns/locale";
import { CalendarDays, ChevronDown, Clock3, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

type Props = {
  value: string;
  time: string;
  testId: string;
  disabled?: boolean;
  inlineCalendar?: boolean;
  onChange: (value: string) => void;
  onTimeChange: (value: string) => void;
};

const MINUTES = Array.from({ length: 12 }, (_, index) => String(index * 5).padStart(2, "0"));
const HOURS = Array.from({ length: 24 }, (_, index) => String(index).padStart(2, "0"));

function dateFromValue(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day, 12);
}

function dateToValue(date: Date) {
  return format(date, "yyyy-MM-dd");
}

export function TaskDateTimeField({ value, time, testId, disabled = false, inlineCalendar = false, onChange, onTimeChange }: Props) {
  const selectedDate = dateFromValue(value);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [timeOptionsOpen, setTimeOptionsOpen] = useState(false);
  const [month, setMonth] = useState(() => selectedDate ?? new Date());
  const [hour, setHour] = useState(() => time.slice(0, 2) || format(new Date(), "HH"));

  useEffect(() => {
    if (selectedDate) setMonth(selectedDate);
  }, [value]);

  useEffect(() => {
    if (timeOptionsOpen) setHour(time.slice(0, 2) || format(new Date(), "HH"));
  }, [timeOptionsOpen, time]);

  const chooseDate = (date: Date | undefined) => {
    onChange(date ? dateToValue(date) : "");
    if (!date) onTimeChange("");
    setCalendarOpen(false);
  };

  const shortcut = (days: number) => chooseDate(addDays(new Date(), days));

  return (
    <div className="space-y-2">
      {inlineCalendar ? (
        <div className="space-y-3 rounded-2xl border border-border/80 bg-gradient-to-br from-card to-background/60 p-3 shadow-sm sm:p-3.5">
          <div className="grid grid-cols-[repeat(3,minmax(0,1fr))_2.5rem] gap-1.5">
            <Button type="button" variant="outline" size="sm" className="h-9 rounded-xl px-1.5 text-xs transition-colors hover:border-[hsl(var(--amber)/.55)] hover:bg-[hsl(var(--amber)/.08)]" data-testid={`button-${testId}-today`} onClick={() => shortcut(0)}>Hoje</Button>
            <Button type="button" variant="outline" size="sm" className="h-9 rounded-xl px-1.5 text-xs transition-colors hover:border-[hsl(var(--amber)/.55)] hover:bg-[hsl(var(--amber)/.08)]" data-testid={`button-${testId}-tomorrow`} onClick={() => shortcut(1)}>Amanhã</Button>
            <Button type="button" variant="outline" size="sm" className="h-9 rounded-xl px-1.5 text-xs transition-colors hover:border-[hsl(var(--amber)/.55)] hover:bg-[hsl(var(--amber)/.08)]" data-testid={`button-${testId}-in-seven-days`} onClick={() => shortcut(7)}>Em 7 dias</Button>
            <Button type="button" variant="ghost" size="icon" className="h-9 w-9 rounded-xl p-0 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive" aria-label="Limpar data" title="Limpar data" disabled={!value} data-testid={`button-${testId}-clear-date`} onClick={() => chooseDate(undefined)}><X className="h-4 w-4" /></Button>
          </div>
          <Calendar
            mode="single"
            selected={selectedDate}
            month={month}
            onMonthChange={setMonth}
            onSelect={chooseDate}
            locale={ptBR}
            weekStartsOn={1}
            data-testid={`calendar-${testId}`}
            className="mx-auto rounded-2xl bg-background/45 p-2"
          />
        </div>
      ) : (
        <Popover open={calendarOpen} onOpenChange={setCalendarOpen}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="outline"
              disabled={disabled}
              aria-label={selectedDate ? `Data selecionada: ${format(selectedDate, "EEEE, d 'de' MMMM 'de' yyyy", { locale: ptBR })}` : "Escolher data"}
              data-testid={`button-${testId}-date`}
              className="h-10 w-full justify-between gap-2 border-border bg-background/60 px-3 text-left font-normal"
            >
              <span className="flex min-w-0 items-center gap-2">
                <CalendarDays className="h-4 w-4 shrink-0 text-amber" />
                <span className={cn("truncate", !selectedDate && "text-muted-foreground")}>
                  {selectedDate ? format(selectedDate, "EEE, dd/MM/yyyy", { locale: ptBR }) : "Escolher data"}
                </span>
              </span>
              <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-[min(20rem,calc(100vw-2rem))] overflow-hidden p-0" data-testid={`popover-${testId}-calendar`}>
            <div className="space-y-3 border-b border-border p-3">
              <div>
                <p className="text-sm font-medium">Escolha uma data</p>
                <p className="mt-0.5 text-xs text-muted-foreground">Use uma sugestão ou escolha no calendário.</p>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                <Button type="button" variant="outline" size="sm" className="h-8 px-1.5 text-xs" data-testid={`button-${testId}-today`} onClick={() => shortcut(0)}>Hoje</Button>
                <Button type="button" variant="outline" size="sm" className="h-8 px-1.5 text-xs" data-testid={`button-${testId}-tomorrow`} onClick={() => shortcut(1)}>Amanhã</Button>
                <Button type="button" variant="outline" size="sm" className="h-8 px-1.5 text-xs" data-testid={`button-${testId}-in-seven-days`} onClick={() => shortcut(7)}>Em 7 dias</Button>
                <Button type="button" variant="ghost" size="sm" className="h-8 px-1.5 text-xs text-muted-foreground" disabled={!value} data-testid={`button-${testId}-clear-date`} onClick={() => chooseDate(undefined)}><X className="mr-1 h-3 w-3" />Limpar</Button>
              </div>
            </div>
            <Calendar
              mode="single"
              selected={selectedDate}
              month={month}
              onMonthChange={setMonth}
              onSelect={chooseDate}
              locale={ptBR}
              weekStartsOn={1}
              data-testid={`calendar-${testId}`}
              className="mx-auto rounded-2xl bg-background/45 p-2"
            />
          </PopoverContent>
        </Popover>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
        <Input
          type="time"
          step={60}
          disabled={disabled || !value}
          value={time}
          onChange={(event) => onTimeChange(event.target.value)}
          data-testid={`input-${testId}-time`}
          aria-label="Horário; você também pode digitar manualmente"
          className="h-10 min-w-0 bg-background/60"
        />
        <Popover open={timeOptionsOpen} onOpenChange={setTimeOptionsOpen}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="outline"
              disabled={disabled || !value}
              data-testid={`button-${testId}-time-options`}
              aria-label="Escolher horário em intervalos de cinco minutos"
              className="h-10 gap-1.5 px-2.5"
            >
              <Clock3 className="h-4 w-4" />
              <span className="text-xs">5 min</span>
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-64 space-y-3" data-testid={`popover-${testId}-time-options`}>
            <div>
              <p className="text-sm font-medium">Horários a cada 5 minutos</p>
              <p className="mt-0.5 text-xs text-muted-foreground">Escolha a hora e depois os minutos.</p>
            </div>
            <label className="block space-y-1">
              <span className="text-xs text-muted-foreground">Hora</span>
              <select
                aria-label="Hora para os horários sugeridos"
                data-testid={`select-${testId}-hour`}
                value={hour}
                onChange={(event) => setHour(event.target.value)}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                {HOURS.map((item) => <option key={item} value={item}>{item}:00</option>)}
              </select>
            </label>
            <div className="grid grid-cols-4 gap-1.5" aria-label="Minutos disponíveis em intervalos de cinco minutos">
              {MINUTES.map((minute) => {
                const suggestedTime = `${hour}:${minute}`;
                return (
                  <Button
                    key={minute}
                    type="button"
                    size="sm"
                    variant={time === suggestedTime ? "default" : "outline"}
                    data-testid={`button-${testId}-minute-${minute}`}
                    aria-pressed={time === suggestedTime}
                    onClick={() => {
                      onTimeChange(suggestedTime);
                      setTimeOptionsOpen(false);
                    }}
                  >
                    {minute}
                  </Button>
                );
              })}
            </div>
            <p className="text-[11px] leading-relaxed text-muted-foreground">Precisa de outro minuto? Digite-o diretamente no campo de horário.</p>
          </PopoverContent>
        </Popover>
      </div>
      <p className="text-[11px] text-muted-foreground">Selecione uma data para ativar o horário. Sugestões a cada 5 min; digite outro minuto se preferir.</p>
    </div>
  );
}
