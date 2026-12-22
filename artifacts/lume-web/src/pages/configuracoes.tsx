import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'wouter';
import { Check, Clipboard, ExternalLink, Image as ImageIcon, KeyRound, Phone, Plus, Save, ShieldCheck, Trash2 } from 'lucide-react';
import {
  getGetGoogleCalendarStatusQueryKey,
  getGetSettingsQueryKey,
  getListLuaVoiceEligibilityQueryKey,
  getListMcpCredentialsQueryKey,
  getListMcpOAuthConnectionsQueryKey,
  type McpCredentialIssue,
  useCreateMcpCredential,
  useGetGoogleCalendarStatus,
  useGetMe,
  useGetSettings,
  useListLuaVoiceEligibility,
  useListMcpCredentials,
  useListMcpOAuthConnections,
  useRevokeMcpCredential,
  useRevokeMcpOAuthConnection,
  useSetLuaVoiceEligibility,
  useAddLuaVoiceExtraMinutes,
  useUpdateSettings,
} from '@workspace/api-client-react';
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
  betaContactEmail: string; betaDataController: string; betaEndDate: string;
};
const tests: { key: 'bigFive' | 'predominance'; label: string }[] = [{ key: 'bigFive', label: 'Mindset' }, { key: 'predominance', label: 'Diagnóstico de propósito' }];
const validHttps = (url: string) => !url.trim() || /^https:\/\//i.test(url.trim());

export default function Configuracoes() {
  const { demo, base } = useMode();
  const qc = useQueryClient();
  const { data: me } = useGetMe();
  const staff = isStaff(me);
  const admin = me?.role === 'admin';
  const canManageVoiceBeta = (me?.role === 'admin' || me?.role === 'operational') && !demo;
  const { data, isLoading, isError, refetch } = useGetSettings();
  const { data: googleStatus } = useGetGoogleCalendarStatus({ query: { enabled: staff, queryKey: getGetGoogleCalendarStatusQueryKey() } });
  const mcpCredentials = useListMcpCredentials({ query: { enabled: admin && !demo, queryKey: getListMcpCredentialsQueryKey() } });
  const mcpOAuthConnections = useListMcpOAuthConnections({ query: { enabled: admin && !demo, queryKey: getListMcpOAuthConnectionsQueryKey() } });
  const voiceEligibility = useListLuaVoiceEligibility({ query: { enabled: canManageVoiceBeta, queryKey: getListLuaVoiceEligibilityQueryKey() } });
  const setVoiceEligibility = useSetLuaVoiceEligibility({
    mutation: {
      onSuccess: async () => {
        setError('');
        await qc.invalidateQueries({ queryKey: getListLuaVoiceEligibilityQueryKey() });
      },
      onError: (err: unknown) => {
        const status = (err as { status?: number })?.status;
        setError(status === 409
          ? 'O grupo beta de voz já atingiu o limite de dez participantes.'
          : 'Não foi possível atualizar o acesso à voz beta. Tente novamente.');
      },
    },
  });
  const addVoiceMinutes = useAddLuaVoiceExtraMinutes({
    mutation: {
      onSuccess: () => qc.invalidateQueries({ queryKey: getListLuaVoiceEligibilityQueryKey() }),
    },
  });
  const update = useUpdateSettings();
  const [form, setForm] = useState<Form | null>(null);
  const [error, setError] = useState('');
  const [mcpIssued, setMcpIssued] = useState<McpCredentialIssue | null>(null);
  const [mcpValidity, setMcpValidity] = useState(90);
  const [mcpAllowTaskWrites, setMcpAllowTaskWrites] = useState(false);
  const [mcpCopied, setMcpCopied] = useState<'url' | 'key' | null>(null);
  const initVersion = useRef<number | null>(null);
  const createMcpKey = useCreateMcpCredential({
    mutation: {
      onSuccess: async (credential) => {
        setMcpIssued(credential);
        setError('');
        await qc.invalidateQueries({ queryKey: getListMcpCredentialsQueryKey() });
      },
      onError: () => setError('Não foi possível criar a chave MCP. Revise a sessão e tente novamente.'),
    },
  });
  const revokeMcpKey = useRevokeMcpCredential({
    mutation: {
      onSuccess: async () => {
        setError('');
        await qc.invalidateQueries({ queryKey: getListMcpCredentialsQueryKey() });
      },
      onError: () => setError('Não foi possível revogar a chave MCP. Tente novamente.'),
    },
  });
  const revokeMcpOAuth = useRevokeMcpOAuthConnection({
    mutation: {
      onSuccess: async () => {
        setError('');
        await qc.invalidateQueries({ queryKey: getListMcpOAuthConnectionsQueryKey() });
      },
      onError: () => setError('Não foi possível revogar a conexão OAuth. Tente novamente.'),
    },
  });

  useEffect(() => {
    if (data && initVersion.current !== data.version) {
      initVersion.current = data.version;
      setForm({
        bigFiveUrl: data.bigFiveUrl, predominanceUrl: data.predominanceUrl, bigFiveInstructions: data.bigFiveInstructions,
        predominanceInstructions: data.predominanceInstructions, bigFiveExampleImageUrl: data.bigFiveExampleImageUrl,
        predominanceExampleImageUrl: data.predominanceExampleImageUrl, communityUrl: data.communityUrl,
        hotmartVideoUrl: data.hotmartVideoUrl, externalTestInstructions: data.externalTestInstructions,
        kitDescription: data.kitDescription, operationName: data.operationName,
        betaContactEmail: data.betaContactEmail, betaDataController: data.betaDataController,
        betaEndDate: data.betaEndDate || '31/01/2027',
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
  const mcpUrl = `${window.location.origin}/api/mcp`;
  const activeMcpCredentials = (mcpCredentials.data ?? []).filter((credential) =>
    !credential.revokedAt && new Date(credential.expiresAt).getTime() > Date.now(),
  );
  const activeMcpOAuthConnections = (mcpOAuthConnections.data ?? []).filter((connection) =>
    !connection.revokedAt && new Date(connection.expiresAt).getTime() > Date.now(),
  );
  const copyMcpValue = async (value: string, kind: 'url' | 'key') => {
    try {
      await navigator.clipboard.writeText(value);
      setMcpCopied(kind);
      window.setTimeout(() => setMcpCopied((current) => current === kind ? null : current), 1800);
    } catch {
      setError('O navegador não permitiu copiar. Selecione o valor e copie manualmente.');
    }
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
            {admin && <li className="flex items-center justify-between"><span>ChatGPT via MCP</span><Pill tone={activeMcpOAuthConnections.length || activeMcpCredentials.length ? 'ok' : 'muted'}>{activeMcpOAuthConnections.length ? 'OAuth ativo' : activeMcpCredentials.length ? 'chave manual ativa' : 'não conectado'}</Pill></li>}
          </ul>
          <p className="mt-4 text-xs leading-relaxed text-muted-foreground">Cada mentor conecta a própria conta Google pela Agenda. O Lua ainda depende de configuração externa.</p>
        </Section>
        {admin && <Section title="Conexão segura com ChatGPT">
          {demo ? <p className="text-sm text-muted-foreground">A demonstração não emite chaves reais nem acessa dados da Central.</p> : <>
            <p className="text-sm leading-relaxed text-muted-foreground">No ChatGPT, adicione um servidor MCP personalizado, escolha <strong className="text-foreground">OAuth</strong> e informe o endereço abaixo. O ChatGPT inicia o login e o consentimento; não é necessário copiar uma chave.</p>
            <div className="mt-4 space-y-4">
              <Field label="Endereço MCP">
                <div className="flex gap-2">
                  <Input data-testid="input-mcp-endpoint" readOnly value={mcpUrl} />
                  <Button type="button" variant="outline" data-testid="button-copy-mcp-endpoint" onClick={() => void copyMcpValue(mcpUrl, 'url')} aria-label="Copiar endereço MCP">
                    {mcpCopied === 'url' ? <Check className="h-4 w-4" /> : <Clipboard className="h-4 w-4" />}
                  </Button>
                </div>
              </Field>
              <div className="rounded-xl border border-border bg-background/45 p-3 text-xs leading-relaxed text-muted-foreground">
                Para o ChatGPT, use OAuth. A chave manual abaixo serve somente para outros clientes MCP que exigem um Bearer pessoal.
              </div>
              <div className="space-y-2 rounded-xl border border-border bg-background/35 p-4" data-testid="list-mcp-oauth-connections">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-medium">Conexões ChatGPT via OAuth</h3>
                  <Pill tone={activeMcpOAuthConnections.length ? 'ok' : 'muted'}>{activeMcpOAuthConnections.length ? `${activeMcpOAuthConnections.length} ativa(s)` : 'nenhuma ativa'}</Pill>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">Cada autorização é vinculada à sua conta, expira e pode ser revogada aqui sem afetar as chaves manuais.</p>
                {mcpOAuthConnections.isLoading ? <p className="text-xs text-muted-foreground">Carregando conexões…</p>
                  : mcpOAuthConnections.isError ? <Button type="button" variant="outline" size="sm" onClick={() => void mcpOAuthConnections.refetch()}>Tentar carregar novamente</Button>
                    : mcpOAuthConnections.data?.length ? mcpOAuthConnections.data.map((connection) => {
                      const expired = new Date(connection.expiresAt).getTime() <= Date.now();
                      const revoked = Boolean(connection.revokedAt);
                      return <div key={connection.id} data-testid={`row-mcp-oauth-${connection.id}`} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-medium">{connection.clientName}</span>
                            <Pill tone={revoked || expired ? 'muted' : 'ok'}>{revoked ? 'revogada' : expired ? 'expirada' : 'ativa'}</Pill>
                            <Pill tone="muted">{connection.scopes.includes('mcp:tasks:write') ? 'leitura e edição' : 'somente leitura'}</Pill>
                          </div>
                          <p className="mt-1 text-xs text-muted-foreground">Expira em {new Date(connection.expiresAt).toLocaleString('pt-BR')}{connection.lastUsedAt ? ` · usada ${new Date(connection.lastUsedAt).toLocaleString('pt-BR')}` : ' · ainda não usada'}</p>
                        </div>
                        {!revoked && !expired && <Button type="button" variant="ghost" size="sm" disabled={revokeMcpOAuth.isPending} data-testid={`button-revoke-mcp-oauth-${connection.id}`} onClick={() => {
                          if (window.confirm('Revogar esta conexão OAuth agora? O ChatGPT perderá acesso imediatamente.')) revokeMcpOAuth.mutate({ id: connection.id });
                        }}><Trash2 className="mr-1.5 h-4 w-4" />Revogar</Button>}
                      </div>;
                    }) : <p className="text-xs text-muted-foreground">Nenhuma conexão OAuth foi autorizada para esta conta.</p>}
              </div>
              <div className="border-t border-border pt-4">
                <h3 className="text-sm font-medium">Chave manual para outros clientes MCP</h3>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">Use somente se outro cliente exigir um token Bearer pessoal. O ChatGPT deve conectar por OAuth.</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Validade da chave">
                  <select data-testid="select-mcp-validity" value={mcpValidity} onChange={(event) => setMcpValidity(Number(event.target.value))} className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm">
                    <option value={30}>30 dias</option><option value={90}>90 dias</option><option value={180}>180 dias</option>
                  </select>
                </Field>
                <label className="flex min-h-9 cursor-pointer items-center gap-2 rounded-md border border-border px-3 text-sm">
                  <input data-testid="checkbox-mcp-task-writes" type="checkbox" checked={mcpAllowTaskWrites} onChange={(event) => setMcpAllowTaskWrites(event.target.checked)} className="h-4 w-4 accent-[hsl(var(--amber))]" />
                  Autorizar edição de tarefas
                </label>
              </div>
              <Button type="button" data-testid="button-create-mcp-key" disabled={createMcpKey.isPending || mcpCredentials.isLoading} onClick={() => {
                setMcpIssued(null);
                createMcpKey.mutate({ data: { label: 'Outro cliente MCP', expiresInDays: mcpValidity as 30 | 90 | 180, allowTaskWrites: mcpAllowTaskWrites } });
              }}>
                <KeyRound className="mr-2 h-4 w-4" />{createMcpKey.isPending ? 'Criando chave…' : 'Criar chave manual'}
              </Button>
              <p className="text-xs text-muted-foreground">A chave completa aparece uma única vez. O servidor guarda somente o hash. Você pode revogá-la a qualquer momento.</p>
              {mcpIssued && <div className="rounded-xl border border-amber/35 bg-amber/5 p-4" data-testid="panel-mcp-key-once">
                <div className="flex items-start gap-2"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-amber" /><div><p className="text-sm font-medium">Guarde esta chave agora</p><p className="mt-1 text-xs text-muted-foreground">Válida até {new Date(mcpIssued.expiresAt).toLocaleString('pt-BR')} · {mcpIssued.allowTaskWrites ? 'leitura e edição de tarefas' : 'somente leitura'}.</p></div></div>
                <div className="mt-3 flex gap-2">
                  <Input data-testid="input-mcp-key-once" type="text" autoComplete="off" spellCheck={false} readOnly value={mcpIssued.token} className="font-mono text-xs" />
                  <Button type="button" variant="outline" data-testid="button-copy-mcp-key" onClick={() => void copyMcpValue(mcpIssued.token, 'key')} aria-label="Copiar chave MCP">
                    {mcpCopied === 'key' ? <Check className="h-4 w-4" /> : <Clipboard className="h-4 w-4" />}
                  </Button>
                </div>
                <Button type="button" variant="ghost" className="mt-2" data-testid="button-hide-mcp-key" onClick={() => setMcpIssued(null)}>Já guardei a chave</Button>
              </div>}
              <div className="space-y-2" data-testid="list-mcp-credentials">
                <h3 className="text-sm font-medium">Chaves desta conta</h3>
                {mcpCredentials.isLoading ? <p className="text-xs text-muted-foreground">Carregando chaves…</p>
                  : mcpCredentials.isError ? <Button type="button" variant="outline" size="sm" onClick={() => void mcpCredentials.refetch()}>Tentar carregar novamente</Button>
                    : mcpCredentials.data?.length ? mcpCredentials.data.map((credential) => {
                      const expired = new Date(credential.expiresAt).getTime() <= Date.now();
                      const revoked = Boolean(credential.revokedAt);
                      return <div key={credential.id} data-testid={`row-mcp-credential-${credential.id}`} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border p-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2"><span className="text-sm font-medium">{credential.label}</span><Pill tone={revoked || expired ? 'muted' : 'ok'}>{revoked ? 'revogada' : expired ? 'expirada' : 'ativa'}</Pill><Pill tone="muted">{credential.allowTaskWrites ? 'leitura e edição' : 'somente leitura'}</Pill></div>
                          <p className="mt-1 text-xs text-muted-foreground">Expira em {new Date(credential.expiresAt).toLocaleString('pt-BR')}{credential.lastUsedAt ? ` · usada ${new Date(credential.lastUsedAt).toLocaleString('pt-BR')}` : ' · ainda não usada'}</p>
                        </div>
                        {!revoked && !expired && <Button type="button" variant="ghost" size="sm" disabled={revokeMcpKey.isPending} data-testid={`button-revoke-mcp-${credential.id}`} onClick={() => {
                          if (window.confirm('Revogar esta chave MCP agora? O cliente ChatGPT perderá acesso imediatamente.')) revokeMcpKey.mutate({ id: credential.id });
                        }}><Trash2 className="mr-1.5 h-4 w-4" />Revogar</Button>}
                      </div>;
                    }) : <p className="text-xs text-muted-foreground">Nenhuma chave MCP foi criada para esta conta.</p>}
              </div>
            </div>
          </>}
        </Section>}
        {admin && <Section title="Termo do beta" aside={(!form.betaContactEmail.trim() || !form.betaDataController.trim()) ? <Pill tone="amber">dados pendentes</Pill> : <Pill tone="ok">pronto</Pill>}>
          <div className="space-y-4" data-testid="section-beta-term-settings">
            {(!form.betaContactEmail.trim() || !form.betaDataController.trim()) && (
              <div role="alert" data-testid="warning-beta-term-incomplete" className="rounded-xl border border-[hsl(var(--amber)/.4)] bg-[hsl(var(--amber)/.08)] px-3.5 py-2.5 text-sm text-amber">
                Preencha os dados do termo antes do lançamento
              </div>
            )}
            <Field label="E-mail de contato da LUME">
              <Input
                type="email"
                value={form.betaContactEmail}
                onChange={(e) => set('betaContactEmail')(e.target.value)}
                disabled={update.isPending}
                placeholder="Ex.: privacidade@lume.com.br"
                data-testid="input-beta-contact-email"
              />
            </Field>
            <Field label="Responsável pelos dados (razão social e CNPJ)">
              <Input
                value={form.betaDataController}
                onChange={(e) => set('betaDataController')(e.target.value)}
                disabled={update.isPending}
                placeholder="Ex.: LUME Mentoria Ltda — CNPJ 00.000.000/0001-00"
                data-testid="input-beta-data-controller"
              />
            </Field>
            <Field label="Data de fim do beta">
              <Input
                value={form.betaEndDate}
                onChange={(e) => set('betaEndDate')(e.target.value)}
                disabled={update.isPending}
                placeholder="31/01/2027"
                data-testid="input-beta-end-date"
              />
            </Field>
            <div className="flex items-center justify-between gap-3 pt-1">
              <p className="text-xs text-muted-foreground">
                Enquanto algum campo estiver vazio, a linha correspondente não aparece para os participantes.
              </p>
              <Button type="button" size="sm" onClick={save} disabled={update.isPending} data-testid="button-save-beta-term">
                <Save className="mr-1.5 h-3.5 w-3.5" />
                {update.isPending ? 'Salvando…' : 'Salvar termo'}
              </Button>
            </div>
          </div>
        </Section>}
        {canManageVoiceBeta && <Section title="Voz beta com a Lua" aside={voiceEligibility.data ? <Pill tone={voiceEligibility.data.enabled ? 'ok' : 'muted'}>{voiceEligibility.data.enabled ? `${voiceEligibility.data.eligibleCount} / ${voiceEligibility.data.maxEligible} liberados` : 'desligada no ambiente'}</Pill> : null}>
          <div className="space-y-3" data-testid="section-lua-voice-eligibility">
            <p className="text-sm text-muted-foreground">
              Escolha até dez pessoas com conta criada para testar a ligação de voz ao vivo com a Lua. Não precisa de aprovação nem matrícula. Desmarcar alguém encerra a ligação ativa. O botão <strong>+10 min hoje</strong> dá mais tempo só para aquela pessoa e só até meia-noite.
            </p>
            {voiceEligibility.isLoading ? <p className="text-xs text-muted-foreground">Carregando participantes vigentes…</p>
              : voiceEligibility.isError ? <Button type="button" variant="outline" size="sm" onClick={() => void voiceEligibility.refetch()}>Tentar carregar novamente</Button>
                : voiceEligibility.data?.participants.length ? <div className="space-y-2">
                  {voiceEligibility.data.participants.map((person) => {
                    const limitReached = !person.eligible && voiceEligibility.data!.eligibleCount >= voiceEligibility.data!.maxEligible;
                    return <div key={person.participantId} data-testid={`row-voice-eligibility-${person.participantId}`} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium">{person.name}</span>
                          <Pill tone={person.eligible ? 'ok' : 'muted'}>{person.eligible ? 'voz liberada' : 'sem voz'}</Pill>
                          {person.consentAccepted && <Pill tone="muted">consentimento aceito</Pill>}
                          {person.eligible && <Pill tone="muted">{person.dailyLimitMinutes} min hoje</Pill>}
                        </div>
                        {addVoiceMinutes.variables?.participantId === person.participantId && !addVoiceMinutes.isPending && (addVoiceMinutes.isError
                          ? <p role="alert" className="mt-1.5 text-xs text-destructive">{(addVoiceMinutes.error as { data?: { error?: string } | null }).data?.error ?? 'Não foi possível liberar mais tempo. Tente novamente.'}</p>
                          : <p role="status" className="mt-1.5 text-xs text-muted-foreground">Tempo liberado. Vale na próxima ligação, até meia-noite.</p>)}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                      {person.eligible && <Button
                        type="button"
                        size="sm"
                        disabled={addVoiceMinutes.isPending || person.dailyLimitMinutes >= 60}
                        data-testid={`button-voice-extra-${person.participantId}`}
                        aria-label={`Liberar mais 10 minutos de ligação hoje para ${person.name}`}
                        onClick={() => addVoiceMinutes.mutate({ participantId: person.participantId })}
                      >
                        {person.dailyLimitMinutes >= 60 ? 'Máximo de hoje' : '+10 min hoje'}
                      </Button>}
                      <Button
                        type="button"
                        variant={person.eligible ? 'outline' : 'default'}
                        size="sm"
                        disabled={setVoiceEligibility.isPending || limitReached}
                        data-testid={`button-toggle-voice-${person.participantId}`}
                        onClick={() => setVoiceEligibility.mutate({ participantId: person.participantId, data: { eligible: !person.eligible } })}
                      >
                        <Phone className="mr-1.5 h-3.5 w-3.5" />
                        {person.eligible ? 'Remover acesso' : 'Liberar voz'}
                      </Button>
                      </div>
                    </div>;
                  })}
                </div> : <p className="text-xs text-muted-foreground">Nenhum Iluminado com conta criada ainda.</p>}
          </div>
        </Section>}
        <Section title={`Dependências · ${data.dependencies.length}`}>
          <ul className="space-y-3">{data.dependencies.map((dependency) => <li key={dependency.id} className="rounded-xl border border-border p-3" data-testid={`row-dependency-${dependency.id}`}><div className="flex items-center justify-between gap-2"><span className="text-sm font-medium">{dependency.title}</span><Pill tone={dependency.status === 'done' || dependency.status === 'ok' ? 'ok' : 'amber'}>{dependency.status}</Pill></div><p className="mt-1 text-xs text-muted-foreground">{dependency.description}</p><div className="eyebrow mt-1.5 !text-[9.5px]">responsável · {dependency.owner}</div></li>)}</ul>
        </Section>
        {admin && <Section title="Acessos da equipe">{demo ? <p className="text-sm text-muted-foreground">A demonstração não cria convites reais nem altera acessos.</p> : <WorkspaceAccess isOwner={me?.workspaceRole === 'owner'} />}</Section>}
        {!admin && <div className="rounded-xl border border-border bg-card/50 p-4 text-xs leading-relaxed text-muted-foreground">As configurações dos testes e suas imagens de exemplo são editáveis somente pela administração.</div>}
      </div>
    </div>
  </div>;
}
