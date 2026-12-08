import { Badge } from '@/components/ui/badge';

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
  const cfg = STATUS_MAP[status] ?? { label: status, variant: 'outline' as const };
  return <Badge variant={cfg.variant}>{cfg.label}</Badge>;
}
