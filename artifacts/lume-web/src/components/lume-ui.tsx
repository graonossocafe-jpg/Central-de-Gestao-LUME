import type { ReactNode } from 'react';
import { AlertTriangle, RotateCw } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { PRODUCT_LABEL, PRODUCT_TONE } from '@/lib/lume';

export function Flame({ className, lit = true }: { className?: string; lit?: boolean }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden>
      <defs>
        <linearGradient id="lume-flame" x1="0" y1="1" x2="0" y2="0">
          <stop offset="0" stopColor="#E8641E" />
          <stop offset=".6" stopColor="#F2A23A" />
          <stop offset="1" stopColor="#E9C77B" />
        </linearGradient>
      </defs>
      <g className={lit ? 'flicker' : undefined}>
        <path d="M32 6c3 9 15 16 15 31a15 15 0 0 1-30 0c0-7 4-12 7-15 0 5 2 8 5 9-2-9 0-17 3-25z" fill="url(#lume-flame)" />
        <path d="M32 33c2 4 6 6 6 11a6 6 0 0 1-12 0c0-4 3-6 6-11z" fill="#14110f" opacity=".5" />
      </g>
    </svg>
  );
}

export function Wordmark({ compact }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <div className="grid h-9 w-9 place-items-center rounded-xl border border-[hsl(var(--ember)/.25)] bg-[hsl(24_12%_9%)]">
        <Flame className="h-6 w-6" />
      </div>
      {!compact && (
        <div className="leading-none">
          <div className="font-display text-[19px] tracking-tight">Central <span className="text-amber">LUME</span></div>
          <div className="eyebrow mt-1 !text-[9px]">mentoria · ação</div>
        </div>
      )}
    </div>
  );
}

export function Initials({ name, initials, color, size = 36 }: { name: string; initials?: string; color?: string; size?: number }) {
  const ini = initials || name.split(' ').filter(Boolean).slice(0, 2).map((s) => s[0]).join('').toUpperCase();
  return (
    <div
      title={name}
      className="grid shrink-0 place-items-center rounded-full font-semibold text-[hsl(24_20%_8%)]"
      style={{ width: size, height: size, fontSize: size * 0.36, background: color || 'hsl(38 70% 60%)' }}
    >
      {ini}
    </div>
  );
}

export function ProductBadge({ id, className }: { id?: string | null; className?: string }) {
  if (!id) return <span className="text-xs text-muted-foreground">sem produto</span>;
  return (
    <span className={cn('inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold tracking-wide', PRODUCT_TONE[id] ?? 'border-border', className)}>
      {PRODUCT_LABEL[id] ?? id}
    </span>
  );
}

export function Pill({ children, tone = 'muted', className }: { children: ReactNode; tone?: 'muted' | 'ember' | 'amber' | 'ok' | 'danger'; className?: string }) {
  const t = {
    muted: 'border-border bg-secondary/60 text-muted-foreground',
    ember: 'border-[hsl(var(--ember)/.4)] bg-[hsl(var(--ember)/.1)] text-[hsl(24_95%_66%)]',
    amber: 'border-[hsl(var(--amber)/.4)] bg-[hsl(var(--amber)/.08)] text-amber',
    ok: 'border-[hsl(150_30%_40%/.45)] bg-[hsl(150_30%_40%/.1)] text-[hsl(150_35%_68%)]',
    danger: 'border-destructive/50 bg-destructive/10 text-[hsl(4_80%_72%)]',
  }[tone];
  return <span className={cn('inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium', t, className)}>{children}</span>;
}

export function PageHeader({ eyebrow, title, children, lead }: { eyebrow: string; title: ReactNode; lead?: ReactNode; children?: ReactNode }) {
  return (
    <header className="rise mb-6 flex flex-col gap-4 border-b border-border/80 pb-5 md:mb-8 md:flex-row md:items-end md:justify-between md:pb-6">
      <div className="min-w-0">
        <div className="eyebrow flex items-center gap-2 before:h-px before:w-5 before:bg-[hsl(var(--ember)/.75)]">{eyebrow}</div>
        <h1 className="font-display mt-2 text-[32px] leading-[1.05] tracking-[-.025em] md:text-[42px]">{title}</h1>
        {lead && <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted-foreground">{lead}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2 [&>button]:shadow-[0_4px_16px_-10px_hsl(var(--ember)/.45)]">{children}</div>}
    </header>
  );
}

export function ErrorState({ onRetry, message }: { onRetry?: () => void; message?: string }) {
  return (
    <div className="panel flex flex-col items-center gap-3 px-6 py-12 text-center" data-testid="state-error">
      <AlertTriangle className="h-6 w-6 text-amber" />
      <div className="font-display text-xl">A chama oscilou</div>
      <p className="max-w-sm text-sm text-muted-foreground">{message || 'Não conseguimos carregar estes dados agora.'}</p>
      {onRetry && (
        <button onClick={onRetry} data-testid="button-retry" className="mt-1 inline-flex min-h-10 items-center gap-2 rounded-full border border-border bg-secondary/60 px-4 py-1.5 text-sm text-foreground transition-colors hover:border-[hsl(var(--ember)/.55)] hover:bg-secondary">
          <RotateCw className="h-3.5 w-3.5" /> Tentar de novo
        </button>
      )}
    </div>
  );
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border/90 bg-card/35 px-6 py-10 text-center" data-testid="state-empty">
      <Flame className="h-7 w-7 opacity-40" lit={false} />
      <div className="font-display text-lg">{title}</div>
      {children && <p className="max-w-sm text-sm text-muted-foreground">{children}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function ListSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-2.5">
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className="h-14 w-full rounded-xl bg-secondary/70" />
      ))}
    </div>
  );
}

export function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: 'ember' | 'gold' }) {
  return (
    <div className="panel lift relative overflow-hidden p-4 md:p-[18px]">
      <span className={cn('absolute right-0 top-0 h-16 w-16 rounded-bl-[48px] border-b border-l opacity-50', tone === 'ember' ? 'border-[hsl(var(--ember)/.32)] bg-[hsl(var(--ember)/.055)]' : tone === 'gold' ? 'border-[hsl(var(--gold)/.25)] bg-[hsl(var(--gold)/.045)]' : 'border-border/70 bg-secondary/30')} aria-hidden="true" />
      <div className="eyebrow relative">{label}</div>
      <div className={cn('font-display relative mt-3 text-[36px] leading-none tabular-nums md:text-[40px]', tone === 'ember' && 'text-[hsl(24_95%_67%)]', tone === 'gold' && 'text-gold')}>{value}</div>
      {hint && <div className="relative mt-2.5 text-xs leading-relaxed text-muted-foreground">{hint}</div>}
    </div>
  );
}

export function Section({ title, aside, children, className }: { title: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('panel p-4 md:p-5', className)}>
      <div className="mb-4 flex items-center justify-between gap-3 border-b border-border/75 pb-3">
        <h2 className="font-display text-[19px] leading-tight md:text-xl">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-xs font-semibold tracking-wide text-foreground/90">{label}</span>
      {children}
      {hint && <span className="block text-xs leading-relaxed text-muted-foreground">{hint}</span>}
    </label>
  );
}
