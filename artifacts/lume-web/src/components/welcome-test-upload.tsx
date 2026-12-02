import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, ImagePlus, Upload } from 'lucide-react';
import { getGetWelcomeQueryKey, useCompleteWelcomeTestUpload, useRequestWelcomeTestUpload, type WelcomeTestResult } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { fSize, putWithProgress } from '@/lib/follow-up';

type TestKey = 'big-five' | 'predominance';
const MAX_BYTES = 10 * 1024 * 1024;
const TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MIME_BY_EXTENSION: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };

export function WelcomeTestUpload({ testKey, title, result }: { testKey: TestKey; title: string; result: WelcomeTestResult | null }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();
  const request = useRequestWelcomeTestUpload();
  const complete = useCompleteWelcomeTestUpload();
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');

  const upload = async (file?: File) => {
    if (!file) return;
    setError('');
    const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
    const contentType = file.type || MIME_BY_EXTENSION[extension] || '';
    if (!TYPES.has(contentType)) {
      setError('Escolha uma captura PNG, JPEG ou WebP.');
      return;
    }
    if (file.size < 1 || file.size > MAX_BYTES) {
      setError('A imagem precisa ter até 10 MB.');
      return;
    }
    setBusy(true);
    setProgress(0);
    try {
      const prepared = await request.mutateAsync({
        testKey,
        data: { name: file.name.slice(0, 180), size: file.size, contentType: contentType as 'image/png' | 'image/jpeg' | 'image/webp' },
      });
      await putWithProgress(prepared.uploadUrl, file, setProgress);
      await complete.mutateAsync({ testKey });
      await queryClient.invalidateQueries({ queryKey: getGetWelcomeQueryKey() });
    } catch {
      setError('Não foi possível enviar a captura. Confira o formato e tente novamente.');
    } finally {
      setBusy(false);
      setProgress(0);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  return <div className="mt-4 rounded-xl border border-border bg-background/55 p-3" data-testid={`welcome-result-upload-${testKey}`}>
    <input
      ref={inputRef}
      className="sr-only"
      type="file"
      accept="image/png,image/jpeg,image/webp"
      onChange={(event) => { void upload(event.target.files?.[0]); }}
      disabled={busy}
      aria-label={`Selecionar captura do resultado de ${title}`}
    />
    {result ? <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
      <a href={result.downloadUrl} target="_blank" rel="noreferrer" className="block shrink-0 rounded-lg border border-border bg-black/20 p-1" aria-label={`Abrir captura de ${title}`}>
        <img src={result.downloadUrl} alt={`Resultado enviado: ${title}`} className="h-24 w-36 rounded-md object-contain" />
      </a>
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 text-sm font-medium text-[hsl(145_50%_72%)]"><Check className="h-4 w-4" />Resultado enviado</p>
        <p className="mt-1 truncate text-xs text-muted-foreground">{result.name} · {fSize(result.size)}</p>
        <p className="mt-1 text-xs text-muted-foreground">{new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(result.uploadedAt))}</p>
      </div>
      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => inputRef.current?.click()} data-testid={`button-replace-result-${testKey}`}>
        <ImagePlus className="mr-2 h-4 w-4" />{busy ? `Enviando ${progress}%` : 'Trocar print'}
      </Button>
    </div> : <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div><p className="flex items-center gap-2 text-sm font-medium"><Upload className="h-4 w-4 text-amber" />Envie a captura final</p><p className="mt-1 text-xs text-muted-foreground">PNG, JPEG ou WebP · até 10 MB</p></div>
      <Button type="button" size="sm" disabled={busy} onClick={() => inputRef.current?.click()} data-testid={`button-upload-result-${testKey}`}>
        <ImagePlus className="mr-2 h-4 w-4" />{busy ? `Enviando ${progress}%` : 'Escolher print'}
      </Button>
    </div>}
    {busy && <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-secondary" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}><div className="h-full bg-[hsl(var(--ember))] transition-[width] duration-200" style={{ width: `${progress}%` }} /></div>}
    {error && <p className="mt-2 text-xs text-destructive-foreground" role="alert" data-testid={`error-result-upload-${testKey}`}>{error}</p>}
  </div>;
}
