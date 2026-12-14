import { Badge } from '@/components/ui/badge';

export interface ProfileSummaryProps {
  displayName: string;
  email: string;
  active: boolean;
}

export function ProfileSummary({ displayName, email, active }: ProfileSummaryProps) {
  const initial = displayName.trim().charAt(0) || '？';
  return (
    <section
      className="flex min-w-0 items-center gap-4 rounded-lg border bg-card p-5 shadow-2xs"
      aria-label="当前用户"
    >
      <div
        aria-label="姓名首字占位头像"
        className="flex size-14 shrink-0 items-center justify-center rounded-full border bg-muted text-xl font-semibold text-foreground"
      >
        {initial}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="truncate text-lg font-semibold">{displayName || '未同步'}</h2>
          <Badge variant={active ? 'success' : 'destructive'}>
            {active ? '正常' : '已停用'}
          </Badge>
        </div>
        <p className="mt-1 break-all text-sm text-muted-foreground">
          {email || '邮箱未同步'}
        </p>
      </div>
    </section>
  );
}
