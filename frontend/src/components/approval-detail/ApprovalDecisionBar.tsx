import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

const DEFAULT_QUICK_OPINIONS = ['同意', '已核对，同意', '请补充材料后重新提交'];

interface ApprovalDecisionBarProps {
  opinion?: string;
  onOpinionChange?: (value: string) => void;
  quickOpinions?: string[];
  busy: boolean;
  error?: string | null;
  secondaryActions: ReactNode;
  primaryActions: ReactNode;
}

/** 决策意见随审批动作提交，独立于正文中的沟通评论。操作区不占用正文滚动高度。 */
export function ApprovalDecisionBar({
  opinion,
  onOpinionChange,
  quickOpinions,
  busy,
  error,
  secondaryActions,
  primaryActions,
}: ApprovalDecisionBarProps) {
  const presets = quickOpinions ?? DEFAULT_QUICK_OPINIONS;
  return (
    <div className="space-y-3">
      {onOpinionChange && (
        <div className="space-y-2">
          <Textarea
            aria-label="审批意见"
            placeholder="填写审批意见（驳回时必填）"
            rows={1}
            className="min-h-10 max-h-24 resize-y"
            value={opinion}
            disabled={busy}
            onChange={(event) => onOpinionChange(event.target.value)}
          />
          <div className="flex flex-wrap gap-1">
            {presets.map((preset) => (
              <Button
                key={preset}
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 px-2 text-xs text-muted-foreground"
                disabled={busy}
                onClick={() => onOpinionChange(preset)}
              >
                {preset}
              </Button>
            ))}
          </div>
        </div>
      )}
      {error && (
        <p
          key={error}
          role="alert"
          className="oa-motion-error-shake text-sm text-destructive"
        >
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">{secondaryActions}</div>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          {primaryActions}
        </div>
      </div>
    </div>
  );
}
