import { useRef, useState } from 'react';
import { ImagePlus, RotateCw, X } from 'lucide-react';
import { useListMindsetResults, getListMindsetResultsQueryKey, type ParticipantFile } from '@workspace/api-client-react';
import { useQueryClient } from '@tanstack/react-query';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState, Field } from '@/components/lume-ui';
import { useToast } from '@/hooks/use-toast';
import { fDate } from '@/lib/lume';
import { CHANNEL_AUDIENCE, checkFile } from '@/lib/follow-up';
import { PrivateImage, usePrivateFileUrl, useOpenPrivateFile } from './private-file';
import { useStagedUploads } from './use-staged-uploads';

function Enlarged({ file, onClose }: { file: ParticipantFile | null; onClose: () => void }) {
  const { url, isLoading, isError, refetch } = usePrivateFileUrl(file?.id ?? '', !!file);
  const open = useOpenPrivateFile();
  return (
    <Dialog open={!!file} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[94dvh] overflow-y-auto border-border bg-popover sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="font-display text-2xl font-normal">{file?.testName ?? file?.name}</DialogTitle>
          <DialogDescription>{file ? `${file.name} · enviado por ${file.author} em ${fDate(file.createdAt, "dd/MM/yyyy 'às' HH:mm")}` : ''}</DialogDescription>
        </DialogHeader>
        {isError ? <ErrorState message="Não foi possível carregar esta imagem. Seu acesso pode ter mudado." onRetry={() => refetch()} />
          : isLoading || !url ? <Skeleton className="aspect-[4/3] w-full rounded-xl bg-secondary/70" /> : <img src={url} alt={`Resultado: ${file?.testName ?? file?.name}`} className="w-full rounded-xl" />}
        {file && <Button variant="outline" onClick={() => open(file)}>Baixar</Button>}
      </DialogContent>
    </Dialog>
  );
}

export function MindsetGallery({ participantId }: { participantId: string }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const { data, isLoading, isError, refetch } = useListMindsetResults(participantId, { query: { queryKey: getListMindsetResultsQueryKey(participantId) } });
  const up = useStagedUploads(participantId, 'mindset');
  const [testName, setTestName] = useState('');
  const [view, setView] = useState<ParticipantFile | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const pick = async (f?: File) => {
    if (inputRef.current) inputRef.current.value = '';
    if (!f) return;
    const bad = checkFile(f, true);
    if (bad) { toast({ title: f.name, description: bad, variant: 'destructive' }); return; }
    const name = testName.trim();
    const done = await up.add(f, name);
    if (done) { toast({ title: 'Resultado guardado', description: name }); setTestName(''); void qc.invalidateQueries({ queryKey: getListMindsetResultsQueryKey(participantId) }); }
  };

  return (
    <div className="space-y-4">
      <div className="panel p-4">
        <p className="mb-3 text-xs text-muted-foreground">{CHANNEL_AUDIENCE.mindset}</p>
        <div className="grid items-end gap-3 sm:grid-cols-[1fr_auto]">
          <Field label="Nome do teste (obrigatório)"><Input data-testid="input-mindset-test" value={testName} maxLength={150} onChange={(e) => setTestName(e.target.value)} placeholder="Ex.: Big Five, Predominância cerebral" /></Field>
          <Button data-testid="button-upload-mindset" disabled={!testName.trim()} onClick={() => inputRef.current?.click()}><ImagePlus className="mr-1.5 h-4 w-4" />Enviar imagem</Button>
        </div>
        <input ref={inputRef} type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={(e) => pick(e.target.files?.[0])} />
        {up.items.filter((i) => i.status !== 'done').map((i) => (
          <div key={i.key} className="mt-3 flex items-center gap-2 text-xs" aria-live="polite">
            <span className="min-w-0 flex-1 truncate">{i.file.name}</span>
            {i.status === 'uploading'
              ? <><div className="h-1.5 w-32 overflow-hidden rounded-full bg-secondary"><div className="h-full w-full origin-left bg-[hsl(var(--ember))]" style={{ transform: `scaleX(${i.progress / 100})` }} /></div><span className="font-mono">{i.progress}%</span></>
              : <><span className="text-destructive">{i.error}</span><Button size="sm" variant="ghost" onClick={async () => { if (await up.retry(i.key)) { toast({ title: 'Resultado guardado' }); void qc.invalidateQueries({ queryKey: getListMindsetResultsQueryKey(participantId) }); } }}><RotateCw className="mr-1 h-3.5 w-3.5" />Tentar</Button></>}
            <button type="button" aria-label="Descartar" onClick={() => up.remove(i.key)}><X className="h-3.5 w-3.5" /></button>
          </div>
        ))}
      </div>
      {isLoading ? <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="aspect-[4/3] rounded-xl bg-secondary/70" />)}</div>
        : isError ? <ErrorState onRetry={() => refetch()} />
        : !data?.length ? <EmptyState title="Nenhum resultado enviado">Quando o iluminado concluir um teste externo, envie aqui a imagem do resultado com o nome do teste.</EmptyState>
        : (
          <ul className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {data.map((f) => (
              <li key={f.id}>
                <button type="button" onClick={() => setView(f)} data-testid={`button-mindset-${f.id}`} className="lift block w-full overflow-hidden rounded-xl border border-border bg-card text-left">
                  <PrivateImage file={f} className="aspect-[4/3] w-full" alt={`Resultado: ${f.testName ?? f.name}`} />
                  <div className="p-2.5"><div className="truncate text-sm">{f.testName ?? f.name}</div><div className="font-mono text-[10px] text-muted-foreground">{fDate(f.createdAt, 'dd/MM/yyyy')} · {f.author}</div></div>
                </button>
              </li>
            ))}
          </ul>
        )}
      <Enlarged file={view} onClose={() => setView(null)} />
    </div>
  );
}
