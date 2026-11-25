import { Lock, Users, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { CHANNEL_AUDIENCE, CHANNEL_TAB, type Channel } from '@/lib/follow-up';

const ICON: Record<Channel, LucideIcon> = { shared: Users, mentors: Lock };

/** Persistent, unmistakable audience statement. Private uses a distinct dashed violet-free silver frame + lock. */
export function AudienceBanner({ channel, compact, className }: { channel: Channel; compact?: boolean; className?: string }) {
  const Icon = ICON[channel];
  const priv = channel === 'mentors';
  return (
    <div role="note" data-testid={`audience-${channel}`}
      className={cn('flex items-start gap-2 rounded-xl border px-3 py-2 text-xs',
        priv ? 'border-dashed border-[hsl(var(--silver)/.55)] bg-[hsl(var(--silver)/.07)] text-[hsl(var(--silver))]' : 'border-[hsl(var(--amber)/.35)] bg-[hsl(var(--amber)/.06)] text-amber', className)}>
      <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
      <span><strong className="font-semibold">{CHANNEL_TAB[channel]}.</strong>{!compact && <> <span className="text-foreground/80">{CHANNEL_AUDIENCE[channel]}</span></>}</span>
    </div>
  );
}

export function AudienceTag({ channel }: { channel: Channel }) {
  const Icon = ICON[channel];
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full border px-1.5 py-px font-mono text-[9.5px] uppercase tracking-wider',
      channel === 'mentors' ? 'border-dashed border-[hsl(var(--silver)/.6)] text-[hsl(var(--silver))]' : 'border-[hsl(var(--amber)/.4)] text-amber')}>
      <Icon className="h-2.5 w-2.5" aria-hidden />{channel === 'mentors' ? 'privado mentores' : 'com mentorado'}
    </span>
  );
}

export function ChannelPicker({ value, onChange, idPrefix }: { value: Channel | ''; onChange: (c: Channel) => void; idPrefix: string }) {
  return (
    <div role="radiogroup" aria-label="Quem pode ver este comentário" className="grid gap-2 sm:grid-cols-2">
      {(['shared', 'mentors'] as Channel[]).map((c) => {
        const Icon = ICON[c]; const on = value === c;
        return (
          <button key={c} type="button" role="radio" aria-checked={on} data-testid={`${idPrefix}-channel-${c}`} onClick={() => onChange(c)}
            className={cn('rounded-xl border p-3 text-left text-xs transition-colors',
              on ? (c === 'mentors' ? 'border-dashed border-[hsl(var(--silver))] bg-[hsl(var(--silver)/.1)]' : 'border-[hsl(var(--amber))] bg-[hsl(var(--amber)/.1)]') : 'border-border hover:border-foreground/30')}>
            <span className="flex items-center gap-1.5 text-sm font-medium"><Icon className="h-3.5 w-3.5" />{CHANNEL_TAB[c]}</span>
            <span className="mt-1 block text-muted-foreground">{CHANNEL_AUDIENCE[c]}</span>
          </button>
        );
      })}
    </div>
  );
}
