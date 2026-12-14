import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type FocusEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';

export interface IconMotionSignal {
  /** True while the parent interactive control is hovered or keyboard-focused. */
  active: boolean;
  /** Incremented on explicit click/action pulses to replay one-shot animations. */
  pulseKey: number;
}

const IconMotionContext = createContext<IconMotionSignal | null>(null);

export interface IconMotionTriggerHandlers<T extends HTMLElement = HTMLElement> {
  onPointerEnter: (event: PointerEvent<T>) => void;
  onPointerLeave: (event: PointerEvent<T>) => void;
  onFocus: (event: FocusEvent<T>) => void;
  onBlur: (event: FocusEvent<T>) => void;
}

/**
 * Composable hook turning any interactive host (Button, NavLink, card) into an
 * animated-icon trigger without ref plumbing or duplicated mouse listeners.
 */
export function useIconMotionHost<T extends HTMLElement = HTMLElement>(options?: {
  disabled?: boolean;
  onPointerEnter?: (event: PointerEvent<T>) => void;
  onPointerLeave?: (event: PointerEvent<T>) => void;
  onFocus?: (event: FocusEvent<T>) => void;
  onBlur?: (event: FocusEvent<T>) => void;
}) {
  const disabled = Boolean(options?.disabled);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [pulseKey, setPulseKey] = useState(0);

  const onPointerEnter = useCallback(
    (event: PointerEvent<T>) => {
      options?.onPointerEnter?.(event);
      if (!disabled && event.pointerType !== 'touch') {
        setHovered(true);
      }
    },
    [disabled, options],
  );

  const onPointerLeave = useCallback(
    (event: PointerEvent<T>) => {
      options?.onPointerLeave?.(event);
      setHovered(false);
    },
    [options],
  );

  const onFocus = useCallback(
    (event: FocusEvent<T>) => {
      options?.onFocus?.(event);
      if (!disabled && event.currentTarget.matches(':focus-visible')) {
        setFocused(true);
      }
    },
    [disabled, options],
  );

  const onBlur = useCallback(
    (event: FocusEvent<T>) => {
      options?.onBlur?.(event);
      setFocused(false);
    },
    [options],
  );

  const triggerPulse = useCallback(() => {
    if (!disabled) {
      setPulseKey((k) => k + 1);
    }
  }, [disabled]);

  const signal = useMemo<IconMotionSignal>(
    () => ({
      active: !disabled && (hovered || focused),
      pulseKey,
    }),
    [disabled, hovered, focused, pulseKey],
  );

  const handlers = useMemo<IconMotionTriggerHandlers<T>>(
    () => ({ onPointerEnter, onPointerLeave, onFocus, onBlur }),
    [onPointerEnter, onPointerLeave, onFocus, onBlur],
  );

  return { signal, handlers, triggerPulse };
}

export function IconMotionProvider({
  value,
  children,
}: {
  value: IconMotionSignal;
  children: ReactNode;
}) {
  return (
    <IconMotionContext.Provider value={value}>
      {children}
    </IconMotionContext.Provider>
  );
}

/**
 * Returns the nearest parent interactive trigger signal, or null when standalone.
 */
export function useParentIconMotion(): IconMotionSignal | null {
  return useContext(IconMotionContext);
}
