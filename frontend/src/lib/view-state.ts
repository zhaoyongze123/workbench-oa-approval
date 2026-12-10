import { createContext, useContext, useEffect, useState, type Dispatch, type SetStateAction } from 'react';

/** Owned by the identity-keyed AppShell; no URL, localStorage or cross-account persistence. */
export const ViewStateContext = createContext<Map<string, unknown> | null>(null);
export const DirtyNavigationContext = createContext<Dispatch<SetStateAction<boolean>> | null>(null);

export function useSessionViewState<T>(key: string, initialValue: T): [T, Dispatch<SetStateAction<T>>] {
  const store = useContext(ViewStateContext);
  const [value, setValue] = useState<T>(() => store?.has(key) ? store.get(key) as T : initialValue);
  useEffect(() => {
    store?.set(key, value);
  }, [key, store, value]);
  return [value, setValue];
}

/** Guard shell-owned navigation only; browser history traversal is not intercepted. */
export function useDirtyNavigation(dirty: boolean) {
  const setDirty = useContext(DirtyNavigationContext);
  useEffect(() => {
    setDirty?.(dirty);
    return () => setDirty?.(false);
  }, [dirty, setDirty]);
}
