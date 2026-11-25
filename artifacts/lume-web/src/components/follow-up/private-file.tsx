import { useEffect, useState } from 'react';
import { Download, FileText, ImageOff } from 'lucide-react';
import { useDownloadParticipantFile, getDownloadParticipantFileQueryKey, downloadParticipantFile, type ParticipantFile } from '@workspace/api-client-react';
import { Skeleton } from '@/components/ui/skeleton';
import { useToast } from '@/hooks/use-toast';
import { errMsg } from '@/lib/lume';
import { fSize } from '@/lib/follow-up';

/** Fetches a private file as blob through the authenticated client and exposes a revocable object URL. */
export function usePrivateFileUrl(id: string, enabled = true) {
  const q = useDownloadParticipantFile(id, { query: { enabled: enabled && !!id, queryKey: getDownloadParticipantFileQueryKey(id), staleTime: Infinity, refetchInterval: false }, request: { responseType: 'blob' } });
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!q.data) { setUrl(null); return; }
    const u = URL.createObjectURL(q.data);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [q.data]);
  return { url, isLoading: q.isLoading, isError: q.isError, refetch: q.refetch };
}

export function PrivateImage({ file, className, alt }: { file: ParticipantFile; className?: string; alt?: string }) {
  const { url, isLoading, isError } = usePrivateFileUrl(file.id);
  if (isLoading) return <Skeleton className={`${className} bg-secondary/70`} />;
  if (isError || !url) return (
    <span role="img" aria-label="Prévia indisponível" className={`${className} flex flex-col items-center justify-center gap-1 bg-secondary/40 text-[11px] text-muted-foreground`}>
      <ImageOff className="h-4 w-4" />Sem prévia
    </span>
  );
  return <img src={url} alt={alt ?? file.name} className={`${className} object-cover`} />;
}

export function useOpenPrivateFile() {
  const { toast } = useToast();
  return async (file: ParticipantFile) => {
    try {
      const blob = await downloadParticipantFile(file.id, { responseType: 'blob' });
      const u = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = u; a.download = file.name; a.rel = 'noopener';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(u), 30_000);
    } catch (e) { toast({ title: 'Não foi possível abrir o arquivo', description: errMsg(e), variant: 'destructive' }); }
  };
}

export function FileChip({ file }: { file: ParticipantFile }) {
  const open = useOpenPrivateFile();
  const isImg = file.contentType.startsWith('image/');
  return (
    <button type="button" onClick={() => open(file)} data-testid={`button-file-${file.id}`}
      className="group flex max-w-[260px] items-center gap-2.5 rounded-xl border border-border bg-background/40 p-1.5 pr-3 text-left transition-colors hover:border-[hsl(var(--amber)/.45)]">
      {isImg ? <PrivateImage file={file} className="h-10 w-10 shrink-0 rounded-lg" /> : <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-secondary"><FileText className="h-4 w-4 text-amber" /></span>}
      <span className="min-w-0"><span className="block truncate text-xs">{file.name}</span><span className="block font-mono text-[10px] text-muted-foreground">{fSize(file.size)} · baixar</span></span>
      <Download className="h-3.5 w-3.5 shrink-0 text-muted-foreground group-hover:text-amber" />
    </button>
  );
}
