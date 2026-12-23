import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Loader2, RefreshCw, Video } from 'lucide-react';
import {
  getGetMentoriaStatusQueryKey,
  getListMentoriaTranscriptsQueryKey,
  useApproveMentoriaProposals,
  useDismissMentoriaTranscript,
  useGetMentoriaStatus,
  useListMentoriaTranscripts,
  useListParticipants,
  getListParticipantsQueryKey,
  useProcessMentoriaTranscript,
  useRunMentoriaNow,
  useStartMentoriaMeetOAuth,
  type MentoriaProposal,
  type MentoriaTranscript,
  type MentoriaTranscriptSpeakersItem,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Pill } from '@/components/lume-ui';
import { Sel } from '@/components/dialogs';
import { errMsg, fDateTime } from '@/lib/lume';
import { useToast } from '@/hooks/use-toast';

/**
 * Combinados da mentoria (decisão 008): a Lua lê a transcrição do Meet e propõe os combinados;
 * nada chega ao Iluminado sem a aprovação do mentor. Em grupo, cada um recebe só o que é dele.
 * Reunião sem Iluminado só é lida se o mentor pedir, e fica só com ele.
 */
export function MentoriaCombinados() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { data: status } = useGetMentoriaStatus({ query: { queryKey: getGetMentoriaStatusQueryKey() } });
  const meetOn = Boolean(status?.meetEnabled);
  const { data: transcripts } = useListMentoriaTranscripts(undefined, {
    query: { enabled: meetOn, queryKey: getListMentoriaTranscriptsQueryKey(), refetchInterval: (query) => query.state.data?.some((row) => row.status === 'processing') ? 5000 : false },
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: getListMentoriaTranscriptsQueryKey() });
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const result = params.get('googleMeet');
    if (!result) return;
    if (result === 'connected') toast({ title: 'Transcrições do Meet conectadas', description: 'Agora a Lua consegue ler as mentorias encerradas.' });
    else if (result === 'missing_scope') toast({ title: 'Falta uma permissão', description: 'Na tela do Google, marque a opção de ver as reuniões do Meet e conecte de novo.', variant: 'destructive' });
    else if (result === 'error') toast({ title: 'O Google não concluiu a conexão', description: 'Tente conectar de novo.', variant: 'destructive' });
    params.delete('googleMeet');
    const query = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
    void queryClient.invalidateQueries({ queryKey: getGetMentoriaStatusQueryKey() });
  }, []);

  const connect = useStartMentoriaMeetOAuth({
    mutation: {
      onSuccess: ({ authorizationUrl }) => window.location.assign(authorizationUrl),
      onError: (error) => toast({ title: 'Não foi possível iniciar a conexão', description: errMsg(error), variant: 'destructive' }),
    },
  });
  const run = useRunMentoriaNow();
  const read = useProcessMentoriaTranscript();
  const [reading, setReading] = useState<{ at: number; total: number } | null>(null);
  const [lastProblem, setLastProblem] = useState('');

  /** Finds first, then asks for one reading at a time, so a long meeting never holds the others. */
  const search = async () => {
    setLastProblem('');
    try {
      const found = await run.mutateAsync(undefined);
      refresh();
      for (const [index, id] of found.toRead.entries()) {
        setReading({ at: index + 1, total: found.toRead.length });
        // A reading that fails shows its reason on its own card; the next one goes on.
        await read.mutateAsync({ id, data: {} }).catch(() => undefined);
        refresh();
      }
      const missing = found.failed ? `${found.failed === 1 ? 'Uma reunião o Google não entregou' : `${found.failed} reuniões o Google não entregou`}. ${found.problem ?? ''}`
        : found.withoutCalendar ? `Não consegui conferir os convidados na Agenda, então posso perguntar quem estava. ${found.problem ?? ''}` : '';
      setLastProblem(missing.trim());
      const done = found.toRead.length;
      toast({
        title: done || found.awaiting ? 'Reuniões encontradas' : found.failed ? 'O Google não entregou tudo' : 'Nada novo por enquanto',
        description: done || found.awaiting
          ? [done ? `${done} ${done === 1 ? 'passou' : 'passaram'} pela Lua.` : '', found.awaiting ? `${found.awaiting} esperando você dizer quem estava.` : '', found.unfinished ? 'Pode haver mais: busque de novo.' : ''].filter(Boolean).join(' ')
          : found.failed ? found.problem ?? 'Tente de novo em alguns minutos.'
            : !found.meetings ? 'O Google não mostrou nenhuma reunião encerrada nos últimos 8 dias nesta conta.'
              : found.withoutTranscript === found.meetings ? `Achei ${found.meetings} ${found.meetings === 1 ? 'reunião' : 'reuniões'} dos últimos 8 dias, mas sem transcrição pronta. O Google pode levar alguns minutos depois do fim.`
                : 'As reuniões dos últimos 8 dias com transcrição já passaram por aqui.',
        ...(found.failed && !done && !found.awaiting ? { variant: 'destructive' as const } : {}),
      });
    } catch (error) {
      setLastProblem(errMsg(error));
      toast({ title: 'Não foi possível buscar', description: errMsg(error), variant: 'destructive' });
    } finally {
      setReading(null);
    }
  };
  const searching = run.isPending || Boolean(reading);

  if (!status || !status.configured) return null;
  const pending = transcripts ?? [];

  return (
    <section className="rise mb-5 rounded-xl border border-border bg-card/60 px-4 py-3" data-testid="panel-mentoria">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <Video className="h-4 w-4 shrink-0 text-amber" />
          <div className="min-w-0">
            <p className="text-xs font-medium text-foreground">Combinados da mentoria</p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {meetOn
                ? `A Lua lê a transcrição das mentorias encerradas no Meet e prepara os combinados. Reunião sem Iluminado, só se você pedir. Nada vai para ninguém sem a sua aprovação.${status.automatic ? ' Toda terça, às 8h, ela deixa tudo pronto e avisa você.' : ''}`
                : 'Conecte as transcrições do Meet para a Lua preparar os combinados de cada mentoria. O texto da conversa não fica guardado.'}
              {meetOn && !status.aiEnabled && ' A IA está desligada neste ambiente.'}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {meetOn ? (
            <>
              <Button data-testid="button-mentoria-run" size="sm" variant="outline" disabled={searching} onClick={() => void search()}>
                {searching ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-1.5 h-4 w-4" />}
                {reading ? `Lendo ${reading.at} de ${reading.total}…` : run.isPending ? 'Buscando…' : 'Buscar combinados agora'}
              </Button>
              <Button data-testid="button-mentoria-reconnect" size="sm" variant="ghost" disabled={connect.isPending || searching} onClick={() => connect.mutate(undefined)}>
                Conectar de novo
              </Button>
            </>
          ) : (
            <Button data-testid="button-mentoria-connect" size="sm" disabled={connect.isPending} onClick={() => connect.mutate(undefined)}>
              {connect.isPending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Video className="mr-1.5 h-4 w-4" />}
              Conectar transcrições do Meet
            </Button>
          )}
        </div>
      </div>
      {meetOn && lastProblem && !searching && (
        <p className="mt-3 rounded-md border border-[hsl(var(--amber)/.4)] bg-[hsl(var(--amber)/.08)] px-2.5 py-1.5 text-xs" role="status" data-testid="mentoria-problem">{lastProblem}</p>
      )}
      {meetOn && pending.length > 0 && (
        <div className="mt-3 space-y-3">
          {pending.map((row) => <TranscriptCard key={row.id} row={row} onChanged={refresh} />)}
        </div>
      )}
    </section>
  );
}

type Draft = { selected: boolean; title: string; to: string; dueDate: string; alsoMe: boolean };
type Person = { id: string; name: string };

/** Who receives it, as one choice: 'mentor', 'todos', '' (nobody knows yet) or the Iluminado's id. */
const EVERYONE = 'todos';
const MENTOR = 'mentor';
/** In a meeting read only for the mentor: something someone else will do. */
const FOLLOW = 'acompanhar';
const targetOf = (row: MentoriaTranscript, item: MentoriaProposal) => item.owner === 'mentor' ? MENTOR
  : item.owner === 'acompanhar' ? FOLLOW : item.owner === 'todos' ? EVERYONE
    : item.owner === 'indefinido' ? ''
      : item.participantId ?? row.participantId ?? '';
const todayISO = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
function readingProblem(errorKind: string | null) {
  if (errorKind === 'ia_desligada') return 'A IA está desligada, então a reunião não foi lida.';
  if (errorKind === 'google_desconectado') return 'A conexão com o Google caiu. Use "Conectar de novo", aqui em cima.';
  if (errorKind === 'interrompida') return 'A leitura parou no meio.';
  if (errorKind?.startsWith('google:')) return `O Google não entregou a transcrição (código ${errorKind.slice(7)}).`;
  if (errorKind === 'google') return 'O Google não entregou a transcrição.';
  return 'Não deu para ler esta reunião.';
}
const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

function TranscriptCard({ row, onChanged }: { row: MentoriaTranscript; onChanged: () => void }) {
  const { toast } = useToast();
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  useEffect(() => {
    setDrafts(Object.fromEntries(row.proposals.map((item) => [item.id, {
      // Nobody knows whose it is: it only goes after the mentor chooses.
      selected: !item.likelyDuplicate && item.owner !== 'indefinido', title: item.title, to: targetOf(row, item), dueDate: item.dueDate ?? '', alsoMe: false,
    }])));
  }, [row.id, row.proposals.length]);

  const process = useProcessMentoriaTranscript({
    mutation: { onSuccess: onChanged, onError: (error) => toast({ title: 'Não foi possível ler a mentoria', description: errMsg(error), variant: 'destructive' }) },
  });
  const approve = useApproveMentoriaProposals({
    mutation: {
      onSuccess: (result) => {
        onChanged();
        toast({ title: 'Combinados aprovados', description: row.onlyMe ? `${result.notes} na sua caixa de entrada.` : `${result.tasks} na Entrada ${row.group ? 'dos Iluminados' : 'do Iluminado'} e ${result.notes} na sua caixa de entrada.` });
      },
      onError: (error) => toast({ title: 'Não foi possível aprovar', description: errMsg(error), variant: 'destructive' }),
    },
  });
  const dismiss = useDismissMentoriaTranscript({
    mutation: { onSuccess: onChanged, onError: (error) => toast({ title: 'Não foi possível descartar', description: errMsg(error), variant: 'destructive' }) },
  });
  const busy = process.isPending || approve.isPending || dismiss.isPending;
  const heading = row.onlyMe ? row.meetingTitle || 'Reunião' : row.group ? row.meetingTitle || 'Mentoria em grupo' : row.participantName ? `Mentoria com ${row.participantName}` : row.meetingTitle || 'Reunião';

  const selected = row.proposals.filter((item) => drafts[item.id]?.selected);
  const missingTarget = selected.filter((item) => !drafts[item.id]?.to).length;
  const submit = () => approve.mutate({
    id: row.id,
    data: {
      items: selected.map((item) => {
        const draft = drafts[item.id]!;
        const owner = draft.to === MENTOR || draft.to === EVERYONE || draft.to === FOLLOW ? draft.to : 'iluminado' as const;
        return {
          id: item.id, title: draft.title.trim(), owner, participantId: owner === 'iluminado' ? draft.to : null, dueDate: draft.dueDate || null,
          alsoMe: draft.alsoMe && owner !== MENTOR && owner !== FOLLOW,
        };
      }),
    },
  });
  // Sections follow what the Lua proposed, so an item does not jump away while the mentor is editing it.
  const sections = row.group
    ? [
      { key: '', title: 'Não sei de quem é', hint: 'Escolha a pessoa para poder enviar.' },
      { key: EVERYONE, title: 'Todos', hint: `Vira uma tarefa para cada um dos ${row.people.length} que estavam.` },
      ...row.people.map((person) => ({ key: person.id, title: person.name, hint: '' })),
      { key: MENTOR, title: 'Eu faço', hint: '' },
    ].map((section) => ({ ...section, items: row.proposals.filter((item) => targetOf(row, item) === section.key) })).filter((section) => section.items.length)
    : [{ key: 'um', title: '', hint: '', items: row.proposals }];
  const targets: Record<string, string> = row.onlyMe ? { [MENTOR]: 'Eu faço', [FOLLOW]: 'Acompanhar' } : row.group
    ? { [EVERYONE]: 'Todos', ...Object.fromEntries(row.people.map((person) => [person.id, person.name])), [MENTOR]: 'Eu faço' }
    : { [row.participantId ?? '']: 'Iluminado faz', [MENTOR]: 'Eu faço' };

  return (
    <div className="rounded-lg border border-border/70 bg-background/40 p-3" data-testid={`mentoria-${row.id}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-medium">{heading}</p>
        <span className="text-[11px] text-muted-foreground">{fDateTime(row.meetingStartedAt)}{!row.group && row.participantName && row.meetingTitle ? ` · ${row.meetingTitle}` : ''}</span>
      </div>
      {row.group && <p className="mt-0.5 text-[11px] text-muted-foreground">Estavam: {row.people.map((person) => firstName(person.name)).join(', ')}</p>}

      {row.onlyMe && <p className="mt-0.5 text-[11px] text-muted-foreground">Só para você. Nada vai para as outras pessoas.</p>}

      {row.status === 'queued' && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>Na fila para a Lua ler.</span>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => process.mutate({ id: row.id, data: {} })}>Ler agora</Button>
        </div>
      )}
      {row.status === 'processing' && <p className="mt-2 flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" />A Lua está lendo a transcrição…</p>}
      {row.status === 'no_items' && <p className="mt-2 text-xs text-muted-foreground">A Lua não encontrou combinados nesta reunião.</p>}
      {row.status === 'error' && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>{readingProblem(row.errorKind)}</span>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => process.mutate({ id: row.id, data: {} })}>Tentar de novo</Button>
        </div>
      )}
      {row.truncated && (row.status === 'ready' || row.status === 'no_items') && (
        <p className="mt-2 rounded-md border border-[hsl(var(--amber)/.4)] bg-[hsl(var(--amber)/.08)] px-2.5 py-1.5 text-xs" role="status">
          A reunião foi longa demais, e a Lua não leu o fim. Confira se faltou algum combinado.
        </p>
      )}

      {row.status === 'awaiting_participant' && (
        <WhoWasThere
          row={row}
          busy={busy}
          reading={process.isPending}
          onRead={(data) => process.mutate({ id: row.id, data })}
          onDismiss={() => dismiss.mutate({ id: row.id })}
        />
      )}

      {row.status === 'ready' && (
        <div className="mt-2 space-y-3">
          {sections.map((section) => (
            <section key={section.key || 'nao-sei'} aria-label={section.title || undefined} data-testid={row.group ? `mentoria-section-${section.key || 'nao-sei'}` : undefined}>
              {section.title && (
                <div className="mb-1.5 flex flex-wrap items-baseline gap-x-2">
                  <h3 className={`text-xs font-semibold ${section.key === '' ? 'text-amber' : ''}`}>{section.title}</h3>
                  {section.hint && <span className="text-[11px] text-muted-foreground">{section.hint}</span>}
                </div>
              )}
              <ul className="space-y-2">
                {section.items.map((item) => {
                  const draft = drafts[item.id];
                  if (!draft) return null;
                  const update = (patch: Partial<Draft>) => setDrafts((all) => ({ ...all, [item.id]: { ...draft, ...patch } }));
                  const late = Boolean(draft.dueDate) && draft.dueDate < todayISO();
                  return (
                    <li key={item.id} className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 rounded-md border border-border/50 p-2">
                      <Checkbox className="mt-2" checked={draft.selected} disabled={!draft.to} onCheckedChange={(value) => update({ selected: value === true })} aria-label="Aprovar este combinado" />
                      <div className="min-w-0 space-y-1.5">
                        <Input value={draft.title} maxLength={140} onChange={(event) => update({ title: event.target.value })} className="h-8 bg-card text-sm" aria-label="Combinado" />
                        <div className="flex flex-wrap items-center gap-2">
                          <div className={row.group ? 'w-[190px]' : 'w-[150px]'}>
                            <Sel testId={`select-mentoria-target-${item.id}`} value={draft.to} placeholder="De quem é?" options={targets} onChange={(to) => update({ to, ...(draft.to ? {} : { selected: true }) })} />
                          </div>
                          <Input type="date" value={draft.dueDate} onChange={(event) => update({ dueDate: event.target.value })} className="h-8 w-[150px] bg-card text-xs" aria-label="Prazo" />
                          {!row.onlyMe && draft.to !== MENTOR && (
                            <label className="flex min-h-8 cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
                              <Checkbox data-testid={`check-mentoria-also-me-${item.id}`} checked={draft.alsoMe} onCheckedChange={(value) => update({ alsoMe: value === true })} />
                              Também para mim
                            </label>
                          )}
                          {late && <Pill tone="amber">prazo já passou</Pill>}
                          {item.likelyDuplicate && <Pill tone="amber">parece já existir no quadro</Pill>}
                        </div>
                        {item.note && <p className="text-[11px] text-muted-foreground">{item.note}</p>}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <p className="text-[11px] text-muted-foreground">
              {row.onlyMe
                ? 'Tudo vai para a sua caixa de entrada. "Acompanhar" é o que outra pessoa ficou de fazer.'
                : row.group
                ? 'Cada Iluminado recebe só os dele, na Entrada, e escolhe onde cada um entra no quadro. Os seus vão para a sua caixa de entrada.'
                : 'Os do Iluminado vão para a Entrada dele, e ele escolhe onde cada um entra no quadro. Os seus vão para a sua caixa de entrada.'}
            </p>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => { if (window.confirm('Descartar os combinados desta reunião?')) dismiss.mutate({ id: row.id }); }}>Descartar</Button>
              <Button data-testid={`button-mentoria-approve-${row.id}`} size="sm" disabled={busy || !selected.length || missingTarget > 0 || selected.some((item) => !drafts[item.id]?.title.trim())} onClick={submit}>
                {approve.isPending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-1.5 h-4 w-4" />}
                Aprovar {selected.length} selecionado{selected.length === 1 ? '' : 's'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const TEAM = 'equipe';
const GUEST = 'convidado';
const choiceOf = (speaker: MentoriaTranscriptSpeakersItem) => speaker.role === 'iluminado' ? speaker.participantId ?? '' : speaker.role ?? '';

/** The Lua knows who entered the meeting, but not for sure who each one is. Nothing is read before this answer. */
function WhoWasThere({ row, busy, reading, onRead, onDismiss }: {
  row: MentoriaTranscript;
  busy: boolean;
  reading: boolean;
  onRead: (data: { participantId?: string; onlyMe?: boolean; speakers?: { key: string; role: 'mentor' | 'equipe' | 'iluminado' | 'convidado'; participantId: string | null }[] }) => void;
  onDismiss: () => void;
}) {
  const { data: everyone } = useListParticipants({}, { query: { queryKey: getListParticipantsQueryKey({}) } });
  const [choices, setChoices] = useState<Record<string, string>>(() => Object.fromEntries(row.speakers.map((speaker) => [speaker.key, choiceOf(speaker)])));
  const [chosen, setChosen] = useState(row.candidates[0]?.id ?? '');
  // The invited ones come first: most of the time the answer is there.
  const people: Person[] = [...row.candidates, ...(everyone ?? []).filter((person) => !row.candidates.some((item) => item.id === person.id))];
  const names = Object.fromEntries(people.map((person) => [person.id, person.name]));
  const dismissButton = <Button size="sm" variant="ghost" disabled={busy} onClick={onDismiss}>Não quero ler</Button>;
  const spinner = reading && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />;

  if (!row.speakers.length) {
    return (
      <div className="mt-2 space-y-2">
        <p className="text-xs text-muted-foreground">Não reconheci o Iluminado pelos convidados do evento. Quem estava nesta reunião? A transcrição só é lida depois da sua escolha.</p>
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-[200px]"><Sel testId={`select-mentoria-participant-${row.id}`} value={chosen} onChange={setChosen} options={names} placeholder="Escolha o Iluminado" /></div>
          <Button size="sm" disabled={busy || !chosen} onClick={() => onRead({ participantId: chosen })}>{spinner}Ler esta mentoria</Button>
          {dismissButton}
        </div>
      </div>
    );
  }

  const unsure = row.speakers.filter((speaker) => !speaker.sure);
  const sure = row.speakers.filter((speaker) => speaker.sure);
  const options = { ...names, [TEAM]: 'Equipe da LUME', [GUEST]: 'Convidado (não é Iluminado)', [MENTOR]: 'Sou eu' };
  const values = row.speakers.map((speaker) => choices[speaker.key] ?? '');
  const hasIluminado = values.some((value) => value && ![TEAM, GUEST, MENTOR].includes(value));
  // Whoever has no answer is treated as a guest: their name still stays out of what the AI reads.
  const canReadForMe = !hasIluminado && values.includes(MENTOR);
  const roleOf = (value: string) => value === TEAM || value === GUEST || value === MENTOR ? value as 'equipe' | 'convidado' | 'mentor' : 'iluminado' as const;
  const line = (speaker: MentoriaTranscriptSpeakersItem) => (
    <li key={speaker.key} className="grid items-center gap-x-3 gap-y-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,16rem)]">
      <span className="min-w-0 truncate text-sm">{speaker.name || 'Sem nome no Meet'}</span>
      <Sel testId={`select-mentoria-speaker-${speaker.key.split('/').pop()}`} value={choices[speaker.key] ?? ''} placeholder="Quem é?" options={options} onChange={(value) => setChoices((all) => ({ ...all, [speaker.key]: value }))} />
    </li>
  );
  return (
    <div className="mt-2 space-y-3" data-testid={`mentoria-who-${row.id}`}>
      <p className="text-xs text-muted-foreground">
        {unsure.length === 1 ? 'Falta confirmar uma pessoa' : `Falta confirmar ${unsure.length} pessoas`} que {unsure.length === 1 ? 'entrou' : 'entraram'} pelo Meet. A conversa só é lida depois da sua resposta.
      </p>
      <ul className="space-y-2.5">{unsure.map(line)}</ul>
      {sure.length > 0 && (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer py-1">Já reconheci {sure.length}: {sure.map((speaker) => firstName(speaker.participantId ? names[speaker.participantId] ?? speaker.name : speaker.name)).join(', ')}</summary>
          <ul className="mt-2 space-y-2.5 text-foreground">{sure.map(line)}</ul>
        </details>
      )}
      {!hasIluminado && (
        <p className="text-xs text-muted-foreground">
          Foi uma reunião sem Iluminado? {canReadForMe ? 'A Lua pode ler só para você: nada vai para as outras pessoas.' : 'Marque qual dessas pessoas é você para a Lua ler só para você.'}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {!hasIluminado && (
          <Button
            size="sm"
            data-testid={`button-mentoria-only-me-${row.id}`}
            disabled={busy || !canReadForMe}
            onClick={() => onRead({ onlyMe: true, speakers: row.speakers.map((speaker) => ({ key: speaker.key, role: roleOf(choices[speaker.key] || GUEST), participantId: null })) })}
          >{spinner}Ler só para mim</Button>
        )}
        {hasIluminado && <Button
          size="sm"
          data-testid={`button-mentoria-confirm-${row.id}`}
          disabled={busy || values.some((value) => !value)}
          onClick={() => onRead({ speakers: row.speakers.map((speaker) => {
            const value = choices[speaker.key]!;
            const role = roleOf(value);
            return { key: speaker.key, role, participantId: role === 'iluminado' ? value : null };
          }) })}
        >{spinner}Confirmar e ler</Button>}
        {dismissButton}
      </div>
    </div>
  );
}
