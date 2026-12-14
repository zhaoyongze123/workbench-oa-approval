import * as React from 'react';
import * as TabsPrimitive from '@radix-ui/react-tabs';
import { cn } from '@/lib/utils';

export const Tabs = TabsPrimitive.Root;

export const TabsList = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.List>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.List>
>(({ className, children, ...props }, forwardedRef) => {
  const listRef = React.useRef<HTMLDivElement | null>(null);
  const indicatorRef = React.useRef<HTMLSpanElement | null>(null);
  const initializedRef = React.useRef(false);

  const setRefs = React.useCallback(
    (node: HTMLDivElement | null) => {
      listRef.current = node;
      if (typeof forwardedRef === 'function') {
        forwardedRef(node);
      } else if (forwardedRef) {
        forwardedRef.current = node;
      }
    },
    [forwardedRef],
  );

  React.useLayoutEffect(() => {
    const listEl = listRef.current;
    const pillEl = indicatorRef.current;
    if (!listEl || !pillEl) return;

    let rafId: number | null = null;
    let lastMetrics = '';

    const updateIndicator = (animate: boolean) => {
      const activeTab = listEl.querySelector<HTMLElement>('[role="tab"][data-state="active"]');
      if (!activeTab) {
        pillEl.style.opacity = '0';
        listEl.removeAttribute('data-has-indicator');
        lastMetrics = '';
        return;
      }

      const listRect = listEl.getBoundingClientRect();
      const tabRect = activeTab.getBoundingClientRect();
      if (tabRect.width <= 0 || tabRect.height <= 0) return;

      const x = tabRect.left - listRect.left + listEl.scrollLeft;
      const y = tabRect.top - listRect.top + listEl.scrollTop;
      const metricsKey = `${tabRect.width.toFixed(2)}:${tabRect.height.toFixed(2)}:${x.toFixed(2)}:${y.toFixed(2)}`;
      if (metricsKey === lastMetrics && listEl.getAttribute('data-has-indicator') === 'true') {
        return;
      }
      lastMetrics = metricsKey;

      if (!animate) {
        pillEl.style.transitionDuration = '0ms';
      } else {
        pillEl.style.transitionDuration = '';
      }

      pillEl.style.width = `${tabRect.width}px`;
      pillEl.style.height = `${tabRect.height}px`;
      pillEl.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      pillEl.style.opacity = '1';
      listEl.setAttribute('data-has-indicator', 'true');

      if (!animate) {
        // Force style flush so subsequent state changes glide smoothly
        void pillEl.offsetWidth;
        pillEl.style.transitionDuration = '';
      }
    };

    const scheduleIndicatorUpdate = (animate: boolean) => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        updateIndicator(animate);
      });
    };

    updateIndicator(initializedRef.current);
    initializedRef.current = true;

    const mutationObserver = new MutationObserver(() => {
      updateIndicator(true);
    });
    mutationObserver.observe(listEl, {
      subtree: true,
      attributes: true,
      attributeFilter: ['data-state'],
      childList: true,
    });

    const resizeObserver = new ResizeObserver(() => {
      scheduleIndicatorUpdate(false);
    });
    resizeObserver.observe(listEl);

    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      mutationObserver.disconnect();
      resizeObserver.disconnect();
    };
  }, []);

  return (
    <TabsPrimitive.List
      ref={setRefs}
      className={cn(
        'group/tabs-list relative inline-flex h-9 items-center justify-center rounded-lg bg-muted p-1 text-muted-foreground',
        className,
      )}
      {...props}
    >
      <span
        ref={indicatorRef}
        aria-hidden="true"
        data-testid="tabs-active-indicator"
        className="pointer-events-none absolute left-0 top-0 z-0 rounded-md bg-card opacity-0 ring-1 ring-border/60 shadow-xs transition-[transform,width,height,opacity] duration-[260ms] ease-[var(--ease-spring-glide)]"
      />
      {children}
    </TabsPrimitive.List>
  );
});
TabsList.displayName = TabsPrimitive.List.displayName;

export const TabsTrigger = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Trigger
    ref={ref}
    className={cn(
      'relative z-10 inline-flex items-center justify-center whitespace-nowrap rounded-md px-3 py-1 text-sm font-medium transition-[color,transform,scale] duration-[var(--motion-fast)] ease-[var(--ease-out-expo)] hover:text-foreground active:scale-[0.97] motion-reduce:active:scale-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/35 disabled:pointer-events-none disabled:opacity-50 data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:shadow-xs group-data-[has-indicator=true]/tabs-list:data-[state=active]:bg-transparent group-data-[has-indicator=true]/tabs-list:data-[state=active]:shadow-none cursor-pointer',
      className,
    )}
    {...props}
  />
));
TabsTrigger.displayName = TabsPrimitive.Trigger.displayName;

export const TabsContent = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Content>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Content
    ref={ref}
    className={cn('oa-motion-tab-content mt-3 focus-visible:outline-none', className)}
    {...props}
  />
));
TabsContent.displayName = TabsPrimitive.Content.displayName;
