import { ComponentType, lazy } from 'react';

const RELOAD_STORAGE_KEY = 'jambo_chunk_reload_at';
const RELOAD_COOLDOWN_MS = 20_000;

export function isReactDispatcherError(error: unknown): boolean {
  const message =
    error instanceof Error
      ? `${error.name} ${error.message}`
      : typeof error === 'string'
      ? error
      : String(error || '');

  return (
    /Cannot read properties of null \(reading 'use[A-Z]\w*'\)/i.test(message) ||
    /null is not an object \(evaluating '.*\.use[A-Z]\w*'\)/i.test(message) ||
    /Invalid hook call/i.test(message)
  );
}

export function isChunkLoadError(error: unknown): boolean {
  const message =
    error instanceof Error
      ? `${error.name} ${error.message}`
      : typeof error === 'string'
      ? error
      : String(error || '');

  return (
    /Failed to fetch dynamically imported module/i.test(message) ||
    /Importing a module script failed/i.test(message) ||
    /error loading dynamically imported module/i.test(message) ||
    /Loading chunk [\w-]+ failed/i.test(message) ||
    /Loading CSS chunk [\w-]+ failed/i.test(message) ||
    /ChunkLoadError/i.test(message) ||
    /Unable to preload CSS/i.test(message)
  );
}

export function reloadWithCacheBust(force = false): boolean {
  try {
    const now = Date.now();
    if (!force) {
      const lastReloadRaw = window.sessionStorage.getItem(RELOAD_STORAGE_KEY);
      const lastReloadAt = lastReloadRaw ? Number(lastReloadRaw) : 0;
      if (Number.isFinite(lastReloadAt) && now - lastReloadAt < RELOAD_COOLDOWN_MS) {
        return false;
      }
    }
    window.sessionStorage.setItem(RELOAD_STORAGE_KEY, String(now));
    const url = new URL(window.location.href);
    url.searchParams.set('_v', String(now));
    window.location.replace(url.toString());
    return true;
  } catch {
    window.location.reload();
    return true;
  }
}

export function clearCacheBustParam(): void {
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.has('_v')) {
      url.searchParams.delete('_v');
      window.history.replaceState(null, '', url.toString());
    }
  } catch {
    // Ignore history API restrictions
  }
}

export function lazyWithRetry<T extends ComponentType<any>>(
  importer: () => Promise<{ default: T }>
) {
  return lazy(async () => {
    try {
      return await importer();
    } catch (firstError) {
      if (!isChunkLoadError(firstError)) {
        throw firstError;
      }

      // Brief retry for transient network glitches
      await new Promise((resolve) => setTimeout(resolve, 250));

      try {
        return await importer();
      } catch (retryError) {
        if (isChunkLoadError(retryError)) {
          const reloaded = reloadWithCacheBust(false);
          if (reloaded) {
            // Keep Promise pending briefly while browser navigates to the fresh build
            return await new Promise<{ default: T }>(() => {});
          }
        }
        throw retryError;
      }
    }
  });
}
