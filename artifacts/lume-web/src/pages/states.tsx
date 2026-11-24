import { Link } from 'wouter';
import { Flame } from '@/components/lume-ui';
import { useMode } from '@/lib/lume';

export function NoAccess() {
  const { base } = useMode();
  return (
    <div className="flex min-h-[60dvh] flex-col items-center justify-center text-center">
      <Flame className="h-12 w-12 opacity-50" lit={false} />
      <h1 className="font-display mt-4 text-3xl">Esta área não está no seu caminho</h1>
      <p className="mt-2 max-w-md text-sm text-muted-foreground">Seu papel na Central não dá acesso a esta página. Se acha que deveria, fale com a administração.</p>
      <Link href={base} className="mt-5 rounded-full border border-border px-4 py-2 text-sm hover:border-[hsl(var(--ember)/.5)]">Voltar ao início</Link>
    </div>
  );
}
