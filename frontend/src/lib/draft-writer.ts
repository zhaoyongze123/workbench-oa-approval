import { useCallback, useEffect, useRef } from 'react';

interface PendingDraft {
  key: string;
  data: Record<string, unknown>;
}

/** Keep existing user/template storage contract, coalesce writes and flush on exit. */
export function useDraftWriter() {
  const pending = useRef<PendingDraft | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelTimer = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  const flush = useCallback(() => {
    cancelTimer();
    const entry = pending.current;
    pending.current = null;
    if (!entry) return;
    try {
      window.localStorage.setItem(entry.key, JSON.stringify({ savedAt: new Date().toISOString(), formData: entry.data }));
    } catch {
      // Storage is unavailable or quota exceeded: editing still works in memory.
    }
  }, [cancelTimer]);
  const schedule = useCallback((key: string, data: Record<string, unknown>) => {
    if (pending.current && pending.current.key !== key) flush();
    cancelTimer();
    pending.current = { key, data };
    timer.current = setTimeout(flush, 500);
  }, [cancelTimer, flush]);
  const discard = useCallback((key: string) => {
    if (pending.current?.key === key) {
      cancelTimer();
      pending.current = null;
    }
    try { window.localStorage.removeItem(key); } catch { /* storage unavailable */ }
  }, [cancelTimer]);
  useEffect(() => {
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [flush]);
  return { schedule, flush, discard };
}
