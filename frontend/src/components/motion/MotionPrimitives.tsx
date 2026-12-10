import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useIsFetching } from '@tanstack/react-query';
import {
  AnimatePresence,
  LazyMotion,
  MotionConfig,
  domMax,
  m,
  useReducedMotion,
} from 'motion/react';
import {
  MOTION_DURATION,
  MOTION_EASE,
  MOTION_SPRING,
  TOP_LOADER_DELAY_MS,
  formatAnimatedNumber,
  getStaggerDelay,
} from '@/lib/motion';
import { cn } from '@/lib/utils';

/**
 * Root motion provider enforcing global reduced-motion preference and tree-shaken domMax bundle.
 */
export function MotionRoot({ children }: { children: ReactNode }) {
  return (
    <MotionConfig reducedMotion="user">
      <LazyMotion features={domMax} strict>
        {children}
      </LazyMotion>
    </MotionConfig>
  );
}

/**
 * Subtle route entrance transition for page-level views (compositor-only opacity + translateY).
 */
export function PageTransition({
  routeKey,
  className,
  children,
}: {
  routeKey: string;
  className?: string;
  children: ReactNode;
}) {
  const prefersReduced = useReducedMotion();
  return (
    <m.div
      key={routeKey}
      initial={prefersReduced ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{
        duration: prefersReduced ? 0 : MOTION_DURATION.normal,
        ease: MOTION_EASE.outExpo,
      }}
      className={className}
    >
      {children}
    </m.div>
  );
}

/**
 * Bounded stagger entrance item for cards, KPI tiles, and bounded notification/activity feeds.
 */
export function StaggerItem({
  index,
  className,
  children,
}: {
  index: number;
  className?: string;
  children: ReactNode;
}) {
  const prefersReduced = useReducedMotion();
  return (
    <m.div
      initial={prefersReduced ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{
        duration: prefersReduced ? 0 : MOTION_DURATION.normal,
        delay: prefersReduced ? 0 : getStaggerDelay(index),
        ease: MOTION_EASE.outExpo,
      }}
      className={className}
    >
      {children}
    </m.div>
  );
}

/**
 * Smooth conditional presence container for contextual toolbars, banners, and inline controls.
 */
export function PresenceSlide({
  show,
  className,
  children,
}: {
  show: boolean;
  className?: string;
  children: ReactNode;
}) {
  const prefersReduced = useReducedMotion();
  return (
    <AnimatePresence initial={false}>
      {show ? (
        <m.div
          initial={prefersReduced ? { opacity: 1 } : { opacity: 0, y: -6, scale: 0.99 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -4, scale: 0.99 }}
          transition={{
            duration: prefersReduced ? 0 : MOTION_DURATION.fast,
            ease: MOTION_EASE.outExpo,
          }}
          className={cn(className)}
        >
          {children}
        </m.div>
      ) : null}
    </AnimatePresence>
  );
}

/**
 * Smooth eased KPI counter with tabular numerals and automatic reduced-motion snap.
 */
export function AnimatedNumber({
  value,
  decimals = 0,
  suffix = '',
  className,
}: {
  value: number;
  decimals?: number;
  suffix?: string;
  className?: string;
}) {
  const prefersReduced = useReducedMotion();
  const [displayValue, setDisplayValue] = useState(value);
  const currentRef = useRef(value);

  useEffect(() => {
    const startVal = currentRef.current;
    const endVal = Number.isFinite(value) ? value : 0;

    if (prefersReduced || Math.abs(endVal - startVal) < 0.0001) {
      currentRef.current = endVal;
      const frame = requestAnimationFrame(() => setDisplayValue(endVal));
      return () => cancelAnimationFrame(frame);
    }

    const durationMs = Math.round(MOTION_DURATION.slow * 1000);
    const startTime = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / durationMs);
      // Expo out easing
      const eased = progress === 1 ? 1 : 1 - Math.pow(2, -10 * progress);
      const next = startVal + (endVal - startVal) * eased;
      currentRef.current = next;
      setDisplayValue(next);
      if (progress < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        currentRef.current = endVal;
        setDisplayValue(endVal);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [value, prefersReduced]);

  return (
    <span className={cn('tabular-nums', className)}>
      {formatAnimatedNumber(displayValue, decimals, suffix)}
    </span>
  );
}

/**
 * Crisp vertical count tick (120ms) for tab badges, unread pills, and batch counters.
 */
export function CountTick({
  value,
  className,
}: {
  value: number | string;
  className?: string;
}) {
  const prefersReduced = useReducedMotion();
  const text = String(value);

  if (prefersReduced) {
    return <span className={cn('tabular-nums', className)}>{text}</span>;
  }

  return (
    <span
      className={cn(
        'relative inline-flex items-center justify-center overflow-hidden tabular-nums',
        className,
      )}
    >
      <AnimatePresence mode="popLayout" initial={false}>
        <m.span
          key={text}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.12, ease: MOTION_EASE.outExpo }}
          className="inline-block"
        >
          {text}
        </m.span>
      </AnimatePresence>
    </span>
  );
}

/**
 * Apple/Linear-grade Segmented Control filter bar with shared-element gliding pill.
 */
export interface SegmentedFilterOption {
  value: string;
  label: string;
}

export function SegmentedFilter({
  layoutId,
  value,
  options,
  onChange,
  ariaLabel = '分类筛选',
  className,
}: {
  layoutId: string;
  value: string;
  options: SegmentedFilterOption[];
  onChange: (nextValue: string) => void;
  ariaLabel?: string;
  className?: string;
}) {
  const prefersReduced = useReducedMotion();

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={cn(
        'inline-flex flex-wrap items-center gap-1 rounded-lg bg-muted/70 p-1 ring-1 ring-border/50',
        className,
      )}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={cn(
              'relative inline-flex h-7 items-center justify-center rounded-md px-2.5 text-xs font-medium whitespace-nowrap select-none cursor-pointer transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98]',
              active
                ? 'text-foreground'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {active && (
              <m.span
                layoutId={layoutId}
                aria-hidden="true"
                transition={prefersReduced ? { duration: 0 } : MOTION_SPRING.indicator}
                className="pointer-events-none absolute inset-0 rounded-md bg-background shadow-xs ring-1 ring-border/60"
              />
            )}
            <span className="relative z-10">{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * Ultra-thin 2px top progress bar driven by TanStack Query network activity.
 * Waits TOP_LOADER_DELAY_MS (150ms) before revealing so fast responses never flicker.
 */
export function TopLoadingBar({ className }: { className?: string }) {
  const isFetching = useIsFetching();
  const prefersReduced = useReducedMotion();
  const [phase, setPhase] = useState<'idle' | 'loading' | 'completing'>('idle');
  const active = isFetching > 0;

  useEffect(() => {
    let showTimer: ReturnType<typeof setTimeout> | undefined;
    let hideTimer: ReturnType<typeof setTimeout> | undefined;

    if (active) {
      showTimer = setTimeout(() => {
        setPhase('loading');
      }, TOP_LOADER_DELAY_MS);
    } else if (phase === 'loading') {
      const frame = requestAnimationFrame(() => setPhase('completing'));
      hideTimer = setTimeout(() => {
        setPhase('idle');
      }, 220);
      return () => {
        cancelAnimationFrame(frame);
        if (hideTimer) clearTimeout(hideTimer);
      };
    }

    return () => {
      if (showTimer) clearTimeout(showTimer);
      if (hideTimer) clearTimeout(hideTimer);
    };
  }, [active, phase]);

  return (
    <div
      aria-hidden="true"
      className={cn(
        'pointer-events-none absolute inset-x-0 bottom-0 h-[2px] overflow-hidden',
        className,
      )}
    >
      <AnimatePresence>
        {phase !== 'idle' && (
          <m.div
            key="top-loader"
            initial={{ scaleX: 0, opacity: 1 }}
            animate={
              phase === 'loading'
                ? { scaleX: 0.78, opacity: 1 }
                : { scaleX: 1, opacity: 0 }
            }
            exit={{ opacity: 0 }}
            transition={
              prefersReduced
                ? { duration: 0.01 }
                : phase === 'loading'
                  ? { duration: 0.9, ease: MOTION_EASE.outExpo }
                  : { duration: 0.2, ease: MOTION_EASE.outExpo }
            }
            className="h-full w-full origin-left bg-primary"
          />
        )}
      </AnimatePresence>
    </div>
  );
}
