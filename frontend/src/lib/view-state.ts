import { createContext, useContext, useEffect, useLayoutEffect, useState, type Dispatch, type SetStateAction } from 'react';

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
export interface NavigationRisk { dirty: boolean; busy: boolean }
export const DirtyNavigationContext = createContext<{
  updateRisk: (id: symbol, risk: NavigationRisk | null) => void;
  requestExternal: (action: () => void) => void;
} | null>(null);

export function useSessionViewState<T>(key: string, initialValue: T): [T, Dispatch<SetStateAction<T>>] {
  const store = useContext(ViewStateContext);
  const [value, setValue] = useState<T>(() => (store?.read(key) as T | undefined) ?? initialValue);
  useEffect(() => {
    store?.write(key, value);
  }, [key, store, value]);
  return [value, setValue];
}

/** Register each editor independently; closing one editor cannot clear another. */
export function useDirtyNavigation(dirty: boolean, busy = false) {
  const updateRisk = useContext(DirtyNavigationContext)?.updateRisk;
  const [id] = useState(() => Symbol('editor'));
  useLayoutEffect(() => {
    updateRisk?.(id, { dirty, busy });
    return () => updateRisk?.(id, null);
  }, [id, updateRisk, dirty, busy]);
}

export function useExternalNavigation() {
  const context = useContext(DirtyNavigationContext);
  return context?.requestExternal ?? ((action: () => void) => action());
}
