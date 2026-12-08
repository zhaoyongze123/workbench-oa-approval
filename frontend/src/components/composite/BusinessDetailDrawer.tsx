import type { ReactNode } from 'react';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';

interface BusinessDetailDrawerProps {
  open: boolean;
  onClose: () => void;
  title: string;
  testId?: string;
  status?: ReactNode;
  identity?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}

/** 阅读型业务详情：标题与操作固定，仅正文滚动；业务查询、权限和提交由调用方负责。 */
export function BusinessDetailDrawer({
  open,
  onClose,
  title,
  testId,
  status,
  identity,
  children,
  footer,
}: BusinessDetailDrawerProps) {
  return (
    <Sheet open={open} onOpenChange={(value) => !value && onClose()}>
      <SheetContent
        data-testid={testId}
        aria-describedby={undefined}
        className="min-h-0 max-w-3xl overflow-hidden"
      >
        <SheetHeader className="shrink-0 space-y-3 px-5 py-5 sm:px-8">
          <div className="min-w-0 space-y-2 pr-8">
            <SheetTitle className="break-words text-xl leading-snug">{title}</SheetTitle>
            {status}
          </div>
          {identity}
        </SheetHeader>
        <div
          data-testid="detail-scroll-body"
          className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain px-5 py-6 sm:px-8"
        >
          <div className="min-w-0 space-y-8">{children}</div>
        </div>
        {footer && (
          <div
            data-testid="detail-actions"
            className="shrink-0 border-t bg-background px-5 py-3 sm:px-8"
          >
            {footer}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
