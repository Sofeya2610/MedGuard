import { RouterProvider } from 'react-router/dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'sonner';
import { I18nProvider } from '@/i18n';
import { AuthProvider } from '@/features/auth/AuthProvider';
import { toProblem } from '@/shared/api/http';
import { router } from './router';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 20_000,
      refetchOnWindowFocus: true,
      // never retry client errors (403 consent, 404, 422): they will not heal by themselves
      retry: (count, err) => {
        const s = toProblem(err).status;
        return (s === 0 || s >= 500) && count < 2;
      },
    },
  },
});

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        <AuthProvider>
          <RouterProvider router={router} />
          <Toaster
            position="top-center"
            toastOptions={{
              className: '!rounded-lg !bg-surface !text-ink !shadow-lift !ring-1 !ring-ink/[0.06] !font-sans !text-[15px]',
            }}
          />
        </AuthProvider>
      </I18nProvider>
    </QueryClientProvider>
  );
}
