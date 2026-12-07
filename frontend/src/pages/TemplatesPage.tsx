import { useState } from 'react';
import Form from '@rjsf/shadcn';
import type { RJSFSchema } from '@rjsf/utils';
import validator from '@rjsf/validator-ajv8';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Rocket, Save, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { api, type AdminTemplate } from '@/lib/api';

interface FieldDraft {
  key: string;
  title: string;
  type: 'string' | 'number' | 'boolean';
  required: boolean;
  enumCsv: string;
  format: '' | 'date';
  rawExtra: Record<string, unknown>;
}

function schemaToFields(schema: Record<string, unknown>): FieldDraft[] {
  const props = (schema.properties ?? {}) as Record<
    string,
    Record<string, unknown>
  >;
  const reqSet = new Set((schema.required as string[] | undefined) ?? []);
  return Object.entries(props).map(([key, def]) => {
    const { title, type, enum: enumList, format, ...rest } = def;
    return {
      key,
      title: typeof title === 'string' ? title : key,
      type:
        type === 'number' || type === 'integer'
          ? 'number'
          : type === 'boolean'
            ? 'boolean'
            : 'string',
      required: reqSet.has(key),
      enumCsv: Array.isArray(enumList) ? enumList.join(', ') : '',
      format: format === 'date' ? 'date' : '',
      rawExtra: rest,
    };
  });
}

function fieldsToSchema(
  fields: FieldDraft[],
  baseSchema: Record<string, unknown>,
): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const f of fields) {
    if (!f.key.trim()) continue;
    const enumValues = f.enumCsv
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const fieldDef: Record<string, unknown> = {
      ...f.rawExtra,
      type: f.type,
      title: f.title || f.key,
    };
    if (enumValues.length > 0) {
      fieldDef.enum = enumValues;
    } else {
      delete fieldDef.enum;
    }
    if (f.format) {
      fieldDef.format = f.format;
    } else {
      delete fieldDef.format;
    }
    properties[f.key] = fieldDef;
    if (f.required) required.push(f.key);
  }
  return {
    ...baseSchema,
    type: 'object',
    required,
    properties,
  };
}

export function TemplatesPage() {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<AdminTemplate | null>(null);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [description, setDescription] = useState('');
  const [baseSchema, setBaseSchema] = useState<Record<string, unknown>>({
    type: 'object',
  });
  const [fields, setFields] = useState<FieldDraft[]>([]);
  const [rawSchemaText, setRawSchemaText] = useState('');
  const [schemaTab, setSchemaTab] = useState<'visual' | 'json'>('visual');
  const [stages, setStages] = useState<AdminTemplate['flowConfig']['stages']>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const meQuery = useQuery({ queryKey: ['me'], queryFn: api.me });
  const templatesQuery = useQuery({
    queryKey: ['admin-templates', meQuery.data?.user.localUserId],
    queryFn: api.listAdminTemplates,
    enabled:
      meQuery.status === 'success' && meQuery.data?.user.role === 'admin',
  });
  const usersQuery = useQuery({ queryKey: ['users'], queryFn: api.listUsers });

  const loadTemplate = (tpl: AdminTemplate) => {
    setEditing(tpl);
    setCode(tpl.code);
    setName(tpl.name);
    setDescription(tpl.description);
    setBaseSchema(tpl.formSchema);
    setFields(schemaToFields(tpl.formSchema));
    setRawSchemaText(JSON.stringify(tpl.formSchema, null, 2));
    setStages(
      tpl.flowConfig.stages.map((s) => ({
        ...s,
        assigneeType: s.assigneeType ?? 'users',
      })),
    );
    setStatusMsg(null);
  };

  const startNewTemplate = () => {
    const firstUser = usersQuery.data?.users[0]?.id ?? 'u_mgr';
    const initialSchema = {
      type: 'object',
      required: ['title'],
      properties: {
        title: { type: 'string', title: '申请标题', minLength: 1 },
        amount: { type: 'number', title: '金额', minimum: 0 },
      },
    };
    setEditing(null);
    setCode(`custom_${Date.now().toString().slice(-4)}`);
    setName('自定义审批模板');
    setDescription('');
    setBaseSchema(initialSchema);
    setFields(schemaToFields(initialSchema));
    setRawSchemaText(JSON.stringify(initialSchema, null, 2));
    setStages([
      {
        id: 'stage_1',
        name: '主管审批',
        mode: 'any',
        assigneeType: 'users',
        assigneeIds: [firstUser],
      },
    ]);
    setStatusMsg(null);
  };

  const currentSchema = (): Record<string, unknown> => {
    if (schemaTab === 'json') {
      return JSON.parse(rawSchemaText) as Record<string, unknown>;
    }
    return fieldsToSchema(fields, baseSchema);
  };

  const saveMutation = useMutation({
    mutationFn: () =>
      api.saveTemplate({
        code,
        name,
        description,
        formSchema: currentSchema(),
        flowDefinition: { stages },
      }),
    onSuccess: async (saved) => {
      setEditing(saved);
      setBaseSchema(saved.formSchema);
      setRawSchemaText(JSON.stringify(saved.formSchema, null, 2));
      setStatusMsg('草稿已保存（未发布前不影响发起人端）');
      await queryClient.invalidateQueries({ queryKey: ['admin-templates'] });
    },
    onError: (err) => setStatusMsg(`保存失败：${err.message}`),
  });

  const publishMutation = useMutation({
    mutationFn: async () => {
      const saved = await api.saveTemplate({
        code,
        name,
        description,
        formSchema: currentSchema(),
        flowDefinition: { stages },
      });
      return api.publishTemplate(saved.id);
    },
    onSuccess: async (ver) => {
      setStatusMsg(`已发布版本 v${ver.versionNo}`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['admin-templates'] }),
        queryClient.invalidateQueries({ queryKey: ['templates'] }),
      ]);
    },
    onError: (err) => setStatusMsg(`发布失败：${err.message}`),
  });

  let previewSchema: RJSFSchema = { type: 'object' };
  try {
    previewSchema = currentSchema() as RJSFSchema;
  } catch {
    previewSchema = fieldsToSchema(fields, baseSchema) as RJSFSchema;
  }

  const templates = templatesQuery.data?.templates ?? [];
  const active = editing ?? templates[0] ?? null;

  if (!editing && active && fields.length === 0 && stages.length === 0) {
    loadTemplate(active);
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold tracking-tight">模板管理</h1>
        <Button size="sm" variant="outline" onClick={startNewTemplate}>
          <Plus className="h-4 w-4" />
          新建模板
        </Button>
      </div>

      <div className="grid gap-6 lg:grid-cols-[260px_1fr]">
        <div className="space-y-2">
          {templates.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              onClick={() => loadTemplate(tpl)}
              className="w-full rounded-lg border bg-card p-3 text-left hover:bg-accent/40 cursor-pointer"
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium">{tpl.name}</span>
                <Badge variant={tpl.status === 'published' ? 'success' : 'secondary'}>
                  {tpl.status === 'published' ? `v${tpl.latestVersionNo}` : '草稿'}
                </Badge>
              </div>
              <div className="mt-1 text-xs text-muted-foreground">{tpl.code}</div>
            </button>
          ))}
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>模板与流程配置</CardTitle>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  data-testid="save-draft-btn"
                  disabled={saveMutation.isPending}
                  onClick={() => saveMutation.mutate()}
                >
                  <Save className="h-4 w-4" />
                  保存草稿
                </Button>
                <Button
                  size="sm"
                  data-testid="publish-tpl-btn"
                  disabled={publishMutation.isPending}
                  onClick={() => publishMutation.mutate()}
                >
                  <Rocket className="h-4 w-4" />
                  发布新版本
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-5">
              {statusMsg && (
                <div className="rounded-md border bg-muted/40 px-3 py-2 text-sm">
                  {statusMsg}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-muted-foreground">
                    模板名称
                  </label>
                  <Input
                    data-testid="tpl-name-input"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-muted-foreground">
                    模板编码
                  </label>
                  <Input value={code} onChange={(e) => setCode(e.target.value)} />
                </div>
              </div>

              <Separator />

              <Tabs
                value={schemaTab}
                onValueChange={(next) => {
                  if (next === 'json') {
                    setRawSchemaText(
                      JSON.stringify(fieldsToSchema(fields, baseSchema), null, 2),
                    );
                    setSchemaTab('json');
                  } else {
                    try {
                      const parsed = JSON.parse(rawSchemaText) as Record<
                        string,
                        unknown
                      >;
                      setBaseSchema(parsed);
                      setFields(schemaToFields(parsed));
                      setSchemaTab('visual');
                    } catch {
                      setStatusMsg('JSON Schema 格式无效，无法切换至可视化模式');
                    }
                  }
                }}
              >
                <div className="flex items-center justify-between">
                  <TabsList>
                    <TabsTrigger value="visual">表单字段配置</TabsTrigger>
                    <TabsTrigger value="json">JSON Schema 源视图</TabsTrigger>
                  </TabsList>
                  {schemaTab === 'visual' && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        setFields((prev) => [
                          ...prev,
                          {
                            key: `field_${prev.length + 1}`,
                            title: '新字段',
                            type: 'string',
                            required: false,
                            enumCsv: '',
                            format: '',
                            rawExtra: {},
                          },
                        ])
                      }
                    >
                      <Plus className="h-3.5 w-3.5" />
                      添加字段
                    </Button>
                  )}
                </div>

                <TabsContent value="visual" className="space-y-2">
                  {fields.map((f, idx) => (
                    <div
                      key={idx}
                      className="grid grid-cols-[110px_120px_82px_1fr_76px_54px_32px] gap-2 items-center"
                    >
                      <Input
                        placeholder="key"
                        value={f.key}
                        onChange={(e) =>
                          setFields((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, key: e.target.value } : item,
                            ),
                          )
                        }
                      />
                      <Input
                        placeholder="显示名称"
                        value={f.title}
                        onChange={(e) =>
                          setFields((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, title: e.target.value } : item,
                            ),
                          )
                        }
                      />
                      <select
                        value={f.type}
                        onChange={(e) =>
                          setFields((prev) =>
                            prev.map((item, i) =>
                              i === idx
                                ? {
                                    ...item,
                                    type: e.target.value as 'string' | 'number' | 'boolean',
                                  }
                                : item,
                            ),
                          )
                        }
                        className="h-9 rounded-md border border-input bg-background px-2 text-xs"
                      >
                        <option value="string">文本</option>
                        <option value="number">数字</option>
                        <option value="boolean">开关</option>
                      </select>
                      <Input
                        placeholder="可选项（逗号分隔）"
                        value={f.enumCsv}
                        onChange={(e) =>
                          setFields((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, enumCsv: e.target.value } : item,
                            ),
                          )
                        }
                      />
                      <select
                        value={f.format}
                        onChange={(e) =>
                          setFields((prev) =>
                            prev.map((item, i) =>
                              i === idx
                                ? { ...item, format: e.target.value as '' | 'date' }
                                : item,
                            ),
                          )
                        }
                        className="h-9 rounded-md border border-input bg-background px-2 text-xs"
                      >
                        <option value="">默认</option>
                        <option value="date">日期</option>
                      </select>
                      <label className="flex items-center gap-1 text-xs">
                        <input
                          type="checkbox"
                          checked={f.required}
                          onChange={(e) =>
                            setFields((prev) =>
                              prev.map((item, i) =>
                                i === idx
                                  ? { ...item, required: e.target.checked }
                                  : item,
                              ),
                            )
                          }
                        />
                        必填
                      </label>
                      <Button
                        size="icon"
                        variant="ghost"
                        onClick={() =>
                          setFields((prev) => prev.filter((_, i) => i !== idx))
                        }
                      >
                        <Trash2 className="h-4 w-4 text-muted-foreground" />
                      </Button>
                    </div>
                  ))}
                </TabsContent>

                <TabsContent value="json">
                  <Textarea
                    rows={10}
                    className="font-mono text-xs"
                    value={rawSchemaText}
                    onChange={(e) => setRawSchemaText(e.target.value)}
                  />
                </TabsContent>
              </Tabs>

              <Separator />

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium">审批环节</span>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      setStages((prev) => [
                        ...prev,
                        {
                          id: `stage_${prev.length + 1}`,
                          name: `审批环节 ${prev.length + 1}`,
                          mode: 'any',
                          assigneeType: 'users',
                          assigneeIds: [usersQuery.data?.users[0]?.id ?? 'u_mgr'],
                        },
                      ])
                    }
                  >
                    <Plus className="h-3.5 w-3.5" />
                    添加环节
                  </Button>
                </div>

                {stages.map((st, idx) => {
                  const aType = st.assigneeType ?? 'users';
                  return (
                    <div
                      key={st.id}
                      className="rounded-lg border bg-muted/15 p-3 space-y-2.5"
                    >
                      <div className="grid grid-cols-[150px_96px_120px_1fr_32px] gap-2 items-center">
                        <Input
                          value={st.name}
                          onChange={(e) =>
                            setStages((prev) =>
                              prev.map((s, i) =>
                                i === idx ? { ...s, name: e.target.value } : s,
                              ),
                            )
                          }
                        />
                        <select
                          value={st.mode}
                          onChange={(e) =>
                            setStages((prev) =>
                              prev.map((s, i) =>
                                i === idx
                                  ? { ...s, mode: e.target.value as 'all' | 'any' }
                                  : s,
                              ),
                            )
                          }
                          className="h-9 rounded-md border border-input bg-background px-2 text-xs"
                        >
                          <option value="any">或签</option>
                          <option value="all">会签</option>
                        </select>
                        <select
                          value={aType}
                          onChange={(e) =>
                            setStages((prev) =>
                              prev.map((s, i) =>
                                i === idx
                                  ? {
                                      ...s,
                                      assigneeType: e.target.value as
                                        | 'users'
                                        | 'manager'
                                        | 'role',
                                    }
                                  : s,
                              ),
                            )
                          }
                          className="h-9 rounded-md border border-input bg-background px-2 text-xs"
                        >
                          <option value="users">指定成员</option>
                          <option value="manager">直属主管</option>
                          <option value="role">按角色</option>
                        </select>
                        <Input
                          placeholder="FEEL 条件（可选，如 form.amount >= 5000）"
                          value={st.conditionFeel ?? ''}
                          onChange={(e) =>
                            setStages((prev) =>
                              prev.map((s, i) =>
                                i === idx
                                  ? {
                                      ...s,
                                      conditionFeel: e.target.value || undefined,
                                    }
                                  : s,
                              ),
                            )
                          }
                        />
                        <Button
                          size="icon"
                          variant="ghost"
                          disabled={stages.length <= 1}
                          onClick={() =>
                            setStages((prev) => prev.filter((_, i) => i !== idx))
                          }
                        >
                          <Trash2 className="h-4 w-4 text-muted-foreground" />
                        </Button>
                      </div>

                      {aType === 'users' && (
                        <div className="flex flex-wrap gap-3 pl-1 text-xs">
                          {(usersQuery.data?.users ?? []).map((u) => {
                            const checked = st.assigneeIds.includes(u.id);
                            return (
                              <label
                                key={u.id}
                                className="flex items-center gap-1.5 cursor-pointer"
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) =>
                                    setStages((prev) =>
                                      prev.map((s, i) => {
                                        if (i !== idx) return s;
                                        const nextIds = e.target.checked
                                          ? [...s.assigneeIds, u.id]
                                          : s.assigneeIds.filter((x) => x !== u.id);
                                        return { ...s, assigneeIds: nextIds };
                                      }),
                                    )
                                  }
                                />
                                {u.displayName}
                              </label>
                            );
                          })}
                        </div>
                      )}

                      {aType === 'role' && (
                        <div className="flex items-center gap-2 pl-1">
                          <span className="text-xs text-muted-foreground">
                            目标角色：
                          </span>
                          <Input
                            className="h-8 w-48 text-xs"
                            placeholder="例如 admin / finance_reviewer"
                            value={st.assigneeRole ?? ''}
                            onChange={(e) =>
                              setStages((prev) =>
                                prev.map((s, i) =>
                                  i === idx
                                    ? { ...s, assigneeRole: e.target.value }
                                    : s,
                                ),
                              )
                            }
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <Separator />

              <div className="space-y-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  RJSF 表单实时预览
                </span>
                <div className="rounded-lg border bg-muted/15 p-4">
                  <Form schema={previewSchema} validator={validator}>
                    <span />
                  </Form>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
