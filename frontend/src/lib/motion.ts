/**
 * Motion System Engineering — Core Timing, Easing & Choreography Tokens
 *
 * Calibrated for enterprise OA productivity:
 * - Routine interactive feedback <= 200ms
 * - Smooth exponential deceleration (no floaty bounce on layout elements)
 * - Strictly compositor-friendly properties (transform, opacity)
 */

export const MOTION_DURATION = {
  instant: 0.09,
  fast: 0.15,
  normal: 0.22,
  moderate: 0.3,
  slow: 0.42,
} as const;

export const MOTION_EASE = {
  outExpo: [0.16, 1, 0.3, 1] as const,
  outQuint: [0.22, 1, 0.36, 1] as const,
  inOutCubic: [0.65, 0, 0.35, 1] as const,
  springSnappy: [0.34, 1.56, 0.64, 1] as const,
} as const;

export const MOTION_SPRING = {
  indicator: {
    type: 'spring' as const,
    stiffness: 520,
    damping: 38,
    mass: 0.85,
  },
  snappy: {
    type: 'spring' as const,
    stiffness: 460,
    damping: 32,
    mass: 0.9,
  },
  gentle: {
    type: 'spring' as const,
    stiffness: 320,
    damping: 30,
    mass: 1,
  },
} as const;

export const MOTION_STAGGER = {
  stepMs: 32,
  maxDelayMs: 220,
} as const;

/**
 * Bounded stagger delay in seconds so long lists never feel sluggish.
 */
export function getStaggerDelay(
  index: number,
  stepMs: number = MOTION_STAGGER.stepMs,
  maxDelayMs: number = MOTION_STAGGER.maxDelayMs,
): number {
  const safeIndex = Number.isFinite(index) ? Math.max(0, Math.floor(index)) : 0;
  const safeStep = Number.isFinite(stepMs) ? Math.max(0, stepMs) : 0;
  const safeMax = Number.isFinite(maxDelayMs) ? Math.max(0, maxDelayMs) : 0;
  return Math.min(safeIndex * safeStep, safeMax) / 1000;
}

/**
 * Clamps duration to 0 when the user prefers reduced motion.
 */
export function clampMotionDuration(durationSec: number, prefersReducedMotion: boolean): number {
  if (prefersReducedMotion) return 0;
  if (!Number.isFinite(durationSec) || durationSec < 0) return 0;
  return durationSec;
}

export type SlideSide = 'top' | 'bottom' | 'left' | 'right';

/**
 * Maps Radix placement side to subtle directional entrance offset in px.
 */
export function getSlideDirectionOffset(
  side: SlideSide,
  distancePx = 4,
): { x: number; y: number } {
  const d = Number.isFinite(distancePx) ? Math.max(0, distancePx) : 4;
  switch (side) {
    case 'bottom':
      return { x: 0, y: -d };
    case 'top':
      return { x: 0, y: d };
    case 'right':
      return { x: -d, y: 0 };
    case 'left':
      return { x: d, y: 0 };
  }
}

/**
 * Formats an animated KPI value consistently for integers and decimals.
 */
export function formatAnimatedNumber(
  value: number,
  decimals = 0,
  suffix = '',
): string {
  const safeValue = Number.isFinite(value) ? value : 0;
  const safeDecimals = Math.max(0, Math.min(4, Math.floor(decimals)));
  const formatted =
    safeDecimals === 0
      ? Math.round(safeValue).toString()
      : Number(safeValue.toFixed(safeDecimals)).toString();
  return `${formatted}${suffix}`;
}

/**
 * Minimum request latency (ms) before showing the top progress bar,
 * preventing flicker on fast cached or local responses.
 */
export const TOP_LOADER_DELAY_MS = 150;

const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

/**
 * Returns true when global keyboard shortcuts (such as `/` to focus search)
 * should be ignored because the user is typing inside an editable field.
 */
export function shouldIgnoreShortcutTarget(
  tagName: string | null | undefined,
  isContentEditable: boolean,
): boolean {
  if (isContentEditable) return true;
  if (!tagName) return false;
  return EDITABLE_TAGS.has(tagName.toUpperCase());
}

export type TopLoaderPhase = 'idle' | 'loading' | 'completing';

/** One cancellable transition per phase; reactivation during completion resumes immediately. */
export function getTopLoaderTransition(
  phase: TopLoaderPhase,
  active: boolean,
): { phase: TopLoaderPhase; delayMs: number } | null {
  if (active) {
    if (phase === 'idle') return { phase: 'loading', delayMs: TOP_LOADER_DELAY_MS };
    if (phase === 'completing') return { phase: 'loading', delayMs: 0 };
    return null;
  }
  if (phase === 'loading') return { phase: 'completing', delayMs: 0 };
  if (phase === 'completing') return { phase: 'idle', delayMs: 220 };
  return null;
}
