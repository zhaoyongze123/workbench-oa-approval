import { lazy, Suspense } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { Toaster } from 'sonner';
import { AppShell } from '@/components/AppShell';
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

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route element={<AppShell />}>
            <Route index element={<WorkbenchPage />} />
            <Route path="new" element={<NewApprovalPage />} />
            <Route path="notifications" element={<NotificationsPage />} />
            <Route path="templates" element={<TemplatesListPage />} />
            <Route
              path="templates/:id/studio"
              element={
                <Suspense
                  fallback={
                    <div className="p-8 text-center text-sm text-muted-foreground">
                      正在加载设计器...
                    </div>
                  }
                >
                  <TemplateStudioPage />
                </Suspense>
              }
            />
            <Route
              path="admin/users"
              element={
                <Suspense
                  fallback={
                    <div className="p-8 text-center text-sm text-muted-foreground">
                      正在加载用户管理...
                    </div>
                  }
                >
                  <UsersAdminPage />
                </Suspense>
              }
            />
            <Route
              path="admin/analytics"
              element={
                <Suspense
                  fallback={
                    <div className="p-8 text-center text-sm text-muted-foreground">
                      正在加载统计分析...
                    </div>
                  }
                >
                  <AnalyticsPage />
                </Suspense>
              }
            />
            <Route
              path="admin/permissions"
              element={
                <Suspense
                  fallback={
                    <div className="p-8 text-center text-sm text-muted-foreground">
                      正在加载权限管理...
                    </div>
                  }
                >
                  <PermissionsAdminPage />
                </Suspense>
              }
            />
            <Route
              path="admin/settings"
              element={
                <Suspense
                  fallback={
                    <div className="p-8 text-center text-sm text-muted-foreground">
                      正在加载系统设置...
                    </div>
                  }
                >
                  <SettingsAdminPage />
                </Suspense>
              }
            />
          </Route>
        </Routes>
      </BrowserRouter>
      <Toaster position="top-right" richColors closeButton />
    </QueryClientProvider>
  );
}
