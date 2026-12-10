import { useEffect, useRef, useState } from 'react';
import { Search, ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

interface NavigationItem {
  to: string;
  label: string;
}

/** Search the actual authorized sidebar entries, not a second permission model. */
export function CommandPalette({ items, onNavigate }: { items: NavigationItem[]; onNavigate: (to: string) => void }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const firstItemRef = useRef<HTMLButtonElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const originRef = useRef<HTMLElement | null>(null);
  const matches = items.filter(item => item.label.toLowerCase().includes(search.trim().toLowerCase()));

  const changeOpen = (next: boolean) => {
    if (next) {
      originRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setSearch('');
    }
    setOpen(next);
  };

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'k' || (!event.metaKey && !event.ctrlKey)) return;
      if (open || document.querySelector('[role="dialog"][data-state="open"]')) return;
      event.preventDefault();
      triggerRef.current?.click();
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [open]);

  const choose = (item: NavigationItem) => {
    setOpen(false);
    onNavigate(item.to);
  };

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button ref={triggerRef} type="button" variant="ghost" size="sm" aria-label="快速跳转" title="快速跳转（Ctrl / Cmd + K）" aria-keyshortcuts="Control+K Meta+K" className="h-8 gap-1.5 px-2 text-muted-foreground">
          <Search className="h-4 w-4" />
          <kbd className="hidden rounded border px-1 text-[10px] sm:inline">Ctrl / ⌘ K</kbd>
        </Button>
      </DialogTrigger>
      <DialogContent
        className="max-w-md overflow-hidden p-0"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          inputRef.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          if (originRef.current?.isConnected) {
            event.preventDefault();
            originRef.current.focus();
          }
        }}
      >
        <DialogHeader className="px-4 pt-4 pr-10">
          <DialogTitle>快速跳转</DialogTitle>
          <DialogDescription>搜索当前可访问的页面。</DialogDescription>
        </DialogHeader>
        <div className="px-4 pb-3">
          <Input ref={inputRef} aria-label="搜索页面" placeholder="输入页面名称…" value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'ArrowDown' && matches.length) {
                event.preventDefault();
                firstItemRef.current?.focus();
              } else if (event.key === 'Enter' && matches[0]) {
                event.preventDefault();
                choose(matches[0]);
              }
            }}
          />
        </div>
        <div
          className="max-h-[45dvh] space-y-1 overflow-y-auto overscroll-contain border-t p-2"
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
            const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
            const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
            if (index < 0 || !buttons.length) return;
            event.preventDefault();
            if (event.key === 'ArrowUp' && index === 0) { inputRef.current?.focus(); return; }
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : Math.min(buttons.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1));
            buttons[next]?.focus();
          }}
        >
          {matches.length ? matches.map((item, index) => (
            <Button key={item.to} ref={index === 0 ? firstItemRef : undefined} type="button" variant="ghost" className="w-full justify-between" onClick={() => choose(item)}>
              {item.label}
              <ArrowRight data-oa-icon-motion="forward" className="h-4 w-4 text-muted-foreground" />
            </Button>
          )) : <p role="status" className="p-4 text-center text-sm text-muted-foreground">没有匹配的页面</p>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
