import 'virtual:tracker-theme.css';
import './styles.css';

import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { ApiError } from './api/client.ts';
import { ME } from './api/session.ts';
import { App } from './app.tsx';
import { Announcer } from './ui/announcer.tsx';

/**
 * A session that ended while the page was open (it ran out, or the person
 * signed out in another tab) answers a call with 401: ask who is signed in
 * again, and the page turns to the way back in through the host app.
 */
const signedOut = (err: unknown) => {
  if (err instanceof ApiError && err.status === 401) void client.invalidateQueries({ queryKey: ME });
};

const client: QueryClient = new QueryClient({
  queryCache: new QueryCache({ onError: signedOut }),
  mutationCache: new MutationCache({ onError: signedOut }),
  defaultOptions: {
    queries: {
      // A refusal is the server's answer, not a blip: asking again changes nothing.
      retry: (count, err) => !(err instanceof ApiError && err.status < 500) && count < 2,
      refetchOnWindowFocus: true,
    },
  },
});

const root = document.getElementById('root');
if (!root) throw new Error('The page has no #root to draw in.');
createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <Announcer />
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
