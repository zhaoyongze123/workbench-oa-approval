import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ConditionRuleBuilder } from '@/components/composite/ConditionRuleBuilder';
import { MemberGroupPicker } from '@/components/composite/MemberGroupPicker';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import {
  api,
  type ApproverAssigneeTypeV2,
  type FieldPermissionLevel,
  type FlowActionPermissionsV2,
  type FlowNodeDataV2,
} from '@/lib/api';
import { cn } from '@/lib/utils';
import type { OaConditionGroup } from '../../../../src/shared/form-rules/index.js';
import {
  buildWorkflowConditionFields,
  feelToOaGroup,
  oaGroupToFeel,
} from './condition-feel-bridge';
import type { CanvasNodeData, OaCanvasNodeKind } from './flowgram-adapter';

interface NodeConfigDrawerProps {
  nodeId: string | null;
  nodeKind: OaCanvasNodeKind | null;
  data: Partial<CanvasNodeData> | null;
  formSchema: Record<string, unknown>;
  availableStages: Array<{ id: string; title: string }>;
  onUpdateField: <K extends keyof CanvasNodeData>(
    key: K,
    val: CanvasNodeData[K],
  ) => void;
}

export function NodeConfigDrawer({
  nodeId,
  nodeKind,
  data,
  formSchema,
  availableStages,
  onUpdateField,
}: NodeConfigDrawerProps) {
  const usersQuery = useQuery({
    queryKey: ['users'],
    queryFn: api.listUsers,
    staleTime: 60_000,
  });
  const groupsQuery = useQuery({
    queryKey: ['user-groups'],
    queryFn: api.listUserGroups,
    staleTime: 60_000,
  });

  const users = useMemo(() => usersQuery.data?.users ?? [], [usersQuery.data]);
  const groups = useMemo(
    () => groupsQuery.data?.groups ?? [],
    [groupsQuery.data],
  );
  const formFields = useMemo(() => {
    const props = (formSchema.properties ?? {}) as Record<
      string,
      Record<string, unknown>
    >;
    return Object.entries(props).map(([key, prop]) => ({
      key,
      title: typeof prop.title === 'string' ? prop.title : key,
    }));
  }, [formSchema]);
  const conditionFields = useMemo(
    () => buildWorkflowConditionFields(formSchema, users),
    [formSchema, users],
  );

  if (!nodeId || !nodeKind || !data) {
    return (
      <aside className="flex min-h-0 w-80 shrink-0 flex-col border-l bg-background">
        <div className="border-b px-4 py-3 text-xs font-semibold">
          节点属性配置
        </div>
        <div className="flex flex-1 items-center justify-center p-6 text-center text-xs text-muted-foreground">
          点击画布中的任意审批、办理、抄送或条件分支节点，即可在此配置审批人策略、字段权限与流转条件。
        </div>
      </aside>
    );
  }

  const isAssigneeNode =
    nodeKind === 'approval' || nodeKind === 'handling' || nodeKind === 'cc';
  const isApprovalOrHandling =
    nodeKind === 'approval' || nodeKind === 'handling';

  const selectedUserIds = data.assigneeIds ?? [];
  const selectedGroupIds = data.assigneeGroupIds ?? [];
  const otherStages = availableStages.filter((s) => s.id !== nodeId);

  const conditionGroupValue: OaConditionGroup =
    (data.conditionGroup as OaConditionGroup | undefined) ??
    feelToOaGroup(data.conditionFeel ?? '') ?? {
      id: 'root',
      combinator: 'and',
      rules: [],
    };

  const defaultActions: FlowActionPermissionsV2 = {
    approve: data.actionPermissions?.approve ?? true,
    reject: data.actionPermissions?.reject ?? true,
    transfer: data.actionPermissions?.transfer ?? true,
    comment: data.actionPermissions?.comment ?? true,
  };

  return (
    <aside
      className={cn(
        'flex min-h-0 shrink-0 flex-col border-l bg-background',
        nodeKind === 'condition_branch' ? 'w-[440px]' : 'w-80',
      )}
    >
      <div className="flex items-center justify-between border-b px-4 py-3">
        <span className="text-xs font-semibold">节点属性配置</span>
        <Badge variant="outline" className="text-[10px] font-normal">
          {nodeKind}
        </Badge>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
        <div className="space-y-1.5">
          <label className="font-medium text-foreground">节点名称</label>
          <Input
            value={data.title ?? ''}
            onChange={(e) => onUpdateField('title', e.target.value)}
            placeholder="请输入节点名称"
          />
        </div>

        {isAssigneeNode && (
          <>
            <Separator />
            <div className="space-y-1.5">
              <label className="font-medium text-foreground">
                {nodeKind === 'cc' ? '抄送对象类型' : '审批人类型'}
              </label>
              <Select
                value={data.assigneeType ?? 'users'}
                onValueChange={(val) =>
                  onUpdateField('assigneeType', val as ApproverAssigneeTypeV2)
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="users">指定成员</SelectItem>
                  <SelectItem value="user_group">用户组</SelectItem>
                  <SelectItem value="form_user">表单内联系人</SelectItem>
                  {nodeKind !== 'cc' && (
                    <SelectItem value="self_select">发起人自选</SelectItem>
                  )}
                  <SelectItem value="manager">直属主管</SelectItem>
                  <SelectItem value="multi_manager">连续多级主管</SelectItem>
                  <SelectItem value="dept_head">部门负责人</SelectItem>
                  {data.assigneeType === 'role' && (
                    <SelectItem value="role">指定角色（历史兼容）</SelectItem>
                  )}
                </SelectContent>
              </Select>
            </div>

            {(data.assigneeType ?? 'users') === 'users' && (
              <div className="space-y-1.5" data-testid="node-users-picker">
                <label className="font-medium text-foreground">选择成员</label>
                <MemberGroupPicker
                  mode="users-only"
                  users={users}
                  selectedUserIds={selectedUserIds}
                  onChangeUsers={(ids) => onUpdateField('assigneeIds', ids)}
                  searchPlaceholder="搜索成员…"
                />
              </div>
            )}

            {data.assigneeType === 'user_group' && (
              <div className="space-y-1.5" data-testid="node-groups-picker">
                <label className="font-medium text-foreground">选择用户组</label>
                <MemberGroupPicker
                  mode="groups-only"
                  users={users}
                  groups={groups.map((g) => ({
                    id: g.id,
                    name: g.name,
                    memberCount: g.members.length,
                  }))}
                  selectedUserIds={[]}
                  selectedGroupIds={selectedGroupIds}
                  onChangeUsers={() => {}}
                  onChangeGroups={(ids) =>
                    onUpdateField('assigneeGroupIds', ids)
                  }
                  searchPlaceholder="搜索用户组…"
                />
              </div>
            )}

            {data.assigneeType === 'role' && (
              <div className="space-y-1.5 rounded-md border border-amber-500/30 bg-amber-500/5 p-2.5">
                <div className="font-medium text-foreground">
                  历史角色配置：{data.assigneeRole ?? '未指定'}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  硬编码角色策略已废弃，建议切换为「用户组」或「指定成员」以匹配真实组织架构。
                </p>
              </div>
            )}

            {(data.assigneeType === 'manager' ||
              data.assigneeType === 'multi_manager' ||
              data.assigneeType === 'dept_head') && (
              <div className="rounded-md border bg-muted/30 px-2.5 py-2 text-[11px] text-muted-foreground">
                {data.assigneeType === 'dept_head'
                  ? '将按发起人所属部门在「用户管理 → 部门管理」中配置的部门负责人自动解析。'
                  : '将沿发起人在「用户管理」中配置的直属主管汇报链自动向上解析。'}
              </div>
            )}

            {data.assigneeType === 'multi_manager' && (
              <div className="space-y-1.5">
                <label className="font-medium text-foreground">
                  审批级数（从直属主管向上）
                </label>
                <Input
                  type="number"
                  min={1}
                  max={5}
                  value={data.managerLevel ?? 2}
                  onChange={(e) =>
                    onUpdateField('managerLevel', Number(e.target.value) || 2)
                  }
                />
              </div>
            )}

            {data.assigneeType === 'form_user' && (
              <div className="space-y-1.5">
                <label className="font-medium text-foreground">
                  关联表单人员字段
                </label>
                <Select
                  value={data.formFieldKey ?? formFields[0]?.key ?? ''}
                  onValueChange={(val) => onUpdateField('formFieldKey', val)}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="选择表单字段" />
                  </SelectTrigger>
                  <SelectContent>
                    {formFields.map((f) => (
                      <SelectItem key={f.key} value={f.key}>
                        {f.title} ({f.key})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </>
        )}

        {isApprovalOrHandling && (
          <>
            <div className="space-y-1.5">
              <label className="font-medium text-foreground">多人审批方式</label>
              <Select
                value={data.mode ?? 'any'}
                onValueChange={(val) =>
                  onUpdateField('mode', val as FlowNodeDataV2['mode'])
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="any">或签（一人通过即可）</SelectItem>
                  <SelectItem value="all">会签（须所有人同意）</SelectItem>
                  <SelectItem value="sequential">依次审批（按顺序）</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1.5">
                <label className="font-medium text-foreground">
                  审批人为空时
                </label>
                <Select
                  value={data.emptyApproverPolicy ?? 'admin'}
                  onValueChange={(val) =>
                    onUpdateField(
                      'emptyApproverPolicy',
                      val as FlowNodeDataV2['emptyApproverPolicy'],
                    )
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="admin">转交管理员</SelectItem>
                    <SelectItem value="auto_pass">自动通过</SelectItem>
                    <SelectItem value="fallback_user">指定兜底人</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <label className="font-medium text-foreground">
                  审批人重复时
                </label>
                <Select
                  value={data.duplicatePolicy ?? 'keep'}
                  onValueChange={(val) =>
                    onUpdateField(
                      'duplicatePolicy',
                      val as FlowNodeDataV2['duplicatePolicy'],
                    )
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="keep">保留审批</SelectItem>
                    <SelectItem value="auto_pass">自动去重通过</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            {data.emptyApproverPolicy === 'fallback_user' && (
              <div className="space-y-1.5" data-testid="fallback-user-picker">
                <label className="font-medium text-foreground">
                  指定兜底审批人
                </label>
                <MemberGroupPicker
                  mode="users-only"
                  users={users}
                  selectedUserIds={
                    data.fallbackUserId ? [data.fallbackUserId] : []
                  }
                  onChangeUsers={(ids) =>
                    onUpdateField('fallbackUserId', ids[ids.length - 1] ?? undefined)
                  }
                  searchPlaceholder="选择兜底人…"
                />
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1.5">
                <label className="font-medium text-foreground">
                  退回策略
                </label>
                <Select
                  value={data.returnPolicy ?? 'reject_end'}
                  onValueChange={(val) =>
                    onUpdateField(
                      'returnPolicy',
                      val as FlowNodeDataV2['returnPolicy'],
                    )
                  }
                >
                  <SelectTrigger data-testid="return-policy-select">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="reject_end">仅驳回终止</SelectItem>
                    <SelectItem value="return_to_previous">
                      允许退回上一节点
                    </SelectItem>
                    <SelectItem value="return_to_stage">
                      允许退回指定节点
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <label className="font-medium text-foreground">
                  超时提醒（小时）
                </label>
                <Input
                  type="number"
                  min={1}
                  max={720}
                  value={data.timeoutHours ?? ''}
                  placeholder="不限"
                  onChange={(e) => {
                    const num = Number(e.target.value);
                    onUpdateField(
                      'timeoutHours',
                      e.target.value && !Number.isNaN(num) ? num : undefined,
                    );
                  }}
                />
              </div>
            </div>

            {data.returnPolicy === 'return_to_stage' && (
              <div className="space-y-1.5">
                <label className="font-medium text-foreground">
                  指定退回目标节点
                </label>
                <Select
                  value={data.returnTargetStageId ?? ''}
                  onValueChange={(val) =>
                    onUpdateField('returnTargetStageId', val || undefined)
                  }
                >
                  <SelectTrigger>
                    <SelectValue placeholder="选择目标审批节点…" />
                  </SelectTrigger>
                  <SelectContent>
                    {otherStages.map((st) => (
                      <SelectItem key={st.id} value={st.id}>
                        {st.title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <Separator />
            <div className="space-y-2">
              <div className="font-medium text-foreground">节点操作权限</div>
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="perm-transfer"
                    checked={defaultActions.transfer}
                    onCheckedChange={(checked) =>
                      onUpdateField('actionPermissions', {
                        ...defaultActions,
                        transfer: Boolean(checked),
                      })
                    }
                  />
                  <label htmlFor="perm-transfer" className="cursor-pointer">
                    允许转交他人
                  </label>
                </div>
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="perm-comment"
                    checked={defaultActions.comment}
                    onCheckedChange={(checked) =>
                      onUpdateField('actionPermissions', {
                        ...defaultActions,
                        comment: Boolean(checked),
                      })
                    }
                  />
                  <label htmlFor="perm-comment" className="cursor-pointer">
                    允许发表评论
                  </label>
                </div>
              </div>
            </div>

            {formFields.length > 0 && (
              <>
                <Separator />
                <div className="space-y-2">
                  <div className="font-medium text-foreground">
                    表单字段权限
                  </div>
                  <div className="space-y-1.5">
                    {formFields.map((f) => {
                      const currentPerm =
                        data.fieldPermissions?.[f.key] ??
                        (nodeKind === 'handling' ? 'editable' : 'readonly');
                      return (
                        <div
                          key={f.key}
                          className="flex items-center justify-between gap-2 rounded border bg-muted/20 px-2 py-1.5"
                        >
                          <span className="truncate">{f.title}</span>
                          <Select
                            value={currentPerm}
                            onValueChange={(val) =>
                              onUpdateField('fieldPermissions', {
                                ...(data.fieldPermissions ?? {}),
                                [f.key]: val as FieldPermissionLevel,
                              })
                            }
                          >
                            <SelectTrigger className="h-7 w-24 text-[11px]">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="editable">可编辑</SelectItem>
                              <SelectItem value="readonly">只读</SelectItem>
                              <SelectItem value="hidden">隐藏</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </>
            )}
          </>
        )}

        {nodeKind === 'condition_branch' && (
          <>
            <Separator />
            <div className="space-y-3" data-testid="workflow-condition-builder">
              <div className="font-medium text-foreground">分支流转条件</div>
              <ConditionRuleBuilder
                value={conditionGroupValue}
                fields={conditionFields}
                maxDepth={2}
                onChange={(nextGroup) => {
                  onUpdateField(
                    'conditionGroup',
                    nextGroup as unknown as Record<string, unknown>,
                  );
                  const feel = oaGroupToFeel(nextGroup, conditionFields);
                  onUpdateField('conditionFeel', feel || undefined);
                }}
              />
              <div className="space-y-1">
                <label className="text-[11px] text-muted-foreground">
                  FEEL 条件表达式（留空则为默认分支）
                </label>
                <Input
                  data-testid="condition-feel-input"
                  value={data.conditionFeel ?? ''}
                  onChange={(e) =>
                    onUpdateField('conditionFeel', e.target.value || undefined)
                  }
                  placeholder="例如：form.amount >= 5000"
                />
              </div>
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
