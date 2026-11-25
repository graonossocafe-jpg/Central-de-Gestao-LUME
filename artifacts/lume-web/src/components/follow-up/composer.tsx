import { useRef, useState } from 'react';
import { FileText, Paperclip, RotateCw, Send, X } from 'lucide-react';
import { useSendParticipantMessage, type ParticipantMessage } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { errMsg, uuid } from '@/lib/lume';
import { CHANNEL_TAB, checkFile, fSize, type Channel } from '@/lib/follow-up';
import { AudienceBanner } from './audience';
import { useStagedUploads } from './use-staged-uploads';

export function Composer({ participantId, channel, quote, onClearQuote, onSent }: { participantId: string; channel: Channel; quote: ParticipantMessage | null; onClearQuote: () => void; onSent: (m: ParticipantMessage) => void }) {
  const { toast } = useToast();
  const send = useSendParticipantMessage();
  const up = useStagedUploads(participantId, channel);
  const [body, setBody] = useState('');
  const lastAttempt = useRef<{ fingerprint: string; requestId: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const ready = up.items.filter((i) => i.status === 'done' && i.uploaded);
  const busy = up.items.some((i) => i.status === 'uploading');
  const canSend = (body.trim() || ready.length) && !busy && !send.isPending;

  const pick = (files: FileList | null) => {
    if (!files) return;
    let remaining = 5 - up.items.length;
    for (const f of Array.from(files)) {
      if (remaining <= 0) { toast({ title: 'Máximo de 5 anexos por mensagem', variant: 'destructive' }); break; }
      const bad = checkFile(f, false);
      if (bad) { toast({ title: f.name, description: bad, variant: 'destructive' }); continue; }
      remaining--;
      void up.add(f);
    }
    if (inputRef.current) inputRef.current.value = '';
  };

  const submit = () => {
    if (!canSend) return;
    setError(null);
    const payload = { channel, body: body.trim(), quotedId: quote?.id ?? null, attachmentIds: ready.map((i) => i.uploaded!.id) };
    const fingerprint = JSON.stringify(payload);
    if (lastAttempt.current?.fingerprint !== fingerprint) lastAttempt.current = { fingerprint, requestId: uuid() };
    send.mutate({ id: participantId, data: { ...payload, requestId: lastAttempt.current.requestId } }, {
      onSuccess: (m) => { setBody(''); up.clear(); onClearQuote(); lastAttempt.current = null; onSent(m); },
      onError: (e) => setError(errMsg(e)),
    });
  };

  return (
    <div className="border-t border-border bg-background/40 p-3 md:p-4">
      <AudienceBanner channel={channel} className="mb-2" />
      {quote && (
        <div className="mb-2 flex items-start gap-2 rounded-lg border border-border bg-card px-3 py-2 text-xs">
          <div className="min-w-0 flex-1"><span className="eyebrow">Citando · {CHANNEL_TAB[channel]}</span><div className="truncate"><strong>{quote.author}:</strong> {quote.body || 'anexo'}</div></div>
          <button type="button" onClick={onClearQuote} aria-label="Remover citação" className="rounded p-0.5 hover:bg-secondary"><X className="h-3.5 w-3.5" /></button>
        </div>
      )}
      {up.items.length > 0 && (
        <ul className="mb-2 flex flex-wrap gap-2" aria-label="Anexos desta mensagem">
          {up.items.map((i) => (
            <li key={i.key} className="relative flex w-[220px] items-center gap-2 overflow-hidden rounded-lg border border-border bg-card px-2 py-1.5 text-xs">
              <FileText className="h-3.5 w-3.5 shrink-0 text-amber" />
              <span className="min-w-0 flex-1"><span className="block truncate">{i.file.name}</span>
                <span className={`block font-mono text-[10px] ${i.status === 'error' ? 'text-destructive' : 'text-muted-foreground'}`} aria-live="polite">
                  {i.status === 'uploading' ? `enviando ${i.progress}%` : i.status === 'error' ? i.error : `${fSize(i.file.size)} · pronto`}</span></span>
              {i.status === 'error' && <button type="button" onClick={() => up.retry(i.key)} aria-label={`Tentar enviar ${i.file.name} de novo`} className="rounded p-0.5 hover:bg-secondary"><RotateCw className="h-3.5 w-3.5" /></button>}
              <button type="button" disabled={send.isPending} onClick={() => up.remove(i.key)} aria-label={`Remover ${i.file.name}`} className="rounded p-0.5 hover:bg-secondary"><X className="h-3.5 w-3.5" /></button>
              {i.status === 'uploading' && <span className="absolute bottom-0 left-0 h-0.5 bg-[hsl(var(--ember))] transition-transform" style={{ width: '100%', transform: `scaleX(${i.progress / 100})`, transformOrigin: 'left' }} />}
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-end gap-2">
        <input ref={inputRef} type="file" multiple hidden accept="image/png,image/jpeg,image/webp,application/pdf,text/plain" onChange={(e) => pick(e.target.files)} />
        <Button type="button" variant="outline" size="icon" aria-label="Anexar arquivo (até 5, 10 MB cada)" data-testid={`button-attach-${channel}`} disabled={send.isPending || up.items.length >= 5} onClick={() => inputRef.current?.click()}><Paperclip className="h-4 w-4" /></Button>
        <label className="sr-only" htmlFor={`composer-${channel}`}>Mensagem em {CHANNEL_TAB[channel]}</label>
        <Textarea id={`composer-${channel}`} data-testid={`input-message-${channel}`} rows={2} maxLength={10000} value={body} disabled={send.isPending}
          onChange={(e) => { setBody(e.target.value); setError(null); }} onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit(); }}
          placeholder={channel === 'mentors' ? 'Nota privada entre mentores…' : 'Escreva para o mentorado…'} className="min-h-[44px] flex-1 resize-y bg-card" />
        <Button type="button" data-testid={`button-send-${channel}`} disabled={!canSend} onClick={submit}><Send className="mr-1.5 h-4 w-4" />{send.isPending ? 'Enviando…' : 'Enviar'}</Button>
      </div>
      {error && <p role="alert" className="mt-2 text-xs text-destructive">Não enviada: {error} Seu texto e anexos foram mantidos — tente de novo.</p>}
      <p className="mt-1.5 text-[10.5px] text-muted-foreground">Ctrl/Cmd + Enter envia. PNG, JPEG, WebP, PDF ou TXT até 10 MB.</p>
    </div>
  );
}
