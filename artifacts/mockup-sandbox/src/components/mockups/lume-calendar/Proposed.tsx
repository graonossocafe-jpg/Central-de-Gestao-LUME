import './_group.css';
import { useState } from 'react';
import { TaskDateTimeField } from './_TaskDateTimeFieldProposed';

function CalendarPair({ Field }: { Field: typeof TaskDateTimeField }) {
  const [dueDate, setDueDate] = useState('2026-12-05');
  const [dueTime, setDueTime] = useState('13:25');
  const [plannedDate, setPlannedDate] = useState('2026-12-05');
  const [plannedTime, setPlannedTime] = useState('13:25');
  return (
    <main className="min-h-screen bg-background p-5 text-foreground sm:p-7">
      <section className="mx-auto max-w-5xl rounded-2xl border border-border bg-popover/90 p-5 shadow-2xl sm:p-7">
        <header className="mb-6">
          <h1 className="text-xl font-semibold tracking-tight">Datas do cartão</h1>
          <p className="mt-1 text-sm text-muted-foreground">Escolha a data e, se quiser, o horário. As alterações são salvas automaticamente.</p>
        </header>
        <div className="grid gap-6 sm:grid-cols-2">
          <section className="min-w-0 space-y-3">
            <h2 className="eyebrow">Prazo</h2>
            <Field value={dueDate} time={dueTime} testId="due" inlineCalendar onChange={setDueDate} onTimeChange={setDueTime} />
          </section>
          <section className="min-w-0 space-y-3">
            <h2 className="eyebrow">Data planejada</h2>
            <Field value={plannedDate} time={plannedTime} testId="planned" inlineCalendar onChange={setPlannedDate} onTimeChange={setPlannedTime} />
          </section>
        </div>
      </section>
    </main>
  );
}

export function Proposed() { return <CalendarPair Field={TaskDateTimeField} />; }
