import { useEffect, useRef, useState } from 'react';
import { Link } from 'wouter';
import { ExternalLink, ShieldCheck } from 'lucide-react';
import { getGetGoogleCalendarStatusQueryKey, useGetGoogleCalendarStatus, useGetMe, useGetSettings, useUpdateSettings } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { ErrorState, Field, ListSkeleton, PageHeader, Pill, Section } from '@/components/lume-ui';
import { NoAccess } from '@/pages/states';
import { isAdmin, isStaff, useMode, useMutationFeedback } from '@/lib/lume';

const LINKS = [
  ['bigFiveUrl', 'Teste Big Five'], ['predominanceUrl', 'Teste de predominância'], ['communityUrl', 'Comunidade'], ['hotmartVideoUrl', 'Vídeo de boas-vindas (Hotmart)'],
] as const;
type Form = { bigFiveUrl: string; predominanceUrl: string; communityUrl: string; hotmartVideoUrl: string; externalTestInstructions: string; kitDescription: string; operationName: string };

export default function Configuracoes() {
  const { demo } = useMode();
  const { data: me } = useGetMe();
  const staff = isStaff(me);
  const admin = isAdmin(me);
  const { base } = useMode();
  const { data, isLoading, isError, refetch } = useGetSettings();
  const { data: googleStatus } = useGetGoogleCalendarStatus({ query: { enabled: staff, queryKey: getGetGoogleCalendarStatusQueryKey() } });
  const update = useUpdateSettings();
  const fb = useMutationFeedback();
  const [f, setF] = useState<Form | null>(null);
  const initVersion = useRef<number | null>(null);
  useEffect(() => {
    if (data && initVersion.current !== data.version) {
      initVersion.current = data.version;
      setF({ bigFiveUrl: data.bigFiveUrl, predominanceUrl: data.predominanceUrl, communityUrl: data.communityUrl, hotmartVideoUrl: data.hotmartVideoUrl, externalTestInstructions: data.externalTestInstructions, kitDescription: data.kitDescription, operationName: data.operationName });
    }
  }, [data]);
  if (me && !staff) return <NoAccess />;
  if (isLoading || !f) return isError ? <ErrorState onRetry={() => refetch()} /> : <ListSkeleton rows={6} />;
  if (!data) return <ErrorState onRetry={() => refetch()} />;
  const set = (k: keyof Form) => (v: string) => setF((s) => (s ? { ...s, [k]: v } : s));
  const save = () => update.mutate({ data: { version: data.version, ...f, operationName: f.operationName.trim() || data.operationName } }, { onSuccess: () => fb.done('Configurações salvas'), onError: fb.fail });

  return (
    <div>
      <PageHeader eyebrow={`Fuso ${data.timezone} · versão ${data.version}`} title="Configurações" lead="Links de materiais, kit de boas-vindas e o registro honesto do que ainda depende de terceiros.">
        {admin && <Button data-testid="button-save-settings" disabled={update.isPending} onClick={save}>{update.isPending ? 'Salvando…' : 'Salvar alterações'}</Button>}
      </PageHeader>
      <div className="grid gap-4 lg:grid-cols-5">
        <div className="space-y-4 lg:col-span-3">
          <Section title="Operação">
            <Field label="Nome da operação"><Input disabled={!admin} data-testid="input-operation-name" value={f.operationName} maxLength={120} onChange={(e) => set('operationName')(e.target.value)} /></Field>
            <div className="mt-3"><Field label="Kit de boas-vindas"><Textarea disabled={!admin} data-testid="input-kit" rows={3} maxLength={2000} value={f.kitDescription} onChange={(e) => set('kitDescription')(e.target.value)} /></Field></div>
          </Section>
          <Section title="Materiais e links">
            <div className="space-y-3">
              {LINKS.map(([k, l]) => (
                <Field key={k} label={l}>
                  <div className="flex gap-2"><Input disabled={!admin} data-testid={`input-${k}`} value={f[k]} maxLength={2000} placeholder="https://… (ainda não definido)" onChange={(e) => set(k)(e.target.value)} />
                    {f[k] && /^https?:\/\//.test(f[k]) && <a href={f[k]} target="_blank" rel="noreferrer" className="grid w-10 shrink-0 place-items-center rounded-md border border-border hover:text-amber" aria-label="Abrir"><ExternalLink className="h-4 w-4" /></a>}</div>
                </Field>
              ))}
              <Field label="Instruções dos testes externos"><Textarea disabled={!admin} data-testid="input-test-instructions" rows={4} maxLength={5000} value={f.externalTestInstructions} onChange={(e) => set('externalTestInstructions')(e.target.value)} /></Field>
            </div>
          </Section>
        </div>
        <div className="space-y-4 lg:col-span-2">
          <Section title="Integrações">
            <ul className="space-y-2 text-sm">
              <li data-testid="status-google-calendar-settings" className="flex items-center justify-between gap-3"><span>Google Agenda</span><div className="flex items-center gap-2"><Pill tone={googleStatus?.connected ? 'ok' : 'muted'}>{googleStatus?.connected ? 'conectado' : googleStatus?.configured ? 'não conectado' : 'OAuth pendente'}</Pill><Link data-testid="link-google-calendar-settings" href={`${base}/agenda`} className="text-xs text-amber hover:underline">Gerenciar</Link></div></li>
              <li className="flex items-center justify-between"><span>Lua (IA)</span><Pill tone="amber">{data.luaStatus}</Pill></li>
            </ul>
            <p className="mt-3 text-xs text-muted-foreground">Cada mentor conecta a própria conta Google pela Agenda. O Lua ainda depende de configuração externa.</p>
          </Section>
          <Section title={`Dependências · ${data.dependencies.length}`}>
            <ul className="space-y-3">{data.dependencies.map((d) => (
              <li key={d.id} className="rounded-xl border border-border p-3" data-testid={`row-dependency-${d.id}`}>
                <div className="flex items-center justify-between gap-2"><span className="text-sm font-medium">{d.title}</span><Pill tone={d.status === 'done' || d.status === 'ok' ? 'ok' : 'amber'}>{d.status}</Pill></div>
                <p className="mt-1 text-xs text-muted-foreground">{d.description}</p><div className="eyebrow mt-1.5 !text-[9.5px]">responsável · {d.owner}</div>
              </li>
            ))}</ul>
          </Section>
          <Section title="Primeiro administrador">
            <div className="flex gap-3 text-sm"><ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-amber" />
              <p className="text-foreground/80">Ninguém vira administrador por cadastro. O papel vem de metadados confiáveis do servidor: após criar a conta, o responsável técnico define o papel <span className="font-mono text-xs">admin</span> nos metadados públicos do usuário no painel de autenticação. {demo && 'Na demonstração, você já navega como administração fictícia.'}</p></div>
          </Section>
        </div>
      </div>
    </div>
  );
}
