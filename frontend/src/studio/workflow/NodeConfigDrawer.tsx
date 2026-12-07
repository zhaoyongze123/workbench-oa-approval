import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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
  type FlowConditionRuleV2,
  type FlowNodeV2,
} from '@/lib/api';
import type { CanvasNodeData, OaCanvasNodeKind } from './flowgram-adapter';

interface NodeConfigDrawerProps {
  nodeId: string | null;
  nodeKind: OaCanvasNodeKind | null;
  data: Partial<CanvasNodeData> | null;
  formSchema: Record<string, unknown>;
  onUpdateField: <K extends keyof CanvasNodeData>(
    key: K,
    val: CanvasNodeData[K],
  ) => void;
}

const ROLE_OPTIONS = [
  { value: 'manager', label: '部门主管 (manager)' },
  { value: 'finance', label: '财务 (finance)' },
  { value: 'hr', label: '人事行政 (hr)' },
  { value: 'legal', label: '法务 (legal)' },
  { value: 'vp', label: '分管副总 (vp)' },
  { value: 'admin', label: '系统管理员 (admin)' },
];

export function NodeConfigDrawer({
  nodeId,
  nodeKind,
  data,
  formSchema,
  onUpdateField,
}: NodeConfigDrawerProps) {
  const usersQuery = useQuery({
    queryKey: ['users'],
    queryFn: api.listUsers,
    staleTime: 60_000,
  });

  const users = useMemo(() => usersQuery.data?.users ?? [], [usersQuery.data]);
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

  if (!nodeId || !nodeKind || !data) {
    return (
      <aside className="flex w-80 shrink-0 flex-col border-l bg-background">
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
  const toggleUser = (uid: string) => {
    const next = selectedUserIds.includes(uid)
      ? selectedUserIds.filter((x) => x !== uid)
      : [...selectedUserIds, uid];
    onUpdateField('assigneeIds', next);
  };

  const conditionGroup = data.conditionGroup ?? {
    logic: 'and' as const,
    rules: [],
  };

  const updateRule = (idx: number, patch: Partial<FlowConditionRuleV2>) => {
    const nextRules = conditionGroup.rules.map((r, i) =>
      i === idx ? { ...r, ...patch } : r,
    );
    onUpdateField('conditionGroup', { ...conditionGroup, rules: nextRules });
  };

  return (
    <aside className="flex w-80 shrink-0 flex-col border-l bg-background">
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
            value={data.name ?? ''}
            onChange={(e) => onUpdateField('name', e.target.value)}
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
                  <SelectItem value="manager">发起人直属主管</SelectItem>
                  <SelectItem value="multi_manager">连续多级主管</SelectItem>
                  <SelectItem value="role">指定角色</SelectItem>
                  <SelectItem value="dept_head">部门负责人</SelectItem>
                  <SelectItem value="form_user">表单内联系人</SelectItem>
                  {nodeKind !== 'cc' && (
                    <SelectItem value="self_select">发起人自选</SelectItem>
                  )}
                </SelectContent>
              </Select>
            </div>

            {(data.assigneeType ?? 'users') === 'users' && (
              <div className="space-y-1.5">
                <label className="font-medium text-foreground">选择成员</label>
                <div className="max-h-40 space-y-1 overflow-y-auto rounded-md border p-2">
                  {users.map((u) => (
                    <div
                      key={u.id}
                      className="flex items-center gap-2 rounded px-1 py-1 hover:bg-muted/40"
                    >
                      <Checkbox
                        id={`node-user-${u.id}`}
                        checked={selectedUserIds.includes(u.id)}
                        onCheckedChange={() => toggleUser(u.id)}
                      />
                      <label
                        htmlFor={`node-user-${u.id}`}
                        className="flex-1 cursor-pointer text-xs"
                      >
                        {u.displayName}{' '}
                        <span className="text-muted-foreground">
                          ({u.department})
                        </span>
                      </label>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {data.assigneeType === 'role' && (
              <div className="space-y-1.5">
                <label className="font-medium text-foreground">选择角色</label>
                <Select
                  value={data.assigneeRole ?? 'manager'}
                  onValueChange={(val) => onUpdateField('assigneeRole', val)}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ROLE_OPTIONS.map((r) => (
                      <SelectItem key={r.value} value={r.value}>
                        {r.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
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
                  onUpdateField('mode', val as FlowNodeV2['mode'])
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
                      val as FlowNodeV2['emptyApproverPolicy'],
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
                      val as FlowNodeV2['duplicatePolicy'],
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

            <Separator />
            <div className="space-y-2">
              <div className="font-medium text-foreground">节点操作权限</div>
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="perm-transfer"
                    checked={data.actionPermissions?.allowTransfer !== false}
                    onCheckedChange={(checked) =>
                      onUpdateField('actionPermissions', {
                        ...data.actionPermissions,
                        allowTransfer: Boolean(checked),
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
                    checked={data.actionPermissions?.allowComment !== false}
                    onCheckedChange={(checked) =>
                      onUpdateField('actionPermissions', {
                        ...data.actionPermissions,
                        allowComment: Boolean(checked),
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
            <div className="flex items-center gap-2">
              <Checkbox
                id="branch-default"
                checked={Boolean(data.isDefault)}
                onCheckedChange={(checked) =>
                  onUpdateField('isDefault', Boolean(checked))
                }
              />
              <label htmlFor="branch-default" className="cursor-pointer font-medium">
                设为默认分支（兜底路径）
              </label>
            </div>

            {!data.isDefault && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-medium">条件规则组合</span>
                  <Select
                    value={conditionGroup.logic}
                    onValueChange={(val) =>
                      onUpdateField('conditionGroup', {
                        ...conditionGroup,
                        logic: val as 'and' | 'or',
                      })
                    }
                  >
                    <SelectTrigger className="h-7 w-28 text-[11px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="and">满足全部 (AND)</SelectItem>
                      <SelectItem value="or">满足任一 (OR)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {conditionGroup.rules.map((rule, idx) => (
                  <div
                    key={idx}
                    className="space-y-1.5 rounded-md border bg-muted/20 p-2"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <Select
                        value={rule.field || formFields[0]?.key || ''}
                        onValueChange={(val) => updateRule(idx, { field: val })}
                      >
                        <SelectTrigger className="h-7 text-[11px]">
                          <SelectValue placeholder="选择字段" />
                        </SelectTrigger>
                        <SelectContent>
                          {formFields.map((f) => (
                            <SelectItem key={f.key} value={f.key}>
                              {f.title}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
                        onClick={() =>
                          onUpdateField('conditionGroup', {
                            ...conditionGroup,
                            rules: conditionGroup.rules.filter(
                              (_, i) => i !== idx,
                            ),
                          })
                        }
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <Select
                        value={rule.op}
                        onValueChange={(val) =>
                          updateRule(idx, {
                            op: val as FlowConditionRuleV2['op'],
                          })
                        }
                      >
                        <SelectTrigger className="h-7 text-[11px]">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="eq">等于</SelectItem>
                          <SelectItem value="neq">不等于</SelectItem>
                          <SelectItem value="gt">大于</SelectItem>
                          <SelectItem value="gte">大于等于</SelectItem>
                          <SelectItem value="lt">小于</SelectItem>
                          <SelectItem value="lte">小于等于</SelectItem>
                          <SelectItem value="contains">包含</SelectItem>
                        </SelectContent>
                      </Select>
                      <Input
                        className="h-7 text-[11px]"
                        value={String(rule.value ?? '')}
                        onChange={(e) => {
                          const raw = e.target.value;
                          const asNum = Number(raw);
                          updateRule(idx, {
                            value:
                              raw !== '' && !Number.isNaN(asNum) ? asNum : raw,
                          });
                        }}
                        placeholder="值"
                      />
                    </div>
                  </div>
                ))}

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 w-full gap-1 text-xs"
                  onClick={() =>
                    onUpdateField('conditionGroup', {
                      ...conditionGroup,
                      rules: [
                        ...conditionGroup.rules,
                        {
                          field: formFields[0]?.key ?? 'amount',
                          op: 'gte',
                          value: 0,
                        },
                      ],
                    })
                  }
                >
                  <Plus className="h-3.5 w-3.5" />
                  添加条件
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
