import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { cn } from '@/lib/utils';

export interface FormDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  subtitle?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  submitLabel?: string;
  cancelLabel?: string;
  submitting?: boolean;
  submitDisabled?: boolean;
  onSubmit?: () => void;
  className?: string;
}

/**
 * Standardized right-side drawer enforcing Header – Independently Scrollable Body – Sticky Footer.
 */
export function FormDrawer({
  open,
  onOpenChange,
  title,
  subtitle,
  children,
  footer,
  submitLabel = '保存',
  cancelLabel = '取消',
  submitting = false,
  submitDisabled = false,
  onSubmit,
  className,
}: FormDrawerProps) {
  return (
    <Sheet open={open} onOpenChange={(next) => { if (!submitting || next) onOpenChange(next); }}>
      <SheetContent showCloseButton={!submitting} aria-busy={submitting} className={cn('flex flex-col overflow-hidden p-0', className)}>
        <SheetHeader className="shrink-0 pr-10">
          <SheetTitle>{title}</SheetTitle>
          {subtitle && (
            <div className="text-xs text-muted-foreground">{subtitle}</div>
          )}
        </SheetHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
          {children}
        </div>

        {(footer || onSubmit) && (
          <div className="flex shrink-0 items-center justify-end gap-2 border-t bg-card px-6 py-3.5">
            {footer ?? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={submitting}
                  onClick={() => onOpenChange(false)}
                >
                  {cancelLabel}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={submitting || submitDisabled}
                  aria-busy={submitting}
                  onClick={onSubmit}
                >
                  {submitting ? '处理中…' : submitLabel}
                </Button>
              </>
            )}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
