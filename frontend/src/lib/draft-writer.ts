import { useCallback, useEffect, useRef } from 'react';
import { toast } from 'sonner';

interface PendingDraft {
  key: string;
  data: Record<string, unknown>;
}

/** Best-effort browser storage conflict detection, not an atomic cross-tab CAS. */
export function useDraftWriter() {
  const pending = useRef<PendingDraft | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const baseline = useRef(new Map<string, string | null>());
  const warned = useRef(new Set<string>());
  const warn = useCallback((key: string) => {
    if (warned.current.has(key)) return;
    warned.current.add(key);
    toast.warning('草稿存储不可用或已在其他窗口修改；当前编辑仍保留，请先核对其他窗口。');
  }, []);
  const cancelTimer = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  const adopt = useCallback((key: string, raw: string) => {
    baseline.current.set(key, raw);
    warned.current.delete(key);
  }, []);
  const flush = useCallback(() => {
    cancelTimer();
    const entry = pending.current;
    pending.current = null;
    if (!entry) return;
    try {
      if (window.localStorage.getItem(entry.key) !== (baseline.current.get(entry.key) ?? null)) {
        warn(entry.key);
        return;
      }
      const raw = JSON.stringify({ savedAt: new Date().toISOString(), formData: entry.data });
      window.localStorage.setItem(entry.key, raw);
      baseline.current.set(entry.key, raw);
    } catch { warn(entry.key); }
  }, [cancelTimer, warn]);
  const schedule = useCallback((key: string, data: Record<string, unknown>) => {
    if (pending.current && pending.current.key !== key) flush();
    cancelTimer();
    pending.current = { key, data };
    timer.current = setTimeout(flush, 500);
  }, [cancelTimer, flush]);
  const discard = useCallback((key: string, expected?: string) => {
    if (pending.current?.key === key) {
      cancelTimer();
      pending.current = null;
    }
    try {
      if (window.localStorage.getItem(key) !== (expected ?? baseline.current.get(key) ?? null)) {
        warn(key);
        return false;
      }
      window.localStorage.removeItem(key);
      baseline.current.set(key, null);
      warned.current.delete(key);
      return true;
    } catch { warn(key); return false; }
  }, [cancelTimer, warn]);
  useEffect(() => {
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [flush]);
  return { schedule, flush, discard, adopt };
}
