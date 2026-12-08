import { ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';

export interface AccessDeniedStateProps {
  title?: string;
  description?: string;
  backLabel?: string;
  onBack?: () => void;
}

/**
 * Standardized 403 permission-denied boundary for unauthorized route access.
 */
export function AccessDeniedState({
  title = '无权限访问此页面',
  description = '当前账号为普通成员，仅系统管理员可访问后台管理功能。如需开通权限，请联系管理员。',
  backLabel = '返回审批工作台',
  onBack,
}: AccessDeniedStateProps) {
  return (
    <Card className="mx-auto max-w-lg">
      <CardContent className="flex flex-col items-center gap-3 px-6 py-12 text-center">
        <div className="flex h-11 w-11 items-center justify-center rounded-full bg-destructive/10 text-destructive">
          <ShieldAlert className="h-5 w-5" />
        </div>
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-foreground">{title}</h2>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {description}
          </p>
        </div>
        {onBack && (
          <Button type="button" size="sm" className="mt-2" onClick={onBack}>
            {backLabel}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
