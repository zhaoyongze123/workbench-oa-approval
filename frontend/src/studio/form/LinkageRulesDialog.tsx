import { useMemo, useState } from 'react';
import { AlertTriangle, Plus, Trash2 } from 'lucide-react';
import { ConditionRuleBuilder } from '@/components/composite/ConditionRuleBuilder';
import { FormDialog } from '@/components/composite/FormDialog';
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
import { cn } from '@/lib/utils';
import {
  analyzeFormRules,
  type HiddenValuePolicy,
  type OaFormRule,
  type OaRuleAction,
  type OaRuleActionType,
} from '../../../../src/shared/form-rules/index.js';
import {
  controlsToConditionFields,
  controlsToSchema,
  summarizeFormRule,
  type FormControlItem,
} from './control-catalog';

interface LinkageRulesDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  controls: FormControlItem[];
  rules: OaFormRule[];
  initialFocusRuleId?: string | null;
  initialTargetFieldKey?: string | null;
  onSaveRules: (nextRules: OaFormRule[]) => void;
}

const ACTION_OPTIONS: Array<{ value: OaRuleActionType; label: string }> = [
  { value: 'show', label: '显示字段' },
  { value: 'hide', label: '隐藏字段' },
  { value: 'require', label: '设为必填' },
  { value: 'optional', label: '设为非必填' },
  { value: 'readonly', label: '设为只读' },
  { value: 'editable', label: '设为可编辑' },
  { value: 'setValue', label: '赋固定值' },
  { value: 'clearValue', label: '清空字段值' },
];

function createEmptyRule(
  controls: FormControlItem[],
  targetFieldKey?: string | null,
): OaFormRule {
  const sourceField =
    controls.find(
      (c) =>
        c.key !== targetFieldKey &&
        c.controlType !== 'divider' &&
        c.controlType !== 'note',
    )?.key ??
    controls[0]?.key ??
    '';
  const target = targetFieldKey
    ? [targetFieldKey]
    : controls[1]?.key
      ? [controls[1].key]
      : [];
  return {
    id: `rule_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name: targetFieldKey ? `控制 ${targetFieldKey} 联动规则` : '新建联动规则',
    enabled: true,
    condition: {
      combinator: 'and',
      rules: sourceField
        ? [{ field: sourceField, operator: 'eq', value: '' }]
        : [],
    },
    actions: [{ type: 'show', targetFields: target }],
    hiddenValuePolicy: 'clearOnSubmit',
  };
}

export function LinkageRulesDialog(props: LinkageRulesDialogProps) {
  if (!props.open) {
    return null;
  }
  const sessionKey = `${props.initialFocusRuleId ?? ''}:${props.initialTargetFieldKey ?? ''}:${props.rules.length}`;
  return <LinkageRulesDialogContent key={sessionKey} {...props} />;
}

function LinkageRulesDialogContent({
  open,
  onOpenChange,
  controls,
  rules,
  initialFocusRuleId,
  initialTargetFieldKey,
  onSaveRules,
}: LinkageRulesDialogProps) {
  const initialState = useMemo(() => {
    if (initialFocusRuleId) {
      return { rules, selectedId: initialFocusRuleId };
    }
    if (initialTargetFieldKey) {
      const fresh = createEmptyRule(controls, initialTargetFieldKey);
      return { rules: [...rules, fresh], selectedId: fresh.id };
    }
    return { rules, selectedId: rules[0]?.id ?? null };
  }, [rules, controls, initialFocusRuleId, initialTargetFieldKey]);

  const [draftRules, setDraftRules] = useState<OaFormRule[]>(
    () => initialState.rules,
  );
  const [selectedRuleId, setSelectedRuleId] = useState<string | null>(
    () => initialState.selectedId,
  );

  const conditionFields = useMemo(
    () => controlsToConditionFields(controls),
    [controls],
  );

  const fieldLabelMap = useMemo(
    () => new Map(controls.map((c) => [c.key, c.title || c.key])),
    [controls],
  );

  const analysis = useMemo(() => {
    const { formSchema } = controlsToSchema(controls, {}, {}, draftRules);
    return analyzeFormRules(formSchema);
  }, [controls, draftRules]);

  const activeRule =
    draftRules.find((r) => r.id === selectedRuleId) ?? draftRules[0] ?? null;

  const updateActiveRule = (patch: Partial<OaFormRule>) => {
    if (!activeRule) return;
    setDraftRules((prev) =>
      prev.map((r) => (r.id === activeRule.id ? { ...r, ...patch } : r)),
    );
  };

  const handleAddRule = () => {
    const next = createEmptyRule(controls);
    setDraftRules((prev) => [...prev, next]);
    setSelectedRuleId(next.id);
  };

  const handleDeleteRule = (id: string) => {
    setDraftRules((prev) => {
      const remaining = prev.filter((r) => r.id !== id);
      if (selectedRuleId === id) {
        setSelectedRuleId(remaining[0]?.id ?? null);
      }
      return remaining;
    });
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="表单动态联动规则"
      description="配置满足条件时自动显示/隐藏、必填/只读、赋值或清空目标字段的规则。"
      size="lg"
      submitLabel="保存规则"
      onSubmit={() => {
        onSaveRules(draftRules);
        onOpenChange(false);
      }}
    >
      <div className="flex min-h-80 gap-4">
        {/* Left rule list */}
        <div className="flex w-64 shrink-0 flex-col gap-2 border-r pr-3">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 w-full gap-1.5 text-xs"
            onClick={handleAddRule}
          >
            <Plus className="h-3.5 w-3.5" />
            新建规则
          </Button>

          {(analysis.cycles.length > 0 ||
            analysis.missingRefs.length > 0 ||
            analysis.conflicts.length > 0) && (
            <div className="space-y-1 rounded-md border border-destructive/30 bg-destructive/5 p-2 text-[11px] text-destructive">
              {analysis.cycles.length > 0 && (
                <div className="flex items-start gap-1">
                  <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                  <span>存在循环依赖：{analysis.cycles[0].join(' → ')}</span>
                </div>
              )}
              {analysis.missingRefs.length > 0 && (
                <div className="flex items-start gap-1">
                  <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                  <span>
                    规则「{analysis.missingRefs[0].ruleName}」引用了不存在字段「
                    {analysis.missingRefs[0].fieldKey}」
                  </span>
                </div>
              )}
              {analysis.conflicts.length > 0 && (
                <div className="flex items-start gap-1 text-muted-foreground">
                  <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                  <span>{analysis.conflicts[0].message}</span>
                </div>
              )}
            </div>
          )}

          <div className="flex-1 space-y-1.5 overflow-y-auto">
            {draftRules.length === 0 ? (
              <div className="rounded-md border border-dashed p-4 text-center text-xs text-muted-foreground">
                暂无联动规则，点击上方按钮新建
              </div>
            ) : (
              draftRules.map((rule) => {
                const isSelected = activeRule?.id === rule.id;
                return (
                  <div
                    key={rule.id}
                    onClick={() => setSelectedRuleId(rule.id)}
                    className={cn(
                      'cursor-pointer rounded-md border p-2.5 text-xs transition-colors',
                      isSelected
                        ? 'border-primary bg-primary/5'
                        : 'border-border hover:bg-muted/40',
                    )}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span
                          className="flex items-center"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Checkbox
                            checked={rule.enabled}
                            aria-label={`启用规则 ${rule.name}`}
                            onCheckedChange={(checked) =>
                              setDraftRules((prev) =>
                                prev.map((r) =>
                                  r.id === rule.id
                                    ? { ...r, enabled: Boolean(checked) }
                                    : r,
                                ),
                              )
                            }
                          />
                        </span>
                        <span className="truncate font-medium text-foreground">
                          {rule.name || '未命名规则'}
                        </span>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={`删除规则 ${rule.name}`}
                        className="h-6 w-6 shrink-0 p-0 text-muted-foreground hover:text-destructive"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteRule(rule.id);
                        }}
                      >
                        <Trash2 className="h-3 w-3" />
                      </Button>
                    </div>
                    <p className="mt-1 line-clamp-2 text-[11px] text-muted-foreground">
                      {summarizeFormRule(rule, fieldLabelMap)}
                    </p>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right rule editor */}
        <div className="min-w-0 flex-1 space-y-4 overflow-y-auto">
          {!activeRule ? (
            <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
              请在左侧选择或新建一条联动规则
            </div>
          ) : (
            <>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-foreground">
                  规则名称
                </label>
                <Input
                  value={activeRule.name}
                  onChange={(e) => updateActiveRule({ name: e.target.value })}
                  placeholder="例如：差旅报销显示出发地与目的地"
                  className="h-8 text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-foreground">
                    当满足以下条件
                  </span>
                  <Badge variant="secondary" className="text-[10px] font-normal">
                    支持嵌套条件组
                  </Badge>
                </div>
                <ConditionRuleBuilder
                  fields={conditionFields}
                  value={activeRule.condition}
                  onChange={(nextCond) =>
                    updateActiveRule({ condition: nextCond })
                  }
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-foreground">
                    则执行以下动作
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 gap-1 px-2 text-xs"
                    onClick={() =>
                      updateActiveRule({
                        actions: [
                          ...activeRule.actions,
                          { type: 'show', targetFields: [] },
                        ],
                      })
                    }
                  >
                    <Plus className="h-3 w-3" />
                    添加动作
                  </Button>
                </div>

                <div className="space-y-2">
                  {activeRule.actions.map((action, aIdx) => (
                    <div
                      key={aIdx}
                      className="space-y-2 rounded-lg border bg-muted/15 p-3"
                    >
                      <div className="flex items-center gap-2">
                        <Select
                          value={action.type}
                          onValueChange={(val) => {
                            const nextActions: OaRuleAction[] =
                              activeRule.actions.map((a, i) =>
                                i === aIdx
                                  ? { ...a, type: val as OaRuleActionType }
                                  : a,
                              );
                            updateActiveRule({ actions: nextActions });
                          }}
                        >
                          <SelectTrigger className="h-8 w-36 text-xs">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {ACTION_OPTIONS.map((opt) => (
                              <SelectItem key={opt.value} value={opt.value}>
                                {opt.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>

                        {action.type === 'setValue' && (
                          <Input
                            className="h-8 flex-1 text-xs"
                            value={
                              action.value === undefined
                                ? ''
                                : String(action.value)
                            }
                            onChange={(e) => {
                              const nextActions = activeRule.actions.map(
                                (a, i) =>
                                  i === aIdx
                                    ? { ...a, value: e.target.value }
                                    : a,
                              );
                              updateActiveRule({ actions: nextActions });
                            }}
                            placeholder="输入要赋的固定值"
                          />
                        )}

                        {activeRule.actions.length > 1 && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            aria-label="删除动作"
                            className="ml-auto h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
                            onClick={() =>
                              updateActiveRule({
                                actions: activeRule.actions.filter(
                                  (_, i) => i !== aIdx,
                                ),
                              })
                            }
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>

                      <div className="space-y-1">
                        <span className="text-[11px] text-muted-foreground">
                          目标字段（可多选）：
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {controls.map((ctrl) => {
                            const active = action.targetFields.includes(
                              ctrl.key,
                            );
                            return (
                              <Button
                                key={ctrl.key}
                                type="button"
                                size="sm"
                                variant={active ? 'default' : 'outline'}
                                className="h-6 px-2 text-[11px]"
                                onClick={() => {
                                  const nextTargets = active
                                    ? action.targetFields.filter(
                                        (k) => k !== ctrl.key,
                                      )
                                    : [...action.targetFields, ctrl.key];
                                  const nextActions = activeRule.actions.map(
                                    (a, i) =>
                                      i === aIdx
                                        ? { ...a, targetFields: nextTargets }
                                        : a,
                                  );
                                  updateActiveRule({ actions: nextActions });
                                }}
                              >
                                {ctrl.title || ctrl.key}
                              </Button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-foreground">
                  隐藏字段值处理策略
                </label>
                <Select
                  value={activeRule.hiddenValuePolicy ?? 'clearOnSubmit'}
                  onValueChange={(val) =>
                    updateActiveRule({
                      hiddenValuePolicy: val as HiddenValuePolicy,
                    })
                  }
                >
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="clearOnSubmit">
                      提交时清空隐藏字段值（推荐）
                    </SelectItem>
                    <SelectItem value="clearOnHide">
                      字段隐藏时立即清空值
                    </SelectItem>
                    <SelectItem value="preserve">
                      保留已填值（仅隐藏展示）
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </>
          )}
        </div>
      </div>
    </FormDialog>
  );
}
