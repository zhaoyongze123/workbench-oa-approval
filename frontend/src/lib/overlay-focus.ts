import { useRef } from 'react';

type AutoFocusHandler = (event: Event) => void;

/** Controlled overlays may not have a Radix Trigger; restore the actual origin. */
export function useOverlayFocus(onOpen?: AutoFocusHandler, onClose?: AutoFocusHandler) {
  const origin = useRef<HTMLElement | null>(null);
  return {
    onOpenAutoFocus(event: Event) {
      const active = document.activeElement;
      origin.current = active instanceof HTMLElement && active !== document.body ? active : null;
      onOpen?.(event);
    },
    onCloseAutoFocus(event: Event) {
      onClose?.(event);
      if (event.defaultPrevented) return;
      let target = origin.current;
      if (target?.matches('[role="tab"][aria-selected="false"]')) {
        target = target.closest('[role="tablist"]')?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]') ?? target;
      }
      origin.current = null;
      if (!target?.isConnected || target.getClientRects().length === 0 || target.matches(':disabled, [aria-disabled="true"]')) return;
      const activeOverlay = document.activeElement?.closest('[role="dialog"][data-state="open"]');
      if (activeOverlay && !activeOverlay.contains(target)) return;
      target.focus({ preventScroll: true });
      if (document.activeElement === target) event.preventDefault();
    },
  };
}
