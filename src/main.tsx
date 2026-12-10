import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import App from './App.tsx';
import './index.css';
import { clearCacheBustParam, reloadWithCacheBust } from './lib/chunkRetry';
import { initOfflineSyncMonitor } from './lib/offlineSync';

clearCacheBustParam();
initOfflineSyncMonitor();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5, // 5 minutes
      gcTime: 1000 * 60 * 30, // 30 minutes
      retry: 1,
      refetchOnWindowFocus: false,
      networkMode: 'offlineFirst',
    },
    mutations: {
      networkMode: 'always',
    },
  },
});

// Automatically recover if browser has stale index.html referencing old chunk hashes after a deploy
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  reloadWithCacheBust(false);
});

// Suppress benign development & browser extension channel errors
window.addEventListener('unhandledrejection', (event) => {
  const msg = String(event.reason?.message || event.reason || '');
  if (
    msg.includes('WebSocket closed without opened') ||
    msg.includes('[vite] failed to connect to websocket') ||
    msg.includes('Could not establish connection') ||
    msg.includes('Receiving end does not exist')
  ) {
    event.preventDefault();
    return;
  }
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
