import { useState } from 'react';
import { Check, Pencil } from 'lucide-react';
import { useGetMe, useGetWelcome, useListProducts, useUpdateProduct, type Product } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ErrorState, Flame, ListSkeleton, PageHeader } from '@/components/lume-ui';
import { isAdmin, useMode, useMutationFeedback } from '@/lib/lume';
import { cn } from '@/lib/utils';

const SKIN: Record<string, { ring: string; title: string; label: string }> = {
  jornada: { ring: 'border-[hsl(var(--amber)/.35)] bg-[linear-gradient(160deg,hsl(24_20%_13%),hsl(24_7%_9%)_55%)]', title: 'text-amber', label: 'brasa' },
  circulo: { ring: 'border-[hsl(var(--silver)/.4)] bg-[linear-gradient(160deg,hsl(220_6%_16%),hsl(24_7%_9%)_55%)]', title: 'text-silver', label: 'prata' },
  black: { ring: 'border-[hsl(var(--gold)/.45)] bg-[linear-gradient(160deg,hsl(40_20%_12%),hsl(24_14%_5%))]', title: 'text-gold', label: 'ouro' },
};

export default function Produtos() {
  const meQuery = useGetMe();
  const me = meQuery.data;
  const { demo } = useMode();
  const { data, isLoading, isError, refetch } = useListProducts();
  const welcomeQuery = useGetWelcome();
  const [editing, setEditing] = useState<Product | null>(null);
  const participantView = !demo && me?.role === 'participant';
  const profile = participantView ? welcomeQuery.data?.profile : null;
  const reportedProduct = profile?.reportedProductId
    ? data?.find((product) => product.id === profile.reportedProductId)
    : undefined;
  const visibleProducts = participantView
    ? reportedProduct ? [reportedProduct] : []
    : data ?? [];
  const retry = () => {
    void refetch();
    if (participantView) void welcomeQuery.refetch();
    if (meQuery.isError) void meQuery.refetch();
  };
  return (
    <div>
      <PageHeader eyebrow="Ecossistema LUME" title={participantView ? 'Seu plano informado' : 'Três caminhos, uma chama'} lead={participantView ? 'Aqui aparece apenas o plano que você selecionou na chegada.' : 'Descrições editáveis pela administração. Cada edição gera nova versão; matrículas guardam a versão vigente no momento.'} />
      {meQuery.isLoading || isLoading || (participantView && welcomeQuery.isLoading) ? <ListSkeleton rows={3} /> : meQuery.isError || isError || !data || (participantView && welcomeQuery.isError) ? <ErrorState onRetry={retry} /> : participantView && !profile?.reportedProductId ? (
        <div className="rounded-2xl border border-border bg-card/60 p-5" data-testid="participant-plan-unselected">
          <p className="font-medium">{profile?.planUnsure ? 'Você informou que não tem certeza do plano.' : 'Nenhum plano foi informado na chegada.'}</p>
          <p className="mt-2 text-sm text-muted-foreground">{profile?.planUnsure ? 'A equipe poderá conferir essa informação no seu cadastro.' : 'A escolha do plano acontece apenas durante a chegada; esta página é somente para consulta.'}</p>
        </div>
      ) : participantView && !reportedProduct ? (
        <div className="rounded-2xl border border-border bg-card/60 p-5" data-testid="participant-plan-unavailable">
          <p className="font-medium">Seu plano informado não está no catálogo atual.</p>
          <p className="mt-2 text-sm text-muted-foreground">A equipe poderá conferir essa informação no seu cadastro.</p>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-3">
          {visibleProducts.map((p, i) => {
            const s = SKIN[p.id] ?? SKIN.jornada;
            return (
              <article key={p.id} data-testid={`card-product-${p.id}`} className={cn('rise lift relative flex flex-col overflow-hidden rounded-2xl border p-6', s.ring)} style={{ animationDelay: `${i * 80}ms` }}>
                <Flame className="absolute -right-6 -top-6 h-32 w-32 opacity-[.07]" lit={false} />
                <div className="eyebrow">{participantView ? 'Plano informado por você' : `Versão ${p.version} · ${s.label}`}</div>
                <h2 className={cn('font-display mt-2 text-4xl', s.title)}>{p.name}</h2>
                <p className="mt-3 text-sm leading-relaxed text-foreground/80" data-testid={`text-product-description-${p.id}`}>{p.description}</p>
                <dl className="mt-5 grid grid-cols-2 gap-3 border-t border-border/70 pt-4 text-sm">
                  <div><dt className="eyebrow">Ecossistema</dt><dd>{p.ecosystemMonths} meses</dd></div>
                  <div><dt className="eyebrow">Upgrade</dt><dd>{p.upgradeMonths} meses</dd></div>
                  <div><dt className="eyebrow">Programa</dt><dd>{p.programDuration}</dd></div>
                  {(p.id === 'circulo' || p.id === 'black') && !!p.individualSessions && <div><dt className="eyebrow">Sessões individuais</dt><dd>{`${p.individualSessions}${p.extraOnboarding ? ' + 1 onboarding' : ''}`}</dd></div>}
                </dl>
                {p.benefits.length > 0 && (
                  <ul className="mt-4 space-y-1.5 text-sm">{p.benefits.map((b) => <li key={b} className="flex gap-2"><Check className={cn('mt-0.5 h-3.5 w-3.5 shrink-0', s.title)} />{b}</li>)}</ul>
                )}
                {isAdmin(me) && <Button variant="outline" className="mt-auto self-start pt-2" style={{ marginTop: 24 }} data-testid={`button-edit-product-${p.id}`} onClick={() => setEditing(p)}><Pencil className="mr-1.5 h-3.5 w-3.5" />Editar descrição</Button>}
              </article>
            );
          })}
        </div>
      )}
      <EditProduct product={editing} onClose={() => setEditing(null)} />
    </div>
  );
}

function EditProduct({ product, onClose }: { product: Product | null; onClose: () => void }) {
  const fb = useMutationFeedback();
  const update = useUpdateProduct();
  const [text, setText] = useState('');
  const [lastId, setLastId] = useState<string | null>(null);
  if (product && product.id !== lastId) { setLastId(product.id); setText(product.description); }
  if (!product && lastId) setLastId(null);
  return (
    <Dialog open={!!product} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="border-border bg-popover sm:max-w-lg">
        <DialogHeader><DialogTitle className="font-display text-2xl font-normal">Descrição · {product?.name}</DialogTitle>
          <DialogDescription>Editando sobre a versão {product?.version}. Se alguém salvar antes, pediremos para recarregar.</DialogDescription></DialogHeader>
        <Textarea data-testid="input-product-description" rows={7} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
        <DialogFooter><Button variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button data-testid="button-save-product" disabled={!text.trim() || update.isPending} onClick={() => product && update.mutate({ id: product.id, data: { description: text.trim(), version: product.version } }, { onSuccess: () => { fb.done('Descrição salva'); onClose(); }, onError: fb.fail })}>
            {update.isPending ? 'Salvando…' : 'Salvar'}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
