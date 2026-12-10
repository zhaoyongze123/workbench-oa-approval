import { createContext, useContext, useEffect, useState, type Dispatch, type SetStateAction } from 'react';

/** Owned by the identity-keyed AppShell; no URL, localStorage or cross-account persistence. */
interface ViewStateStore {
  read: (key: string) => unknown;
  write: (key: string, value: unknown) => void;
}

export function createViewStateStore(): ViewStateStore {
  const values = new Map<string, unknown>();
  return {
    read: (key) => values.get(key),
    write: (key, value) => { values.set(key, value); },
  };
}

export const ViewStateContext = createContext<ViewStateStore | null>(null);
export const DirtyNavigationContext = createContext<Dispatch<SetStateAction<boolean>> | null>(null);

export function useSessionViewState<T>(key: string, initialValue: T): [T, Dispatch<SetStateAction<T>>] {
  const store = useContext(ViewStateContext);
  const [value, setValue] = useState<T>(() => (store?.read(key) as T | undefined) ?? initialValue);
  useEffect(() => {
    store?.write(key, value);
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
