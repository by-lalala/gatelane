import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchSnapshot } from '../api/client';
import type { BoardSnapshot } from '../api/types';

export type ConnectionState = 'connecting' | 'open' | 'error';

/**
 * Last snapshot per project API base. Kept at module level so re-entering a project
 * page renders its header/tabs immediately instead of flashing an empty frame.
 */
const snapshotCache = new Map<string, BoardSnapshot>();

/**
 * Subscribe to one project's snapshot stream.
 * `apiBase` is '' (legacy default project) or `/api/projects/<projectId>`.
 */
export function useSnapshot(apiBase = ''): {
  snapshot: BoardSnapshot | null;
  connectionState: ConnectionState;
  refresh: () => Promise<void>;
  setSnapshot: (s: BoardSnapshot | null) => void;
} {
  const [snapshot, setSnapshotState] = useState<BoardSnapshot | null>(() => snapshotCache.get(apiBase) ?? null);
  const [connectionState, setConnectionState] = useState<ConnectionState>(() => (snapshotCache.has(apiBase) ? 'open' : 'connecting'));
  const esRef = useRef<EventSource | null>(null);

  const setSnapshot = useCallback(
    (s: BoardSnapshot | null) => {
      if (s) snapshotCache.set(apiBase, s);
      else snapshotCache.delete(apiBase);
      setSnapshotState(s);
    },
    [apiBase],
  );

  const refresh = useCallback(async () => {
    try {
      const snap = await fetchSnapshot(apiBase);
      snapshotCache.set(apiBase, snap);
      setSnapshotState(snap);
    } catch {
      setConnectionState((s) => (s === 'open' ? s : 'error'));
    }
  }, [apiBase]);

  useEffect(() => {
    let disposed = false;
    setSnapshotState(snapshotCache.get(apiBase) ?? null);
    setConnectionState(snapshotCache.has(apiBase) ? 'open' : 'connecting');
    const streamUrl = apiBase ? `${apiBase}/stream` : '/api/stream';
    const es = new EventSource(streamUrl);
    esRef.current = es;
    es.onopen = () => {
      if (!disposed) setConnectionState('open');
    };
    es.addEventListener('snapshot', (ev) => {
      if (disposed) return;
      try {
        const data = JSON.parse((ev as MessageEvent).data) as BoardSnapshot;
        snapshotCache.set(apiBase, data);
        setSnapshotState(data);
        setConnectionState('open');
      } catch {
        // ignore malformed frame
      }
    });
    es.onerror = () => {
      if (disposed) return;
      setConnectionState('error');
      // Fallback full refresh; EventSource reconnects automatically.
      void refresh();
    };
    // Initial full load as a safety net
    void refresh();
    return () => {
      disposed = true;
      es.close();
      esRef.current = null;
    };
  }, [apiBase, refresh]);

  return { snapshot, connectionState, refresh, setSnapshot };
}
