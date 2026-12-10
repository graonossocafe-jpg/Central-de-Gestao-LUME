import { useEffect, useState } from 'react';
import { format } from 'date-fns';
import { useRegisterMentoring, useGetMe, type Enrollment } from '@workspace/api-client-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Field } from '@/components/lume-ui';
import { Sel } from '@/components/dialogs';
import { useMutationFeedback, uuid, fDate } from '@/lib/lume';
import type { Channel } from '@/lib/follow-up';
import { ChannelPicker } from './audience';

export function RegisterMentoringDialog({ open, onOpenChange, participantId, enrollments, defaultEnrollmentId }: { open: boolean; onOpenChange: (o: boolean) => void; participantId: string; enrollments: Enrollment[]; defaultEnrollmentId?: string | null }) {
  const fb = useMutationFeedback();
  const { data: me } = useGetMe();
  const reg = useRegisterMentoring();
  const individualEnrollments = enrollments.filter((e) => e.sessionsTotal > 0 && (e.productId === 'circulo' || e.productId === 'black'));
  const [requestId, setRequestId] = useState('');
  const [f, setF] = useState({ title: 'Sessão individual', enrollmentId: '', startsAt: '', duration: '60', comment: '' });
  const [channel, setChannel] = useState<Channel | ''>('');
  useEffect(() => {
    if (!open) return;
    setRequestId((r) => r || uuid());
     setF((s) => (s.comment ? s : { title: 'Sessão individual', enrollmentId: individualEnrollments.find((e) => e.id === defaultEnrollmentId)?.id ?? individualEnrollments[0]?.id ?? '', startsAt: format(new Date(), "yyyy-MM-dd'T'HH:mm"), duration: '60', comment: '' }));
  }, [open, defaultEnrollmentId, enrollments]);
  const set = (k: keyof typeof f) => (v: string) => setF((s) => ({ ...s, [k]: v }));
  const dur = Number(f.duration);
  const valid = f.title.trim() && f.enrollmentId && f.startsAt && dur >= 10 && dur <= 480 && f.comment.trim() && channel;
  const submit = () => {
    if (!valid || !channel) return;
    reg.mutate({ id: participantId, data: { title: f.title.trim(), enrollmentId: f.enrollmentId, startsAt: new Date(f.startsAt).toISOString(), duration: dur, comment: f.comment.trim(), channel, requestId } }, {
      onSuccess: () => { fb.done('Mentoria registrada', 'Contagem de sessões atualizada.'); setRequestId(''); setF((s) => ({ ...s, comment: '' })); setChannel(''); onOpenChange(false); },
      onError: fb.fail,
    });
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto border-border bg-popover sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="font-display text-2xl font-normal">Registrar mentoria</DialogTitle>
          <DialogDescription>Uma sessão individual já realizada. Registrada em nome de <strong className="text-foreground" data-testid="text-mentoring-author">{me?.name ?? '—'}</strong> — a autoria vem da sua conta.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <Field label="Título"><Input data-testid="input-mentoring-title" value={f.title} maxLength={250} onChange={(e) => set('title')(e.target.value)} /></Field>
          <Field label="Matrícula" hint={individualEnrollments.length ? undefined : 'Somente Círculo e Black têm créditos de sessões individuais.'}>
            <Sel testId="select-mentoring-enrollment" value={f.enrollmentId} onChange={set('enrollmentId')} placeholder="Escolha a matrícula"
              options={Object.fromEntries(individualEnrollments.map((e) => [e.id, `${e.productName} · ${fDate(e.ecosystemStart, 'MM/yyyy')}–${fDate(e.ecosystemEnd, 'MM/yyyy')} · ${e.sessionsDone}/${e.sessionsTotal}`]))} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Data e hora"><Input type="datetime-local" data-testid="input-mentoring-start" value={f.startsAt} onChange={(e) => set('startsAt')(e.target.value)} /></Field>
            <Field label="Duração (10–480 min)"><Input type="number" min={10} max={480} data-testid="input-mentoring-duration" value={f.duration} onChange={(e) => set('duration')(e.target.value)} /></Field>
          </div>
          <Field label="Comentário da sessão (obrigatório)"><Textarea data-testid="input-mentoring-comment" rows={4} maxLength={10000} value={f.comment} onChange={(e) => set('comment')(e.target.value)} /></Field>
          <div><div className="eyebrow mb-2">Quem vê este comentário</div><ChannelPicker value={channel} onChange={setChannel} idPrefix="mentoring" /></div>
        </div>
        <DialogFooter className="gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button data-testid="button-save-mentoring" disabled={!valid || reg.isPending} onClick={submit}>{reg.isPending ? 'Registrando…' : 'Registrar mentoria'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
