import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useOverlayFocus } from '@/lib/overlay-focus';
import { Hint } from './tooltip';

export const Sheet = DialogPrimitive.Root;
export const SheetTrigger = DialogPrimitive.Trigger;
export const SheetClose = DialogPrimitive.Close;

export function SheetContent({
  className,
  children,
  showCloseButton = true,
  onOpenAutoFocus,
  onCloseAutoFocus,
  ...props
}: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & { showCloseButton?: boolean }) {
  const focusHandlers = useOverlayFocus(onOpenAutoFocus, onCloseAutoFocus);
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="oa-motion-overlay fixed inset-0 z-50 bg-black/35 backdrop-blur-[2px]" />
      <DialogPrimitive.Content
        className={cn(
          'oa-motion-sheet-right fixed inset-y-0 right-0 z-50 flex h-full w-full max-w-2xl flex-col border-l bg-background ring-1 ring-border/60 shadow-2xl focus:outline-none',
          className,
        )}
        {...props}
        {...focusHandlers}
      >
        {children}
        {showCloseButton && <Hint label="关闭"><DialogPrimitive.Close className="absolute right-4 top-4 rounded-sm opacity-70 transition-[opacity,background-color,transform,scale] duration-[var(--motion-fast)] ease-[var(--ease-out-expo)] hover:bg-accent hover:opacity-100 active:scale-90 motion-reduce:active:scale-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer">
          <X data-oa-icon-motion="close" className="h-4 w-4" />
          <span className="sr-only">关闭</span>
        </DialogPrimitive.Close></Hint>}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

export function SheetHeader({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn('flex flex-col space-y-1.5 border-b px-6 py-4', className)}
      {...props}
    />
  );
}

export function SheetTitle({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      className={cn('text-lg font-semibold text-foreground', className)}
      {...props}
    />
  );
}
