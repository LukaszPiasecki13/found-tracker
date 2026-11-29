import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { SnackbarProvider } from 'notistack';
import './index.css';
import App from './App.tsx';
import ErrorBoundary from './components/ErrorBoundary.tsx';
import { createQueryClient } from './lib/queryClient.ts';
import { persistQueryCache, restoreQueryCache } from './lib/queryPersistence.ts';
import { tokenStorage } from './lib/tokenStorage.ts';

const queryClient = createQueryClient();
// Show the last answers at once (they refresh in the background); only for a signed-in
// user - without a token the save would belong to nobody.
if (tokenStorage.getAccess() !== null) restoreQueryCache(queryClient);
persistQueryCache(queryClient);

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Missing #root element in index.html');
}

createRoot(rootElement).render(
  <StrictMode>
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <SnackbarProvider maxSnack={3} anchorOrigin={{ vertical: 'top', horizontal: 'right' }}>
          <App />
        </SnackbarProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  </StrictMode>
);
