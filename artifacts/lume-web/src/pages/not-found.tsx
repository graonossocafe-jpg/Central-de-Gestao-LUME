import { Link } from 'wouter';
import { Flame } from '@/components/lume-ui';

export default function NotFound() {
  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center px-6 text-center">
      <Flame className="h-16 w-16 opacity-50" lit={false} />
      <div className="eyebrow mt-6">Erro 404</div>
      <h1 className="font-display mt-2 text-4xl">Aqui não tem luz acesa</h1>
      <p className="mt-2 max-w-sm text-sm text-muted-foreground">O endereço não existe ou mudou de lugar.</p>
      <Link href="/" className="mt-6 rounded-full bg-primary px-5 py-2 text-sm font-semibold text-primary-foreground">Voltar ao início</Link>
    </div>
  );
}
