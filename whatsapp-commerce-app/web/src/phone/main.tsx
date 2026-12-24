import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { get, retry } from '../lib/api';
import { startTheme } from '../lib/theme';
import type { Session } from '../lib/types';
import { Loading, Questions, Toasts } from '../ui/kit';
import { Phone } from './Phone';

startTheme();
const client = new QueryClient({ defaultOptions: { queries: { retry, staleTime: 30_000 } } });

/** The practice phone on its own, so it can be opened on a real phone next to the computer. */
function App() {
  const [asked] = useState(() => new URLSearchParams(location.search));
  const { data, refetch } = useQuery({ queryKey: ['session'], queryFn: () => get<Session>('/session') });
  useEffect(() => {
    const again = () => void refetch();
    window.addEventListener('signed-out', again);
    return () => window.removeEventListener('signed-out', again);
  }, [refetch]);
  useEffect(() => {
    if (data && !data.user) location.href = `/admin?next=${encodeURIComponent(location.pathname + location.search)}`;
    else if (data && location.search) history.replaceState(null, '', '/phone');
  }, [data]);
  if (!data?.user) return <Loading />;
  return <main className="phone-page"><h1 className="sr">Practice phone</h1><Phone text={asked.get('text') ?? ''} dial={asked.get('call') === '1'} /></main>;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <App />
      <Toasts />
      <Questions />
    </QueryClientProvider>
  </StrictMode>,
);
