import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import App from './App.tsx';
import './index.css';
import { clearCacheBustParam, reloadWithCacheBust } from './lib/chunkRetry';

clearCacheBustParam();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5, // 5 minutes
      gcTime: 1000 * 60 * 30, // 30 minutes
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

// Automatically recover if browser has stale index.html referencing old chunk hashes after a deploy
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  reloadWithCacheBust(false);
});

// Suppress benign development errors from Vite/HMR
window.addEventListener('unhandledrejection', (event) => {
  if (event.reason?.message?.includes('WebSocket closed without opened') || 
      event.reason?.message?.includes('[vite] failed to connect to websocket')) {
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
