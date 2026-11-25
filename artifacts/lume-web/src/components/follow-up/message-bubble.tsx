import { Quote } from 'lucide-react';
import type { ParticipantMessage } from '@workspace/api-client-react';
import { ROLE_LABEL, fDate } from '@/lib/lume';
import { linkSegments } from '@/lib/follow-up';
import { cn } from '@/lib/utils';
import { AudienceTag } from './audience';
import { FileChip } from './private-file';

export function RichText({ text }: { text: string }) {
  return (
    <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">
      {linkSegments(text).map((s, i) => s.href
        ? <a key={i} href={s.href} target="_blank" rel="noopener noreferrer nofollow" className="text-amber underline decoration-[hsl(var(--amber)/.4)] underline-offset-2 hover:decoration-[hsl(var(--amber))]">{s.text}</a>
        : <span key={i}>{s.text}</span>)}
    </p>
  );
}

export function MessageBubble({ m, mine, onQuote }: { m: ParticipantMessage; mine: boolean; onQuote: (m: ParticipantMessage) => void }) {
  const priv = m.channel === 'mentors';
  return (
    <li className={cn('flex', mine ? 'justify-end' : 'justify-start')} data-testid={`message-${m.id}`}>
      <article className={cn('group max-w-[min(88%,620px)] rounded-2xl border px-3.5 py-2.5',
        mine ? 'rounded-br-md' : 'rounded-bl-md',
        priv ? 'border-dashed border-[hsl(var(--silver)/.35)] bg-[hsl(var(--silver)/.05)]' : mine ? 'border-[hsl(var(--ember)/.3)] bg-[hsl(var(--ember)/.08)]' : 'border-border bg-card')}>
        <header className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
          <span className="font-semibold text-foreground">{m.author}</span>
          <span className="eyebrow !text-[9px]">{ROLE_LABEL[m.authorRole] ?? m.authorRole}</span>
          <time dateTime={m.createdAt} className="font-mono text-[10px] text-muted-foreground">{fDate(m.createdAt, "dd/MM/yyyy '·' HH:mm")}</time>
          <AudienceTag channel={m.channel} />
        </header>
        {m.quote && (
          <blockquote className="mb-2 border-l-2 border-[hsl(var(--amber)/.6)] pl-2 text-xs text-muted-foreground">
            <span className="font-medium text-foreground/80">{m.quote.author}</span> <span className="opacity-70">· mesma conversa</span>
            <span className="block line-clamp-2">{m.quote.excerpt}</span>
          </blockquote>
        )}
        {m.body && <RichText text={m.body} />}
        {m.files.length > 0 && <div className="mt-2 flex flex-wrap gap-2">{m.files.map((f) => <FileChip key={f.id} file={f} />)}</div>}
        <button type="button" onClick={() => onQuote(m)} data-testid={`button-quote-${m.id}`}
          className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-muted-foreground opacity-70 hover:text-amber focus-visible:opacity-100 group-hover:opacity-100">
          <Quote className="h-3 w-3" />Citar
        </button>
      </article>
    </li>
  );
}
