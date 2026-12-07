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
import { api, type AdminTemplate } from '@/lib/api';

interface FieldDraft {
  key: string;
  title: string;
  type: 'string' | 'number';
  required: boolean;
}

function schemaToFields(schema: Record<string, unknown>): FieldDraft[] {
  const props = (schema.properties ?? {}) as Record<
    string,
    { title?: string; type?: string }
  >;
  const reqSet = new Set((schema.required as string[] | undefined) ?? []);
  return Object.entries(props).map(([key, def]) => ({
    key,
    title: def.title ?? key,
    type: def.type === 'number' || def.type === 'integer' ? 'number' : 'string',
    required: reqSet.has(key),
  }));
}

function fieldsToSchema(fields: FieldDraft[]): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const f of fields) {
    if (!f.key.trim()) continue;
    properties[f.key] = {
      type: f.type,
      title: f.title || f.key,
      ...(f.type === 'number' ? { minimum: 0 } : { minLength: 1 }),
    };
    if (f.required) required.push(f.key);
  }
  return { type: 'object', required, properties };
}

export function TemplatesPage() {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<AdminTemplate | null>(null);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [description, setDescription] = useState('');
  const [fields, setFields] = useState<FieldDraft[]>([]);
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
    setFields(schemaToFields(tpl.formSchema));
    setStages(tpl.flowConfig.stages);
    setStatusMsg(null);
  };

  const startNewTemplate = () => {
    const firstUser = usersQuery.data?.users[0]?.id ?? 'u_mgr';
    setEditing(null);
    setCode(`custom_${Date.now().toString().slice(-4)}`);
    setName('自定义审批模板');
    setDescription('');
    setFields([
      { key: 'title', title: '申请标题', type: 'string', required: true },
      { key: 'amount', title: '金额', type: 'number', required: false },
    ]);
    setStages([
      { id: 'stage_1', name: '主管审批', mode: 'any', assigneeIds: [firstUser] },
    ]);
    setStatusMsg(null);
  };

  const saveMutation = useMutation({
    mutationFn: () =>
      api.saveTemplate({
        code,
        name,
        description,
        formSchema: fieldsToSchema(fields),
        flowDefinition: { stages },
      }),
    onSuccess: async (saved) => {
      setEditing(saved);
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
        formSchema: fieldsToSchema(fields),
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

  const previewSchema = fieldsToSchema(fields) as RJSFSchema;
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

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium">表单字段</span>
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
                        },
                      ])
                    }
                  >
                    <Plus className="h-3.5 w-3.5" />
                    添加字段
                  </Button>
                </div>
                {fields.map((f, idx) => (
                  <div key={idx} className="grid grid-cols-[1fr_1fr_100px_64px_36px] gap-2 items-center">
                    <Input
                      placeholder="字段 key"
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
                              ? { ...item, type: e.target.value as 'string' | 'number' }
                              : item,
                          ),
                        )
                      }
                      className="h-9 rounded-md border border-input bg-background px-2 text-xs"
                    >
                      <option value="string">文本</option>
                      <option value="number">数字</option>
                    </select>
                    <label className="flex items-center gap-1 text-xs">
                      <input
                        type="checkbox"
                        checked={f.required}
                        onChange={(e) =>
                          setFields((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, required: e.target.checked } : item,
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
              </div>

              <Separator />

              <div className="space-y-2">
                <span className="text-sm font-medium">审批环节</span>
                {stages.map((st, idx) => (
                  <div
                    key={st.id}
                    className="grid grid-cols-[140px_100px_1fr_1fr] gap-2 items-center"
                  >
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
                      value={st.assigneeIds[0] ?? ''}
                      onChange={(e) =>
                        setStages((prev) =>
                          prev.map((s, i) =>
                            i === idx ? { ...s, assigneeIds: [e.target.value] } : s,
                          ),
                        )
                      }
                      className="h-9 rounded-md border border-input bg-background px-2 text-xs"
                    >
                      {(usersQuery.data?.users ?? []).map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.displayName}
                        </option>
                      ))}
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
                  </div>
                ))}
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
