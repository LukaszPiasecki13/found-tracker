import type { ReactElement, ReactNode } from 'react';
import { render } from '@testing-library/react';
import type { RenderOptions } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { SnackbarProvider } from 'notistack';
import { ThemeProvider } from '@mui/material/styles';
import { theme } from '../lib/theme';

export const createTestQueryClient = (): QueryClient =>
  new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false },
    },
  });

interface ProvidersOptions {
  /** Initial URL of the in-memory router. */
  route?: string;
  /** Route pattern the element is mounted under, e.g. `/pockets/:slug`. */
  path?: string;
  queryClient?: QueryClient;
  /** Extra routes rendered next to the tested one (redirect targets). */
  extraRoutes?: ReactNode;
}

/** Renders `ui` inside the same providers the app uses (theme, query client, snackbar, router). */
export function renderWithProviders(
  ui: ReactElement,
  {
    route = '/',
    path = '*',
    queryClient = createTestQueryClient(),
    extraRoutes,
  }: ProvidersOptions = {},
  options?: Omit<RenderOptions, 'wrapper'>
) {
  const result = render(
    <ThemeProvider theme={theme}>
      <QueryClientProvider client={queryClient}>
        <SnackbarProvider>
          <MemoryRouter initialEntries={[route]}>
            <Routes>
              <Route path={path} element={ui} />
              {extraRoutes}
            </Routes>
          </MemoryRouter>
        </SnackbarProvider>
      </QueryClientProvider>
    </ThemeProvider>,
    options
  );
  return { ...result, queryClient };
}
