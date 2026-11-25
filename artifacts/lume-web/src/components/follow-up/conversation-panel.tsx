import { useState } from 'react';
import { Lock, Users } from 'lucide-react';
import type { Viewer } from '@workspace/api-client-react';
import { CHANNEL_TAB, canSeeMentorChannel, type Channel } from '@/lib/follow-up';
import { cn } from '@/lib/utils';
import { Thread } from './thread';

/** Both threads stay mounted (hidden when inactive) so drafts and staged files survive tab switches. */
export function ConversationPanel({ participantId, me }: { participantId: string; me: Viewer }) {
  const showPrivate = canSeeMentorChannel(me);
  const [tab, setTab] = useState<Channel>('shared');
  const channels: Channel[] = showPrivate ? ['shared', 'mentors'] : ['shared'];
  return (
    <div>
      <div role="tablist" aria-label="Conversas" className="mb-3 flex flex-wrap gap-2">
        {channels.map((c) => {
          const on = tab === c; const Icon = c === 'mentors' ? Lock : Users;
          return (
            <button key={c} role="tab" id={`tab-conv-${c}`} aria-selected={on} aria-controls={`panel-conv-${c}`} data-testid={`tab-conversation-${c}`} onClick={() => setTab(c)}
              className={cn('inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs transition-colors',
                on ? (c === 'mentors' ? 'border-dashed border-[hsl(var(--silver))] bg-[hsl(var(--silver)/.1)] text-[hsl(var(--silver))]' : 'border-[hsl(var(--amber)/.5)] bg-[hsl(var(--amber)/.08)] text-amber') : 'border-border text-muted-foreground hover:text-foreground')}>
              <Icon className="h-3.5 w-3.5" />{CHANNEL_TAB[c]}
            </button>
          );
        })}
      </div>
      {channels.map((c) => (
        <div key={`${participantId}-${c}`} role="tabpanel" id={`panel-conv-${c}`} aria-labelledby={`tab-conv-${c}`} hidden={tab !== c}>
          <Thread participantId={participantId} channel={c} active={tab === c} viewerId={me.id} />
        </div>
      ))}
    </div>
  );
}
