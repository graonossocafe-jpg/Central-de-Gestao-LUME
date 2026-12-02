import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'wouter';
import { ExternalLink, Image as ImageIcon, Save } from 'lucide-react';
import { getGetGoogleCalendarStatusQueryKey, getGetSettingsQueryKey, useGetGoogleCalendarStatus, useGetMe, useGetSettings, useUpdateSettings } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { ErrorState, Field, ListSkeleton, PageHeader, Pill, Section } from '@/components/lume-ui';
import { NoAccess } from '@/pages/states';
import { isStaff, useMode } from '@/lib/lume';
import { WorkspaceAccess } from '@/components/workspace-access';

type Form = {
  bigFiveUrl: string; predominanceUrl: string; bigFiveInstructions: string; predominanceInstructions: string;
  bigFiveExampleImageUrl: string; predominanceExampleImageUrl: string; communityUrl: string; hotmartVideoUrl: string;
  externalTestInstructions: string; kitDescription: string; operationName: string;
};
const tests: { key: 'bigFive' | 'predominance'; label: string }[] = [{ key: 'bigFive', label: 'Mindset' }, { key: 'predominance', label: 'Diagnóstico de propósito' }];
const validHttps = (url: string) => !url.trim() || /^https:\/\//i.test(url.trim());

export default function Configuracoes() {
  const { demo, base } = useMode();
  const qc = useQueryClient();
  const { data: me } = useGetMe();
  const staff = isStaff(me);
  const admin = me?.role === 'admin';
  const { data, isLoading, isError, refetch } = useGetSettings();
  const { data: googleStatus } = useGetGoogleCalendarStatus({ query: { enabled: staff, queryKey: getGetGoogleCalendarStatusQueryKey() } });
  const update = useUpdateSettings();
  const [form, setForm] = useState<Form | null>(null);
  const [error, setError] = useState('');
  const initVersion = useRef<number | null>(null);

  useEffect(() => {
    if (data && initVersion.current !== data.version) {
      initVersion.current = data.version;
      setForm({
        bigFiveUrl: data.bigFiveUrl, predominanceUrl: data.predominanceUrl, bigFiveInstructions: data.bigFiveInstructions,
        predominanceInstructions: data.predominanceInstructions, bigFiveExampleImageUrl: data.bigFiveExampleImageUrl,
        predominanceExampleImageUrl: data.predominanceExampleImageUrl, communityUrl: data.communityUrl,
        hotmartVideoUrl: data.hotmartVideoUrl, externalTestInstructions: data.externalTestInstructions,
        kitDescription: data.kitDescription, operationName: data.operationName,
      });
    }
  }, [data]);
  if (me && !staff) return <NoAccess />;
  if (isLoading || !form) return isError ? <ErrorState onRetry={() => refetch()} /> : <ListSkeleton rows={6} />;
  if (!data) return <ErrorState onRetry={() => refetch()} />;
  const set = (key: keyof Form) => (value: string) => { setForm((current) => current ? { ...current, [key]: value } : current); setError(''); };
  const save = () => {
    if (!tests.every(({ key }) => validHttps(form[`${key}Url` as keyof Form] as string) && validHttps(form[`${key}ExampleImageUrl` as keyof Form] as string))) {
      setError('Links e imagens de exemplo precisam usar HTTPS.');
      return;
    }
    update.mutate({ data: { version: data.version, ...form, operationName: form.operationName.trim() || data.operationName } }, {
      onSuccess: async () => { setError(''); await qc.invalidateQueries({ queryKey: getGetSettingsQueryKey() }); },
      onError: () => setError('Não foi possível salvar. Revise os campos e tente novamente.'),
    });
  };
  return <div>
    <PageHeader eyebrow={`Fuso ${data.timezone} · versão ${data.version}`} title="Configurações" lead="Instruções e referências que acompanham cada pessoa na chegada à LUME.">
      {admin && <Button data-testid="button-save-settings" disabled={update.isPending || tests.some(({ key }) => !validHttps(form[`${key}Url` as keyof Form] as string) || !validHttps(form[`${key}ExampleImageUrl` as keyof Form] as string))} onClick={save}><Save className="mr-2 h-4 w-4" />{update.isPending ? 'Salvando…' : 'Salvar alterações'}</Button>}
    </PageHeader>
    {error && <p role="alert" data-testid="status-settings-error" className="mb-4 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive-foreground">{error}</p>}
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(270px,.85fr)]">
      <div className="space-y-4">
        <Section title="Testes da chegada">
          <p className="mb-5 text-sm leading-relaxed text-muted-foreground">Configure links HTTPS, orientações e imagens de exemplo exibidas no fluxo de boas-vindas. As imagens são referências por URL; nenhum arquivo é enviado ou armazenado pela Central.</p>
          <div className="space-y-6">{tests.map(({ key, label }) => {
            const urlKey = `${key}Url` as keyof Form;
            const instructionsKey = `${key}Instructions` as keyof Form;
            const imageKey = `${key}ExampleImageUrl` as keyof Form;
            const imageUrl = form[imageKey] as string;
            return <article key={key} className="rounded-xl border border-border bg-background/45 p-4" data-testid={`settings-test-${key}`}>
              <div className="mb-4 flex items-center justify-between gap-3"><h2 className="font-display text-xl">{label}</h2><Pill tone={(form[urlKey] as string) ? 'ok' : 'amber'}>{(form[urlKey] as string) ? 'Configurado' : 'Pendente'}</Pill></div>
              <div className="space-y-4">
                <Field label="Link HTTPS do teste"><div className="flex gap-2"><Input disabled={!admin} data-testid={`input-${urlKey}`} value={form[urlKey] as string} maxLength={2000} placeholder="https://…" onChange={(e) => set(urlKey)(e.target.value)} />{form[urlKey] && validHttps(form[urlKey] as string) && <a href={form[urlKey] as string} target="_blank" rel="noreferrer" data-testid={`link-open-${urlKey}`} className="grid w-10 shrink-0 place-items-center rounded-md border border-border hover:text-amber" aria-label={`Abrir link ${label}`}><ExternalLink className="h-4 w-4" /></a>}</div></Field>
                <Field label="Instruções"><Textarea disabled={!admin} data-testid={`input-${instructionsKey}`} rows={4} maxLength={5000} value={form[instructionsKey] as string} onChange={(e) => set(instructionsKey)(e.target.value)} placeholder="Como se preparar ou realizar o teste" /></Field>
                <Field label="URL HTTPS da imagem de exemplo"><Input disabled={!admin} data-testid={`input-${imageKey}`} value={imageUrl} maxLength={2000} placeholder="https://…" onChange={(e) => set(imageKey)(e.target.value)} /></Field>
                {imageUrl && validHttps(imageUrl) && <div className="rounded-lg border border-border bg-background/70 p-3"><div className="mb-2 flex items-center gap-2 text-xs text-muted-foreground"><ImageIcon className="h-3.5 w-3.5" />Prévia da referência</div><img src={imageUrl} alt={`Exemplo de ${label}`} className="max-h-56 w-full rounded-md object-contain" data-testid={`img-preview-${imageKey}`} onError={(e) => { e.currentTarget.style.display = 'none'; }} /></div>}
              </div>
            </article>;
          })}</div>
        </Section>
        <Section title="Materiais e operação">
          <div className="space-y-4">
            <Field label="Nome da operação"><Input disabled={!admin} data-testid="input-operation-name" value={form.operationName} maxLength={120} onChange={(e) => set('operationName')(e.target.value)} /></Field>
            <Field label="Kit de boas-vindas"><Textarea disabled={!admin} data-testid="input-kit" rows={3} maxLength={2000} value={form.kitDescription} onChange={(e) => set('kitDescription')(e.target.value)} /></Field>
            <div className="grid gap-4 sm:grid-cols-2">{[['communityUrl', 'Comunidade'], ['hotmartVideoUrl', 'Vídeo de boas-vindas (Hotmart)']].map(([key, label]) => <Field key={key} label={label}><Input disabled={!admin} data-testid={`input-${key}`} value={form[key as keyof Form] as string} maxLength={2000} placeholder="https://…" onChange={(e) => set(key as keyof Form)(e.target.value)} /></Field>)}</div>
            <Field label="Instruções gerais dos testes externos"><Textarea disabled={!admin} data-testid="input-test-instructions" rows={3} maxLength={5000} value={form.externalTestInstructions} onChange={(e) => set('externalTestInstructions')(e.target.value)} /></Field>
          </div>
        </Section>
      </div>
      <div className="space-y-4">
        <Section title="Integrações">
          <ul className="space-y-3 text-sm">
            <li data-testid="status-google-calendar-settings" className="flex items-center justify-between gap-3"><span>Google Agenda</span><div className="flex items-center gap-2"><Pill tone={googleStatus?.connected ? 'ok' : 'muted'}>{googleStatus?.connected ? 'conectado' : googleStatus?.configured ? 'não conectado' : 'OAuth pendente'}</Pill><Link data-testid="link-google-calendar-settings" href={`${base}/agenda`} className="text-xs text-amber hover:underline">Gerenciar</Link></div></li>
            <li className="flex items-center justify-between"><span>Lua (IA)</span><Pill tone="amber">{data.luaStatus}</Pill></li>
          </ul>
          <p className="mt-4 text-xs leading-relaxed text-muted-foreground">Cada mentor conecta a própria conta Google pela Agenda. O Lua ainda depende de configuração externa.</p>
        </Section>
        <Section title={`Dependências · ${data.dependencies.length}`}>
          <ul className="space-y-3">{data.dependencies.map((dependency) => <li key={dependency.id} className="rounded-xl border border-border p-3" data-testid={`row-dependency-${dependency.id}`}><div className="flex items-center justify-between gap-2"><span className="text-sm font-medium">{dependency.title}</span><Pill tone={dependency.status === 'done' || dependency.status === 'ok' ? 'ok' : 'amber'}>{dependency.status}</Pill></div><p className="mt-1 text-xs text-muted-foreground">{dependency.description}</p><div className="eyebrow mt-1.5 !text-[9.5px]">responsável · {dependency.owner}</div></li>)}</ul>
        </Section>
        {admin && <Section title="Acessos da equipe">{demo ? <p className="text-sm text-muted-foreground">A demonstração não cria convites reais nem altera acessos.</p> : <WorkspaceAccess isOwner={me?.workspaceRole === 'owner'} />}</Section>}
        {!admin && <div className="rounded-xl border border-border bg-card/50 p-4 text-xs leading-relaxed text-muted-foreground">As configurações dos testes e suas imagens de exemplo são editáveis somente pela administração.</div>}
      </div>
    </div>
  </div>;
}
