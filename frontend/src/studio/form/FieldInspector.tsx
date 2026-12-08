import { useState } from 'react';
import { Code2, Plus, Trash2 } from 'lucide-react';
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
  type OaLinkageRule,
} from './control-catalog';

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
      <aside className="flex min-h-0 w-80 shrink-0 flex-col border-l bg-background">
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
    <aside className="flex min-h-0 w-80 shrink-0 flex-col border-l bg-background">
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
        )}

        {hasOptions && (
          <div className="space-y-2">
            <Separator />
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

            <div className="space-y-1.5 pt-1">
              <label className="font-medium text-foreground">
                自动计算公式（FEEL）
              </label>
              <Input
                value={selected.formula ?? ''}
                onChange={(e) =>
                  onUpdate({ formula: e.target.value || undefined })
                }
                placeholder="例如：unitPrice * quantity"
              />
              <p className="text-[11px] text-muted-foreground">
                填写公式后该字段将自动计算并设为只读
              </p>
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
          </div>
        )}

        {!isLayout && otherFields.length > 0 && (
          <div className="space-y-2">
            <Separator />
            <div className="flex items-center justify-between">
              <span className="font-medium text-foreground">显隐联动规则</span>
              {selected.linkage?.whenField && (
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
            </div>
            <div className="space-y-2 rounded-md border bg-muted/20 p-2.5">
              <Select
                value={linkage.whenField || '__none__'}
                onValueChange={(val) => {
                  if (val === '__none__') {
                    onUpdate({ linkage: undefined });
                    return;
                  }
                  onUpdate({ linkage: { ...linkage, whenField: val } });
                }}
              >
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue placeholder="当某个字段..." />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">不设置联动</SelectItem>
                  {otherFields.map((f) => (
                    <SelectItem key={f.key} value={f.key}>
                      {f.title} ({f.key})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {linkage.whenField && (
                <>
                  <div className="grid grid-cols-2 gap-1.5">
                    <Select
                      value={linkage.op}
                      onValueChange={(val) =>
                        onUpdate({
                          linkage: {
                            ...linkage,
                            op: val as OaLinkageRule['op'],
                          },
                        })
                      }
                    >
                      <SelectTrigger className="h-8 text-xs">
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
                      className="h-8 text-xs"
                      value={linkage.value}
                      onChange={(e) =>
                        onUpdate({
                          linkage: { ...linkage, value: e.target.value },
                        })
                      }
                      placeholder="对比值"
                    />
                  </div>
                  <Select
                    value={linkage.action}
                    onValueChange={(val) =>
                      onUpdate({
                        linkage: {
                          ...linkage,
                          action: val as OaLinkageRule['action'],
                        },
                      })
                    }
                  >
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="show">满足时显示此字段</SelectItem>
                      <SelectItem value="hide">满足时隐藏此字段</SelectItem>
                    </SelectContent>
                  </Select>
                </>
              )}
            </div>
          </div>
        )}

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
