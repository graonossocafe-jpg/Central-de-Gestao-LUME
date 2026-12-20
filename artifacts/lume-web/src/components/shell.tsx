import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import { useClerk } from '@clerk/react';
import {
  Home, Users, UserRound, UserRoundPlus, KanbanSquare, CalendarDays, Gem, Activity, Trophy, Layers, Settings2,
  PanelLeftClose, PanelLeftOpen, MoreHorizontal, LogOut, LogIn, Inbox, LayoutGrid,
} from 'lucide-react';
import { useGetLuaStatus, useGetMe } from '@workspace/api-client-react';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Flame, Initials, Wordmark } from '@/components/lume-ui';
import { useMode, isAdmin, isStaff, ROLE_LABEL } from '@/lib/lume';
import { cn } from '@/lib/utils';
import { NotificationInbox } from '@/components/notification-inbox';
import { resetLuaHome } from '@/lib/lua-bus';

const InboxPage = lazy(() => import('@/pages/inbox'));
const LuaExperience = lazy(() => import('@/components/lua-experience').then((module) => ({ default: module.LuaExperience })));

type Item = { href: string; label: string; icon: typeof Home; exact?: boolean };

function warmQuadroPage() {
  void import('@/pages/quadro').catch(() => undefined);
}

function useNav(): Item[] {
  const { base } = useMode();
  const { data: me } = useGetMe();
  const staff = isStaff(me);
  const items: Item[] = [{ href: base, label: 'Início', icon: Home, exact: true }];
  // Beta: the participant sees only what helps the day. Products, game, phases and invites come back later.
  if (base === '/app' && me && !staff) {
    items.push({ href: `${base}/quadro`, label: 'Quadros', icon: KanbanSquare }, { href: `${base}/agenda`, label: 'Agenda', icon: CalendarDays });
    if (me.participantId) items.push({ href: `${base}/iluminados/${me.participantId}`, label: 'Meu registro', icon: UserRound });
    items.push({ href: `${base}/perfil`, label: 'Perfil', icon: UserRound });
    return items;
  }
  if (staff) items.push({ href: `${base}/iluminados`, label: 'Iluminados', icon: Users });
  if (!isAdmin(me) && me?.participantId) items.push({ href: `${base}/iluminados/${me.participantId}`, label: 'Meu registro', icon: UserRound });
  items.push(
    { href: `${base}/quadro`, label: 'Quadros', icon: KanbanSquare },
    { href: `${base}/agenda`, label: 'Agenda', icon: CalendarDays },
    { href: `${base}/produtos`, label: 'Produtos', icon: Gem },
  );
  if (staff) items.push({ href: `${base}/pulse`, label: 'Pulse', icon: Activity });
  if (isAdmin(me) || me?.role === 'operational' || me?.role === 'mentor') items.push({ href: `${base}/piso-semanal`, label: 'Piso semanal', icon: Activity });
  if (base === '/app' && (isAdmin(me) || me?.role === 'operational')) items.push({ href: '/app/beta', label: 'Beta', icon: Activity });
  items.push({ href: `${base}/game`, label: 'Game', icon: Trophy }, { href: `${base}/fases`, label: 'Fases e Lua', icon: Layers });
  if (staff) items.push({ href: `${base}/configuracoes`, label: 'Configurações', icon: Settings2 });
  if (isAdmin(me)) items.push({ href: `${base}/cadastros-boas-vindas`, label: 'Boas-vindas', icon: UserRoundPlus });
  if (base === '/app') items.push(
    { href: '/convite', label: 'Resgatar convite', icon: LogIn },
    { href: `${base}/perfil`, label: 'Perfil', icon: UserRound },
  );
  return items;
}

function useActive() {
  const [loc] = useLocation();
  return (it: Item) => (it.exact ? loc === it.href || loc === '/' : loc === it.href || loc.startsWith(it.href + '/'));
}

function SignOutButton({ collapsed }: { collapsed: boolean }) {
  const { signOut } = useClerk();
  const basePath = import.meta.env.BASE_URL.replace(/\/$/, '');
  return (
    <button
      data-testid="button-sign-out"
      onClick={() => signOut({ redirectUrl: basePath || '/' })}
      className="flex min-h-10 w-full items-center gap-3 rounded-xl px-3 py-2 text-sm text-sidebar-foreground/85 transition-colors hover:bg-sidebar-accent hover:text-foreground"
    >
      <LogOut className="h-4 w-4 shrink-0" /> {!collapsed && 'Sair'}
    </button>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const { base, demo, publicHome } = useMode();
  const [location, setLocation] = useLocation();
  const luaStatus = useGetLuaStatus({ query: { enabled: !demo && !publicHome, retry: false } });
  const nav = useNav();
  const active = useActive();
  const { data: me } = useGetMe();
  const fullScreenBoards = nav.some((item) => item.label === 'Quadros' && active(item));
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('lume-sidebar') !== '0');
  const [inboxOpen, setInboxOpen] = useState(() => base === '/app' && location === '/app/caixa-de-entrada');
  const [more, setMore] = useState(false);
  const toggle = () => { setCollapsed((c) => { localStorage.setItem('lume-sidebar', c ? '0' : '1'); return !c; }); };

  const rest = nav.slice(4);
  useEffect(() => {
    const open = () => setInboxOpen(true);
    window.addEventListener('lume:open-inbox', open);
    return () => window.removeEventListener('lume:open-inbox', open);
  }, []);

  return (
    <div className={cn('flex min-h-[100dvh]', fullScreenBoards && 'h-[100dvh] min-h-0 overflow-hidden')}>
      <aside className={cn('sticky top-0 hidden h-[100dvh] shrink-0 flex-col border-r border-sidebar-border bg-sidebar/95 shadow-[12px_0_40px_-36px_hsl(24_55%_2%/.9)] backdrop-blur md:flex transition-[width] duration-300', collapsed ? 'w-[76px]' : 'w-[248px]')}>
        <div className={cn('flex items-center border-b border-sidebar-border/80 px-4 pb-4 pt-5', collapsed ? 'justify-center' : 'justify-between')}>
          <Link href={nav[0].href} onClick={resetLuaHome} data-testid="link-logo"><Wordmark compact={collapsed} /></Link>
        </div>
        <nav className="flex-1 space-y-0.5 overflow-y-auto px-3">
          {nav.map((it) => {
            const on = active(it);
            const link = (
              <Link
                key={it.href}
                href={it.href}
                onPointerEnter={it.label === 'Quadros' ? warmQuadroPage : undefined}
                onFocus={it.label === 'Quadros' ? warmQuadroPage : undefined}
                onClick={() => {
                  if (on && it.label === 'Quadros') window.dispatchEvent(new CustomEvent('lume:restore-last-board'));
                  if (it.label === 'Início') resetLuaHome();
                }}
                data-testid={`nav-${it.label}`}
                className={cn('group relative flex min-h-10 items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition-colors',
                  on ? 'bg-sidebar-accent text-foreground shadow-[inset_0_0_0_1px_hsl(var(--amber)/.11)]' : 'text-sidebar-foreground/90 hover:bg-sidebar-accent/75 hover:text-foreground',
                  collapsed && 'justify-center px-0')}
              >
                {on && <span className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-full bg-[hsl(var(--ember))]" />}
                <it.icon className={cn('h-[18px] w-[18px] shrink-0', on && 'text-amber')} />
                {!collapsed && <span>{it.label}</span>}
              </Link>
            );
            return collapsed ? (
              <Tooltip key={it.href}><TooltipTrigger asChild>{link}</TooltipTrigger><TooltipContent side="right">{it.label}</TooltipContent></Tooltip>
            ) : link;
          })}
        </nav>
        <div className="space-y-2 border-t border-sidebar-border/90 p-3">
          {me && (
            <div className={cn('flex items-center gap-2.5 rounded-xl border border-sidebar-border/70 bg-sidebar-accent/45 px-2 py-2', collapsed && 'justify-center')}>
              <Initials name={me.name} size={30} color="hsl(38 60% 62%)" />
              {!collapsed && (
                <div className="min-w-0">
                  <div className="truncate text-sm" data-testid="text-viewer-name">{me.name}</div>
                  <div className="eyebrow !text-[9px]">{ROLE_LABEL[me.role]}{demo ? ' · demo' : ''}</div>
                </div>
              )}
            </div>
          )}
          <NotificationInbox compact={collapsed} />
          {!demo && <SignOutButton collapsed={collapsed} />}
          <button onClick={toggle} data-testid="button-toggle-sidebar" className={cn('flex min-h-10 w-full items-center gap-3 rounded-xl px-3 py-2 text-sm text-sidebar-foreground/80 transition-colors hover:bg-sidebar-accent hover:text-foreground', collapsed && 'justify-center px-0')}>
            {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <><PanelLeftClose className="h-4 w-4" /> Recolher menu</>}
          </button>
        </div>
      </aside>

      <div className={cn(
        'flex min-w-0 flex-1 flex-col transition-[margin] duration-300',
        fullScreenBoards && 'min-h-0 overflow-hidden',
        inboxOpen && 'lg:ml-[320px]',
      )}>
        {demo && (
          <div className="sticky top-0 z-30 border-b border-[hsl(var(--amber)/.25)] bg-[hsl(30_30%_8%/.92)] backdrop-blur" data-testid="banner-demo">
            <div className="mx-auto flex max-w-[1280px] flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2 md:px-8">
              <span className="inline-flex items-center gap-2 text-xs font-semibold text-amber"><Flame className="h-4 w-4" /> Dados demonstrativos</span>
              <span className="hidden text-xs text-muted-foreground sm:inline">Tudo aqui é fictício e isolado neste navegador. Nenhuma operação real é afetada.</span>
              <div className="ml-auto flex items-center gap-2">
                <Link href="/sign-in" data-testid="link-sign-in" className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1 text-xs hover:border-[hsl(var(--ember)/.5)]"><LogIn className="h-3.5 w-3.5" />Entrar</Link>
                 <Link href="/cadastro" data-testid="link-sign-up" className="rounded-full bg-primary px-3 py-1 text-xs font-semibold text-primary-foreground hover:brightness-110">Criar conta</Link>
              </div>
            </div>
          </div>
        )}
        <header className="flex items-center justify-between px-4 pt-4 md:hidden">
          <Link href={nav[0].href}><Wordmark /></Link>
          <div className="flex items-center gap-1"><NotificationInbox compact /><button type="button" aria-label="Abrir mais opções" data-testid="button-mobile-more" onClick={() => setMore(true)} className="grid h-9 w-9 place-items-center rounded-lg text-muted-foreground hover:bg-secondary/70"><MoreHorizontal className="h-5 w-5" /></button>{me && <Initials name={me.name} size={32} color="hsl(38 60% 62%)" />}</div>
        </header>
        <main className={cn(
          'mx-auto w-full max-w-[1280px] flex-1 px-4 pb-32 pt-5 md:px-8 md:pb-32 md:pt-8',
          fullScreenBoards && 'mx-0 min-h-0 max-w-none overflow-y-auto px-0 pb-0 pt-0 md:px-0 md:pb-0 md:pt-0',
        )}>
          {publicHome && (
            <div className="rise panel mb-6 overflow-hidden p-5 md:p-7">
              <div className="eyebrow">Você está vendo a Central sem entrar</div>
              <p className="font-display mt-2 max-w-3xl text-2xl leading-snug md:text-3xl">
                O lugar onde as promessas ficam visíveis e cada iluminado sai da intenção para a ação.
              </p>
              <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
                Abaixo, um painel contextual com dados demonstrativos. Explore à vontade: o que você criar fica só neste navegador. Para a operação real, entre com sua conta.
              </p>
            </div>
          )}
          {children}
        </main>
      </div>

      {!demo && !publicHome && inboxOpen && (
        <aside
          aria-label="Caixa de entrada pessoal"
          data-testid="drawer-inbox"
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !event.defaultPrevented) {
              event.preventDefault();
              event.stopPropagation();
            }
          }}
          className={cn(
            'fixed left-2 top-3 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-50 w-[min(360px,calc(100vw-1rem))] overflow-hidden rounded-2xl border border-border/90 bg-[hsl(24_10%_10%/.98)] shadow-[0_18px_54px_-20px_hsl(24_50%_2%/.9)] backdrop-blur-xl md:bottom-[5.5rem] md:w-[320px]',
            collapsed ? 'md:left-[76px]' : 'md:left-[248px]',
          )}
        >
          <Suspense fallback={<div aria-live="polite" aria-busy="true" className="grid h-full place-items-center p-4 text-sm text-muted-foreground">Preparando sua caixa…</div>}>
            <InboxPage onClose={() => setInboxOpen(false)} />
          </Suspense>
        </aside>
      )}

      {!demo && !publicHome && (
        <nav aria-label="Navegação principal" data-testid="global-bottom-dock" className="fixed inset-x-0 bottom-[max(10px,env(safe-area-inset-bottom))] z-40 mx-auto w-[calc(100%-20px)] max-w-[620px] rounded-2xl border border-border/90 bg-[hsl(24_10%_10%/.97)] p-1.5 shadow-[0_14px_42px_-18px_hsl(24_50%_2%/.85),inset_0_1px_hsl(36_30%_92%/.06)] backdrop-blur-xl md:bottom-5 md:p-2">
          <div className="grid grid-cols-4 gap-1">
            <button
              type="button"
              data-testid="dock-Caixa-de-entrada"
              aria-pressed={inboxOpen}
              aria-expanded={inboxOpen}
              onClick={() => setInboxOpen((open) => !open)}
              className={cn('flex min-h-12 items-center justify-center gap-2 rounded-xl px-2 text-center text-[10px] font-semibold leading-tight transition-[background-color,color,transform] duration-200 hover:bg-secondary/70 sm:min-h-11 sm:text-xs',
                inboxOpen ? 'bg-[hsl(var(--amber)/.11)] text-amber' : 'text-sidebar-foreground/85 hover:text-foreground')}
            >
              <Inbox className="h-[17px] w-[17px] shrink-0" /><span>Caixa de entrada</span>
            </button>
            {[
              { href: `${base}/agenda`, label: 'Planejador', icon: CalendarDays },
              { href: `${base}/quadro`, label: 'Quadro', icon: KanbanSquare },
            ].map((item) => {
              const on = location === item.href || location.startsWith(item.href + '/');
              const warm = item.label === 'Quadro' ? warmQuadroPage : undefined;
              return <Link key={item.href} href={item.href} onClick={() => {
                if (on && item.label === 'Quadro') window.dispatchEvent(new CustomEvent('lume:restore-last-board'));
                if (item.label === 'Início') resetLuaHome();
              }} onPointerEnter={warm} onPointerDown={warm} onFocus={warm} data-testid={`dock-${item.label}`} aria-current={on ? 'page' : undefined} className={cn('flex min-h-12 items-center justify-center gap-2 rounded-xl px-2 text-center text-[10px] font-semibold leading-tight transition-[background-color,color,transform] duration-200 hover:bg-secondary/70 sm:min-h-11 sm:text-xs', on ? 'bg-[hsl(var(--amber)/.11)] text-amber' : 'text-sidebar-foreground/85 hover:text-foreground')}>
                <item.icon className="h-[17px] w-[17px] shrink-0" /><span>{item.label}</span>
              </Link>;
            })}
            <button type="button" data-testid="dock-Mudar-de-quadros" onClick={() => {
              if (location === `${base}/quadro` || location.startsWith(`${base}/quadro/`)) {
                window.dispatchEvent(new CustomEvent('lume:open-board-picker'));
              } else {
                setLocation(`${base}/quadro?seletor=1`);
              }
            }} className="flex min-h-12 items-center justify-center gap-2 rounded-xl px-2 text-center text-[10px] font-semibold leading-tight text-sidebar-foreground/85 transition-[background-color,color,transform] duration-200 hover:bg-secondary/70 hover:text-foreground sm:min-h-11 sm:text-xs">
              <LayoutGrid className="h-[17px] w-[17px] shrink-0" /><span>Mudar de quadros</span>
            </button>
          </div>
        </nav>
      )}
      <Sheet open={more} onOpenChange={setMore}>
        <SheetContent side="bottom" className="rounded-t-3xl border-border bg-popover">
          <SheetTitle className="font-display text-xl">Mais da Central</SheetTitle>
          <div className="mt-4 grid grid-cols-2 gap-2">
            {rest.map((it) => (
              <Link key={it.href} href={it.href} onClick={() => setMore(false)} className="flex items-center gap-3 rounded-xl border border-border px-3 py-3 text-sm">
                <it.icon className="h-4 w-4 text-amber" />{it.label}
              </Link>
            ))}
          </div>
          {!demo && <div className="mt-3"><SignOutButton collapsed={false} /></div>}
        </SheetContent>
      </Sheet>
      {!demo && !publicHome && luaStatus.data?.enabled === true && <Suspense fallback={null}><LuaExperience /></Suspense>}
    </div>
  );
}
