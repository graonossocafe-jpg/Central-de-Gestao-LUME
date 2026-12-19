import { useState } from 'react';
import { useUser, useClerk } from '@clerk/react';
import { Link } from 'wouter';
import { FileText } from 'lucide-react';
import { getGetMyBetaConsentQueryKey, useGetMe, useGetMyBetaConsent, useGetParticipant } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { ErrorState, Initials, ListSkeleton, PageHeader, Pill, Section } from '@/components/lume-ui';
import { ROLE_LABEL, useMode } from '@/lib/lume';
import { FloorMessagePreferences } from '@/components/floor-message-preferences';
import { BetaConsentDialog } from '@/components/beta-consent';

export default function Perfil() {
  const { base } = useMode();
  const { user } = useUser();
  const { signOut } = useClerk();
  const { data: me, isLoading, isError, refetch } = useGetMe();
  const participant = useGetParticipant(me?.participantId ?? '', {
    query: { enabled: me?.role === 'participant' && Boolean(me?.participantId) },
  });
  const consent = useGetMyBetaConsent({
    query: { enabled: me?.role === 'participant', queryKey: getGetMyBetaConsentQueryKey() },
  });
  const [termOpen, setTermOpen] = useState(false);
  const basePath = import.meta.env.BASE_URL.replace(/\/$/, '');
  if (isLoading) return <ListSkeleton rows={3} />;
  if (isError || !me) return <ErrorState onRetry={() => refetch()} />;
  return (
    <div>
      <PageHeader eyebrow="Sua conta" title={<span className="flex items-center gap-4"><Initials name={me.name} size={52} color="hsl(38 60% 62%)" />{me.name}</span>} />
      <div className="grid gap-4 md:grid-cols-2">
        <Section title="Acesso">
          <dl className="space-y-3 text-sm">
            <div className="flex justify-between"><dt className="text-muted-foreground">E-mail</dt><dd>{user?.primaryEmailAddress?.emailAddress ?? '—'}</dd></div>
            <div className="flex justify-between"><dt className="text-muted-foreground">Papel</dt><dd><Pill tone="amber">{ROLE_LABEL[me.role]}</Pill></dd></div>
            <div className="flex justify-between"><dt className="text-muted-foreground">Registro de iluminado</dt><dd>{me.participantId ? <Link href={`${base}/iluminados/${me.participantId}`} className="text-amber">Abrir</Link> : 'Não vinculado'}</dd></div>
          </dl>
        </Section>
        <Section title="Sobre papéis">
          <p className="text-sm text-muted-foreground">Papéis são atribuídos pela administração, nunca escolhidos no cadastro. Se seu papel parece errado, fale com a equipe LUME.</p>
          <Button variant="outline" className="mt-4" data-testid="button-profile-sign-out" onClick={() => signOut({ redirectUrl: basePath || '/' })}>Sair da conta</Button>
        </Section>
      </div>
      {me.role === 'participant' && participant.data?.participant.confirmedProductId === 'jornada' && me.participantId && (
        <div className="mt-4"><FloorMessagePreferences participantId={me.participantId} /></div>
      )}
      {me.role === 'participant' && consent.data && (
        <div className="mt-4">
          <Section title="Termo do beta">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-muted-foreground">
                Você pode reler as informações sobre seus dados e participação no beta a qualquer momento.
              </p>
              <Button type="button" variant="outline" data-testid="button-view-beta-term" onClick={() => setTermOpen(true)}>
                <FileText className="mr-1.5 h-4 w-4" />
                Ver termo do beta
              </Button>
            </div>
          </Section>
        </div>
      )}
      {termOpen && consent.data && <BetaConsentDialog term={consent.data} onClose={() => setTermOpen(false)} />}
    </div>
  );
}
