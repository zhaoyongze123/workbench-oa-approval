import type { FormEvent, ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

export type FormDialogSize = 'sm' | 'md' | 'lg';

const SIZE_CLASSES: Record<FormDialogSize, string> = {
  sm: 'max-w-md',
  md: 'max-w-xl',
  lg: 'max-w-2xl',
};

export interface FormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  size?: FormDialogSize;
  children: ReactNode;
  submitLabel?: string;
  cancelLabel?: string;
  submitVariant?: 'default' | 'destructive';
  submitting?: boolean;
  submitDisabled?: boolean;
  onSubmit: () => void;
  footerExtra?: ReactNode;
  className?: string;
}

/**
 * Standardized centered modal form with fixed Header, independently scrollable Body,
 * and Sticky Footer containing paired Cancel + Primary action buttons.
 */
export function FormDialog({
  open,
  onOpenChange,
  title,
  description,
  size = 'md',
  children,
  submitLabel = '保存',
  cancelLabel = '取消',
  submitVariant = 'default',
  submitting = false,
  submitDisabled = false,
  onSubmit,
  footerExtra,
  className,
}: FormDialogProps) {
  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!submitting && !submitDisabled) {
      onSubmit();
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!submitting || next) onOpenChange(next); }}>
      <DialogContent
        showCloseButton={!submitting}
        aria-busy={submitting}
        className={cn(
          'flex max-h-[85dvh] flex-col overflow-hidden p-0',
          SIZE_CLASSES[size],
          className,
        )}
      >
        <DialogHeader className="shrink-0 border-b px-6 py-4 pr-10">
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>

        <form
          onSubmit={handleFormSubmit}
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
            {children}
          </div>

          <DialogFooter className="shrink-0 justify-between border-t bg-card px-6 py-3.5">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              {footerExtra}
            </div>
            <div className="flex items-center gap-2">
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
                type="submit"
                size="sm"
                variant={submitVariant}
                disabled={submitting || submitDisabled}
                aria-busy={submitting}
              >
                {submitting ? '处理中…' : submitLabel}
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
