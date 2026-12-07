import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, CircleAlert, ClipboardList, FileUp, History, RotateCw, ShieldCheck, Upload, X } from 'lucide-react';
import {
  getGetGameImportPreviewQueryKey, getGetGameQueryKey, getListGameImportsQueryKey, getListParticipantsQueryKey,
  useConfirmGameImport, useCreateGameImportPreview, useGetGame, useGetGameImportPreview, useGetMe,
  useListGameImports, useListParticipants, useUpdateGameImportPreview,
  type GameImportPreviewRow, type GameImportRowDecision, type GameImportSource, type GetGamePeriod,
} from '@workspace/api-client-react';
import { EmptyState, ErrorState, Initials, ListSkeleton, PageHeader, Pill, ProductBadge, Section } from '@/components/lume-ui';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

const PERIODS: Record<GetGamePeriod, string> = { round: 'Rodadas', monthly: 'Mensal', yearly: 'Anual', perpetual: 'Acumulado' };
const ROUND_STATUS: Record<string, { label: string; tone: 'ok' | 'amber' | 'muted' }> = {
  verified: { label: 'Verificada', tone: 'ok' },
  partial: { label: 'Apuração parcial', tone: 'amber' },
  in_progress: { label: 'Em apuração', tone: 'muted' },
};
const STATUS_LABEL: Record<string, string> = {
  new: 'Novo', duplicate: 'Duplicado', conflict: 'Divergência', unlinked: 'Sem vínculo', pending: 'Pendente', invalid: 'Inválido',
};
const STATUS_TONE: Record<string, 'ok' | 'amber' | 'danger' | 'muted' | 'ember'> = {
  new: 'ok', duplicate: 'muted', conflict: 'amber', unlinked: 'danger', pending: 'amber', invalid: 'danger',
};

type ParsedRow = {
  key: string; source: GameImportSource; sourceFile: string; rowNumber: number; date: string | null;
  participantName: string; activity: string; points: number | null; reference: string | null; mention: string | null;
  roundKey: string | null; entryType: 'activity' | 'official_aggregate' | 'opening_balance'; openingYear: number | null;
};
type SourceFile = { source: GameImportSource; file: File };
type RowDraft = { points: string; date: string; reason: string };

function normalizeHeader(value: string) {
  return value.trim().toLocaleLowerCase('pt-BR').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
}

function splitDelimited(text: string, delimiter: string): string[][] {
  const output: string[][] = [];
  let row: string[] = [], value = '', quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (char === '"') {
      if (quoted && text[i + 1] === '"') { value += '"'; i += 1; }
      else quoted = !quoted;
    } else if (char === delimiter && !quoted) {
      row.push(value.trim()); value = '';
    } else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && text[i + 1] === '\n') i += 1;
      row.push(value.trim());
      if (row.some((cell) => cell.length)) output.push(row);
      row = []; value = '';
    } else value += char;
  }
  row.push(value.trim());
  if (row.some((cell) => cell.length)) output.push(row);
  return output;
}

function parseDate(raw: string | undefined): string | null {
  if (!raw?.trim()) return null;
  const value = raw.trim();
  const br = value.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{2,4})$/);
  if (br) {
    const year = br[3].length === 2 ? `20${br[3]}` : br[3];
    const iso = `${year}-${br[2].padStart(2, '0')}-${br[1].padStart(2, '0')}`;
    const parsed = new Date(`${iso}T00:00:00.000Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso ? iso : null;
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  const iso = parsed.toISOString().slice(0, 10);
  return value.match(/^\d{4}-\d{2}-\d{2}$/) && !iso.startsWith(value) ? null : iso;
}

async function readImportFile(file: File, source: GameImportSource): Promise<ParsedRow[]> {
  const text = (await file.text()).replace(/^\uFEFF/, '');
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const delimiter = firstLine.includes('\t') ? '\t' : (firstLine.match(/,/g)?.length ?? 0) >= (firstLine.match(/;/g)?.length ?? 0) ? ',' : ';';
  const grid = splitDelimited(text, delimiter);
  if (grid.length < 2) throw new Error(`${file.name}: não encontramos registros após o cabeçalho.`);
  const headers = grid[0].map(normalizeHeader);
  const find = (...names: string[]) => headers.findIndex((header) => names.includes(header));
  const columns = {
    date: find('data', 'date', 'dia', 'datadaatividade'),
    participant: find('participante', 'nome', 'iluminado', 'pessoa', 'participant', 'name'),
    activity: find('atividade', 'acao', 'acao', 'evento', 'descricao', 'activity', 'description'),
     points: find('pontos', 'ponto', 'pontuacao', 'points', 'score'),
    reference: find('referencia', 'reference', 'ref', 'id', 'protocolo'),
    mention: find('mencao', 'mencionado', 'indicacaodamencao', 'mencaoindicada', 'mention', 'marcacao', 'marcado'),
     round: find('rodada', 'round', 'roundkey', 'chavedarodada'),
    type: find('tipo', 'tipodelancamento', 'entrytype'),
    openingYear: find('anoabertura', 'openingyear', 'ano'),
  };
  if (columns.participant < 0 || columns.activity < 0 || columns.date < 0 || columns.points < 0) {
    throw new Error(`${file.name}: inclua cabeçalhos de data, participante, atividade e pontos.`);
  }
  const cell = (row: string[], index: number) => index < 0 ? '' : (row[index] ?? '').trim();
  const parsePoints = (raw: string) => {
    if (!raw) return null;
    const trimmed = raw.trim().replace(/[^\d,.-]/g, '');
    const normalized = trimmed.includes(',') && trimmed.includes('.')
      ? trimmed.replace(/\./g, '').replace(',', '.')
      : trimmed.includes(',')
        ? trimmed.replace(',', '.')
        : /^\d{1,3}(\.\d{3})+$/.test(trimmed)
          ? trimmed.replace(/\./g, '')
          : trimmed;
    const n = Number(normalized.replace(/[^\d.-]/g, ''));
    return Number.isInteger(n) ? n : null;
  };
  return grid.slice(1).map((row, index) => {
    const activity = cell(row, columns.activity);
    const kind = normalizeHeader(cell(row, columns.type));
    const opening = ['openingbalance', 'saldodeabertura', 'abertura'].includes(kind) || /saldo de abertura/i.test(activity);
    const aggregate = ['officialaggregate', 'agregadooficial', 'totalagregadomensal', 'totalhistorico'].includes(kind);
    const openingYear = Number(cell(row, columns.openingYear));
    const round = cell(row, columns.round);
    return {
      key: `${source}:${file.name}:${index + 2}`, source, sourceFile: file.name, rowNumber: index + 2,
      date: parseDate(cell(row, columns.date)), participantName: cell(row, columns.participant), activity,
      points: parsePoints(cell(row, columns.points)), reference: cell(row, columns.reference) || null,
      mention: cell(row, columns.mention) || null, roundKey: round || null,
      entryType: opening ? 'opening_balance' : aggregate ? 'official_aggregate' : 'activity',
      openingYear: opening && Number.isInteger(openingYear) && openingYear >= 2000 ? openingYear : null,
    };
  });
}

function formatPoints(points: number) {
  return new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 }).format(points);
}

function formatDate(value: string | null | undefined) {
  if (!value) return 'Sem data';
  const parsed = new Date(`${value.slice(0, 10)}T12:00:00`);
  return Number.isNaN(parsed.getTime()) ? value : new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short' }).format(parsed);
}

function formatMonthReference(value: string) {
  const parsed = new Date(`${value}-01T12:00:00`);
  return Number.isNaN(parsed.getTime()) ? value : new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' }).format(parsed);
}

function RowReview({
  row, previewId, allParticipants, saveDecision, saveMapping, saveNameGroup, nameGroupCount, pending,
}: {
  row: GameImportPreviewRow; previewId: string; allParticipants: { id: string; name: string; productId: string; status: string }[];
  saveDecision: (decision: GameImportRowDecision) => void;
  saveMapping: (rowKey: string, participantId: string) => void;
  saveNameGroup: (rowKey: string, participantId: string) => void;
  nameGroupCount: number;
  pending: boolean;
}) {
  const [draft, setDraft] = useState<RowDraft>({
    points: String(row.approvedPoints ?? row.points ?? row.existingPoints ?? ''),
    date: (row.approvedDate ?? row.date ?? row.existingDate ?? '').slice(0, 10),
    reason: '',
  });
  const [legacyName, setLegacyName] = useState(row.leaderboardName ?? row.participantName);
  const [existingEntryId, setExistingEntryId] = useState(row.existingEntryId ?? row.existingOptions?.[0]?.id ?? '');
  useEffect(() => {
    setExistingEntryId(row.existingEntryId ?? row.existingOptions?.[0]?.id ?? '');
  }, [row.key, row.existingEntryId, row.existingOptions?.length]);
  useEffect(() => {
    setLegacyName(row.leaderboardName ?? row.participantName);
  }, [row.key, row.leaderboardName, row.participantName]);
  const choices = row.participantOptions.length ? row.participantOptions : allParticipants;
  const needsDecision = ['new', 'duplicate', 'conflict', 'unlinked', 'pending'].includes(row.status);
  const canCorrect = row.status === 'conflict' && Boolean(row.existingOptions?.length);
  const canAcceptAsNew = row.status === 'new' || (row.status === 'conflict' && !row.existingOptions?.length);
  const canAcceptAsLegacy = row.status === 'unlinked' || (row.status === 'conflict' && !row.existingOptions?.length);
  const openingBalance = row.entryType === 'opening_balance';
  return (
    <article className="rounded-xl border border-border/80 bg-background/40 p-3 md:p-4" data-testid={`import-row-${previewId}-${row.key}`}>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Pill tone={STATUS_TONE[row.status] ?? 'muted'}>{STATUS_LABEL[row.status] ?? row.status}</Pill>
            <span className="text-xs text-muted-foreground">{row.source === 'official' ? 'Arquivo oficial' : 'WhatsApp'} · linha {row.rowNumber}</span>
            {row.entryType === 'opening_balance' && <Pill>Saldo de abertura · fora do mensal</Pill>}
            {row.entryType === 'official_aggregate' && <Pill>Agregado oficial · sem decomposição em check-ins</Pill>}
            {row.decision === 'accept_legacy' && <Pill>Nome legado · sem vínculo com conta</Pill>}
          </div>
          <h4 className="mt-2 font-medium">{row.participantName || 'Participante não informado'}</h4>
          <p className="mt-0.5 text-sm text-muted-foreground">{row.activity || 'Atividade não informada'}</p>
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span>Data: {formatDate(row.date)}</span><span>Pontos informados: {row.points === null ? '—' : formatPoints(row.points)}</span>
            {row.reference && <span>Referência: {row.reference}</span>}{row.mention && <span>Menção: {row.mention}</span>}
            {row.roundKey && <span>Rodada: {row.roundKey}</span>}
          </div>
          {row.note && <p className="mt-2 flex items-start gap-1.5 text-xs text-amber"><CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />{row.note}</p>}
          {!!row.existingOptions?.length && <div className="mt-2 rounded-lg border border-[hsl(var(--amber)/.22)] bg-[hsl(var(--amber)/.045)] px-3 py-2 text-xs text-muted-foreground">
            {row.existingOptions.length > 1 ? 'Mais de um lançamento pode corresponder a esta linha.' : 'Lançamento relacionado'}
            {row.existingOptions.length === 1 && <> · {formatDate(row.existingOptions[0]?.date)} · {formatPoints(row.existingOptions[0]?.points ?? 0)} pontos</>}
          </div>}
        </div>
        <div className="font-mono text-lg tabular-nums text-amber">{row.points === null ? '—' : formatPoints(row.points)}</div>
      </div>
      {needsDecision && <div className="mt-3 grid gap-2 border-t border-border/70 pt-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <label className="text-xs text-muted-foreground">Vincular ao cadastro existente
              <select data-testid={`select-map-${row.key}`} disabled={pending} value={row.participantId ?? ''} onChange={(event) => saveMapping(row.key, event.target.value)} className="mt-1 h-10 w-full rounded-md border border-input bg-card px-3 text-sm text-foreground">
            <option value="">Sem vínculo — manter pendente</option>
            {choices.map((participant) => <option key={participant.id} value={participant.id}>{participant.name} · {participant.productId}</option>)}
          </select>
          </label>
          {row.participantId && row.participantName.trim() && nameGroupCount > 1 && row.participantOptions.length === 1 && <Button type="button" size="sm" variant="ghost" disabled={pending} data-testid={`button-map-group-${row.key}`} onClick={() => saveNameGroup(row.key, row.participantId!)}>Aplicar às {nameGroupCount} linhas deste nome</Button>}
        {canAcceptAsLegacy && <div className="flex flex-wrap items-end gap-2 rounded-lg border border-border/60 bg-card/40 p-2">
          <label className="min-w-44 flex-1 text-xs text-muted-foreground">Manter no placar como nome legado
            <Input aria-label={`Nome legado de ${row.participantName}`} data-testid={`input-legacy-name-${row.key}`} value={legacyName} onChange={(event) => setLegacyName(event.target.value)} className="mt-1 h-9" maxLength={200} />
          </label>
          <Button size="sm" variant="outline" disabled={pending || !legacyName.trim() || row.points === null} data-testid={`button-accept-legacy-${row.key}`} onClick={() => saveDecision({ rowKey: row.key, action: 'accept_legacy', leaderboardName: legacyName.trim() })}><Check className="mr-1.5 h-3.5 w-3.5" />Manter sem vincular conta</Button>
        </div>}
        <div className="flex flex-wrap items-end gap-2">
          {canAcceptAsNew && <Button size="sm" variant="outline" disabled={pending || !row.participantId || row.points === null} data-testid={`button-accept-${row.key}`} onClick={() => saveDecision({ rowKey: row.key, action: 'accept_new' })}><Check className="mr-1.5 h-3.5 w-3.5" />{row.status === 'conflict' ? 'Tratar como novo' : 'Aceitar novo'}</Button>}
          {(row.status === 'duplicate' || row.status === 'conflict') && <Button size="sm" variant="outline" disabled={pending} data-testid={`button-ignore-${row.key}`} onClick={() => saveDecision({ rowKey: row.key, action: 'ignore_duplicate' })}><X className="mr-1.5 h-3.5 w-3.5" />Não reaplicar</Button>}
          {canCorrect && (row.status === 'conflict' || row.status === 'duplicate') && <>
            {(row.existingOptions?.length ?? 0) > 1 && <label className="w-full text-xs text-muted-foreground">Lançamento a corrigir
              <select data-testid={`select-existing-${row.key}`} value={existingEntryId} disabled={pending} onChange={(event) => setExistingEntryId(event.target.value)} className="mt-1 h-10 w-full rounded-md border border-input bg-card px-3 text-sm text-foreground">
                {row.existingOptions?.map((option) => <option key={option.id} value={option.id}>{option.activity} · {formatDate(option.date)} · {formatPoints(option.points)} pts · {option.origin}</option>)}
              </select>
            </label>}
            <Input aria-label="Pontos corrigidos" data-testid={`input-correct-points-${row.key}`} type="number" value={draft.points} onChange={(e) => setDraft({ ...draft, points: e.target.value })} className="h-9 w-24" placeholder="Pontos" />
            <Input aria-label="Data corrigida" data-testid={`input-correct-date-${row.key}`} type="date" value={draft.date} disabled={openingBalance} onChange={(e) => setDraft({ ...draft, date: e.target.value })} className="h-9 w-36" />
            <Input aria-label="Motivo da correção" data-testid={`input-correct-reason-${row.key}`} value={draft.reason} onChange={(e) => setDraft({ ...draft, reason: e.target.value })} className="h-9 min-w-32 flex-1" placeholder="Motivo da correção oficial" />
            <Button size="sm" disabled={pending || !draft.reason.trim() || (!openingBalance && !draft.date) || draft.points === '' || !existingEntryId} data-testid={`button-correct-${row.key}`} onClick={() => saveDecision({ rowKey: row.key, action: 'correct_existing', existingEntryId, acceptedPoints: Number(draft.points), acceptedDate: openingBalance ? null : draft.date, reason: draft.reason.trim() })}>Registrar correção</Button>
          </>}
          {row.status !== 'duplicate' && <Button size="sm" variant="ghost" disabled={pending || row.decision === 'pending'} data-testid={`button-pend-${row.key}`} onClick={() => saveDecision({ rowKey: row.key, action: 'pending' })}>Deixar pendente</Button>}
        </div>
      </div>}
    </article>
  );
}

export default function Game() {
  const [period, setPeriod] = useState<GetGamePeriod>('round');
  const [roundReference, setRoundReference] = useState<string>();
  const [monthReference, setMonthReference] = useState<string>();
  const [yearReference, setYearReference] = useState<string>();
  const [files, setFiles] = useState<Partial<Record<GameImportSource, File>>>({});
  const [previewId, setPreviewId] = useState('');
  const [errorText, setErrorText] = useState('');
  const [notice, setNotice] = useState('');
  const [reviewed, setReviewed] = useState(false);
  const [onceActivities, setOnceActivities] = useState<string[]>([]);
  const [mappings, setMappings] = useState<Record<string, string>>({});
  const [decisions, setDecisions] = useState<Record<string, GameImportRowDecision>>({});
  const [tab, setTab] = useState<'ranking' | 'imports'>('ranking');
  const me = useGetMe();
  const canManage = me.data?.role === 'admin' || me.data?.role === 'operational';
  const params = {
    period,
    ...(period === 'round' && roundReference ? { reference: roundReference } : {}),
    ...(period === 'monthly' && monthReference ? { reference: monthReference } : {}),
    ...(period === 'yearly' && yearReference ? { reference: yearReference } : {}),
  };
  const game = useGetGame(params, { query: { queryKey: getGetGameQueryKey(params) } });
  const participantParams = {};
  const participantsQuery = useListParticipants(participantParams, { query: { enabled: canManage, queryKey: getListParticipantsQueryKey(participantParams) } });
  const imports = useListGameImports({ query: { enabled: canManage, queryKey: getListGameImportsQueryKey() } });
  const preview = useGetGameImportPreview(previewId, { query: { enabled: !!previewId, queryKey: getGetGameImportPreviewQueryKey(previewId) } });
  const createPreview = useCreateGameImportPreview();
  const updatePreview = useUpdateGameImportPreview();
  const confirmImport = useConfirmGameImport();
  const queryClient = useQueryClient();
  const participants = participantsQuery.data ?? [];
  const detail = preview.data;
  const onceOptions = useMemo(() => [...new Set((detail?.rows ?? []).filter((row) => row.entryType === 'activity').map((row) => row.activity).filter(Boolean))].sort(), [detail?.rows]);
  const disabledRoundActivities = useMemo(() => onceActivities.filter((activity) => (detail?.rows ?? []).some((row) => row.entryType === 'activity' && row.activity === activity && !row.roundKey)), [detail?.rows, onceActivities]);
  useEffect(() => {
    if (game.data?.period === 'round' && !roundReference &&
      game.data.availableRounds.some((round) => round.key === game.data?.reference)) {
      setRoundReference(game.data.reference);
    }
    if (game.data?.period === 'monthly' && !monthReference) setMonthReference(game.data.reference);
    if (game.data?.period === 'yearly' && !yearReference) setYearReference(game.data.reference);
  }, [game.data?.period, game.data?.reference, monthReference, yearReference, roundReference]);
  useEffect(() => {
    if (!detail) return;
    setMappings(Object.fromEntries(detail.participantMappings.map((mapping) => [mapping.rowKey, mapping.participantId])));
    setDecisions(Object.fromEntries(detail.rowDecisions.map((decision) => [decision.rowKey, decision])));
    setOnceActivities(detail.oncePerRoundActivities);
  }, [detail?.id, detail?.version]);

  const updateServer = (nextMappings: Record<string, string>, nextDecisions: Record<string, GameImportRowDecision>, nextOnce: string[]) => {
    if (!previewId || !detail || updatePreview.isPending) return;
    setReviewed(false);
    updatePreview.mutate({
      id: previewId,
      data: {
        version: detail.version,
        participantMappings: Object.entries(nextMappings).filter(([, participantId]) => participantId).map(([rowKey, participantId]) => ({ rowKey, participantId })),
        rowDecisions: Object.values(nextDecisions),
        oncePerRoundActivities: nextOnce,
      },
    }, {
      onSuccess: async () => {
        setErrorText('');
        await queryClient.invalidateQueries({ queryKey: getGetGameImportPreviewQueryKey(previewId) });
      },
      onError: async () => {
        setErrorText('Não foi possível salvar a revisão. Recarregue a prévia antes de confirmar.');
        await queryClient.invalidateQueries({ queryKey: getGetGameImportPreviewQueryKey(previewId) });
      },
    });
  };
  const mapRow = (rowKey: string, participantId: string) => {
    const next = { ...mappings, [rowKey]: participantId };
    const nextDecisions = { ...decisions };
    if (participantId) delete nextDecisions[rowKey];
    setMappings(next);
    setDecisions(nextDecisions);
    updateServer(next, nextDecisions, onceActivities);
  };
  const mapNameGroup = (rowKey: string, participantId: string) => {
    const sourceRow = detail?.rows.find((row) => row.key === rowKey);
    if (!sourceRow?.participantName.trim()) return;
    const next = { ...mappings };
    for (const row of detail?.rows ?? []) {
      if (row.source === sourceRow.source && row.sourceFile === sourceRow.sourceFile &&
        normalizeHeader(row.participantName) === normalizeHeader(sourceRow.participantName)) {
        next[row.key] = participantId;
      }
    }
    setMappings(next);
    updateServer(next, decisions, onceActivities);
  };
  const decideRow = (decision: GameImportRowDecision) => {
    const next = { ...decisions, [decision.rowKey]: decision };
    const nextMappings = { ...mappings };
    if (decision.action === 'accept_legacy') {
      delete nextMappings[decision.rowKey];
      setMappings(nextMappings);
    }
    setDecisions(next);
    updateServer(nextMappings, next, onceActivities);
  };
  const toggleOnce = (activity: string) => {
    const next = onceActivities.includes(activity) ? onceActivities.filter((item) => item !== activity) : [...onceActivities, activity];
    setOnceActivities(next);
    updateServer(mappings, decisions, next);
  };
  const beginPreview = async () => {
    setErrorText(''); setNotice(''); setReviewed(false);
    if (!files.official && !files.whatsapp) { setErrorText('Selecione ao menos um arquivo para preparar a prévia. Para conciliar as origens, carregue os dois.'); return; }
    try {
      const fileInputs = await Promise.all((['official', 'whatsapp'] as const)
        .filter((source) => files[source])
        .map(async (source) => ({ source, fileName: files[source]!.name, rows: await readImportFile(files[source]!, source) })));
      const response = await createPreview.mutateAsync({ data: { files: fileInputs } });
      setPreviewId(response.id); setMappings({}); setDecisions({}); setOnceActivities([]);
      setNotice('Prévia criada. Revise cada classificação antes de confirmar.');
    } catch (error) {
      setErrorText(error instanceof Error ? error.message : 'Não foi possível preparar os arquivos.');
    }
  };
  const confirm = () => {
    if (!detail || !reviewed || updatePreview.isPending) return;
    confirmImport.mutate({ id: detail.id, data: { version: detail.version, acceptNew: true } }, {
      onSuccess: async (result) => {
        setNotice(`Conciliação confirmada: ${result.appliedRows} lançamentos aplicados, ${result.duplicates} duplicados e ${result.pendingRows} pendentes. ${formatPoints(result.pointsApplied)} pontos aplicados.`);
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: getGetGameQueryKey() }),
          queryClient.invalidateQueries({ queryKey: getListGameImportsQueryKey() }),
          queryClient.invalidateQueries({ queryKey: getGetGameImportPreviewQueryKey(detail.id) }),
        ]);
      },
      onError: () => setErrorText('A confirmação não foi concluída. Os lançamentos não foram marcados como aplicados; revise e tente novamente.'),
    });
  };
  if (me.isLoading) return <ListSkeleton rows={4} />;
  if (me.isError || !me.data) return <ErrorState message="Não foi possível confirmar seu acesso ao Game." onRetry={() => me.refetch()} />;

  return <div>
    <PageHeader eyebrow="LUME Game · acompanhamento" title="Pontos com rastreabilidade" lead={canManage ? 'Consulte o ranking da Central e concilie as origens antes de qualquer lançamento.' : 'Consulte seus pontos e o ranking do LUME Game sem sair da Central.'} />

    {canManage && <div className="mb-5 flex gap-2 border-b border-border" role="tablist" aria-label="Áreas do Game">
      <button type="button" role="tab" aria-selected={tab === 'ranking'} data-testid="tab-game-ranking" onClick={() => setTab('ranking')} className={cn('border-b-2 px-3 py-3 text-sm', tab === 'ranking' ? 'border-[hsl(var(--ember))] text-foreground' : 'border-transparent text-muted-foreground')}>Placar e operação</button>
      <button type="button" role="tab" aria-selected={tab === 'imports'} data-testid="tab-game-imports" onClick={() => setTab('imports')} className={cn('flex items-center gap-2 border-b-2 px-3 py-3 text-sm', tab === 'imports' ? 'border-[hsl(var(--ember))] text-foreground' : 'border-transparent text-muted-foreground')}><History className="h-4 w-4" />Histórico</button>
    </div>}

    {(!canManage || tab === 'ranking') && <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div><p className="eyebrow">Placar da Central</p><p className="mt-1 text-sm text-muted-foreground">Rodadas oficiais e atividades validadas, sem estimar check-ins.</p></div>
        <div className="flex rounded-full border border-border p-0.5" role="group" aria-label="Período do ranking">
          {(Object.keys(PERIODS) as GetGamePeriod[]).map((key) => <button type="button" key={key} data-testid={`period-${key}`} aria-pressed={period === key} onClick={() => setPeriod(key)} className={cn('rounded-full px-3 py-1.5 text-xs transition-colors', period === key ? 'bg-secondary text-foreground' : 'text-muted-foreground hover:text-foreground')}>{PERIODS[key]}</button>)}
        </div>
      </div>
      {period === 'round' && game.data && game.data.availableRounds.length > 0 && <div className="mb-4 space-y-1.5">
        <label className="flex w-fit items-center gap-2 text-xs text-muted-foreground">
          Rodada
          <select
            data-testid="select-game-round"
            aria-label="Rodada do ranking"
            value={roundReference ?? game.data.reference}
            onChange={(event) => setRoundReference(event.target.value)}
            className="h-9 max-w-[min(75vw,26rem)] rounded-md border border-input bg-card px-3 text-sm text-foreground"
          >
            {game.data.availableRounds.map((round) => (
              <option key={round.key} value={round.key}>
                {round.label} · {ROUND_STATUS[round.status]?.label ?? round.status} · {formatPoints(round.points)} pts
              </option>
            ))}
          </select>
        </label>
        <p className="text-[11px] text-muted-foreground">O início é exclusivo e o dia final é inclusivo; o dia de virada não se repete.</p>
      </div>}
      {period === 'round' && game.data && game.data.availableRounds.length === 0 && <p className="mb-4 text-xs text-muted-foreground">Nenhuma rodada foi importada neste espaço.</p>}
      {(period === 'monthly' || period === 'yearly') && game.data && <label className="mb-4 flex w-fit items-center gap-2 text-xs text-muted-foreground">
        {period === 'monthly' ? 'Mês do ranking' : 'Ano do ranking'}
        <select
          data-testid={`select-game-reference-${period}`}
          aria-label={period === 'monthly' ? 'Mês do ranking' : 'Ano do ranking'}
          value={period === 'monthly' ? (monthReference ?? game.data.reference) : (yearReference ?? game.data.reference)}
          onChange={(event) => period === 'monthly' ? setMonthReference(event.target.value) : setYearReference(event.target.value)}
          className="h-9 rounded-md border border-input bg-card px-3 text-sm text-foreground"
        >
          {(period === 'monthly' ? game.data.availableMonths : game.data.availableYears).map((value) => <option key={value} value={value}>{period === 'monthly' ? formatMonthReference(value) : value}</option>)}
        </select>
      </label>}
      {game.isLoading ? <ListSkeleton rows={5} /> : game.isError || !game.data ? <ErrorState onRetry={() => game.refetch()} message="Não foi possível carregar o placar conciliado." /> : <div className="grid gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(290px,.9fr)]">
        <Section
          title={period === 'round'
            ? `Ranking da rodada · ${game.data.availableRounds.find((round) => round.key === game.data.reference)?.label ?? 'aguardando importação'}`
            : `Ranking ${PERIODS[period].toLocaleLowerCase('pt-BR')} · ${period === 'monthly' ? formatMonthReference(game.data.reference) : period === 'yearly' ? game.data.reference : 'Todo o histórico'}`}
          aside={<div className="flex items-center gap-2"><Pill>{game.data.ranking.length} participantes</Pill>{period === 'round' && (() => {
            const status = game.data.availableRounds.find((round) => round.key === game.data.reference)?.status;
            return status ? <Pill tone={ROUND_STATUS[status]?.tone ?? 'muted'}>{ROUND_STATUS[status]?.label ?? status}</Pill> : null;
          })()}</div>}
        >
          {game.data.ranking.length === 0 ? <EmptyState title="Ainda não há pontos conciliados">A pontuação depende da conciliação dos arquivos pela Gestão. Nenhum ponto foi estimado ou simulado.</EmptyState> :
            <ol className="space-y-1.5" data-testid="ranking-list">{game.data.ranking.map((row) => <li key={row.participantId} className="flex items-center gap-3 rounded-lg border-b border-border/40 px-2 py-3 last:border-0" data-testid={`ranking-entry-${row.participantId}`}>
              <span className="font-display w-7 text-xl text-gold">{row.position}</span><Initials name={row.name} size={34} /><span className="min-w-0 flex-1 truncate text-sm font-medium">{row.name}</span>{row.productId && <ProductBadge id={row.productId} />}<span className="font-mono text-sm tabular-nums" data-testid={`ranking-points-${row.participantId}`}>{formatPoints(row.points)}</span>
            </li>)}</ol>}
        </Section>
        {canManage && <Section title="Conciliação" aside={<Pill tone="amber">Gestão</Pill>}>
          <div className="rounded-xl border border-[hsl(var(--amber)/.28)] bg-[hsl(var(--amber)/.055)] p-4">
            <div className="flex items-start gap-3"><ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-amber" /><div><p className="text-sm font-semibold">Totais históricos e atividades ficam identificados</p><p className="mt-1 text-xs leading-relaxed text-muted-foreground">Agregados oficiais pertencem à rodada indicada e não viram check-ins. A deduplicação usa participante, data e atividade, inclusive entre origens.</p></div></div>
          </div>
          <div className="mt-3 rounded-xl border border-[hsl(var(--amber)/.24)] bg-[hsl(var(--amber)/.04)] p-3" data-testid="game-pending-points">
            <p className="text-sm font-semibold">Pendências fora do placar</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">14.700 pontos aguardam conferência e não estão incluídos: 5.900 de 05/11 a 09/11 aguardando confirmação do corte, 2.300 do dia 04/11 e 6.500 de contatos por identificar. Nenhum nome não confirmado ou conteúdo privado é exibido aqui.</p>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {(['official', 'whatsapp'] as const).map((source) => <label key={source} className="flex min-h-28 cursor-pointer flex-col justify-center rounded-xl border border-dashed border-border bg-background/35 p-4 transition-colors hover:border-[hsl(var(--ember)/.5)]" data-testid={`upload-card-${source}`}>
              <span className="flex items-center gap-2 text-sm font-semibold"><FileUp className="h-4 w-4 text-amber" />{source === 'official' ? 'Arquivo oficial' : 'Arquivo do WhatsApp'}</span>
              <span className="mt-1 text-xs text-muted-foreground">CSV ou TSV · data, participante, atividade e pontos</span>
              <span className="mt-2 truncate text-xs text-foreground">{files[source]?.name ?? 'Selecionar arquivo'}</span>
              <input data-testid={`input-file-${source}`} className="sr-only" type="file" accept=".csv,.tsv,text/csv,text/tab-separated-values" onChange={(event) => { setFiles({ ...files, [source]: event.target.files?.[0] }); setPreviewId(''); }} />
            </label>)}
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <p className="max-w-lg text-xs leading-relaxed text-muted-foreground">Carregue uma origem ou as duas para comparar. Referência e menção são preservadas quando disponíveis; arquivos e nomes brutos ficam restritos à Gestão.</p>
            <Button disabled={createPreview.isPending} data-testid="button-create-game-preview" onClick={beginPreview}><Upload className="mr-2 h-4 w-4" />{createPreview.isPending ? 'Preparando…' : 'Preparar conciliação'}</Button>
          </div>
          {errorText && <p role="alert" data-testid="game-error-message" className="mt-3 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive-foreground">{errorText}</p>}
          {notice && <p role="status" data-testid="game-status-message" className="mt-3 rounded-lg border border-[hsl(150_30%_40%/.35)] bg-[hsl(150_30%_40%/.08)] p-3 text-sm text-[hsl(150_35%_68%)]">{notice}</p>}
        </Section>}
      </div>}

      {game.data && <Section title="Histórico de rodadas">
        {!game.data.availableRounds.length ? <EmptyState title="Nenhuma rodada registrada">As rodadas aparecerão após uma conciliação validada.</EmptyState> :
          <div className="space-y-2">{game.data.availableRounds.map((round) => (
            <article key={round.key} className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-border/70 bg-background/35 p-3" data-testid={`public-game-round-history-${round.key}`}>
              <div className="min-w-0 flex-1"><p className="text-sm font-semibold">{round.label}</p><p className="mt-1 text-xs text-muted-foreground">{round.participants} participantes · {round.status === 'verified' ? 'dados verificados' : round.status === 'partial' ? 'apuração parcial' : 'em apuração'}</p></div>
              <Pill tone={ROUND_STATUS[round.status]?.tone ?? 'muted'}>{ROUND_STATUS[round.status]?.label ?? round.status}</Pill>
              <span className="font-mono text-sm tabular-nums text-amber">{formatPoints(round.points)} pts</span>
              <Button size="sm" variant="outline" aria-label={`Abrir rodada ${round.label}`} onClick={() => { setTab('ranking'); setPeriod('round'); setRoundReference(round.key); }}>Abrir rodada</Button>
            </article>
          ))}</div>}
      </Section>}

      {canManage && previewId && <section className="mt-5 space-y-4" data-testid="game-import-review">
        {preview.isLoading ? <ListSkeleton rows={4} /> : preview.isError || !detail ? <ErrorState onRetry={() => preview.refetch()} message="Não foi possível carregar a prévia desta conciliação." /> : <>
          <Section title="Revisão da importação" aside={<Pill tone={detail.status === 'confirmed' ? 'ok' : 'amber'}>{detail.status === 'confirmed' ? 'Confirmada' : `Versão ${detail.version}`}</Pill>}>
            <div className="mb-4 flex flex-wrap gap-2">{detail.files.map((file) => <Pill key={`${file.source}-${file.fileName}`}>{file.source === 'official' ? 'Oficial' : 'WhatsApp'} · {file.fileName} · {file.rowCount} linhas</Pill>)}</div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
              {[
                ['Novos', detail.summary.newRows], ['Duplicados', detail.summary.duplicates], ['Divergências', detail.summary.conflicts],
                ['Sem vínculo', detail.summary.unlinked], ['Pendentes', detail.summary.pending + detail.summary.invalid], ['Soma prevista', `${formatPoints(detail.summary.pointsToApply)} pts`],
              ].map(([label, value]) => <div key={label} className="rounded-lg border border-border/70 bg-background/40 p-3"><span className="eyebrow !text-[9px]">{label}</span><p className="mt-1 font-mono text-lg tabular-nums" data-testid={`preview-total-${String(label).toLowerCase().replaceAll(' ', '-')}`}>{value}</p></div>)}
            </div>
            <div className="mt-4 rounded-xl border border-border/70 bg-background/35 p-3">
              <p className="mb-2 flex items-center gap-2 text-xs font-semibold"><ClipboardList className="h-4 w-4 text-amber" />Soma prevista por participante</p>
              {detail.summary.byParticipant.length ? <div className="divide-y divide-border/60">{detail.summary.byParticipant.map((total) => <div key={total.participantId ?? total.participantName} className="flex flex-wrap items-center gap-2 py-2 text-sm" data-testid={`preview-person-total-${total.participantId ?? normalizeHeader(total.participantName)}`}><span className="min-w-0 flex-1 truncate">{total.participantName}</span><span className="text-xs text-muted-foreground">{total.newRows} novos · {total.pendingRows} pendentes</span><span className="font-mono tabular-nums text-amber">{formatPoints(total.points)} pts</span></div>)}</div> : <p className="text-xs text-muted-foreground">A soma aparecerá após a classificação das linhas.</p>}
            </div>
            {onceOptions.length > 0 && <div className="mt-4 rounded-xl border border-border/70 p-3">
              <p className="text-sm font-semibold">Regra de uma vez por rodada</p><p className="mt-1 text-xs text-muted-foreground">Marque apenas atividades cuja regra oficial exija esse limite. Linhas sem Rodada ficam pendentes; os demais registros válidos ainda podem ser confirmados.</p>
              <div className="mt-2 flex flex-wrap gap-2">{onceOptions.map((activity) => <label key={activity} className="inline-flex items-center gap-2 rounded-full border border-border px-3 py-1.5 text-xs"><input type="checkbox" disabled={updatePreview.isPending} data-testid={`checkbox-once-per-round-${normalizeHeader(activity)}`} checked={onceActivities.includes(activity)} onChange={() => toggleOnce(activity)} />{activity}</label>)}</div>
              {disabledRoundActivities.length > 0 && <p role="status" className="mt-2 text-xs text-amber">Linhas sem Rodada permanecerão pendentes: {disabledRoundActivities.join(', ')}.</p>}
            </div>}
            {detail.status === 'preview' && <div className="mt-4 flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
              <label className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground"><input type="checkbox" data-testid="checkbox-reviewed-import" checked={reviewed} onChange={(event) => setReviewed(event.target.checked)} className="mt-0.5" /><span>Revisei novos, duplicados, divergências, vínculos e soma prevista. Pendências permanecem sem pontuar.</span></label>
              <Button disabled={!reviewed || updatePreview.isPending || confirmImport.isPending} data-testid="button-confirm-game-import" onClick={confirm}>{confirmImport.isPending ? 'Confirmando…' : 'Confirmar conciliação'}</Button>
            </div>}
          </Section>
          <Section title="Linhas para decisão" aside={<span className="text-xs text-muted-foreground">{detail.rows.length} registros</span>}>
            <div className="mb-3 flex items-start gap-2 rounded-lg border border-[hsl(var(--amber)/.2)] bg-[hsl(var(--amber)/.045)] p-3 text-xs leading-relaxed text-muted-foreground"><CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber" />Nomes iguais nunca são associados automaticamente; homônimos exigem decisão por linha. Se o vínculo não for inequívoco, mantenha o nome público como legado, sem criar conta. Corrigir lançamento exige motivo, data e pontos revisados.</div>
            {detail.rows.length === 0 ? <EmptyState title="Nenhuma linha na prévia">Verifique os arquivos selecionados e tente preparar novamente.</EmptyState> : <div className="space-y-3">{detail.rows.map((row) => {
              const nameGroupCount = detail.rows.filter((candidate) =>
                candidate.source === row.source && candidate.sourceFile === row.sourceFile &&
                normalizeHeader(candidate.participantName) === normalizeHeader(row.participantName),
              ).length;
              return <RowReview key={row.key} row={{ ...row, participantId: mappings[row.key] ?? row.participantId }} previewId={detail.id} allParticipants={participants} pending={updatePreview.isPending} saveMapping={mapRow} saveNameGroup={mapNameGroup} nameGroupCount={nameGroupCount} saveDecision={decideRow} />;
            })}</div>}
          </Section>
        </>}
      </section>}
    </>}

    {canManage && tab === 'imports' && <>
      <Section title="Histórico de rodadas">
        {!game.data?.availableRounds.length ? <EmptyState title="Nenhuma rodada registrada">As rodadas aparecerão após uma conciliação validada.</EmptyState> : <div className="space-y-2">{game.data.availableRounds.map((round) => (
          <article key={round.key} className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-border/70 bg-background/35 p-3" data-testid={`game-round-history-${round.key}`}>
            <div className="min-w-0 flex-1"><p className="text-sm font-semibold">{round.label}</p><p className="mt-1 text-xs text-muted-foreground">{round.participants} participantes · {round.status === 'verified' ? 'dados verificados' : round.status === 'partial' ? 'somente o lote validado' : 'em apuração'}</p></div>
            <Pill tone={ROUND_STATUS[round.status]?.tone ?? 'muted'}>{ROUND_STATUS[round.status]?.label ?? round.status}</Pill>
            <span className="font-mono text-sm tabular-nums text-amber">{formatPoints(round.points)} pts</span>
            <Button size="sm" variant="outline" data-testid={`button-open-round-${round.key}`} onClick={() => { setTab('ranking'); setPeriod('round'); setRoundReference(round.key); }}>Abrir rodada</Button>
          </article>
        ))}</div>}
      </Section>
      <Section title="Histórico de conciliações" aside={<Button variant="ghost" size="sm" data-testid="button-refresh-game-history" onClick={() => imports.refetch()}><RotateCw className="mr-1.5 h-3.5 w-3.5" />Atualizar</Button>}>
      {imports.isLoading ? <ListSkeleton rows={4} /> : imports.isError ? <ErrorState onRetry={() => imports.refetch()} message="Não foi possível carregar o histórico de lotes." /> : !imports.data?.length ? <EmptyState title="Nenhuma conciliação registrada">Lotes confirmados e totais aparecerão aqui. Linhas e nomes brutos não são exibidos no histórico.</EmptyState> : <div className="space-y-2">{imports.data.map((batch) => <article key={batch.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-border/70 bg-background/35 p-3" data-testid={`game-import-batch-${batch.id}`}>
        <div className="min-w-0 flex-1"><p className="text-sm font-semibold">{new Intl.DateTimeFormat('pt-BR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(batch.createdAt))}</p><p className="mt-1 text-xs text-muted-foreground">Responsável: {batch.createdByName} · {batch.status}</p></div>
        <span className="text-xs text-muted-foreground">{batch.appliedRows}/{batch.totalRows} aplicados</span><span className="text-xs text-muted-foreground">{batch.pendingRows} pendentes</span><span className="font-mono text-sm tabular-nums text-amber">{formatPoints(batch.pointsApplied)} pts</span>
         <Button size="sm" variant="outline" data-testid={`button-open-batch-${batch.id}`} onClick={() => { setPreviewId(batch.id); setTab('ranking'); setReviewed(false); }}>{batch.status === 'preview' ? 'Retomar prévia' : 'Ver conciliação'}</Button>
      </article>)}</div>}
      </Section>
    </>}
  </div>;
}
