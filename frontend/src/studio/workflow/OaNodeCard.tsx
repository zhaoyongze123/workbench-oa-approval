import { useContext } from 'react';
import { useClientContext, useNodeRender } from '@flowgram.ai/fixed-layout-editor';
import {
  AlertTriangle,
  CheckCircle2,
  GitBranch,
  GitFork,
  Mail,
  UserCheck,
  Wrench,
} from 'lucide-react';
import { Hint } from '@/components/ui/tooltip';
import {
  IconMotionProvider,
  TrashAnimatedIcon,
  useIconMotionHost,
} from '@/components/motion';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import type { CanvasNodeData, OaCanvasNodeKind } from './flowgram-adapter';
import { WorkflowStudioContext } from './workflow-context';
import { hasNodeConfigIssue } from './workflow-validator';

const NODE_META: Record<
  OaCanvasNodeKind,
  {
    label: string;
    icon: typeof UserCheck;
    badgeVariant: 'outline' | 'info' | 'success' | 'warning' | 'secondary';
    iconClassName: string;
  }
> = {
  start: {
    label: '起点',
    icon: CheckCircle2,
    badgeVariant: 'outline',
    iconClassName: 'text-muted-foreground',
  },
  approval: {
    label: '审批',
    icon: UserCheck,
    badgeVariant: 'info',
    iconClassName: 'text-sky-600 dark:text-sky-400',
  },
  handling: {
    label: '办理',
    icon: Wrench,
    badgeVariant: 'info',
    iconClassName: 'text-sky-600 dark:text-sky-400',
  },
  cc: {
    label: '抄送',
    icon: Mail,
    badgeVariant: 'success',
    iconClassName: 'text-emerald-600 dark:text-emerald-400',
  },
  condition_split: {
    label: '条件网关',
    icon: GitBranch,
    badgeVariant: 'warning',
    iconClassName: 'text-amber-600 dark:text-amber-400',
  },
  condition_branch: {
    label: '条件路径',
    icon: GitBranch,
    badgeVariant: 'warning',
    iconClassName: 'text-amber-600 dark:text-amber-400',
  },
  parallel_split: {
    label: '并行网关',
    icon: GitFork,
    badgeVariant: 'secondary',
    iconClassName: 'text-muted-foreground',
  },
  parallel_branch: {
    label: '并行路径',
    icon: GitFork,
    badgeVariant: 'secondary',
    iconClassName: 'text-muted-foreground',
  },
  end: {
    label: '终点',
    icon: CheckCircle2,
    badgeVariant: 'outline',
    iconClassName: 'text-muted-foreground',
  },
};

function formatConditionSummary(
  rawFeel: string | undefined,
  fieldLabels: Record<string, string>,
): string {
  const trimmed = rawFeel?.trim();
  if (!trimmed) return '默认分支（其他条件不满足时）';
  return trimmed
    .replace(/\bform\.([A-Za-z0-9_]+)\b/g, (_, key: string) => fieldLabels[key] ?? key)
    .replace(/\binitiator\.department\b/g, '发起人部门')
    .replace(/\binitiator\.role\b/g, '发起人角色')
    .replace(/\binitiator\.id\b/g, '发起人')
    .replace(/\band\b/gi, '且')
    .replace(/\bor\b/gi, '或')
    .replace(/>=/g, '≥')
    .replace(/<=/g, '≤')
    .replace(/!=/g, '≠')
    .replace(/==/g, '=')
    .replace(/"([^"]*)"/g, '$1');
}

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
  const { selectedId, onSelect, onChanged, formFieldLabels } = useContext(
    WorkflowStudioContext,
  );
  const kind = (node.flowNodeType as OaCanvasNodeKind) || 'approval';
  const data = (node.toJSON().data ?? {}) as Partial<CanvasNodeData>;
  const meta = NODE_META[kind] ?? NODE_META.approval;
  const Icon = meta.icon;
  const isSelected = selectedId === node.id;
  const configIssue = hasNodeConfigIssue(kind, data);
  const { signal: deleteSignal, handlers: deleteHandlers } =
    useIconMotionHost<HTMLButtonElement>();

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
      return formatConditionSummary(data.conditionFeel, formFieldLabels);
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
        'oa-motion-node group w-60 cursor-pointer rounded-lg border bg-card p-3 text-left shadow-xs transition-[border-color,box-shadow,transform,translate] duration-[var(--motion-fast)] ease-[var(--ease-out-expo)] motion-safe:hover:-translate-y-0.5 hover:shadow-sm active:translate-y-0 active:scale-[0.985]',
        isSelected
          ? 'border-primary ring-2 ring-primary/20 shadow-sm'
          : 'border-border hover:border-primary/45',
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <Icon
            data-oa-icon-static="true"
            className={cn('h-3.5 w-3.5 shrink-0 transition-transform duration-[var(--motion-fast)] ease-[var(--ease-out-expo)] group-hover:scale-110', meta.iconClassName)}
          />
          {canSelect ? (
            <button type="button" aria-label={`配置 ${data.title || meta.label}`} aria-pressed={isSelected} className="cursor-pointer truncate rounded-sm text-left text-xs font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={(event) => { event.stopPropagation(); onSelect(node); }}>
              {data.title || meta.label}
            </button>
          ) : (
            <span className="truncate text-xs font-semibold text-foreground">{data.title || meta.label}</span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {configIssue && (
            <Badge
              variant="destructive"
              className="shrink-0 gap-0.5 whitespace-nowrap px-1.5 text-[10px] font-normal"
              title={configIssue}
            >
              <AlertTriangle className="h-2.5 w-2.5 shrink-0" />
              未配置
            </Badge>
          )}
          <Badge
            variant={meta.badgeVariant}
            className="shrink-0 whitespace-nowrap text-[10px] font-normal"
          >
            {meta.label}
          </Badge>
          {canDelete && (
            <IconMotionProvider value={deleteSignal}>
              <Hint label="删除节点">
                <button
                  type="button"
                  aria-label="删除节点"
                  {...deleteHandlers}
                  onClick={(e) => {
                    e.stopPropagation();
                    ctx.operation.deleteNode(node);
                    onChanged();
                  }}
                  className="cursor-pointer rounded p-0.5 text-muted-foreground opacity-0 transition-[opacity,color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out-expo)] hover:text-destructive active:scale-90 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <TrashAnimatedIcon className="h-3.5 w-3.5" />
                </button>
              </Hint>
            </IconMotionProvider>
          )}
        </div>
      </div>
      <div className="mt-1.5 truncate text-[11px] text-muted-foreground">
        {summary}
      </div>
    </div>
  );
}
