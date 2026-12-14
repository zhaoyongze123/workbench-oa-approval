import { forwardRef } from 'react';
import { toast } from 'sonner';
import { CopyAnimatedIcon } from './icons/action-icons';
import { StatefulButton, type StatefulButtonProps } from './StatefulButton';

export interface CopyButtonProps
  extends Omit<
    StatefulButtonProps,
    'idleIcon' | 'onAction' | 'idleLabel' | 'successLabel'
  > {
  /** Text written to clipboard when clicked. */
  value: string;
  /** Optional visible label when idle (omit for compact icon-only copy trigger). */
  label?: string;
  /** Optional visible label while showing copied confirmation. */
  copiedLabel?: string;
  /** Optional toast confirmation text. Set to `false` to keep feedback strictly in-place. */
  toastMessage?: string | false;
  /** Accessible label for icon-only usage. */
  ariaLabel?: string;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below for restricted iframe clipboard policies
    }
  }
  const textarea = document.createElement('textarea');
  const origin = document.activeElement;
  try {
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    // 受限 iframe 的复制命令可能抛错；任何结果都必须移除临时正文并归还焦点。
    textarea.remove();
    if (origin instanceof HTMLElement && origin.isConnected) origin.focus({ preventScroll: true });
  }
}

/**
 * ChatGPT / Linear-grade copy button:
 * Paper-peel hover icon -> optical blur-fade swap -> stroke-drawn emerald checkmark -> auto reset.
 */
export const CopyButton = forwardRef<HTMLButtonElement, CopyButtonProps>(
  (
    {
      value,
      label,
      copiedLabel = '已复制',
      toastMessage = false,
      ariaLabel = '复制',
      variant = 'ghost',
      size = label ? 'sm' : 'icon',
      iconClassName = 'h-3.5 w-3.5',
      feedbackDurationMs = 1650,
      ...rest
    },
    ref,
  ) => {
    return (
      <StatefulButton
        ref={ref}
        variant={variant}
        size={size}
        aria-label={ariaLabel}
        feedbackDurationMs={feedbackDurationMs}
        iconClassName={iconClassName}
        idleIcon={<CopyAnimatedIcon className={iconClassName} />}
        idleLabel={label}
        successLabel={label ? copiedLabel : undefined}
        onAction={async () => {
          const ok = await copyTextToClipboard(value);
          if (ok && toastMessage) {
            toast.success(toastMessage);
          }
          return ok;
        }}
        {...rest}
      />
    );
  },
);

CopyButton.displayName = 'CopyButton';
