import { useState } from 'react';
import { ArrowDown, ArrowUp, Code2, Plus, Trash2 } from 'lucide-react';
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
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import {
  CONTROL_CATALOG,
  type FormControlItem,
  type OaLinkageCondition,
  type OaLinkageOp,
  type OaLinkageRule,
  type SubTableColumn,
  type SubTableColumnType,
} from './control-catalog';
import { validateFeelSyntax } from './form-validator';

interface FieldInspectorProps {
  selected: FormControlItem | null;
  allControls: FormControlItem[];
  formSchema: Record<string, unknown>;
  uiSchema: Record<string, unknown>;
  onUpdate: (patch: Partial<FormControlItem>) => void;
}

export function FieldInspector({
  selected,
  allControls,
  formSchema,
  uiSchema,
  onUpdate,
}: FieldInspectorProps) {
  const [newOption, setNewOption] = useState('');

  if (!selected) {
    return (
      <aside className="flex min-h-0 w-68 shrink-0 flex-col border-l bg-background xl:w-80">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <span className="text-xs font-semibold tracking-wide">属性配置</span>
          <SchemaJsonDrawer formSchema={formSchema} uiSchema={uiSchema} />
        </div>
        <div className="flex flex-1 items-center justify-center p-6 text-center text-xs text-muted-foreground">
          在中间画布点击任意控件，即可在此编辑字段属性、校验、公式与显隐联动。
        </div>
      </aside>
    );
  }

  const metaLabel =
    CONTROL_CATALOG.find((c) => c.type === selected.controlType)?.label ??
    selected.controlType;
  const isLayout =
    selected.controlType === 'divider' || selected.controlType === 'note';
  const hasOptions =
    selected.controlType === 'select' || selected.controlType === 'multiselect';
  const isNumeric =
    selected.controlType === 'number' || selected.controlType === 'currency';
  const isText =
    selected.controlType === 'text' || selected.controlType === 'textarea';
  const isSingleLineText = selected.controlType === 'text';

  const currentTextFormat =
    selected.format === 'email'
      ? 'email'
      : selected.format === 'uri'
        ? 'uri'
        : selected.pattern === '^1[3-9]\\d{9}$'
          ? 'phone'
          : selected.pattern === '(^\\d{15}$)|(^\\d{17}([0-9]|X)$)'
            ? 'idcard'
            : selected.pattern
              ? 'custom'
              : 'none';
  const numericFields = allControls.filter(
    (c) =>
      c.key !== selected.key &&
      (c.controlType === 'number' || c.controlType === 'currency'),
  );
  const subtableSumOptions = allControls.flatMap((c) => {
    if (c.controlType !== 'subtable') return [];
    const cols = (c.subtableColumns ?? []).filter(
      (col) => col.type === 'number' || col.type === 'currency',
    );
    return cols.map((col) => ({
      label: `求和：${c.title}.${col.title}`,
      expr: `sum(${c.key}.${col.key})`,
    }));
  });
  const subtableCountOptions = allControls
    .filter((c) => c.controlType === 'subtable')
    .map((c) => ({
      label: `行数：${c.title}`,
      expr: `count(${c.key})`,
    }));
  const formulaValid = validateFeelSyntax(selected.formula ?? '');
  const otherFields = allControls.filter(
    (c) =>
      c.key !== selected.key &&
      c.controlType !== 'divider' &&
      c.controlType !== 'note',
  );

  const linkage: OaLinkageRule = selected.linkage ?? {
    whenField: '',
    op: 'eq',
    value: '',
    action: 'show',
  };

  return (
    <aside className="flex min-h-0 w-68 shrink-0 flex-col border-l bg-background xl:w-80">
      <div className="flex items-center justify-between border-b px-4 py-3">
        <div>
          <div className="text-xs font-semibold tracking-wide">属性配置</div>
          <div className="text-[11px] text-muted-foreground">{metaLabel}</div>
        </div>
        <SchemaJsonDrawer formSchema={formSchema} uiSchema={uiSchema} />
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
        <div className="space-y-1.5">
          <label className="font-medium text-foreground">字段标题</label>
          <Input
            value={selected.title}
            onChange={(e) => onUpdate({ title: e.target.value })}
            placeholder="请输入标题"
          />
        </div>

        <div className="space-y-1.5">
          <label className="font-medium text-foreground">字段宽度</label>
          <div className="grid grid-cols-2 gap-1.5">
            <Button
              type="button"
              size="sm"
              variant={(selected.colSpan ?? 12) === 12 ? 'secondary' : 'outline'}
              className="h-7 text-xs"
              onClick={() => onUpdate({ colSpan: 12 })}
            >
              整行（100%）
            </Button>
            <Button
              type="button"
              size="sm"
              variant={selected.colSpan === 6 ? 'secondary' : 'outline'}
              className="h-7 text-xs"
              onClick={() => onUpdate({ colSpan: 6 })}
            >
              半行（50%）
            </Button>
          </div>
        </div>

        {!isLayout && (
          <div className="space-y-1.5">
            <label className="font-medium text-foreground">占位提示</label>
            <Input
              value={selected.placeholder}
              onChange={(e) => onUpdate({ placeholder: e.target.value })}
              placeholder="请输入提示文字"
            />
          </div>
        )}

        <div className="space-y-1.5">
          <label className="font-medium text-foreground">
            {selected.controlType === 'note' ? '说明正文' : '字段描述'}
          </label>
          <Textarea
            rows={2}
            value={selected.description}
            onChange={(e) => onUpdate({ description: e.target.value })}
            placeholder="可选说明信息"
          />
        </div>

        {!isLayout && (
          <div className="space-y-2">
            <div className="flex items-center gap-2 rounded-md border bg-muted/20 px-3 py-2">
              <Checkbox
                id="field-required"
                checked={selected.required}
                onCheckedChange={(checked) =>
                  onUpdate({ required: Boolean(checked) })
                }
              />
              <label
                htmlFor="field-required"
                className="cursor-pointer font-medium"
              >
                设为必填项
              </label>
            </div>
            <div className="flex items-center gap-2 rounded-md border bg-muted/20 px-3 py-2">
              <Checkbox
                id="field-readonly"
                checked={Boolean(selected.readonly)}
                onCheckedChange={(checked) =>
                  onUpdate({ readonly: Boolean(checked) || undefined })
                }
              />
              <label
                htmlFor="field-readonly"
                className="cursor-pointer font-medium"
              >
                设为只读（仅展示，不可修改）
              </label>
            </div>
          </div>
        )}

        {!isLayout &&
          selected.controlType !== 'attachment' &&
          selected.controlType !== 'subtable' &&
          selected.controlType !== 'user' &&
          selected.controlType !== 'dept' && (
            <div className="space-y-1.5">
              <label className="font-medium text-foreground">默认值</label>
              {selected.controlType === 'switch' ? (
                <Select
                  value={
                    selected.defaultValue === true
                      ? 'true'
                      : selected.defaultValue === false
                        ? 'false'
                        : '__none__'
                  }
                  onValueChange={(v) =>
                    onUpdate({
                      defaultValue:
                        v === '__none__' ? undefined : v === 'true',
                    })
                  }
                >
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">无默认值</SelectItem>
                    <SelectItem value="true">默认开启（是）</SelectItem>
                    <SelectItem value="false">默认关闭（否）</SelectItem>
                  </SelectContent>
                </Select>
              ) : selected.controlType === 'select' ? (
                <Select
                  value={
                    typeof selected.defaultValue === 'string' &&
                    selected.defaultValue
                      ? selected.defaultValue
                      : '__none__'
                  }
                  onValueChange={(v) =>
                    onUpdate({
                      defaultValue: v === '__none__' ? undefined : v,
                    })
                  }
                >
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">无默认值</SelectItem>
                    {selected.enumValues
                      .filter((opt) => opt.trim())
                      .map((opt) => (
                        <SelectItem key={opt} value={opt}>
                          {opt}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
              ) : isNumeric ? (
                <Input
                  type="number"
                  value={
                    typeof selected.defaultValue === 'number'
                      ? String(selected.defaultValue)
                      : ''
                  }
                  onChange={(e) =>
                    onUpdate({
                      defaultValue:
                        e.target.value === ''
                          ? undefined
                          : Number(e.target.value),
                    })
                  }
                  placeholder="可选默认数值"
                />
              ) : (
                <Input
                  value={
                    typeof selected.defaultValue === 'string'
                      ? selected.defaultValue
                      : ''
                  }
                  onChange={(e) =>
                    onUpdate({
                      defaultValue: e.target.value || undefined,
                    })
                  }
                  placeholder="可选默认内容"
                />
              )}
            </div>
          )}

        {selected.controlType === 'user' && (
          <div className="space-y-2">
            <Separator />
            <div className="font-medium text-foreground">选人配置</div>
            <div className="flex items-center gap-2 rounded-md border bg-muted/20 px-3 py-2">
              <Checkbox
                id="field-user-multi"
                checked={Boolean(selected.multiple)}
                onCheckedChange={(checked) =>
                  onUpdate({ multiple: Boolean(checked) || undefined })
                }
              />
              <label
                htmlFor="field-user-multi"
                className="cursor-pointer font-medium"
              >
                允许选择多人
              </label>
            </div>
            <div className="flex items-center gap-2 rounded-md border bg-muted/20 px-3 py-2">
              <Checkbox
                id="field-user-default-self"
                checked={Boolean(selected.defaultCurrentUser)}
                onCheckedChange={(checked) =>
                  onUpdate({ defaultCurrentUser: Boolean(checked) || undefined })
                }
              />
              <label
                htmlFor="field-user-default-self"
                className="cursor-pointer font-medium"
              >
                默认选中当前发起人
              </label>
            </div>
          </div>
        )}

        {selected.controlType === 'attachment' && (
          <div className="space-y-2">
            <Separator />
            <div className="font-medium text-foreground">附件限制</div>
            <div className="space-y-1.5">
              <label className="text-muted-foreground">最多上传文件数</label>
              <Input
                type="number"
                min={1}
                max={20}
                value={selected.maxItems ?? ''}
                onChange={(e) =>
                  onUpdate({
                    maxItems:
                      e.target.value === '' ? undefined : Number(e.target.value),
                  })
                }
                placeholder="不限制"
              />
            </div>
          </div>
        )}

        {hasOptions && (
          <div className="space-y-2">
            <Separator />
            <div className="space-y-1.5">
              <div className="font-medium text-foreground">展示方式</div>
              <Select
                value={selected.displayStyle ?? 'dropdown'}
                onValueChange={(v) =>
                  onUpdate({
                    displayStyle:
                      v === 'dropdown'
                        ? undefined
                        : (v as 'radio' | 'checkboxes'),
                  })
                }
              >
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="dropdown">下拉选择</SelectItem>
                  {selected.controlType === 'select' ? (
                    <SelectItem value="radio">平铺单选</SelectItem>
                  ) : (
                    <SelectItem value="checkboxes">平铺复选</SelectItem>
                  )}
                </SelectContent>
              </Select>
            </div>
            <div className="font-medium text-foreground">选项列表</div>
            <div className="space-y-1.5">
              {selected.enumValues.map((opt, idx) => (
                <div key={`${opt}-${idx}`} className="flex items-center gap-1.5">
                  <Input
                    value={opt}
                    onChange={(e) => {
                      const next = [...selected.enumValues];
                      next[idx] = e.target.value;
                      onUpdate({ enumValues: next });
                    }}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
                    disabled={selected.enumValues.length <= 1}
                    onClick={() =>
                      onUpdate({
                        enumValues: selected.enumValues.filter((_, i) => i !== idx),
                      })
                    }
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              ))}
              <div className="flex items-center gap-1.5">
                <Input
                  value={newOption}
                  onChange={(e) => setNewOption(e.target.value)}
                  placeholder="新增选项..."
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const trimmed = newOption.trim();
                    if (!trimmed) return;
                    onUpdate({
                      enumValues: [...selected.enumValues, trimmed],
                    });
                    setNewOption('');
                  }}
                >
                  <Plus className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          </div>
        )}

        {isNumeric && (
          <div className="space-y-2">
            <Separator />
            <div className="font-medium text-foreground">数值范围</div>
            <div className="grid grid-cols-2 gap-2">
              <Input
                type="number"
                placeholder="最小值"
                value={selected.minimum ?? ''}
                onChange={(e) =>
                  onUpdate({
                    minimum:
                      e.target.value === '' ? undefined : Number(e.target.value),
                  })
                }
              />
              <Input
                type="number"
                placeholder="最大值"
                value={selected.maximum ?? ''}
                onChange={(e) =>
                  onUpdate({
                    maximum:
                      e.target.value === '' ? undefined : Number(e.target.value),
                  })
                }
              />
            </div>

            {selected.controlType === 'currency' && (
              <div className="space-y-2 pt-1">
                <div className="flex items-center gap-2 rounded-md border bg-muted/20 px-3 py-2">
                  <Checkbox
                    id="field-currency-rmb"
                    checked={selected.showUppercaseRmb !== false}
                    onCheckedChange={(checked) =>
                      onUpdate({ showUppercaseRmb: Boolean(checked) })
                    }
                  />
                  <label
                    htmlFor="field-currency-rmb"
                    className="cursor-pointer font-medium"
                  >
                    显示人民币大写金额
                  </label>
                </div>
                <div className="space-y-1.5">
                  <label className="text-muted-foreground">小数精度</label>
                  <Select
                    value={String(selected.decimalPlaces ?? 2)}
                    onValueChange={(v) =>
                      onUpdate({ decimalPlaces: Number(v) })
                    }
                  >
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="2">保留 2 位小数</SelectItem>
                      <SelectItem value="0">整数金额</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            )}

            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between">
                <label className="font-medium text-foreground">
                  自动计算公式
                </label>
                {selected.formula?.trim() && (
                  <div className="flex items-center gap-1.5">
                    <Badge
                      variant={formulaValid ? 'secondary' : 'destructive'}
                      className="h-5 px-1.5 text-[10px] font-normal"
                    >
                      {formulaValid ? '语法正确' : '语法有误'}
                    </Badge>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-5 px-1.5 text-[10px] text-muted-foreground"
                      onClick={() => onUpdate({ formula: undefined })}
                    >
                      清空
                    </Button>
                  </div>
                )}
              </div>

              <Input
                value={selected.formula ?? ''}
                onChange={(e) =>
                  onUpdate({ formula: e.target.value || undefined })
                }
                placeholder="点击下方字段或运算符拼接公式"
              />

              {(numericFields.length > 0 ||
                subtableSumOptions.length > 0 ||
                subtableCountOptions.length > 0) && (
                <div className="space-y-1.5 rounded-md border bg-muted/20 p-2">
                  <div className="text-[11px] text-muted-foreground">
                    点击插入字段或子表汇总：
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {numericFields.map((nf) => (
                      <Button
                        key={nf.key}
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-6 px-2 text-[11px]"
                        onClick={() =>
                          onUpdate({
                            formula: `${selected.formula ? `${selected.formula} ` : ''}${nf.key}`,
                          })
                        }
                      >
                        {nf.title}
                      </Button>
                    ))}
                    {subtableSumOptions.map((opt) => (
                      <Button
                        key={opt.expr}
                        type="button"
                        variant="secondary"
                        size="sm"
                        className="h-6 px-2 text-[11px]"
                        onClick={() =>
                          onUpdate({
                            formula: `${selected.formula ? `${selected.formula} ` : ''}${opt.expr}`,
                          })
                        }
                      >
                        {opt.label}
                      </Button>
                    ))}
                    {subtableCountOptions.map((opt) => (
                      <Button
                        key={opt.expr}
                        type="button"
                        variant="secondary"
                        size="sm"
                        className="h-6 px-2 text-[11px]"
                        onClick={() =>
                          onUpdate({
                            formula: `${selected.formula ? `${selected.formula} ` : ''}${opt.expr}`,
                          })
                        }
                      >
                        {opt.label}
                      </Button>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-1 pt-1">
                    {['+', '-', '*', '/', '(', ')'].map((op) => (
                      <Button
                        key={op}
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-6 w-7 p-0 font-mono text-xs"
                        onClick={() =>
                          onUpdate({
                            formula: `${selected.formula ? `${selected.formula} ` : ''}${op}`,
                          })
                        }
                      >
                        {op}
                      </Button>
                    ))}
                  </div>
                </div>
              )}
              <p className="text-[11px] text-muted-foreground">
                配置公式后，表单填写时将自动计算结果并设为只读
              </p>
            </div>
          </div>
        )}

        {selected.controlType === 'subtable' && (
          <div className="space-y-2">
            <Separator />
            <div className="flex items-center justify-between">
              <span className="font-medium text-foreground">子表列配置</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 gap-1 px-2 text-[11px]"
                onClick={() => {
                  const cols = selected.subtableColumns ?? [];
                  const nextIdx = cols.length + 1;
                  const newCol: SubTableColumn = {
                    key: `col_${nextIdx}`,
                    title: `列 ${nextIdx}`,
                    type: 'text',
                  };
                  onUpdate({ subtableColumns: [...cols, newCol] });
                }}
              >
                <Plus className="h-3 w-3" />
                添加列
              </Button>
            </div>
            <div className="space-y-2">
              {(selected.subtableColumns ?? []).map((col, idx) => {
                const cols = selected.subtableColumns ?? [];
                const updateCol = (patch: Partial<SubTableColumn>) => {
                  onUpdate({
                    subtableColumns: cols.map((c, i) =>
                      i === idx ? { ...c, ...patch } : c,
                    ),
                  });
                };
                return (
                  <div
                    key={`${col.key}-${idx}`}
                    className="space-y-2 rounded-md border bg-muted/20 p-2.5"
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <Input
                        className="h-7 text-xs"
                        value={col.title}
                        onChange={(e) => updateCol({ title: e.target.value })}
                        placeholder="列标题"
                      />
                      <div className="flex items-center gap-0.5">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 w-6 p-0"
                          disabled={idx === 0}
                          onClick={() => {
                            const next = [...cols];
                            const [moved] = next.splice(idx, 1);
                            next.splice(idx - 1, 0, moved);
                            onUpdate({ subtableColumns: next });
                          }}
                        >
                          <ArrowUp className="h-3 w-3" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 w-6 p-0"
                          disabled={idx === cols.length - 1}
                          onClick={() => {
                            const next = [...cols];
                            const [moved] = next.splice(idx, 1);
                            next.splice(idx + 1, 0, moved);
                            onUpdate({ subtableColumns: next });
                          }}
                        >
                          <ArrowDown className="h-3 w-3" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 w-6 p-0 text-muted-foreground hover:text-destructive"
                          disabled={cols.length <= 1}
                          onClick={() =>
                            onUpdate({
                              subtableColumns: cols.filter((_, i) => i !== idx),
                            })
                          }
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <Select
                        value={col.type}
                        onValueChange={(v) =>
                          updateCol({ type: v as SubTableColumnType })
                        }
                      >
                        <SelectTrigger className="h-7 text-[11px]">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="text">单行文本</SelectItem>
                          <SelectItem value="number">数字</SelectItem>
                          <SelectItem value="currency">金额</SelectItem>
                          <SelectItem value="date">日期</SelectItem>
                          <SelectItem value="select">单选</SelectItem>
                        </SelectContent>
                      </Select>
                      <div className="flex items-center gap-2 px-1">
                        <Checkbox
                          id={`col-req-${idx}`}
                          checked={Boolean(col.required)}
                          onCheckedChange={(checked) =>
                            updateCol({ required: Boolean(checked) || undefined })
                          }
                        />
                        <label
                          htmlFor={`col-req-${idx}`}
                          className="cursor-pointer text-[11px]"
                        >
                          必填
                        </label>
                        {(col.type === 'number' || col.type === 'currency') && (
                          <>
                            <Checkbox
                              id={`col-sum-${idx}`}
                              checked={Boolean(col.sum)}
                              onCheckedChange={(checked) =>
                                updateCol({ sum: Boolean(checked) || undefined })
                              }
                            />
                            <label
                              htmlFor={`col-sum-${idx}`}
                              className="cursor-pointer text-[11px]"
                            >
                              合计
                            </label>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {isText && (
          <div className="space-y-2">
            <Separator />
            <div className="font-medium text-foreground">长度限制</div>
            <div className="grid grid-cols-2 gap-2">
              <Input
                type="number"
                min={0}
                placeholder="最小长度"
                value={selected.minLength ?? ''}
                onChange={(e) =>
                  onUpdate({
                    minLength:
                      e.target.value === '' ? undefined : Number(e.target.value),
                  })
                }
              />
              <Input
                type="number"
                min={0}
                placeholder="最大长度"
                value={selected.maxLength ?? ''}
                onChange={(e) =>
                  onUpdate({
                    maxLength:
                      e.target.value === '' ? undefined : Number(e.target.value),
                  })
                }
              />
            </div>

            {isSingleLineText && (
              <div className="space-y-1.5 pt-1">
                <label className="text-muted-foreground">格式校验</label>
                <Select
                  value={currentTextFormat}
                  onValueChange={(v) => {
                    if (v === 'none') {
                      onUpdate({ format: undefined, pattern: undefined });
                    } else if (v === 'email') {
                      onUpdate({ format: 'email', pattern: undefined });
                    } else if (v === 'uri') {
                      onUpdate({ format: 'uri', pattern: undefined });
                    } else if (v === 'phone') {
                      onUpdate({
                        format: undefined,
                        pattern: '^1[3-9]\\d{9}$',
                      });
                    } else if (v === 'idcard') {
                      onUpdate({
                        format: undefined,
                        pattern: '(^\\d{15}$)|(^\\d{17}([0-9]|X)$)',
                      });
                    } else {
                      onUpdate({
                        format: undefined,
                        pattern: selected.pattern || '^.*$',
                      });
                    }
                  }}
                >
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">不限制格式</SelectItem>
                    <SelectItem value="phone">中国大陆手机号</SelectItem>
                    <SelectItem value="email">电子邮箱</SelectItem>
                    <SelectItem value="uri">网址链接</SelectItem>
                    <SelectItem value="idcard">身份证号</SelectItem>
                    <SelectItem value="custom">自定义正则表达式</SelectItem>
                  </SelectContent>
                </Select>
                {currentTextFormat === 'custom' && (
                  <Input
                    value={selected.pattern ?? ''}
                    onChange={(e) =>
                      onUpdate({ pattern: e.target.value || undefined })
                    }
                    placeholder="输入正则表达式，如 ^[A-Z0-9]+$"
                  />
                )}
              </div>
            )}
          </div>
        )}

        {!isLayout && otherFields.length > 0 && (() => {
          const conditions: OaLinkageCondition[] =
            linkage.conditions && linkage.conditions.length > 0
              ? linkage.conditions
              : linkage.whenField
                ? [{ whenField: linkage.whenField, op: linkage.op, value: linkage.value }]
                : [];
          const emitConditions = (
            nextConds: OaLinkageCondition[],
            match: 'all' | 'any' = linkage.match ?? 'all',
            action: OaLinkageRule['action'] = linkage.action ?? 'show',
          ) => {
            if (nextConds.length === 0) {
              onUpdate({ linkage: undefined });
              return;
            }
            const first = nextConds[0];
            onUpdate({
              linkage: {
                whenField: first.whenField,
                op: first.op,
                value: first.value,
                action,
                match,
                conditions: nextConds,
              },
            });
          };

          return (
            <div className="space-y-2">
              <Separator />
              <div className="flex items-center justify-between">
                <span className="font-medium text-foreground">动态联动规则</span>
                <div className="flex items-center gap-1">
                  {conditions.length > 0 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-6 px-1.5 text-[11px] text-muted-foreground"
                      onClick={() => onUpdate({ linkage: undefined })}
                    >
                      清除
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-6 gap-1 px-1.5 text-[11px]"
                    onClick={() =>
                      emitConditions([
                        ...conditions,
                        {
                          whenField: otherFields[0]?.key ?? '',
                          op: 'eq',
                          value: '',
                        },
                      ])
                    }
                  >
                    <Plus className="h-3 w-3" />
                    添加条件
                  </Button>
                </div>
              </div>

              {conditions.length > 0 && (
                <div className="space-y-2 rounded-md border bg-muted/20 p-2.5">
                  {conditions.length > 1 && (
                    <Select
                      value={linkage.match ?? 'all'}
                      onValueChange={(val) =>
                        emitConditions(
                          conditions,
                          val as 'all' | 'any',
                          linkage.action,
                        )
                      }
                    >
                      <SelectTrigger className="h-7 text-[11px]">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">满足全部条件（且）</SelectItem>
                        <SelectItem value="any">满足任一条件（或）</SelectItem>
                      </SelectContent>
                    </Select>
                  )}

                  {conditions.map((cond, cIdx) => (
                    <div
                      key={cIdx}
                      className="space-y-1.5 rounded border bg-background p-2"
                    >
                      <div className="flex items-center gap-1">
                        <Select
                          value={cond.whenField || '__none__'}
                          onValueChange={(val) => {
                            if (val === '__none__') return;
                            const next = conditions.map((c, i) =>
                              i === cIdx ? { ...c, whenField: val } : c,
                            );
                            emitConditions(next);
                          }}
                        >
                          <SelectTrigger className="h-7 flex-1 text-[11px]">
                            <SelectValue placeholder="选择字段..." />
                          </SelectTrigger>
                          <SelectContent>
                            {otherFields.map((f) => (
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
                          className="h-7 w-6 p-0 text-muted-foreground hover:text-destructive"
                          onClick={() =>
                            emitConditions(
                              conditions.filter((_, i) => i !== cIdx),
                            )
                          }
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <Select
                          value={cond.op}
                          onValueChange={(val) => {
                            const next = conditions.map((c, i) =>
                              i === cIdx
                                ? { ...c, op: val as OaLinkageOp }
                                : c,
                            );
                            emitConditions(next);
                          }}
                        >
                          <SelectTrigger className="h-7 text-[11px]">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="eq">等于</SelectItem>
                            <SelectItem value="neq">不等于</SelectItem>
                            <SelectItem value="gt">大于</SelectItem>
                            <SelectItem value="lt">小于</SelectItem>
                            <SelectItem value="contains">包含</SelectItem>
                          </SelectContent>
                        </Select>
                        <Input
                          className="h-7 text-[11px]"
                          value={cond.value}
                          onChange={(e) => {
                            const next = conditions.map((c, i) =>
                              i === cIdx ? { ...c, value: e.target.value } : c,
                            );
                            emitConditions(next);
                          }}
                          placeholder="对比值"
                        />
                      </div>
                    </div>
                  ))}

                  <Select
                    value={linkage.action}
                    onValueChange={(val) =>
                      emitConditions(
                        conditions,
                        linkage.match ?? 'all',
                        val as OaLinkageRule['action'],
                      )
                    }
                  >
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="show">满足时显示此字段</SelectItem>
                      <SelectItem value="hide">满足时隐藏此字段</SelectItem>
                      <SelectItem value="require">满足时设为必填</SelectItem>
                      <SelectItem value="readonly">满足时设为只读</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
          );
        })()}

        <details className="rounded-md border bg-muted/20 px-3 py-2 text-xs">
          <summary className="cursor-pointer font-medium text-muted-foreground">
            高级 / 开发者属性
          </summary>
          <div className="mt-2 space-y-1.5">
            <label className="font-medium text-foreground">字段标识（Key）</label>
            <Input
              value={selected.key}
              onChange={(e) =>
                onUpdate({ key: e.target.value.replace(/\s+/g, '_') })
              }
              placeholder="例如：amount"
            />
          </div>
        </details>
      </div>
    </aside>
  );
}

function SchemaJsonDrawer({
  formSchema,
  uiSchema,
}: {
  formSchema: Record<string, unknown>;
  uiSchema: Record<string, unknown>;
}) {
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button type="button" variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs">
          <Code2 className="h-3.5 w-3.5" />
          Schema
        </Button>
      </SheetTrigger>
      <SheetContent className="w-[480px] overflow-y-auto sm:max-w-[480px]">
        <SheetHeader>
          <SheetTitle>JSON Schema & UI Schema（只读检查）</SheetTitle>
        </SheetHeader>
        <div className="mt-4 space-y-4">
          <div>
            <div className="mb-1 text-xs font-medium text-muted-foreground">
              formSchema
            </div>
            <pre className="max-h-72 overflow-auto rounded-md border bg-muted/30 p-3 text-[11px]">
              {JSON.stringify(formSchema, null, 2)}
            </pre>
          </div>
          <div>
            <div className="mb-1 text-xs font-medium text-muted-foreground">
              uiSchema
            </div>
            <pre className="max-h-72 overflow-auto rounded-md border bg-muted/30 p-3 text-[11px]">
              {JSON.stringify(uiSchema, null, 2)}
            </pre>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
