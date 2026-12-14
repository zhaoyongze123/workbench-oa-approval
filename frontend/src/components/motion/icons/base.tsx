import {
  useEffect,
  useImperativeHandle,
  useState,
  type ForwardedRef,
  type PointerEvent,
  type SVGProps,
} from 'react';
import { useReducedMotion } from 'motion/react';
import { useParentIconMotion } from '@/components/motion/IconMotionContext';

/**
 * Standard imperative handle compatible with the open-source `lucide-animated` pattern.
 */
export interface AnimatedIconHandle {
  startAnimation: () => void;
  stopAnimation: () => void;
}

export interface AnimatedIconProps
  extends Omit<SVGProps<SVGSVGElement>, 'ref'> {
  /** Explicit override for the icon's active animation state. */
  animate?: boolean;
  /** Play once immediately on mount (ideal for MorphIcon / StatefulButton success states). */
  animateOnMount?: boolean;
  /** Square size helper matching Lucide conventions (defaults to CSS class sizing). */
  size?: number | string;
}

/**
 * Shared state engine for every path-animated SVG icon.
 * - Subscribes automatically to parent IconMotionContext (Button / NavLink / Trigger).
 * - Falls back to self-hover when rendered standalone.
 * - Exposes imperative `startAnimation / stopAnimation` ref handle.
 * - Respects `prefers-reduced-motion` automatically.
 */
export function useAnimatedIcon(
  ref: ForwardedRef<AnimatedIconHandle>,
  props: {
    animate?: boolean;
    animateOnMount?: boolean;
    onPointerEnter?: (e: PointerEvent<SVGSVGElement>) => void;
    onPointerLeave?: (e: PointerEvent<SVGSVGElement>) => void;
  },
) {
  const prefersReduced = useReducedMotion();
  const parentSignal = useParentIconMotion();
  const [manualActive, setManualActive] = useState(false);
  const [selfHovered, setSelfHovered] = useState(false);
  const [mountReplay, setMountReplay] = useState(false);

  useImperativeHandle(
    ref,
    () => ({
      startAnimation: () => setManualActive(true),
      stopAnimation: () => setManualActive(false),
    }),
    [],
  );

  useEffect(() => {
    if (!props.animateOnMount) return;

    const frame = requestAnimationFrame(() => setMountReplay(true));
    // End the one-shot trigger window so mount-only motion does not stay active.
    const timer = window.setTimeout(() => setMountReplay(false), 650);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [props.animateOnMount]);

  const controlledActive =
    props.animate !== undefined
      ? props.animate
      : manualActive || (parentSignal ? parentSignal.active : selfHovered);

  const isActive = !prefersReduced && (controlledActive || (Boolean(props.animateOnMount) && mountReplay));

  const svgHandlers = parentSignal
    ? {
        onPointerEnter: props.onPointerEnter,
        onPointerLeave: props.onPointerLeave,
      }
    : {
        onPointerEnter: (e: PointerEvent<SVGSVGElement>) => {
          props.onPointerEnter?.(e);
          if (e.pointerType !== 'touch') setSelfHovered(true);
        },
        onPointerLeave: (e: PointerEvent<SVGSVGElement>) => {
          props.onPointerLeave?.(e);
          setSelfHovered(false);
        },
      };

  return {
    isActive,
    prefersReduced: Boolean(prefersReduced),
    variant: isActive ? ('animate' as const) : ('normal' as const),
    pulseKey: parentSignal?.pulseKey ?? 0,
    svgHandlers,
  };
}

/**
 * Base SVG attributes ensuring 100% visual parity with `lucide-react` icons at rest,
 * while opting out of the generic CSS rigid-body scale hover rule via `data-oa-icon-static`.
 */
export function getLucideSvgDefaults(size?: number | string) {
  return {
    xmlns: 'http://www.w3.org/2000/svg',
    width: size ?? '1em',
    height: size ?? '1em',
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true as const,
    'data-oa-icon-static': 'true' as const,
  };
}
