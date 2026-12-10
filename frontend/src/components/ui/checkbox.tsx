import type { ButtonHTMLAttributes } from 'react';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

interface CheckboxProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onChange' | 'onClick' | 'type' | 'role' | 'aria-checked' | 'children'> {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  id?: string;
  className?: string;
  disabled?: boolean;
}

export function Checkbox({
  checked,
  onCheckedChange,
  id,
  className,
  disabled = false,
  ...props
}: CheckboxProps) {
  return (
    <button
      {...props}
      id={id}
      disabled={disabled}
      type="button"
      role="checkbox"
      aria-checked={checked}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        'flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border transition-[color,background-color,border-color,transform,scale] duration-[var(--motion-fast)] ease-[var(--ease-out-expo)] active:scale-90 motion-reduce:active:scale-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50',
        checked
          ? 'border-primary bg-primary text-primary-foreground'
          : 'border-input bg-background hover:border-muted-foreground/50',
        className,
      )}
    >
      {checked && <Check className="oa-motion-check h-3 w-3 stroke-[3]" />}
    </button>
  );
}
