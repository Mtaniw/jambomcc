import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import firebaseConfig from '../firebase-applet-config.json';
import {
  doc,
  getDocFromServer,
  initializeFirestore,
  memoryLocalCache,
  persistentLocalCache,
  persistentSingleTabManager,
} from 'firebase/firestore';

const OFFLINE_CACHE_PREFIX = 'jamukaya_offline_';
const SETTINGS_CACHE_KEY = 'jambo_global_settings_v5';
const MAX_OFFLINE_ENTRY_CHARS = 40_000;
const MAX_SETTINGS_ENTRY_CHARS = 120_000;
const STORAGE_PROBE_KEY = '__jambo_storage_probe__';

function hasLocalStorageHeadroom(): boolean {
  try {
    const probe = 'x'.repeat(2048);
    window.localStorage.setItem(STORAGE_PROBE_KEY, probe);
    window.localStorage.removeItem(STORAGE_PROBE_KEY);
    return true;
  } catch {
    return false;
  }
}

/**
 * Reclaims localStorage space consumed by legacy oversized caches (such as full
 * Firestore collections or base64 branding assets) so existing browsers that
 * previously hit the ~5MB Safari/WebKit quota recover automatically on load.
 */
function reclaimLocalStorageHeadroom(): void {
  if (typeof window === 'undefined') return;
  try {
    const storage = window.localStorage;
    const keysToRemove: string[] = [];

    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (!key) continue;
      const value = storage.getItem(key);
      const len = value ? value.length : 0;

      if (key.startsWith(OFFLINE_CACHE_PREFIX) && len > MAX_OFFLINE_ENTRY_CHARS) {
        keysToRemove.push(key);
      } else if (key === SETTINGS_CACHE_KEY && len > MAX_SETTINGS_ENTRY_CHARS) {
        keysToRemove.push(key);
      } else if (key.startsWith('jambo_') && len > 150_000) {
        keysToRemove.push(key);
      }
    }

    keysToRemove.forEach((key) => storage.removeItem(key));

    // If storage is still full, drop remaining replaceable app caches first.
    if (!hasLocalStorageHeadroom()) {
      const fallbackKeys: string[] = [];
      for (let i = 0; i < storage.length; i += 1) {
        const key = storage.key(i);
        if (!key) continue;
        if (
          key.startsWith(OFFLINE_CACHE_PREFIX) ||
          key === SETTINGS_CACHE_KEY ||
          key === 'jambo_public_directory_v2' ||
          key === 'jambo_public_stats_v1'
        ) {
          fallbackKeys.push(key);
        }
      }
      fallbackKeys.forEach((key) => storage.removeItem(key));
    }

    // Last resort: clear non-mutation Firestore multi-tab coordination metadata
    // left over from prior sessions using persistentMultipleTabManager().
    if (!hasLocalStorageHeadroom()) {
      const staleFirestoreKeys: string[] = [];
      for (let i = 0; i < storage.length; i += 1) {
        const key = storage.key(i);
        if (!key) continue;
        if (
          key.startsWith('firestore_targets_') ||
          key.startsWith('firestore_clients_') ||
          key.startsWith('firestore_online_state_') ||
          key.startsWith('firestore_sequence_number_') ||
          key.startsWith('firestore_zombie_')
        ) {
          staleFirestoreKeys.push(key);
        }
      }
      staleFirestoreKeys.forEach((key) => storage.removeItem(key));
    }
  } catch {
    // Ignore storage access errors (e.g., restricted private browsing)
  }
}

reclaimLocalStorageHeadroom();

const app = initializeApp(firebaseConfig);
const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';

function createFirestoreDb() {
  try {
    // Single-tab manager keeps full IndexedDB offline persistence without
    // writing query targets into localStorage on every listener registration.
    return initializeFirestore(
      app,
      {
        experimentalAutoDetectLongPolling: true,
        ignoreUndefinedProperties: true,
        localCache: persistentLocalCache({
          tabManager: persistentSingleTabManager({ forceOwnership: true }),
        }),
      },
      databaseId
    );
  } catch (error) {
    console.warn('Persistent Firestore cache unavailable, falling back to memory cache:', error);
    return initializeFirestore(
      app,
      {
        experimentalAutoDetectLongPolling: true,
        ignoreUndefinedProperties: true,
        localCache: memoryLocalCache(),
      },
      databaseId
    );
  }
}

export const db = createFirestoreDb();
export const auth = getAuth(app);

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();
