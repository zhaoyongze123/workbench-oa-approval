import { AnimatePresence, m, useReducedMotion } from 'motion/react';
import { Badge } from '@/components/ui/badge';
import { MOTION_DURATION, MOTION_EASE } from '@/lib/motion';

const STATUS_MAP: Record<
  string,
  { label: string; variant: 'default' | 'secondary' | 'destructive' | 'success' | 'warning' | 'outline' }
> = {
  pending: { label: '审批中', variant: 'warning' },
  approved: { label: '已通过', variant: 'success' },
  rejected: { label: '已驳回', variant: 'destructive' },
  withdrawn: { label: '已撤回', variant: 'secondary' },
  canceled: { label: '已取消', variant: 'outline' },
  transferred: { label: '已转交', variant: 'secondary' },
  returned: { label: '已退回', variant: 'warning' },
};

export function StatusBadge({ status }: { status: string }) {
  const prefersReduced = useReducedMotion();
  const cfg = STATUS_MAP[status] ?? { label: status, variant: 'outline' as const };
  return (
    <AnimatePresence mode="wait" initial={false}>
      <m.span
        key={status}
        initial={prefersReduced ? false : { opacity: 0, scale: 0.92 }}
        animate={{
          opacity: 1,
          scale: 1,
          transition: {
            duration: prefersReduced ? 0 : MOTION_DURATION.fast,
            ease: MOTION_EASE.outExpo,
          },
        }}
        exit={
          prefersReduced
            ? { opacity: 0, transition: { duration: 0 } }
            : {
                opacity: 0,
                scale: 0.94,
                transition: { duration: 0.08, ease: MOTION_EASE.inOutCubic },
              }
        }
        className="inline-flex"
      >
        <Badge variant={cfg.variant}>{cfg.label}</Badge>
      </m.span>
    </AnimatePresence>
  );
}
