import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  CheckSquare,
  FilePlus2,
  Inbox,
  LayoutGrid,
  Settings2,
} from 'lucide-react';
import { NavLink, Outlet } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { api, getDevUserId, setDevUserId } from '@/lib/api';
import { cn } from '@/lib/utils';

export function AppShell() {
  const queryClient = useQueryClient();
  void queryClient;
  const meQuery = useQuery({ queryKey: ['me'], queryFn: api.me });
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

  const navItems = [
    { to: '/', label: '审批工作台', icon: Inbox, end: true },
    { to: '/new', label: '发起审批', icon: FilePlus2 },
    {
      to: '/notifications',
      label: '站内信',
      icon: Bell,
      badge: unreadCount > 0 ? unreadCount : undefined,
    },
    ...(currentUser?.role === 'admin'
      ? [{ to: '/templates', label: '模板管理', icon: Settings2 }]
      : []),
  ];

  const handleSwitchDevUser = (userId: string) => {
    setDevUserId(userId);
    window.location.assign('/');
  };

  return (
    <div className="flex min-h-screen bg-background text-foreground">
      <aside className="flex w-60 shrink-0 flex-col border-r bg-card/50">
        <div className="flex h-14 items-center gap-2.5 border-b px-4">
          <div className="flex h-7 w-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <CheckSquare className="h-4 w-4" />
          </div>
          <span className="text-sm font-semibold tracking-tight">OA 审批</span>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                cn(
                  'flex items-center justify-between rounded-md px-3 py-2 text-sm font-medium transition-colors',
                  isActive
                    ? 'bg-accent text-accent-foreground'
                    : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
                )
              }
            >
              <span className="flex items-center gap-2.5">
                <item.icon className="h-4 w-4" />
                {item.label}
              </span>
              {item.badge !== undefined && (
                <Badge variant="default" className="h-5 px-1.5 text-[11px]">
                  {item.badge}
                </Badge>
              )}
            </NavLink>
          ))}
        </nav>

        <div className="border-t p-3 space-y-2">
          <div className="flex items-center gap-2 rounded-md px-2 py-1.5">
            <LayoutGrid className="h-4 w-4 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">
                {currentUser?.displayName ?? '加载中…'}
              </p>
              <p className="truncate text-xs text-muted-foreground">
                {currentUser?.role === 'admin' ? '管理员' : '成员'}
              </p>
            </div>
          </div>

          {currentUser?.devAuthEnabled && usersQuery.data && (
            <div className="space-y-1 pt-1">
              <label
                htmlFor="dev-user-switch"
                className="block px-1 text-[11px] font-medium text-muted-foreground"
              >
                开发身份切换
              </label>
              <select
                id="dev-user-switch"
                data-testid="dev-user-switch"
                value={getDevUserId()}
                onChange={(e) => handleSwitchDevUser(e.target.value)}
                className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs focus:outline-none focus:ring-1 focus:ring-ring"
              >
                {usersQuery.data.users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.displayName} ({u.role})
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </aside>

      <main className="flex-1 overflow-auto">
        <div className="mx-auto max-w-6xl p-6">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
