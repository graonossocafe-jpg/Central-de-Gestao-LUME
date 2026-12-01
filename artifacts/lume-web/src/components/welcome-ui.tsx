import type { ReactNode } from 'react';
import { Flame, ShieldCheck } from 'lucide-react';

export function WelcomeFrame({ children }: { children: ReactNode }) {
  return (
    <div className="relative isolate overflow-hidden rounded-2xl border border-border/70 bg-[radial-gradient(700px_340px_at_80%_0%,hsl(24_80%_30%/.13),transparent),hsl(var(--background))] px-4 py-7 sm:px-8 sm:py-10">
      <div className="pointer-events-none absolute -right-16 top-16 h-64 w-64 rounded-full bg-[radial-gradient(circle,hsl(var(--ember)/.11),transparent_68%)] blur-2xl" />
      <div className="pointer-events-none absolute -left-20 bottom-0 h-72 w-72 rounded-full bg-[radial-gradient(circle,hsl(var(--amber)/.07),transparent_68%)] blur-2xl" />
      <div className="relative mx-auto w-full max-w-4xl">{children}</div>
    </div>
  );
}

export function WelcomeBrand({ admin = false }: { admin?: boolean }) {
  return (
    <div className="mb-8 flex items-center justify-between gap-3">
      <div className="flex items-center gap-3">
        <span className="grid h-10 w-10 place-items-center rounded-xl border border-[hsl(var(--ember)/.3)] bg-[hsl(var(--ember)/.1)] text-ember"><Flame className="h-5 w-5 flicker" /></span>
        <div><p className="font-display text-lg leading-tight">Central <span className="text-amber">LUME</span></p><p className="eyebrow mt-1">{admin ? 'Cuidado também é operação' : 'Sua chegada, no seu tempo'}</p></div>
      </div>
      <div className="hidden items-center gap-2 rounded-full border border-border/70 bg-card/70 px-3 py-2 text-xs text-muted-foreground sm:flex"><ShieldCheck className="h-4 w-4 text-amber" />{admin ? 'Acesso administrativo' : 'Espaço privado'}</div>
    </div>
  );
}

export function ChoiceCard({ selected, onClick, children, testId }: { selected: boolean; onClick: () => void; children: ReactNode; testId: string }) {
  return <button type="button" data-testid={testId} onClick={onClick} className={`w-full rounded-xl border p-4 text-left transition-[transform,border-color,background-color] duration-200 hover:-translate-y-0.5 ${selected ? 'border-[hsl(var(--ember)/.65)] bg-[hsl(var(--ember)/.1)] shadow-[inset_3px_0_0_hsl(var(--ember))]' : 'border-border bg-card/60 hover:border-[hsl(var(--ember)/.35)]'}`}>{children}</button>;
}

export function FieldLabel({ children, note }: { children: ReactNode; note?: string }) {
  return <div className="mb-2"><div className="text-sm font-medium">{children}</div>{note && <p className="mt-1 text-xs text-muted-foreground">{note}</p>}</div>;
}
