import { useEffect, useState } from 'react';
import {
  getOfflineSyncSnapshot,
  OfflineSyncState,
  subscribeOfflineSync,
} from '../lib/offlineSync';

export function useOfflineSync(): OfflineSyncState {
  const [state, setState] = useState<OfflineSyncState>(() => getOfflineSyncSnapshot());

  useEffect(() => {
    return subscribeOfflineSync(setState);
  }, []);

  return state;
}
