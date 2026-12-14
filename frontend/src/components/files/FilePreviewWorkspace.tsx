import { useCallback, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { DialogClose, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export interface FilePreviewWorkspaceProps {
  name: string;
  metadata?: ReactNode;
  toolbar: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  fullscreen?: boolean;
  onViewportResize?: (width: number) => void;
}

/** 阅读工作区只管理容器和滚动，附件权限、加载与格式引擎由业务层提供。 */
export function FilePreviewWorkspace({
  name,
  metadata,
  toolbar,
  children,
  footer,
  fullscreen,
  onViewportResize,
}: FilePreviewWorkspaceProps) {
  const observeViewport = useCallback(
    (node: HTMLDivElement | null) => {
      if (!node || !onViewportResize) return;
      let rafId: number | null = null;
      let lastWidth: number | null = null;
      const measure = () => {
        const style = getComputedStyle(node);
        const width =
          node.clientWidth -
          parseFloat(style.paddingLeft) -
          parseFloat(style.paddingRight);
        if (width === lastWidth) return;
        lastWidth = width;
        onViewportResize(width);
      };
      const observer = new ResizeObserver(() => {
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          measure();
        });
      });
      observer.observe(node);
      measure();
      return () => {
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        observer.disconnect();
      };
    },
    [onViewportResize],
  );
  return (
    <DialogContent
      showCloseButton={false}
      aria-describedby={undefined}
      data-testid="file-preview-workspace"
      className={cn(
        'flex h-[90dvh] min-h-0 max-w-[1440px] flex-col overflow-hidden p-0',
        fullscreen && 'h-dvh w-screen max-w-none rounded-none border-0',
      )}
    >
      <header className="relative max-h-[28dvh] shrink-0 overflow-y-auto px-4 py-4 pr-16 sm:px-6 sm:pr-16">
        <DialogTitle className="break-all text-base leading-snug">{name}</DialogTitle>
        {metadata && (
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            {metadata}
          </div>
        )}
        <DialogClose asChild>
          <Button
            variant="ghost"
            size="icon"
            className="absolute right-3 top-3 size-9"
            aria-label="关闭"
          >
            <X data-oa-icon-motion="close" className="size-4" />
          </Button>
        </DialogClose>
      </header>
      <div
        role="toolbar"
        aria-label="阅读工具"
        className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-y bg-background px-4 py-2 sm:px-6"
      >
        {toolbar}
      </div>
      <div
        ref={observeViewport}
        data-preview-viewport
        data-testid="preview-viewport"
        className="min-h-0 min-w-0 flex-1 overflow-auto overscroll-contain bg-muted/50 p-3 sm:p-6"
      >
        {children}
      </div>
      {footer && (
        <div className="shrink-0 border-t bg-background px-4 py-2 text-xs leading-5 text-muted-foreground sm:px-6">
          {footer}
        </div>
      )}
    </DialogContent>
  );
}
