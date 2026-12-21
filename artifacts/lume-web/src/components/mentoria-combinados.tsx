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
  type MentoriaTranscript,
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
 * nada chega ao Iluminado sem a aprovação do mentor.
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
  const run = useRunMentoriaNow({
    mutation: {
      onSuccess: (result) => {
        refresh();
        toast({
          title: result.found ? 'Mentorias encontradas' : 'Nada novo por enquanto',
          description: result.found
            ? `${result.processed} lida(s) pela Lua${result.awaiting ? `, ${result.awaiting} esperando você dizer quem é o Iluminado` : ''}.`
            : 'Nenhuma mentoria dos últimos 3 dias com transcrição pronta que ainda não tenha sido lida. O Google pode levar alguns minutos depois do fim da reunião.',
        });
      },
      onError: (error) => toast({ title: 'Não foi possível buscar', description: errMsg(error), variant: 'destructive' }),
    },
  });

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
                ? `A Lua lê a transcrição do Meet das mentorias encerradas e prepara os combinados. Nada vai para o Iluminado sem a sua aprovação.${status.automatic ? ' Ela confere sozinha a cada 30 minutos.' : ''}`
                : 'Conecte as transcrições do Meet para a Lua preparar os combinados de cada mentoria. O texto da conversa não fica guardado.'}
              {meetOn && !status.aiEnabled && ' A IA está desligada neste ambiente.'}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {meetOn ? (
            <Button data-testid="button-mentoria-run" size="sm" variant="outline" disabled={run.isPending} onClick={() => run.mutate(undefined)}>
              {run.isPending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-1.5 h-4 w-4" />}
              Buscar combinados agora
            </Button>
          ) : (
            <Button data-testid="button-mentoria-connect" size="sm" disabled={connect.isPending} onClick={() => connect.mutate(undefined)}>
              {connect.isPending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Video className="mr-1.5 h-4 w-4" />}
              Conectar transcrições do Meet
            </Button>
          )}
        </div>
      </div>
      {meetOn && pending.length > 0 && (
        <div className="mt-3 space-y-3">
          {pending.map((row) => <TranscriptCard key={row.id} row={row} onChanged={refresh} />)}
        </div>
      )}
    </section>
  );
}

type Draft = { selected: boolean; title: string; owner: 'iluminado' | 'mentor'; dueDate: string };

function TranscriptCard({ row, onChanged }: { row: MentoriaTranscript; onChanged: () => void }) {
  const { toast } = useToast();
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [chosen, setChosen] = useState(row.candidates[0]?.id ?? '');
  useEffect(() => {
    setDrafts(Object.fromEntries(row.proposals.map((item) => [item.id, {
      selected: !item.likelyDuplicate, title: item.title, owner: item.owner, dueDate: item.dueDate ?? '',
    }])));
  }, [row.id, row.proposals.length]);

  const process = useProcessMentoriaTranscript({
    mutation: { onSuccess: onChanged, onError: (error) => toast({ title: 'Não foi possível ler a mentoria', description: errMsg(error), variant: 'destructive' }) },
  });
  const approve = useApproveMentoriaProposals({
    mutation: {
      onSuccess: (result) => {
        onChanged();
        toast({ title: 'Combinados aprovados', description: `${result.tasks} na Entrada do Iluminado e ${result.notes} na sua caixa de entrada.` });
      },
      onError: (error) => toast({ title: 'Não foi possível aprovar', description: errMsg(error), variant: 'destructive' }),
    },
  });
  const dismiss = useDismissMentoriaTranscript({
    mutation: { onSuccess: onChanged, onError: (error) => toast({ title: 'Não foi possível descartar', description: errMsg(error), variant: 'destructive' }) },
  });
  const busy = process.isPending || approve.isPending || dismiss.isPending;
  const when = fDateTime(row.meetingStartedAt);
  const heading = row.participantName ? `Mentoria com ${row.participantName}` : row.meetingTitle || 'Mentoria';

  const needsChoice = row.status === 'awaiting_participant';
  // Every visible participant is offered when the invitation pointed to nobody.
  const { data: everyone } = useListParticipants({}, { query: { enabled: needsChoice && !row.candidates.length, queryKey: getListParticipantsQueryKey({}) } });
  const options = row.candidates.length
    ? Object.fromEntries(row.candidates.map((c) => [c.id, c.name]))
    : Object.fromEntries((everyone ?? []).map((p) => [p.id, p.name]));
  useEffect(() => {
    if (!chosen && everyone?.[0]) setChosen(everyone[0].id);
  }, [everyone, chosen]);

  const selected = row.proposals.filter((item) => drafts[item.id]?.selected);
  const submit = () => approve.mutate({
    id: row.id,
    data: {
      items: selected.map((item) => {
        const draft = drafts[item.id]!;
        return { id: item.id, title: draft.title.trim(), owner: draft.owner, dueDate: draft.dueDate || null };
      }),
    },
  });

  return (
    <div className="rounded-lg border border-border/70 bg-background/40 p-3" data-testid={`mentoria-${row.id}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-medium">{heading}</p>
        <span className="text-[11px] text-muted-foreground">{when}{row.participantName && row.meetingTitle ? ` · ${row.meetingTitle}` : ''}</span>
      </div>

      {row.status === 'processing' && <p className="mt-2 flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" />A Lua está lendo a transcrição…</p>}
      {row.status === 'no_items' && <p className="mt-2 text-xs text-muted-foreground">A Lua não encontrou combinados nesta mentoria.</p>}
      {row.status === 'error' && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>{row.errorKind === 'ia_desligada' ? 'A IA está desligada, então a mentoria não foi lida.' : row.errorKind === 'google_desconectado' ? 'A conexão com o Google caiu. Conecte de novo.' : 'Não deu para ler esta mentoria.'}</span>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => process.mutate({ id: row.id, data: {} })}>Tentar de novo</Button>
        </div>
      )}

      {needsChoice && (
        <div className="mt-2 space-y-2">
          <p className="text-xs text-muted-foreground">Não reconheci o Iluminado pelos convidados do evento. Quem estava nesta mentoria? A transcrição só é lida depois da sua escolha.</p>
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-[200px]"><Sel testId={`select-mentoria-participant-${row.id}`} value={chosen} onChange={setChosen} options={options} /></div>
            <Button size="sm" disabled={busy || !chosen} onClick={() => process.mutate({ id: row.id, data: { participantId: chosen } })}>
              {process.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}Ler esta mentoria
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => dismiss.mutate({ id: row.id })}>Não é mentoria</Button>
          </div>
        </div>
      )}

      {row.status === 'ready' && (
        <div className="mt-2 space-y-2">
          <ul className="space-y-2">
            {row.proposals.map((item) => {
              const draft = drafts[item.id];
              if (!draft) return null;
              const update = (patch: Partial<Draft>) => setDrafts((all) => ({ ...all, [item.id]: { ...draft, ...patch } }));
              return (
                <li key={item.id} className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 rounded-md border border-border/50 p-2">
                  <Checkbox className="mt-2" checked={draft.selected} onCheckedChange={(value) => update({ selected: value === true })} aria-label="Aprovar este combinado" />
                  <div className="min-w-0 space-y-1.5">
                    <Input value={draft.title} maxLength={140} onChange={(event) => update({ title: event.target.value })} className="h-8 bg-card text-sm" aria-label="Combinado" />
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="w-[150px]"><Sel value={draft.owner} onChange={(value) => update({ owner: value as Draft['owner'] })} options={{ iluminado: 'Iluminado faz', mentor: 'Eu faço' }} /></div>
                      <Input type="date" value={draft.dueDate} onChange={(event) => update({ dueDate: event.target.value })} className="h-8 w-[150px] bg-card text-xs" aria-label="Prazo" />
                      {item.likelyDuplicate && <Pill tone="amber">parece já existir no quadro</Pill>}
                    </div>
                    {item.note && <p className="text-[11px] text-muted-foreground">{item.note}</p>}
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <p className="text-[11px] text-muted-foreground">Os do Iluminado vão para a Entrada dele, e ele escolhe onde cada um entra no quadro. Os seus vão para a sua caixa de entrada.</p>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => { if (window.confirm('Descartar os combinados desta mentoria?')) dismiss.mutate({ id: row.id }); }}>Descartar</Button>
              <Button data-testid={`button-mentoria-approve-${row.id}`} size="sm" disabled={busy || !selected.length || selected.some((item) => !drafts[item.id]?.title.trim())} onClick={submit}>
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
