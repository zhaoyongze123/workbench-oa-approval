import { useContext } from 'react';
import { useClientContext, useNodeRender } from '@flowgram.ai/fixed-layout-editor';
import {
  AlertTriangle,
  CheckCircle2,
  GitBranch,
  GitFork,
  Mail,
  Trash2,
  UserCheck,
  Wrench,
} from 'lucide-react';
import { Hint } from '@/components/ui/tooltip';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { CanvasNodeData, OaCanvasNodeKind } from './flowgram-adapter';
import { WorkflowStudioContext } from './workflow-context';
import { hasNodeConfigIssue } from './workflow-validator';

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
  user_group: '用户组',
  form_user: '表单内联系人',
  self_select: '发起人自选',
  manager: '直属主管',
  multi_manager: '多级主管',
  role: '指定角色',
  dept_head: '部门负责人',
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
  const configIssue = hasNodeConfigIssue(kind, data);

  const canSelect = kind !== 'start' && kind !== 'end';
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
      return data.conditionFeel || '默认分支（其他条件不满足时）';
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
        if (canSelect) {
          onSelect(node);
        }
      }}
      className={cn(
        'group w-60 cursor-pointer rounded-lg border bg-card p-3 text-left shadow-xs transition-[border-color,box-shadow,transform,translate] duration-150 ease-[var(--ease-out-expo)] motion-safe:hover:-translate-y-0.5 hover:shadow-sm',
        isSelected
          ? 'border-primary ring-2 ring-primary/15'
          : 'border-border hover:border-primary/40',
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <Icon className="h-3.5 w-3.5 shrink-0 text-primary" />
          {canSelect ? (
            <button type="button" aria-label={`配置 ${data.title || meta.label}`} aria-pressed={isSelected} className="cursor-pointer truncate rounded-sm text-left text-xs font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={(event) => { event.stopPropagation(); onSelect(node); }}>
              {data.title || meta.label}
            </button>
          ) : (
            <span className="truncate text-xs font-semibold text-foreground">{data.title || meta.label}</span>
          )}
        </div>
        <div className="flex items-center gap-1">
          {configIssue && (
            <Badge
              variant="destructive"
              className="gap-0.5 px-1.5 text-[10px] font-normal"
              title={configIssue}
            >
              <AlertTriangle className="h-2.5 w-2.5" />
              未配置
            </Badge>
          )}
          <Badge variant="secondary" className="text-[10px] font-normal">
            {meta.label}
          </Badge>
          {canDelete && (
            <Hint label="删除节点"><button
              type="button"
              aria-label="删除节点"
              onClick={(e) => {
                e.stopPropagation();
                ctx.operation.deleteNode(node);
                onChanged();
              }}
              className="rounded p-0.5 text-muted-foreground opacity-0 transition-[opacity,color,transform] duration-150 ease-[var(--ease-out-expo)] hover:text-destructive active:scale-90 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button></Hint>
          )}
        </div>
      </div>
      <div className="mt-1.5 truncate text-[11px] text-muted-foreground">
        {summary}
      </div>
    </div>
  );
}
