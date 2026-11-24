import { useGetSettings, useGetMe, getGetSettingsQueryKey } from '@workspace/api-client-react';
import { Flame, PageHeader, Pill } from '@/components/lume-ui';
import { isStaff } from '@/lib/lume';
import { cn } from '@/lib/utils';

const PHASES = [
  { n: 1, title: 'Fundação web e mobile', body: 'Identidade compartilhada, permissões, catálogo e contratos. Base inicial disponível; validação autenticada e gestão completa de papéis ainda pendentes.', state: 'Parcial' },
  { n: 2, title: 'Entrada guiada e operação', body: 'Rascunho automático, formulários, testes externos, Hotmart, endereço, kit e acompanhamento operacional. Depende dos materiais oficiais.', state: 'Planejada' },
  { n: 3, title: 'Acompanhamento e agenda', body: 'Quadros, colaboração, ficha, contatos, presenças, onboarding, créditos e Google Agenda. Há um núcleo inicial de tarefas e encontros; os fluxos completos ainda não estão liberados.', state: 'Parcial' },
  { n: 4, title: 'Pulse, relatórios e Lua', body: 'Critérios aprovados, upgrades assistidos, relatórios e Lua IA com confirmação de ações. As contagens iniciais não representam um índice de ascensão.', state: 'Planejada', lua: true },
  { n: 5, title: 'Game e comunidade', body: 'Lançamentos validados, migração reconciliada do histórico, recortes de pontuação e compartilhamento voluntário. Sem ranking fictício.', state: 'Planejada' },
  { n: 6, title: 'Conteúdo e cuidado especializado', body: 'Dose de Ascensão, feedback institucional, eventos e neuropsicologia com casos e documentos estritamente autorizados.', state: 'Planejada' },
  { n: 7, title: 'Aceite e publicação', body: 'Cenários integrais, acessibilidade, restauração comprovada, testes em aparelhos reais e publicação web, iOS e Android.', state: 'Planejada' },
];

export default function Fases() {
  const { data: me } = useGetMe();
  const { data: s } = useGetSettings({ query: { enabled: isStaff(me), queryKey: getGetSettingsQueryKey() } });
  return (
    <div>
      <PageHeader eyebrow="Sete entregas do documento mestre" title="Escopo preservado, entrega por entrega" lead="Esta é uma primeira versão parcial. Cada etapa mantém seus critérios e dependências; uma tela preparada não significa um módulo concluído." />
      <div className="rise panel relative mb-6 overflow-hidden p-6 md:p-8">
        <div className="absolute inset-0 bg-[radial-gradient(400px_220px_at_15%_60%,hsl(24_90%_50%/.18),transparent)]" />
        <div className="relative flex flex-col items-start gap-5 md:flex-row md:items-center">
          <Flame className="h-24 w-24 shrink-0 md:h-28 md:w-28" />
          <div>
            <div className="eyebrow">Fase 2 · a chama</div>
            <h2 className="font-display mt-1 text-4xl">Lua</h2>
            <p className="mt-2 max-w-xl text-sm text-foreground/80">Lua é a chama da LUME: uma presença que acompanha, lembra e ilumina. Ainda não está ativa — não há conversa, respostas ou conteúdo gerado nesta versão.</p>
            <div className="mt-3"><Pill tone="amber">Status: {s?.luaStatus ?? 'não conectada'}</Pill></div>
          </div>
        </div>
      </div>
      <ol className="grid gap-3 md:grid-cols-2">
        {PHASES.map((p, i) => (
          <li key={p.n} className={cn('rise panel flex gap-4 p-4', p.n === 1 && 'border-[hsl(var(--amber)/.4)]')} style={{ animationDelay: `${i * 50}ms` }}>
            <div className={cn('font-display text-3xl tabular-nums', p.n === 1 ? 'text-amber' : 'text-muted-foreground/50')}>{String(p.n).padStart(2, '0')}</div>
            <div><div className="flex items-center gap-2"><span className="font-medium">{p.title}</span><Pill tone={p.n === 1 ? 'amber' : 'muted'}>{p.state}</Pill></div><p className="mt-1 text-sm text-muted-foreground">{p.body}</p></div>
          </li>
        ))}
      </ol>
    </div>
  );
}
