import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { retry } from '../lib/api';
import { startTheme } from '../lib/theme';
import { Questions, Toasts } from '../ui/kit';
import { App } from './App';
import './shop.css';

startTheme();
const client = new QueryClient({ defaultOptions: { queries: { retry, staleTime: 60_000 } } });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <App />
      <Toasts />
      <Questions />
    </QueryClientProvider>
  </StrictMode>,
);
