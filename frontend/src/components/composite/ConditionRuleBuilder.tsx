import { useMemo } from 'react';
import { FolderPlus, Plus, Trash2 } from 'lucide-react';
import {
  QueryBuilder,
  type ActionProps,
  type ControlElementsProp,
  type Field,
  type FullField,
  type OptionList,
  type RuleGroupType,
  type RuleType,
  type ValueEditorProps,
  type ValueSelectorProps,
} from 'react-querybuilder';
import { Button } from '@/components/ui/button';
import { DatePicker } from '@/components/ui/date-picker';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';
import type {
  OaConditionGroup,
  OaConditionItem,
  OaConditionOperator,
} from '../../../../src/shared/form-rules/index.js';

export type ConditionFieldValueType =
  | 'text'
  | 'number'
  | 'boolean'
  | 'date'
  | 'select'
  | 'multiselect'
  | 'user';

export interface ConditionFieldMeta {
  key: string;
  label: string;
  valueType: ConditionFieldValueType;
  options?: Array<{ label: string; value: string }>;
  users?: Array<{ id: string; displayName: string }>;
}

export interface ConditionRuleBuilderProps {
  value: OaConditionGroup;
  fields: ConditionFieldMeta[];
  onChange: (next: OaConditionGroup) => void;
  maxDepth?: number;
  className?: string;
}

const OPERATORS_BY_TYPE: Record<
  ConditionFieldValueType,
  Array<{ name: OaConditionOperator; label: string }>
> = {
  text: [
    { name: 'eq', label: '等于' },
    { name: 'neq', label: '不等于' },
    { name: 'contains', label: '包含' },
    { name: 'notContains', label: '不包含' },
    { name: 'isEmpty', label: '为空' },
    { name: 'isNotEmpty', label: '不为空' },
  ],
  number: [
    { name: 'eq', label: '等于' },
    { name: 'neq', label: '不等于' },
    { name: 'gt', label: '大于' },
    { name: 'gte', label: '大于等于' },
    { name: 'lt', label: '小于' },
    { name: 'lte', label: '小于等于' },
    { name: 'between', label: '介于' },
    { name: 'isEmpty', label: '为空' },
    { name: 'isNotEmpty', label: '不为空' },
  ],
  date: [
    { name: 'eq', label: '等于' },
    { name: 'gt', label: '晚于' },
    { name: 'gte', label: '不早于' },
    { name: 'lt', label: '早于' },
    { name: 'lte', label: '不晚于' },
    { name: 'isEmpty', label: '为空' },
    { name: 'isNotEmpty', label: '不为空' },
  ],
  boolean: [{ name: 'eq', label: '等于' }],
  select: [
    { name: 'eq', label: '等于' },
    { name: 'neq', label: '不等于' },
    { name: 'in', label: '属于任一' },
    { name: 'notIn', label: '不属于' },
    { name: 'isEmpty', label: '为空' },
    { name: 'isNotEmpty', label: '不为空' },
  ],
  multiselect: [
    { name: 'contains', label: '包含' },
    { name: 'notContains', label: '不包含' },
    { name: 'isEmpty', label: '为空' },
    { name: 'isNotEmpty', label: '不为空' },
  ],
  user: [
    { name: 'eq', label: '等于' },
    { name: 'neq', label: '不等于' },
    { name: 'isEmpty', label: '为空' },
    { name: 'isNotEmpty', label: '不为空' },
  ],
};

const COMBINATORS = [
  { name: 'and', label: '满足全部条件（且）' },
  { name: 'or', label: '满足任一条件（或）' },
];

export function oaGroupToRqb(group: OaConditionGroup): RuleGroupType {
  return {
    id: group.id,
    combinator: group.combinator,
    rules: group.rules.map((child) => {
      if ('combinator' in child && Array.isArray(child.rules)) {
        return oaGroupToRqb(child);
      }
      const item = child as OaConditionItem;
      return {
        id: item.id,
        field: item.field,
        operator: item.operator,
        value: item.value ?? '',
      } satisfies RuleType;
    }),
  };
}

export function rqbToOaGroup(query: RuleGroupType): OaConditionGroup {
  return {
    id: query.id,
    combinator: query.combinator === 'or' ? 'or' : 'and',
    rules: query.rules.map((child) => {
      if (typeof child === 'object' && child !== null && 'combinator' in child) {
        return rqbToOaGroup(child as RuleGroupType);
      }
      const r = child as RuleType;
      return {
        id: r.id,
        field: r.field,
        operator: (r.operator || 'eq') as OaConditionOperator,
        value: r.value,
      } satisfies OaConditionItem;
    }),
  };
}

function flattenOptions(
  options: OptionList,
): Array<{ name: string; label: string }> {
  const result: Array<{ name: string; label: string }> = [];
  for (const opt of options) {
    if ('options' in opt && Array.isArray(opt.options)) {
      for (const nested of opt.options) {
        result.push({ name: String(nested.name), label: nested.label });
      }
    } else if ('name' in opt) {
      result.push({ name: String(opt.name), label: opt.label });
    }
  }
  return result;
}

function ShadcnValueSelector({
  value,
  options,
  handleOnChange,
  disabled,
  className,
}: ValueSelectorProps) {
  const flat = flattenOptions(options);
  return (
    <Select
      value={value ? String(value) : undefined}
      onValueChange={(next) => handleOnChange(next)}
      disabled={disabled}
    >
      <SelectTrigger className={cn('h-8 text-xs', className)}>
        <SelectValue placeholder="请选择..." />
      </SelectTrigger>
      <SelectContent>
        {flat.map((opt) => (
          <SelectItem key={opt.name} value={opt.name}>
            {opt.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function ShadcnAddRuleAction({ handleOnClick, disabled }: ActionProps) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={disabled}
      className="h-7 gap-1 px-2 text-xs"
      onClick={(e) => handleOnClick(e)}
    >
      <Plus data-oa-icon-motion="add" className="h-3 w-3" />
      添加条件
    </Button>
  );
}

function ShadcnAddGroupAction({
  handleOnClick,
  disabled,
  level,
  context,
}: ActionProps) {
  const maxDepth =
    (context as { maxDepth?: number } | undefined)?.maxDepth ?? 3;
  if (level >= maxDepth - 1) return null;
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      disabled={disabled}
      className="h-7 gap-1 px-2 text-xs text-muted-foreground"
      onClick={(e) => handleOnClick(e)}
    >
      <FolderPlus className="h-3 w-3" />
      添加条件组
    </Button>
  );
}

function ShadcnRemoveAction({ handleOnClick, disabled, title }: ActionProps) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      disabled={disabled}
      aria-label={title || '移除'}
      className="h-8 w-8 shrink-0 p-0 text-muted-foreground hover:text-destructive"
      onClick={(e) => handleOnClick(e)}
    >
      <Trash2 className="h-3.5 w-3.5" />
    </Button>
  );
}

function ShadcnValueEditor({
  operator,
  value,
  handleOnChange,
  fieldData,
  context,
}: ValueEditorProps) {
  if (operator === 'isEmpty' || operator === 'isNotEmpty') {
    return null;
  }

  const fieldMap = (
    context as { fieldMetaMap?: Map<string, ConditionFieldMeta> } | undefined
  )?.fieldMetaMap;
  const meta = fieldMap?.get(fieldData.name);
  const valueType = meta?.valueType ?? 'text';

  if (valueType === 'boolean') {
    const strVal =
      value === true || value === 'true'
        ? 'true'
        : value === false || value === 'false'
          ? 'false'
          : '';
    return (
      <Select value={strVal || undefined} onValueChange={handleOnChange}>
        <SelectTrigger className="h-8 min-w-28 flex-1 text-xs">
          <SelectValue placeholder="请选择状态..." />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="true">开启（是）</SelectItem>
          <SelectItem value="false">关闭（否）</SelectItem>
        </SelectContent>
      </Select>
    );
  }

  if (valueType === 'date') {
    return (
      <div className="min-w-36 flex-1">
        <DatePicker
          value={typeof value === 'string' ? value : undefined}
          onChange={(next) => handleOnChange(next ?? '')}
          className="h-8 w-full text-xs"
        />
      </div>
    );
  }

  if (valueType === 'select' && (operator === 'in' || operator === 'notIn')) {
    const selected = Array.isArray(value)
      ? value.map(String)
      : typeof value === 'string' && value
        ? value.split(',').map((s) => s.trim())
        : [];
    const options = meta?.options ?? [];
    return (
      <div className="flex min-w-40 flex-1 flex-wrap gap-1 rounded-md border bg-background p-1.5">
        {options.map((opt) => {
          const active = selected.includes(opt.value);
          return (
            <Button
              key={opt.value}
              type="button"
              size="sm"
              variant={active ? 'default' : 'outline'}
              className="h-6 px-2 text-[11px]"
              onClick={() => {
                const next = active
                  ? selected.filter((v) => v !== opt.value)
                  : [...selected, opt.value];
                handleOnChange(next);
              }}
            >
              {opt.label}
            </Button>
          );
        })}
      </div>
    );
  }

  if (
    (valueType === 'select' || valueType === 'multiselect') &&
    (meta?.options?.length ?? 0) > 0
  ) {
    return (
      <Select
        value={value !== undefined && value !== '' ? String(value) : undefined}
        onValueChange={handleOnChange}
      >
        <SelectTrigger className="h-8 min-w-32 flex-1 text-xs">
          <SelectValue placeholder="请选择选项..." />
        </SelectTrigger>
        <SelectContent>
          {(meta?.options ?? []).map((opt) => (
            <SelectItem key={opt.value} value={opt.value}>
              {opt.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }

  if (valueType === 'user' && (meta?.users?.length ?? 0) > 0) {
    return (
      <Select
        value={value !== undefined && value !== '' ? String(value) : undefined}
        onValueChange={handleOnChange}
      >
        <SelectTrigger className="h-8 min-w-32 flex-1 text-xs">
          <SelectValue placeholder="请选择成员..." />
        </SelectTrigger>
        <SelectContent>
          {(meta?.users ?? []).map((u) => (
            <SelectItem key={u.id} value={u.id}>
              {u.displayName}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }

  if (valueType === 'number' && operator === 'between') {
    const pair = Array.isArray(value) ? value : ['', ''];
    return (
      <div className="flex min-w-40 flex-1 items-center gap-1.5">
        <Input
          type="number"
          className="h-8 text-xs"
          placeholder="最小值"
          value={pair[0] ?? ''}
          onChange={(e) => handleOnChange([e.target.value, pair[1] ?? ''])}
        />
        <span className="text-xs text-muted-foreground">~</span>
        <Input
          type="number"
          className="h-8 text-xs"
          placeholder="最大值"
          value={pair[1] ?? ''}
          onChange={(e) => handleOnChange([pair[0] ?? '', e.target.value])}
        />
      </div>
    );
  }

  return (
    <Input
      type={valueType === 'number' ? 'number' : 'text'}
      className="h-8 min-w-32 flex-1 text-xs"
      value={value === undefined || value === null ? '' : String(value)}
      onChange={(e) =>
        handleOnChange(
          valueType === 'number' && e.target.value !== ''
            ? Number(e.target.value)
            : e.target.value,
        )
      }
      placeholder={valueType === 'number' ? '输入数值' : '输入对比值'}
    />
  );
}

const CONTROL_ELEMENTS: ControlElementsProp<FullField, string> = {
  combinatorSelector: (props) => (
    <ShadcnValueSelector {...props} className="w-44" />
  ),
  fieldSelector: (props) => (
    <ShadcnValueSelector {...props} className="min-w-32 flex-1" />
  ),
  operatorSelector: (props) => (
    <ShadcnValueSelector {...props} className="w-28 shrink-0" />
  ),
  valueEditor: ShadcnValueEditor,
  addRuleAction: ShadcnAddRuleAction,
  addGroupAction: ShadcnAddGroupAction,
  removeRuleAction: ShadcnRemoveAction,
  removeGroupAction: ShadcnRemoveAction,
};

export function ConditionRuleBuilder({
  value,
  fields,
  onChange,
  maxDepth = 3,
  className,
}: ConditionRuleBuilderProps) {
  const fieldMetaMap = useMemo(
    () => new Map(fields.map((f) => [f.key, f])),
    [fields],
  );

  const rqbFields = useMemo<Field[]>(
    () =>
      fields.map((f) => ({
        name: f.key,
        label: f.label,
        operators: OPERATORS_BY_TYPE[f.valueType] ?? OPERATORS_BY_TYPE.text,
      })),
    [fields],
  );

  const query = useMemo(() => oaGroupToRqb(value), [value]);

  const context = useMemo(
    () => ({ fieldMetaMap, maxDepth }),
    [fieldMetaMap, maxDepth],
  );

  if (fields.length === 0) {
    return (
      <div
        className={cn(
          'rounded-md border border-dashed p-4 text-center text-xs text-muted-foreground',
          className,
        )}
      >
        暂无可用于配置条件的字段
      </div>
    );
  }

  return (
    <div className={cn('space-y-2', className)} data-testid="condition-rule-builder">
      <QueryBuilder
        fields={rqbFields}
        query={query}
        combinators={COMBINATORS}
        onQueryChange={(next) => onChange(rqbToOaGroup(next))}
        controlElements={CONTROL_ELEMENTS}
        context={context}
        controlClassnames={{
          queryBuilder: 'space-y-2',
          ruleGroup:
            'space-y-2 rounded-lg border bg-muted/20 p-3',
          header: 'flex flex-wrap items-center gap-2',
          body: 'space-y-2 pl-2 border-l-2 border-border',
          rule: 'flex flex-wrap items-center gap-1.5 rounded-md border bg-background p-2',
        }}
      />
    </div>
  );
}
