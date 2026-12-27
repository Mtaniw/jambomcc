import { db } from '../firebase';
import { onSnapshotsInSync, waitForPendingWrites } from 'firebase/firestore';

export interface OfflineSyncState {
  isOnline: boolean;
  pendingCount: number;
  hasPendingWrites: boolean;
  isSyncing: boolean;
  lastSyncedAt: string | null;
}

type Listener = (state: OfflineSyncState) => void;

const listeners = new Set<Listener>();
const pendingOperations = new Map<string, string>();
let initialized = false;

let currentState: OfflineSyncState = {
  isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
  pendingCount: 0,
  hasPendingWrites: false,
  isSyncing: false,
  lastSyncedAt: null,
};

function notify() {
  const next: OfflineSyncState = {
    ...currentState,
    pendingCount: pendingOperations.size,
    hasPendingWrites: pendingOperations.size > 0,
  };
  currentState = next;
  listeners.forEach((fn) => fn(next));
}

export function initOfflineSyncMonitor(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  const handleOnline = () => {
    currentState = {
      ...currentState,
      isOnline: true,
      isSyncing: pendingOperations.size > 0,
    };
    notify();

    waitForPendingWrites(db)
      .then(() => {
        pendingOperations.clear();
        currentState = {
          ...currentState,
          isOnline: true,
          isSyncing: false,
          lastSyncedAt: new Date().toISOString(),
        };
        notify();
      })
      .catch(() => {
        currentState = {
          ...currentState,
          isSyncing: false,
        };
        notify();
      });
  };

  const handleOffline = () => {
    currentState = {
      ...currentState,
      isOnline: false,
      isSyncing: false,
    };
    notify();
  };

  window.addEventListener('online', handleOnline);
  window.addEventListener('offline', handleOffline);

  try {
    onSnapshotsInSync(db, () => {
      if (navigator.onLine && pendingOperations.size > 0) {
        waitForPendingWrites(db)
          .then(() => {
            if (pendingOperations.size > 0) {
              pendingOperations.clear();
              currentState = {
                ...currentState,
                isSyncing: false,
                lastSyncedAt: new Date().toISOString(),
              };
              notify();
            }
          })
          .catch(() => {});
      }
    });
  } catch {
    // Fallback cleanly if snapshots-in-sync listener is unavailable
  }
}

export function subscribeOfflineSync(listener: Listener): () => void {
  initOfflineSyncMonitor();
  listeners.add(listener);
  listener({
    ...currentState,
    pendingCount: pendingOperations.size,
    hasPendingWrites: pendingOperations.size > 0,
  });
  return () => {
    listeners.delete(listener);
  };
}

export function getOfflineSyncSnapshot(): OfflineSyncState {
  initOfflineSyncMonitor();
  return {
    ...currentState,
    pendingCount: pendingOperations.size,
    hasPendingWrites: pendingOperations.size > 0,
  };
}

/**
 * Executes a Firestore write mutation so that when the device is offline
 * (or server acknowledgment takes longer than timeoutMs), the UI resolves
 * immediately once the write is safely queued in Firestore's persistent IndexedDB cache,
 * while continuing to track server confirmation in the background.
 */
export async function offlineSafeWrite<T>(
  operation: Promise<T>,
  label = 'write',
  timeoutMs = 500
): Promise<{ result?: T; queuedOffline: boolean }> {
  initOfflineSyncMonitor();
  const opId = `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  pendingOperations.set(opId, label);
  notify();

  const cleanup = (synced: boolean) => {
    pendingOperations.delete(opId);
    if (synced) {
      currentState = {
        ...currentState,
        isSyncing: false,
        lastSyncedAt: new Date().toISOString(),
      };
    }
    notify();
  };

  operation.then(
    () => cleanup(true),
    () => {
      pendingOperations.delete(opId);
      notify();
    }
  );

  // If offline right now, return immediately because Firestore persistent cache already stored it synchronously
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { queuedOffline: true };
  }

  return new Promise<{ result?: T; queuedOffline: boolean }>((resolve, reject) => {
    let settled = false;

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve({ queuedOffline: true });
    }, timeoutMs);

    operation
      .then((res) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve({ result: res, queuedOffline: false });
      })
      .catch((err) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        reject(err);
      });
  });
}

const OFFLINE_CACHE_PREFIX = 'jamukaya_offline_';
const MAX_COLLECTION_CACHE_CHARS = 40_000;
const MAX_TOTAL_OFFLINE_CACHE_CHARS = 150_000;

function clearOfflineCollectionCaches(): void {
  try {
    const storage = window.localStorage;
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const k = storage.key(i);
      if (k && k.startsWith(OFFLINE_CACHE_PREFIX)) {
        keys.push(k);
      }
    }
    keys.forEach((k) => storage.removeItem(k));
  } catch {
    // Ignore storage cleanup errors
  }
}

export function cacheLocalCollection<T>(key: string, items: T[]): void {
  if (typeof window === 'undefined') return;
  const storageKey = `${OFFLINE_CACHE_PREFIX}${key}`;
  try {
    const storage = window.localStorage;
    const serialized = JSON.stringify(items);

    // Large collections are already persisted by Firestore's IndexedDB cache;
    // keep localStorage reserved for small fast-paint lookup lists only.
    if (serialized.length > MAX_COLLECTION_CACHE_CHARS) {
      storage.removeItem(storageKey);
      return;
    }

    let otherBytes = 0;
    for (let i = 0; i < storage.length; i += 1) {
      const k = storage.key(i);
      if (k && k.startsWith(OFFLINE_CACHE_PREFIX) && k !== storageKey) {
        otherBytes += storage.getItem(k)?.length ?? 0;
      }
    }

    if (otherBytes + serialized.length > MAX_TOTAL_OFFLINE_CACHE_CHARS) {
      storage.removeItem(storageKey);
      return;
    }

    storage.setItem(storageKey, serialized);
  } catch {
    // Free replaceable collection caches if the browser hits its storage quota.
    clearOfflineCollectionCaches();
  }
}

export function readCachedCollection<T>(key: string): T[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(`jamukaya_offline_${key}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
