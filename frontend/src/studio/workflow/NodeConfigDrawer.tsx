import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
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
  const groupsQuery = useQuery({
    queryKey: ['user-groups'],
    queryFn: api.listUserGroups,
    staleTime: 60_000,
  });

  const [condField, setCondField] = useState('');
  const [condOp, setCondOp] = useState('>=');
  const [condValue, setCondValue] = useState('');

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
  const toggleUser = (uid: string) => {
    const next = selectedUserIds.includes(uid)
      ? selectedUserIds.filter((x) => x !== uid)
      : [...selectedUserIds, uid];
    onUpdateField('assigneeIds', next);
  };
  const toggleGroup = (gid: string) => {
    const next = selectedGroupIds.includes(gid)
      ? selectedGroupIds.filter((x) => x !== gid)
      : [...selectedGroupIds, gid];
    onUpdateField('assigneeGroupIds', next);
  };

  const defaultActions: FlowActionPermissionsV2 = {
    approve: data.actionPermissions?.approve ?? true,
    reject: data.actionPermissions?.reject ?? true,
    transfer: data.actionPermissions?.transfer ?? true,
    comment: data.actionPermissions?.comment ?? true,
  };

  return (
    <aside className="flex min-h-0 w-80 shrink-0 flex-col border-l bg-background">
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
                  <SelectItem value="manager">直属主管（历史兼容）</SelectItem>
                  <SelectItem value="role">指定角色（历史兼容）</SelectItem>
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

            {data.assigneeType === 'user_group' && (
              <div className="space-y-1.5">
                <label className="font-medium text-foreground">选择用户组</label>
                <div className="max-h-40 space-y-1 overflow-y-auto rounded-md border p-2">
                  {groups.length === 0 ? (
                    <p className="py-2 text-center text-[11px] text-muted-foreground">
                      暂无用户组，请先在「用户管理」中创建
                    </p>
                  ) : (
                    groups.map((g) => (
                      <div
                        key={g.id}
                        className="flex items-center gap-2 rounded px-1 py-1 hover:bg-muted/40"
                      >
                        <Checkbox
                          id={`node-group-${g.id}`}
                          checked={selectedGroupIds.includes(g.id)}
                          onCheckedChange={() => toggleGroup(g.id)}
                        />
                        <label
                          htmlFor={`node-group-${g.id}`}
                          className="flex-1 cursor-pointer text-xs"
                        >
                          {g.name}{' '}
                          <span className="text-muted-foreground">
                            ({g.members.length} 人)
                          </span>
                        </label>
                      </div>
                    ))
                  )}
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
            <div className="space-y-2">
              <div className="font-medium text-foreground">分支条件表达式</div>
              <div className="grid grid-cols-3 gap-1.5">
                <Select
                  value={condField || formFields[0]?.key || ''}
                  onValueChange={(val) => {
                    setCondField(val);
                    if (condValue !== '') {
                      onUpdateField(
                        'conditionFeel',
                        `form.${val} ${condOp} ${condValue}`,
                      );
                    }
                  }}
                >
                  <SelectTrigger className="h-7 text-[11px]">
                    <SelectValue placeholder="字段" />
                  </SelectTrigger>
                  <SelectContent>
                    {formFields.map((f) => (
                      <SelectItem key={f.key} value={f.key}>
                        {f.title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select
                  value={condOp}
                  onValueChange={(val) => {
                    setCondOp(val);
                    const f = condField || formFields[0]?.key;
                    if (f && condValue !== '') {
                      onUpdateField('conditionFeel', `form.${f} ${val} ${condValue}`);
                    }
                  }}
                >
                  <SelectTrigger className="h-7 text-[11px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="=">等于 (=)</SelectItem>
                    <SelectItem value="!=">不等于 (!=)</SelectItem>
                    <SelectItem value=">">大于 (&gt;)</SelectItem>
                    <SelectItem value=">=">大于等于 (&gt;=)</SelectItem>
                    <SelectItem value="<">小于 (&lt;)</SelectItem>
                    <SelectItem value="<=">小于等于 (&lt;=)</SelectItem>
                  </SelectContent>
                </Select>
                <Input
                  className="h-7 text-[11px]"
                  value={condValue}
                  placeholder="对比值"
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setCondValue(nextVal);
                    const f = condField || formFields[0]?.key;
                    if (f && nextVal !== '') {
                      const rhs = Number.isNaN(Number(nextVal))
                        ? `"${nextVal}"`
                        : nextVal;
                      onUpdateField('conditionFeel', `form.${f} ${condOp} ${rhs}`);
                    }
                  }}
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-muted-foreground">
                  FEEL 条件（留空则为默认分支）
                </label>
                <Input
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
