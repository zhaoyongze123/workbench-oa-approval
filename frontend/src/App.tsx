import { lazy, Suspense, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { BrowserRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { Toaster } from 'sonner';
import { AppShell } from '@/components/AppShell';
import { AccessDeniedState } from '@/components/composite/AccessDeniedState';
import { buildAbilityFromPacked } from '@/lib/ability';
import { api } from '@/lib/api';
import { NewApprovalPage } from '@/pages/NewApprovalPage';
import { NotificationsPage } from '@/pages/NotificationsPage';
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
      retry: 1,
      staleTime: 5000,
    },
  },
});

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

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route element={<AppShell />}>
            <Route index element={<WorkbenchPage />} />
            <Route path="new" element={<NewApprovalPage />} />
            <Route path="notifications" element={<NotificationsPage />} />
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
        </Routes>
      </BrowserRouter>
      <Toaster position="top-right" richColors closeButton />
    </QueryClientProvider>
  );
}
