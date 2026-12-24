import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { useQuery } from '@tanstack/react-query';
import { get } from '../lib/api';
import { startTheme } from '../lib/theme';
import type { Session } from '../lib/types';
import { Loading, Questions, Toasts } from '../ui/kit';
import { Phone } from './Phone';

startTheme();
const client = new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 30_000 } } });

/** The practice phone on its own, so it can be opened on a real phone next to the computer. */
function App() {
  const [text] = useState(() => new URLSearchParams(location.search).get('text') ?? '');
  const { data } = useQuery({ queryKey: ['session'], queryFn: () => get<Session>('/session') });
  useEffect(() => {
    if (data && !data.user) location.href = `/admin?next=${encodeURIComponent(location.pathname + location.search)}`;
    if (text) history.replaceState(null, '', '/phone');
  }, [data, text]);
  if (!data?.user) return <Loading />;
  return <main className="phone-page"><Phone text={text} /></main>;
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
