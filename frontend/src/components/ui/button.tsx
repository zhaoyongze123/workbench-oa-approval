import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import {
  IconMotionProvider,
  useIconMotionHost,
} from '@/components/motion/IconMotionContext';
import { cn } from '@/lib/utils';
import { Hint } from './tooltip';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-[color,background-color,border-color,box-shadow,transform,opacity,scale] duration-[var(--motion-fast)] ease-[var(--ease-out-expo)] active:scale-[0.96] motion-reduce:active:scale-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35 disabled:pointer-events-none disabled:opacity-50 cursor-pointer',
  {
    variants: {
      variant: {
        default:
          'bg-primary text-primary-foreground shadow-xs hover:bg-primary/90 hover:shadow-sm active:shadow-none',
        destructive:
          'bg-destructive text-destructive-foreground shadow-xs hover:bg-destructive/90 hover:shadow-sm active:shadow-none',
        outline:
          'border border-input bg-card shadow-2xs hover:border-foreground/20 hover:bg-accent hover:text-accent-foreground hover:shadow-xs active:shadow-none',
        secondary:
          'bg-secondary text-secondary-foreground shadow-xs hover:bg-secondary/80 active:shadow-none',
        ghost: 'hover:bg-accent hover:text-accent-foreground',
        link: 'text-primary underline-offset-4 hover:underline',
      },
      size: {
        default: 'h-9 px-4 py-2',
        sm: 'h-8 rounded-md px-3 text-xs',
        lg: 'h-10 rounded-md px-6',
        icon: 'h-9 w-9 active:scale-[0.91]',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  /** Optional explanatory hint; null disables the automatic icon-label tooltip. */
  tooltip?: React.ReactNode;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant,
      size,
      asChild = false,
      tooltip,
      title,
      disabled,
      onPointerEnter,
      onPointerLeave,
      onFocus,
      onBlur,
      ...props
    },
    ref,
  ) => {
    const Comp = asChild ? Slot : 'button';
    const motionDisabled =
      disabled ||
      props['aria-disabled'] === true ||
      props['aria-disabled'] === 'true' ||
      props['aria-busy'] === true ||
      props['aria-busy'] === 'true';
    const { signal, handlers } = useIconMotionHost<HTMLButtonElement>({
      disabled: motionDisabled,
      onPointerEnter,
      onPointerLeave,
      onFocus,
      onBlur,
    });
    const label =
      tooltip === null
        ? null
        : tooltip ?? title ?? (size === 'icon' ? props['aria-label'] : undefined);

    return (
      <IconMotionProvider value={signal}>
        <Hint label={motionDisabled ? undefined : label}>
          <Comp
            className={cn(buttonVariants({ variant, size, className }))}
            ref={ref}
            disabled={disabled}
            title={disabled ? title : undefined}
            {...handlers}
            {...props}
          />
        </Hint>
      </IconMotionProvider>
    );
  },
);
export { buttonVariants };
Button.displayName = 'Button';
