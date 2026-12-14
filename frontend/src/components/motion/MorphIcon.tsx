import type { ReactNode } from 'react';
import { AnimatePresence, m, useReducedMotion } from 'motion/react';
import { MOTION_MORPH_TRANSITION } from '@/lib/motion';
import { cn } from '@/lib/utils';

export interface MorphIconProps {
  /** Unique key representing the current icon state (e.g. 'copy' | 'check'). */
  iconKey: string | number;
  className?: string;
  children: ReactNode;
}

/**
 * Optical blur-fade icon switcher (ChatGPT / Linear / Vercel craft).
 * Eliminates harsh instant icon swaps while snapping cleanly under reduced motion.
 */
export function MorphIcon({ iconKey, className, children }: MorphIconProps) {
  const prefersReduced = useReducedMotion();

  if (prefersReduced) {
    return (
      <span className={cn('inline-flex shrink-0 items-center justify-center', className)}>
        {children}
      </span>
    );
  }

  return (
    <span
      className={cn(
        'relative inline-flex shrink-0 items-center justify-center',
        className,
      )}
    >
      <AnimatePresence mode="popLayout" initial={false}>
        <m.span
          key={iconKey}
          initial={{ opacity: 0, scale: 0.65, filter: 'blur(2.5px)' }}
          animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
          exit={{ opacity: 0, scale: 0.65, filter: 'blur(2.5px)' }}
          transition={MOTION_MORPH_TRANSITION}
          className="inline-flex items-center justify-center"
        >
          {children}
        </m.span>
      </AnimatePresence>
    </span>
  );
}

export interface BlurFadeTextProps {
  /** Key driving the optical text cross-fade (defaults to text string). */
  textKey?: string | number;
  className?: string;
  children: ReactNode;
}

/**
 * Subtle optical blur-fade swap for button labels and transient status copy.
 */
export function BlurFadeText({ textKey, className, children }: BlurFadeTextProps) {
  const prefersReduced = useReducedMotion();
  const key = textKey ?? (typeof children === 'string' || typeof children === 'number' ? children : 'label');

  if (prefersReduced) {
    return <span className={cn('inline-block', className)}>{children}</span>;
  }

  return (
    <span className={cn('relative inline-flex items-center overflow-hidden', className)}>
      <AnimatePresence mode="popLayout" initial={false}>
        <m.span
          key={key}
          initial={{ opacity: 0, y: 5, filter: 'blur(2px)' }}
          animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
          exit={{ opacity: 0, y: -5, filter: 'blur(2px)' }}
          transition={MOTION_MORPH_TRANSITION}
          className="inline-block whitespace-nowrap"
        >
          {children}
        </m.span>
      </AnimatePresence>
    </span>
  );
}
