import { useContext } from 'react';
import { useClientContext, useNodeRender } from '@flowgram.ai/fixed-layout-editor';
import {
  CheckCircle2,
  GitBranch,
  GitFork,
  Mail,
  Trash2,
  UserCheck,
  Wrench,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { CanvasNodeData, OaCanvasNodeKind } from './flowgram-adapter';
import { WorkflowStudioContext } from './workflow-context';

const NODE_META: Record<
  OaCanvasNodeKind,
  { label: string; icon: typeof UserCheck }
> = {
  start: { label: '起点', icon: CheckCircle2 },
  approval: { label: '审批', icon: UserCheck },
  handling: { label: '办理', icon: Wrench },
  cc: { label: '抄送', icon: Mail },
  condition_split: { label: '条件网关', icon: GitBranch },
  condition_branch: { label: '条件路径', icon: GitBranch },
  parallel_split: { label: '并行网关', icon: GitFork },
  parallel_branch: { label: '并行路径', icon: GitFork },
  end: { label: '终点', icon: CheckCircle2 },
};

const ASSIGNEE_LABELS: Record<string, string> = {
  users: '指定成员',
  manager: '直属主管',
  multi_manager: '连续多级主管',
  role: '指定角色',
  dept_head: '部门负责人',
  form_user: '表单内联系人',
  self_select: '发起人自选',
};

const MODE_LABELS: Record<string, string> = {
  any: '或签',
  all: '会签',
  sequential: '依次审批',
};

export function OaNodeCard() {
  const { node } = useNodeRender();
  const ctx = useClientContext();
  const { selectedId, onSelect, onChanged } = useContext(WorkflowStudioContext);
  const kind = (node.flowNodeType as OaCanvasNodeKind) || 'approval';
  const data = (node.toJSON().data ?? {}) as Partial<CanvasNodeData>;
  const meta = NODE_META[kind] ?? NODE_META.approval;
  const Icon = meta.icon;
  const isSelected = selectedId === node.id;

  const canDelete =
    kind !== 'start' &&
    kind !== 'end' &&
    kind !== 'condition_branch' &&
    kind !== 'parallel_branch';

  const summary = (() => {
    if (kind === 'start') return '员工发起审批申请';
    if (kind === 'end') return '流程结束并归档';
    if (kind === 'condition_split') return '按条件命中首条分支';
    if (kind === 'parallel_split') return '所有分支同时审批，汇合后继续';
    if (kind === 'parallel_branch') return '并行执行路径';
    if (kind === 'condition_branch') {
      if (data.isDefault) return '默认分支（其他条件不满足时）';
      if (data.conditionGroup?.rules?.length) {
        return `已配置 ${data.conditionGroup.rules.length} 条条件`;
      }
      return data.conditionFeel || '请配置分支条件';
    }
    const who = ASSIGNEE_LABELS[data.assigneeType ?? 'users'] ?? '指定成员';
    if (kind === 'cc') return `抄送：${who}`;
    const mode = MODE_LABELS[data.mode ?? 'any'] ?? '或签';
    return `${who} · ${mode}`;
  })();

  return (
    <div
      data-testid={`fg-node-${node.id}`}
      onClick={(e) => {
        e.stopPropagation();
        if (kind !== 'start' && kind !== 'end') {
          onSelect(node);
        }
      }}
      className={cn(
        'group w-60 cursor-pointer rounded-lg border bg-card p-3 text-left shadow-xs transition-all',
        isSelected
          ? 'border-primary ring-2 ring-primary/15'
          : 'border-border hover:border-primary/40',
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <Icon className="h-3.5 w-3.5 shrink-0 text-primary" />
          <span className="truncate text-xs font-semibold text-foreground">
            {data.name || meta.label}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <Badge variant="secondary" className="text-[10px] font-normal">
            {meta.label}
          </Badge>
          {canDelete && (
            <button
              type="button"
              aria-label="删除节点"
              onClick={(e) => {
                e.stopPropagation();
                ctx.operation.deleteNode(node);
                onChanged();
              }}
              className="hidden rounded p-0.5 text-muted-foreground hover:text-destructive group-hover:block"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>
      <div className="mt-1.5 truncate text-[11px] text-muted-foreground">
        {summary}
      </div>
    </div>
  );
}
