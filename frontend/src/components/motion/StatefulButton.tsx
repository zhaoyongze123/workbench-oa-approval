import { forwardRef, useEffect, useRef, useState, type ReactNode } from 'react';
import { Loader2, X } from 'lucide-react';
import { Button, type ButtonProps } from '@/components/ui/button';
import { resolveTransientFeedbackMs } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { BlurFadeText, MorphIcon } from './MorphIcon';
import { CheckDrawIcon } from './icons/action-icons';

export type StatefulButtonStatus = 'idle' | 'loading' | 'success' | 'error';

export interface StatefulButtonProps
  extends Omit<ButtonProps, 'onClick' | 'children'> {
  /** Controlled status override (optional). */
  status?: StatefulButtonStatus;
  /** Controlled loading shorthand (works directly with React Query `mutation.isPending`). */
  loading?: boolean;
  /**
   * Increment this counter whenever an external mutation succeeds to trigger the
   * transient stroke-drawn green checkmark + semantic tint confirmation.
   */
  successSignal?: number;
  /**
   * Increment this counter on external failure to briefly play error shake feedback.
   */
  errorSignal?: number;
  /** How long (ms) the success confirmation remains visible before smoothly returning to idle. */
  feedbackDurationMs?: number;
  /** Icon rendered in idle state (works seamlessly with path-animated icons). */
  idleIcon?: ReactNode;
  /** Custom success icon (defaults to stroke-drawn `CheckDrawIcon`). */
  successIcon?: ReactNode;
  /** Label rendered in idle state. Omit for icon-only buttons. */
  idleLabel?: ReactNode;
  /** Optional label while loading (defaults to `idleLabel`). */
  loadingLabel?: ReactNode;
  /** Optional label while in success confirmation state (defaults to `idleLabel`). */
  successLabel?: ReactNode;
  /** Optional label while in error state (defaults to `idleLabel`). */
  errorLabel?: ReactNode;
  /** Icon size classes applied to default loading/success/error icons. */
  iconClassName?: string;
  /**
   * Action handler. If it returns a Promise, the button automatically enters `loading`
   * and transitions to `success` on resolve (or `error` on reject / returning `false`).
   * If `successSignal` is provided, leave sync clicks to external mutation callbacks.
   */
  onAction?: () => Promise<boolean | void> | boolean | void;
  /** Standard click callback (used when driving state via `loading` + `successSignal`). */
  onClick?: ButtonProps['onClick'];
}

/**
 * High-craft stateful feedback button (ChatGPT / Linear / Vercel pattern).
 * Unifies `idle -> loading -> stroke-drawn emerald checkmark -> idle` with
 * optical blur-fade icon/label morphing and zero duplicated state machines.
 */
export const StatefulButton = forwardRef<HTMLButtonElement, StatefulButtonProps>(
  (
    {
      status: controlledStatus,
      loading = false,
      successSignal = 0,
      errorSignal = 0,
      feedbackDurationMs,
      idleIcon,
      successIcon,
      idleLabel,
      loadingLabel,
      successLabel,
      errorLabel,
      iconClassName = 'h-3.5 w-3.5',
      onAction,
      onClick,
      variant = 'outline',
      size = 'sm',
      disabled,
      className,
      ...rest
    },
    ref,
  ) => {
    const holdMs = resolveTransientFeedbackMs(feedbackDurationMs);
    const [internalStatus, setInternalStatus] = useState<StatefulButtonStatus>('idle');
    const resetTimerRef = useRef<number | null>(null);
    const mountedRef = useRef(false);
    const actionPendingRef = useRef(false);
    const actionRunRef = useRef(0);
    const prevSuccessSignalRef = useRef(successSignal);
    const prevErrorSignalRef = useRef(errorSignal);

    useEffect(() => {
      mountedRef.current = true;
      return () => {
        mountedRef.current = false;
        actionPendingRef.current = false;
        actionRunRef.current += 1;
        if (resetTimerRef.current !== null) {
          window.clearTimeout(resetTimerRef.current);
          resetTimerRef.current = null;
        }
      };
    }, []);

    // 新请求先清除上一次反馈；成功信号随后到达时仍可在刷新结束后展示。
    useEffect(() => {
      if (!loading) return;
      const frame = requestAnimationFrame(() => setInternalStatus('idle'));
      return () => cancelAnimationFrame(frame);
    }, [loading]);

    useEffect(() => {
      if (successSignal > prevSuccessSignalRef.current) {
        prevSuccessSignalRef.current = successSignal;
        const frame = requestAnimationFrame(() => {
          setInternalStatus('success');
        });
        return () => cancelAnimationFrame(frame);
      }
      prevSuccessSignalRef.current = successSignal;
    }, [successSignal, holdMs]);

    useEffect(() => {
      if (errorSignal > prevErrorSignalRef.current) {
        prevErrorSignalRef.current = errorSignal;
        const frame = requestAnimationFrame(() => {
          setInternalStatus('error');
        });
        return () => cancelAnimationFrame(frame);
      }
      prevErrorSignalRef.current = errorSignal;
    }, [errorSignal, holdMs]);

    const resolvedStatus: StatefulButtonStatus =
      controlledStatus ?? (loading ? 'loading' : internalStatus);

    // 驻留时间以用户实际看到反馈为起点，不在外部 loading/refetch 期间提前耗尽。
    useEffect(() => {
      if (controlledStatus !== undefined || (resolvedStatus !== 'success' && resolvedStatus !== 'error')) return;
      const timer = window.setTimeout(() => {
        if (mountedRef.current) setInternalStatus('idle');
        if (resetTimerRef.current === timer) resetTimerRef.current = null;
      }, resolvedStatus === 'success' ? holdMs : Math.min(holdMs, 1100));
      resetTimerRef.current = timer;
      return () => {
        window.clearTimeout(timer);
        if (resetTimerRef.current === timer) resetTimerRef.current = null;
      };
    }, [controlledStatus, resolvedStatus, holdMs]);

    const handleClick: NonNullable<ButtonProps['onClick']> = (event) => {
      if (
        disabled ||
        resolvedStatus === 'loading' ||
        actionPendingRef.current ||
        event.currentTarget.disabled ||
        event.currentTarget.getAttribute('aria-disabled') === 'true' ||
        event.currentTarget.getAttribute('aria-busy') === 'true'
      ) {
        return;
      }

      onClick?.(event);
      if (event.defaultPrevented || !onAction) return;

      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
        resetTimerRef.current = null;
      }
      const runId = ++actionRunRef.current;
      actionPendingRef.current = true;
      setInternalStatus('idle');
      const finish = (status: StatefulButtonStatus) => {
        if (!mountedRef.current || actionRunRef.current !== runId) return;
        actionPendingRef.current = false;
        setInternalStatus(status);
      };

      try {
        const result = onAction();
        if (result && typeof (result as Promise<boolean | void>).then === 'function') {
          setInternalStatus('loading');
          void Promise.resolve(result).then(
            (awaited) => {
              if (awaited === false) {
                finish('error');
              } else {
                finish('success');
              }
            },
            () => finish('error'),
          );
        } else if (result === false) {
          finish('error');
        } else if (result === true) {
          finish('success');
        } else {
          actionPendingRef.current = false;
        }
      } catch {
        finish('error');
      }
    };

    const isSuccess = resolvedStatus === 'success';
    const isError = resolvedStatus === 'error';
    const isLoading = resolvedStatus === 'loading';

    const currentIcon = isLoading ? (
      <Loader2
        data-oa-icon-static="true"
        className={cn(iconClassName, 'animate-spin')}
      />
    ) : isSuccess ? (
      successIcon ?? (
        <CheckDrawIcon animateOnMount className={cn(iconClassName, 'stroke-[2.4]')} />
      )
    ) : isError ? (
      <X data-oa-icon-static="true" className={iconClassName} />
    ) : (
      idleIcon
    );

    const currentLabel = isLoading
      ? (loadingLabel ?? idleLabel)
      : isSuccess
        ? (successLabel ?? idleLabel)
        : isError
          ? (errorLabel ?? idleLabel)
          : idleLabel;

    const isFilledPrimary = variant === 'default';
    const successStyle = isSuccess
      ? isFilledPrimary
        ? 'border-success bg-success text-success-foreground hover:bg-success/95'
        : 'border-success/40 bg-success/10 text-success hover:border-success/50 hover:bg-success/15 hover:text-success'
      : undefined;

    const errorStyle = isError
      ? 'oa-motion-error-shake border-destructive/45 text-destructive'
      : undefined;

    return (
      <Button
        ref={ref}
        type="button"
        variant={variant}
        size={size}
        disabled={disabled || isLoading}
        aria-busy={isLoading || undefined}
        data-stateful-status={resolvedStatus}
        onClick={handleClick}
        className={cn(
          'gap-1.5 transition-[color,background-color,border-color,box-shadow,transform,scale] duration-[var(--motion-normal)] ease-[var(--ease-out-expo)]',
          successStyle,
          errorStyle,
          className,
        )}
        {...rest}
      >
        {currentIcon && (
          <MorphIcon iconKey={resolvedStatus}>{currentIcon}</MorphIcon>
        )}
        {currentLabel !== undefined && currentLabel !== null && (
          <BlurFadeText textKey={resolvedStatus}>{currentLabel}</BlurFadeText>
        )}
      </Button>
    );
  },
);

StatefulButton.displayName = 'StatefulButton';
