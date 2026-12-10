import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  createBrowserRouter,
  createRoutesFromElements,
  RouterProvider,
  Outlet,
  Route,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import { Toaster } from 'sonner';
import { AppShell } from '@/components/AppShell';
import { MotionRoot } from '@/components/motion/MotionPrimitives';
import { EmptyState } from '@/components/composite/EmptyState';
import { AccessDeniedState } from '@/components/composite/AccessDeniedState';
import { buildAbilityFromPacked } from '@/lib/ability';
import { ApiError, api, isSessionExpired, onSessionExpired } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { NewApprovalPage } from '@/pages/NewApprovalPage';
import { NotificationsPage } from '@/pages/NotificationsPage';
import { PersonalCenterPage } from '@/pages/PersonalCenterPage';
import { TemplatesListPage } from '@/pages/TemplatesListPage';
import { WorkbenchPage } from '@/pages/WorkbenchPage';

const TemplateStudioPage = lazy(() => import('@/pages/TemplateStudioPage'));
const UsersAdminPage = lazy(() => import('@/pages/UsersAdminPage'));
const AnalyticsPage = lazy(() => import('@/pages/AnalyticsPage'));
const PermissionsAdminPage = lazy(() => import('@/pages/PermissionsAdminPage'));
const SettingsAdminPage = lazy(() => import('@/pages/SettingsAdminPage'));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (failureCount, error) =>
        !(error instanceof ApiError && error.status === 401) && failureCount < 1,
      staleTime: 5000,
    },
  },
});

interface IdentitySnapshot {
  userId: string | null;
  switching: boolean;
}

let identitySnapshot: IdentitySnapshot = { userId: null, switching: false };
const identityListeners = new Set<() => void>();

function subscribeIdentity(listener: () => void) {
  identityListeners.add(listener);
  return () => identityListeners.delete(listener);
}

function getIdentitySnapshot() {
  return identitySnapshot;
}

function updateIdentitySnapshot(next: IdentitySnapshot) {
  if (
    identitySnapshot.userId === next.userId &&
    identitySnapshot.switching === next.switching
  ) {
    return;
  }
  identitySnapshot = next;
  identityListeners.forEach((listener) => listener());
}

function SessionExpiredGate({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [expired, setExpired] = useState(isSessionExpired);

  useEffect(
    () =>
      onSessionExpired(() => {
        setExpired(true);
        void queryClient.cancelQueries().then(() => queryClient.clear());
      }),
    [queryClient],
  );

  if (!expired) return children;
  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-6">
      <Card className="w-full max-w-lg">
        <CardHeader>
          <CardTitle>Workbench 会话已失效</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-sm text-muted-foreground">
          <p>为保护账号资料，当前页面数据已清除。请从 Workbench 应用入口重新打开审批应用。</p>
          <p>如果刚完成平台登录，也可以先重新加载此页面；页面不会自动重试刚才的提交操作。</p>
          <Button type="button" onClick={() => window.location.reload()}>
            重新加载页面
          </Button>
        </CardContent>
      </Card>
    </main>
  );
}

function IdentityCacheBoundary({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const location = useLocation();
  const identity = useSyncExternalStore(
    subscribeIdentity,
    getIdentitySnapshot,
    getIdentitySnapshot,
  );
  const transitionGeneration = useRef(0);
  const lastLocationKeyRef = useRef(location.key);
  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: api.me,
    refetchOnWindowFocus: 'always',
    refetchOnMount: 'always',
    staleTime: 0,
  });
  const refreshMe = meQuery.refetch;

  useEffect(() => {
    const currentUserId = meQuery.data?.user.localUserId;
    if (!currentUserId) return;
    if (identity.userId === null) {
      updateIdentitySnapshot({ userId: currentUserId, switching: false });
      return;
    }
    if (identity.userId === currentUserId) return;

    const generation = ++transitionGeneration.current;
    updateIdentitySnapshot({ userId: identity.userId, switching: true });
    void queryClient.cancelQueries().then(() => {
      if (generation !== transitionGeneration.current) return;
      queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== 'me' });
      queryClient.getMutationCache().clear();
      updateIdentitySnapshot({ userId: currentUserId, switching: false });
    });
  }, [identity.userId, meQuery.data?.user.localUserId, queryClient]);

  useEffect(() => {
    if (lastLocationKeyRef.current === location.key) return;
    lastLocationKeyRef.current = location.key;
    // Silently revalidate active Workbench identity on route transitions without unmounting AppShell.
    // If the user switched accounts in another tab, the identity effect above still clears cache and remounts.
    void refreshMe();
  }, [location.key, refreshMe]);

  if (meQuery.isError && !(meQuery.error instanceof ApiError && meQuery.error.status === 401)) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background p-6">
        <EmptyState
          title="暂时无法验证 Workbench 账号"
          description="请稍后重新加载页面。登录验证恢复前，审批内容暂不展示。"
          action={<Button onClick={() => window.location.reload()}>重新加载页面</Button>}
        />
      </main>
    );
  }

  const currentUserId = meQuery.data?.user.localUserId;
  if (
    identity.switching ||
    (identity.userId !== null &&
      currentUserId !== undefined &&
      identity.userId !== currentUserId)
  ) {
    return (
      <div className="p-8 text-center text-sm text-muted-foreground" role="status">
        正在确认 Workbench 账号并清除上一位用户的数据…
      </div>
    );
  }

  if (!currentUserId || identity.userId !== currentUserId) return <div role="status" className="p-8 text-center text-sm text-muted-foreground">正在确认账号…</div>;
  return <div key={currentUserId}>{children}</div>;
}

function AdminGuard({
  action,
  subject,
  children,
}: {
  action: 'manage' | 'read';
  subject: 'Template' | 'User' | 'Analytics' | 'AuditLog' | 'Settings';
  children: ReactNode;
}) {
  const navigate = useNavigate();
  const meQuery = useQuery({ queryKey: ['me'], queryFn: api.me });
  const abilitiesQuery = useQuery({
    queryKey: ['me-abilities'],
    queryFn: api.meAbilities,
  });

  if (meQuery.isLoading || abilitiesQuery.isLoading) {
    return (
      <div className="p-8 text-center text-sm text-muted-foreground">
        正在校验访问权限…
      </div>
    );
  }

  const ability = buildAbilityFromPacked(abilitiesQuery.data?.packedRules ?? []);
  const isAllowed =
    meQuery.data?.user.role === 'admin' || ability.can(action, subject);

  if (!isAllowed) {
    return (
      <div className="py-10">
        <AccessDeniedState onBack={() => void navigate('/')} />
      </div>
    );
  }

  return <>{children}</>;
}

function SessionRoute() {
  return (
    <SessionExpiredGate>
      <IdentityCacheBoundary><Outlet /></IdentityCacheBoundary>
    </SessionExpiredGate>
  );
}

const router = createBrowserRouter(createRoutesFromElements(
  <Route element={<SessionRoute />}>
                <Route element={<AppShell />}>
                  <Route index element={<WorkbenchPage />} />
                  <Route path="new" element={<NewApprovalPage />} />
                  <Route path="notifications" element={<NotificationsPage />} />
                  <Route path="me" element={<PersonalCenterPage />} />
                  <Route
                    path="templates"
                    element={
                      <AdminGuard action="manage" subject="Template">
                        <TemplatesListPage />
                      </AdminGuard>
                    }
                  />
                  <Route
                    path="templates/:id/studio"
                    element={
                      <AdminGuard action="manage" subject="Template">
                        <Suspense
                          fallback={
                            <div className="p-8 text-center text-sm text-muted-foreground">
                              正在加载设计器...
                            </div>
                          }
                        >
                          <TemplateStudioPage />
                        </Suspense>
                      </AdminGuard>
                    }
                  />
                  <Route
                    path="admin/users"
                    element={
                      <AdminGuard action="manage" subject="User">
                        <Suspense
                          fallback={
                            <div className="p-8 text-center text-sm text-muted-foreground">
                              正在加载用户管理...
                            </div>
                          }
                        >
                          <UsersAdminPage />
                        </Suspense>
                      </AdminGuard>
                    }
                  />
                  <Route
                    path="admin/analytics"
                    element={
                      <AdminGuard action="read" subject="Analytics">
                        <Suspense
                          fallback={
                            <div className="p-8 text-center text-sm text-muted-foreground">
                              正在加载统计分析...
                            </div>
                          }
                        >
                          <AnalyticsPage />
                        </Suspense>
                      </AdminGuard>
                    }
                  />
                  <Route
                    path="admin/permissions"
                    element={
                      <AdminGuard action="read" subject="AuditLog">
                        <Suspense
                          fallback={
                            <div className="p-8 text-center text-sm text-muted-foreground">
                              正在加载权限管理...
                            </div>
                          }
                        >
                          <PermissionsAdminPage />
                        </Suspense>
                      </AdminGuard>
                    }
                  />
                  <Route
                    path="admin/settings"
                    element={
                      <AdminGuard action="manage" subject="Settings">
                        <Suspense
                          fallback={
                            <div className="p-8 text-center text-sm text-muted-foreground">
                              正在加载系统设置...
                            </div>
                          }
                        >
                          <SettingsAdminPage />
                        </Suspense>
                      </AdminGuard>
                    }
                  />
                </Route>
  </Route>
));

export function App() {
  return (
    <MotionRoot>
      <TooltipProvider>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
        <Toaster position="top-right" richColors closeButton />
      </QueryClientProvider>
      </TooltipProvider>
    </MotionRoot>
  );
}
