import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { AppShell } from '@/components/AppShell';
import { NewApprovalPage } from '@/pages/NewApprovalPage';
import { NotificationsPage } from '@/pages/NotificationsPage';
import { TemplatesPage } from '@/pages/TemplatesPage';
import { WorkbenchPage } from '@/pages/WorkbenchPage';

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
            <Route path="templates" element={<TemplatesPage />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
