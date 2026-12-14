import { ViewStateContext, DirtyNavigationContext, createViewStateStore, type NavigationRisk } from '@/lib/view-state';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { type ComponentType, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useIsMutating, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckSquare,
  Moon,
  PanelLeft,
  Sun,
} from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { NavLink, Outlet, useLocation, useNavigate, useNavigationType, useBlocker } from 'react-router-dom';
import {
  BarChartAnimatedIcon,
  BellAnimatedIcon,
  FilePlusAnimatedIcon,
  IconMotionProvider,
  InboxAnimatedIcon,
  MorphIcon,
  SettingsAnimatedIcon,
  ShieldCheckAnimatedIcon,
  SlidersAnimatedIcon,
  UsersAnimatedIcon,
  useIconMotionHost,
  type AnimatedIconProps,
} from '@/components/motion';
import {
  CountTick,
  PageTransition,
  TopLoadingBar,
} from '@/components/motion/MotionPrimitives';
import { CommandPalette } from '@/components/composite/CommandPalette';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Hint } from '@/components/ui/tooltip';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { AbilityProvider, buildAbilityFromPacked } from '@/lib/ability';
import { api, getDevUserId, setDevUserId } from '@/lib/api';
import { MOTION_DURATION, MOTION_EASE, MOTION_SPRING } from '@/lib/motion';
import { cn } from '@/lib/utils';

const ROUTE_TITLES: Record<string, string> = {
  '/': '审批工作台',
  '/new': '发起审批',
  '/notifications': '站内信',
  '/templates': '模板管理',
  '/admin/users': '用户管理',
  '/admin/analytics': '统计分析',
  '/admin/permissions': '权限管理',
  '/admin/settings': '系统设置',
};

export function AppShell() {
  const location = useLocation();
  const navigate = useNavigate();
  const [viewState] = useState(createViewStateStore);
  const risks = useRef(new Map<symbol, NavigationRisk>());
  const bypassUnload = useRef(false);
  const [risk, setRisk] = useState<NavigationRisk>({ dirty: false, busy: false });
  const [pendingExternal, setPendingExternal] = useState<(() => void) | null>(null);
  const updateRisk = useCallback((id: symbol, next: NavigationRisk | null) => {
    if (next) risks.current.set(id, next);
    else risks.current.delete(id);
    const values = [...risks.current.values()];
    const aggregate = { dirty: values.some(v => v.dirty), busy: values.some(v => v.busy) };
    setRisk(prev => prev.dirty === aggregate.dirty && prev.busy === aggregate.busy ? prev : aggregate);
  }, []);
  const queryClient = useQueryClient();
  const mutationCount = useIsMutating();
  const busy = risk.busy || mutationCount > 0;
  // Consult live state rather than a previous render after a successful mutation.
  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    ([...risks.current.values()].some(v => v.dirty || v.busy) || queryClient.isMutating() > 0) &&
    (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search));
  useEffect(() => {
    if (!risk.dirty && !busy) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (bypassUnload.current) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [risk.dirty, busy]);

  const performExternal = (action: () => void) => {
    bypassUnload.current = true;
    try { action(); } finally {
      // If navigation is cancelled by the browser, re-arm the guard.
      window.setTimeout(() => { bypassUnload.current = false; }, 1000);
    }
  };
  const requestExternal = (action: () => void) => {
    if (!risk.dirty && !busy) { performExternal(action); return; }
    setPendingExternal(() => action);
  };
  const navigationType = useNavigationType();
  const contentRef = useRef<HTMLElement>(null);
  const scrollPositions = useRef(new Map<string, number>());
  const [collapsed, setCollapsed] = useState(() => window.matchMedia('(max-width: 767px)').matches);
  const [isDark, setIsDark] = useState(() =>
    document.documentElement.classList.contains('dark'),
  );

  const meQuery = useQuery({ queryKey: ['me'], queryFn: api.me });
  const publicSettingsQuery = useQuery({
    queryKey: ['public-settings'],
    queryFn: api.getPublicSettings,
    staleTime: 60_000,
  });
  const appName = publicSettingsQuery.data?.appName || 'OA 审批平台';
  const abilitiesQuery = useQuery({
    queryKey: ['me-abilities'],
    queryFn: api.meAbilities,
  });
  const ability = useMemo(
    () => buildAbilityFromPacked(abilitiesQuery.data?.packedRules ?? []),
    [abilitiesQuery.data],
  );
  const usersQuery = useQuery({
    queryKey: ['users'],
    queryFn: api.listUsers,
    enabled: Boolean(meQuery.data?.user.devAuthEnabled),
  });
  const unreadQuery = useQuery({
    queryKey: ['notifications', 'unread'],
    queryFn: () => api.listNotifications(true),
    refetchInterval: 15000,
  });

  const currentUser = meQuery.data?.user;
  const unreadCount = unreadQuery.data?.notifications.length ?? 0;
  const isWorkspaceRoute = /^\/templates\/[^/]+\/studio\/?$/.test(
    location.pathname,
  );
  useLayoutEffect(() => {
    if (isWorkspaceRoute || !contentRef.current) return;
    const element = contentRef.current;
    const target = navigationType === 'POP' ? scrollPositions.current.get(location.key) ?? 0 : 0;
    let restoring = target > 0;
    const remember = () => {
      if (restoring) return;
      const positions = scrollPositions.current;
      positions.set(location.key, element.scrollTop);
      if (positions.size > 40) {
        const oldest = positions.keys().next().value;
        if (oldest !== undefined) positions.delete(oldest);
      }
    };
    const restore = () => {
      if (!restoring) return;
      element.scrollTop = target;
      if (Math.abs(element.scrollTop - target) <= 1) {
        restoring = false;
        remember();
      }
    };
    const stopRestoring = () => {
      if (restoring) {
        restoring = false;
        remember();
      }
    };
    element.scrollTop = target;
    restore();
    const restoreDeadline = window.setTimeout(stopRestoring, 3000);
    const observer = new ResizeObserver(restore);
    if (restoring && element.firstElementChild) observer.observe(element.firstElementChild);
    element.addEventListener('scroll', remember, { passive: true });
    element.addEventListener('wheel', stopRestoring, { passive: true });
    element.addEventListener('touchstart', stopRestoring, { passive: true });
    element.addEventListener('pointerdown', stopRestoring);
    element.addEventListener('keydown', stopRestoring);
    return () => {
      window.clearTimeout(restoreDeadline);
      observer.disconnect();
      element.removeEventListener('scroll', remember);
      element.removeEventListener('wheel', stopRestoring);
      element.removeEventListener('touchstart', stopRestoring);
      element.removeEventListener('pointerdown', stopRestoring);
      element.removeEventListener('keydown', stopRestoring);
    };
  }, [location.key, navigationType, isWorkspaceRoute]);
  const pageTitle = isWorkspaceRoute
    ? '模板工作台'
    : (ROUTE_TITLES[location.pathname] ?? (location.pathname === '/me' ? '个人中心' : appName));

  useEffect(() => {
    document.title = `${pageTitle} - ${appName}`;
  }, [pageTitle, appName]);

  useEffect(() => {
    const narrowViewport = window.matchMedia('(max-width: 767px)');
    const collapseForNarrowViewport = () => {
      if (narrowViewport.matches) setCollapsed(true);
    };
    collapseForNarrowViewport();
    narrowViewport.addEventListener('change', collapseForNarrowViewport);
    return () => narrowViewport.removeEventListener('change', collapseForNarrowViewport);
  }, []);

  const dailyNavItems: Array<SidebarNavItemConfig> = [
    { to: '/', label: '审批工作台', icon: InboxAnimatedIcon, end: true },
    { to: '/new', label: '发起审批', icon: FilePlusAnimatedIcon },
    {
      to: '/notifications',
      label: '站内信',
      icon: BellAnimatedIcon,
      badge: unreadCount > 0 ? unreadCount : undefined,
    },
  ];

  const adminNavItems: Array<SidebarNavItemConfig> = [
    ...(ability.can('manage', 'Template') || currentUser?.role === 'admin'
      ? [{ to: '/templates', label: '模板管理', icon: SlidersAnimatedIcon, end: false }]
      : []),
    ...(ability.can('manage', 'User') || currentUser?.role === 'admin'
      ? [{ to: '/admin/users', label: '用户管理', icon: UsersAnimatedIcon, end: false }]
      : []),
    ...(ability.can('read', 'Analytics') || currentUser?.role === 'admin'
      ? [{ to: '/admin/analytics', label: '统计分析', icon: BarChartAnimatedIcon, end: false }]
      : []),
    ...(ability.can('read', 'AuditLog') || currentUser?.role === 'admin'
      ? [{ to: '/admin/permissions', label: '权限管理', icon: ShieldCheckAnimatedIcon, end: false }]
      : []),
    ...(ability.can('manage', 'Settings') || currentUser?.role === 'admin'
      ? [{ to: '/admin/settings', label: '系统设置', icon: SettingsAnimatedIcon, end: false }]
      : []),
  ];

  const requestNavigation = (to: string) => { if (to !== location.pathname) void navigate(to); };

  const renderNavItem = (item: SidebarNavItemConfig) => (
    <SidebarNavItem key={item.to} item={item} collapsed={collapsed} />
  );

  const handleSwitchDevUser = (userId: string) => {
    if (userId === getDevUserId()) return;
    if (!risk.dirty && !busy) { performExternal(() => { setDevUserId(userId); window.location.assign('/'); }); return; }
    requestExternal(() => { setDevUserId(userId); window.location.assign('/'); });
  };

  const toggleTheme = () => {
    const next = !isDark;
    setIsDark(next);
    document.documentElement.classList.toggle('dark', next);
    document.documentElement.dataset.theme = next ? 'dark' : 'light';
    document.documentElement.style.colorScheme = next ? 'dark' : 'light';
  };

  return (
    <AbilityProvider value={ability}>
    <ViewStateContext.Provider value={viewState}>
    <DirtyNavigationContext.Provider value={{ updateRisk, requestExternal }}>
      <div className="flex h-dvh overflow-hidden bg-background text-foreground">
      <aside
        className={cn(
          'flex h-full shrink-0 flex-col overflow-hidden border-r border-sidebar-border bg-sidebar text-sidebar-foreground transition-[width] duration-300 ease-[var(--ease-out-expo)]',
          collapsed ? 'w-16' : 'w-60',
        )}
      >
        <div
          className={cn(
            'flex h-14 shrink-0 items-center border-b border-sidebar-border px-3.5',
            collapsed ? 'justify-center' : 'gap-2.5',
          )}
        >
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-sidebar-primary text-sidebar-primary-foreground shadow-2xs transition-transform duration-[var(--motion-fast)] ease-[var(--ease-spring-tactile)] hover:scale-105">
            <CheckSquare className="h-4 w-4" />
          </div>
          {!collapsed && (
            <span className="truncate text-sm font-semibold tracking-tight">
              {appName}
            </span>
          )}
        </div>

        <nav aria-label="主导航" className="min-h-0 flex-1 space-y-4 overflow-y-auto p-2.5">
          <div className="space-y-1">
            {!collapsed && (
              <div className="px-2.5 pb-1 text-[11px] font-medium text-muted-foreground">
                日常办公
              </div>
            )}
            {dailyNavItems.map(renderNavItem)}
          </div>
          {adminNavItems.length > 0 && (
            <div className="space-y-1">
              {collapsed ? (
                <Separator className="my-2" />
              ) : (
                <div className="px-2.5 pb-1 text-[11px] font-medium text-muted-foreground">
                  管理后台
                </div>
              )}
              {adminNavItems.map(renderNavItem)}
            </div>
          )}
        </nav>

        <div className="shrink-0 border-t border-sidebar-border p-3 space-y-2.5">
          <Hint label={collapsed ? '个人中心' : undefined} side="right">
          <NavLink
            to="/me"
            aria-label="个人中心"
            className={cn(
              'group/profile relative flex items-center gap-2.5 rounded-md px-1.5 py-1.5 transition-[color,background-color,transform,scale] duration-[var(--motion-fast)] ease-[var(--ease-out-expo)] hover:bg-sidebar-accent/65 active:scale-[0.97] motion-reduce:active:scale-none',
              collapsed && 'justify-center',
              location.pathname === '/me' && 'text-sidebar-accent-foreground',
            )}
          >
            {location.pathname === '/me' && (
              <m.span
                layoutId="oa-sidebar-active-pill"
                aria-hidden="true"
                transition={MOTION_SPRING.indicator}
                className="pointer-events-none absolute inset-0 rounded-md bg-sidebar-accent ring-1 ring-sidebar-border/60 shadow-2xs"
              />
            )}
            <span aria-hidden="true" className="relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-sidebar-border bg-sidebar-accent text-xs font-medium text-foreground transition-[transform,border-color] duration-[var(--motion-fast)] ease-[var(--ease-spring-tactile)] group-hover/profile:scale-105 group-hover/profile:border-foreground/25">
              {(currentUser?.displayName ?? 'U').slice(0, 1)}
            </span>
            {!collapsed && (
              <div className="relative z-10 min-w-0 flex-1">
                <p className="truncate text-sm font-medium leading-tight">
                  {currentUser?.displayName ?? '加载中…'}
                </p>
                <p className="truncate text-[11px] text-muted-foreground">
                  个人中心
                </p>
              </div>
            )}
          </NavLink>
          </Hint>

          {!collapsed && currentUser?.devAuthEnabled && usersQuery.data && (
            <div className="space-y-1">
              <div className="flex items-center justify-between px-1">
                <span className="text-[11px] font-medium text-muted-foreground">
                  开发身份切换
                </span>
                <Badge variant="outline" className="h-4 px-1 text-[10px]">
                  DEV
                </Badge>
              </div>
              <Select value={getDevUserId()} onValueChange={handleSwitchDevUser}>
                <SelectTrigger
                  data-testid="dev-user-switch"
                  className="h-8 bg-card text-xs"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {usersQuery.data.users.map((u) => (
                    <SelectItem key={u.id} value={u.id}>
                      {u.displayName} ({u.role})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </div>
      </aside>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <header className="relative flex h-14 shrink-0 items-center justify-between border-b border-border bg-card/90 px-3 backdrop-blur sm:px-6">
          <div className="flex items-center gap-3">
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 text-muted-foreground"
              aria-label="切换侧边栏"
              aria-expanded={!collapsed}
              onClick={() => setCollapsed((v) => !v)}
            >
              <PanelLeft
                data-oa-icon-static="true"
                className={cn(
                  'h-4 w-4 transition-[transform,scale] duration-[var(--motion-normal)] ease-[var(--ease-spring-glide)]',
                  collapsed && '-scale-x-100',
                )}
              />
            </Button>
            <Separator orientation="vertical" className="h-4" />
            <div className="flex items-center gap-1.5 text-sm">
              <span className="hidden text-muted-foreground sm:inline">{appName}</span>
              <span className="hidden text-muted-foreground/50 sm:inline">/</span>
              <AnimatePresence mode="wait" initial={false}>
                <m.span
                  key={pageTitle}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: MOTION_DURATION.fast, ease: MOTION_EASE.springGlide }}
                  className="inline-block font-medium text-foreground"
                >
                  {pageTitle}
                </m.span>
              </AnimatePresence>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <CommandPalette onNavigate={requestNavigation} items={[...dailyNavItems, ...adminNavItems, { to: '/me', label: '个人中心' }]} />
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 text-muted-foreground"
              aria-label="切换主题"
              aria-pressed={isDark}
              onClick={toggleTheme}
            >
              <MorphIcon iconKey={isDark ? 'sun' : 'moon'}>
                {isDark ? (
                  <Sun data-oa-icon-static="true" className="h-4 w-4" />
                ) : (
                  <Moon data-oa-icon-static="true" className="h-4 w-4" />
                )}
              </MorphIcon>
            </Button>
          </div>
          <TopLoadingBar />
        </header>

        {isWorkspaceRoute ? (
          <main
            data-layout="workspace"
            className="flex min-h-0 flex-1 flex-col overflow-hidden"
          >
            <Outlet />
          </main>
        ) : (
          <main
            ref={contentRef}
            data-layout="content"
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
          >
            <div className="mx-auto max-w-6xl p-3 sm:p-6">
              <PageTransition routeKey={location.pathname}>
                <Outlet />
              </PageTransition>
            </div>
          </main>
        )}
      </div>
    </div>
      <ConfirmDialog
        open={blocker.state === 'blocked' || pendingExternal !== null}
        onOpenChange={(open) => {
          if (open) return;
          if (blocker.state === 'blocked') blocker.reset();
          setPendingExternal(null);
        }}
        title={busy ? '操作尚未完成' : '离开当前页面？'}
        description={busy ? '请求仍在处理中，请返回当前页面，确认结果后再离开。' : '当前修改尚未保存，离开后可能丢失这些修改。'}
        confirmLabel={busy ? '返回当前页面' : '放弃修改并离开'}
        variant={busy ? 'default' : 'destructive'}
        onConfirm={() => {
          if (busy) {
            if (blocker.state === 'blocked') blocker.reset();
            setPendingExternal(null);
            return;
          }
          if (blocker.state === 'blocked') blocker.proceed();
          else if (pendingExternal) performExternal(pendingExternal);
          setPendingExternal(null);
        }}
      />
    </DirtyNavigationContext.Provider>
    </ViewStateContext.Provider>
    </AbilityProvider>
  );
}

interface SidebarNavItemConfig {
  to: string;
  label: string;
  icon: ComponentType<AnimatedIconProps>;
  end?: boolean;
  badge?: number;
}

function SidebarNavItem({
  item,
  collapsed,
}: {
  item: SidebarNavItemConfig;
  collapsed: boolean;
}) {
  const { signal, handlers } = useIconMotionHost<HTMLAnchorElement>();

  // Tooltip 的 asChild 需要字符串类名，防止 NavLink 回调被转成文本并丢失定位。
  return (
    <IconMotionProvider value={signal}>
      <Hint label={collapsed ? item.label : undefined} side="right">
      <NavLink
        to={item.to}
        end={item.end}
        aria-label={item.label}
        {...handlers}
        className={cn(
            'relative flex items-center rounded-md px-2.5 py-2 text-sm font-medium transition-[color,background-color,transform,scale] duration-[var(--motion-fast)] ease-[var(--ease-out-expo)] active:scale-[0.97] motion-reduce:active:scale-none',
            collapsed ? 'justify-center' : 'justify-between',
            'text-muted-foreground hover:bg-sidebar-accent/65 hover:text-sidebar-foreground aria-[current=page]:text-sidebar-accent-foreground',
          )
        }
      >
        {({ isActive }) => (
          <>
            {isActive && (
              <m.span
                layoutId="oa-sidebar-active-pill"
                aria-hidden="true"
                transition={MOTION_SPRING.indicator}
                className="pointer-events-none absolute inset-0 rounded-md bg-sidebar-accent ring-1 ring-sidebar-border/60 shadow-2xs"
              />
            )}
            <span className="relative z-10 flex items-center gap-2.5">
              <item.icon className="h-4 w-4 shrink-0" />
              {collapsed && item.badge !== undefined && (
                <span className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-destructive" />
              )}
              {!collapsed && <span className="truncate">{item.label}</span>}
            </span>
            {!collapsed && item.badge !== undefined && (
              <Badge
                variant="secondary"
                className="relative z-10 h-5 min-w-5 justify-center px-1.5 text-[11px]"
              >
                <CountTick value={item.badge} />
              </Badge>
            )}
          </>
        )}
      </NavLink>
      </Hint>
    </IconMotionProvider>
  );
}
