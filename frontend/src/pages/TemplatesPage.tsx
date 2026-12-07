import { useState } from 'react';
import Form from '@rjsf/shadcn';
import type { RJSFSchema } from '@rjsf/utils';
import validator from '@rjsf/validator-ajv8';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Code2,
  GitBranch,
  History,
  Plus,
  Rocket,
  Save,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { RjsfDateWidget } from '@/components/RjsfDateWidget';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { api, type AdminTemplate } from '@/lib/api';
import {
  createEmptyFieldDraft,
  fieldsToSchema,
  formatFeelHuman,
  OP_LABELS,
  parseSimpleFeel,
  schemaToFields,
  type EditableFieldType,
  type FieldDraft,
} from '@/lib/form-schema';
import { cn } from '@/lib/utils';

export function TemplatesPage() {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<AdminTemplate | null>(null);
  const [pendingSwitchTpl, setPendingSwitchTpl] =
    useState<AdminTemplate | null>(null);
  const [activeTab, setActiveTab] = useState<'basic' | 'form' | 'flow' | 'versions'>('form');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [description, setDescription] = useState('');
  const [baseSchema, setBaseSchema] = useState<Record<string, unknown>>({
    type: 'object',
  });
  const [fields, setFields] = useState<FieldDraft[]>([]);
  const [selectedFieldIdx, setSelectedFieldIdx] = useState(0);
  const [showJsonSource, setShowJsonSource] = useState(false);
  const [rawSchemaText, setRawSchemaText] = useState('');
  const [stages, setStages] = useState<AdminTemplate['flowConfig']['stages']>([]);
  const [selectedStageIdx, setSelectedStageIdx] = useState(0);
  const [showRawFeel, setShowRawFeel] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const meQuery = useQuery({ queryKey: ['me'], queryFn: api.me });
  const templatesQuery = useQuery({
    queryKey: ['admin-templates', meQuery.data?.user.localUserId],
    queryFn: api.listAdminTemplates,
    enabled:
      meQuery.status === 'success' && meQuery.data?.user.role === 'admin',
  });
  const usersQuery = useQuery({ queryKey: ['users'], queryFn: api.listUsers });
  const versionsQuery = useQuery({
    queryKey: ['template-versions', editing?.id],
    queryFn: () => api.listTemplateVersions(editing!.id),
    enabled: Boolean(editing?.id && activeTab === 'versions'),
  });

  const userMap = new Map(
    (usersQuery.data?.users ?? []).map((u) => [u.id, u.displayName]),
  );

  const loadTemplate = (tpl: AdminTemplate) => {
    setEditing(tpl);
    setCode(tpl.code);
    setName(tpl.name);
    setDescription(tpl.description);
    setBaseSchema(tpl.formSchema);
    setFields(schemaToFields(tpl.formSchema));
    setSelectedFieldIdx(0);
    setRawSchemaText(JSON.stringify(tpl.formSchema, null, 2));
    setShowJsonSource(false);
    setStages(
      tpl.flowConfig.stages.map((s) => ({
        ...s,
        assigneeType: s.assigneeType ?? 'users',
      })),
    );
    setSelectedStageIdx(0);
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
    setSelectedFieldIdx(0);
    setRawSchemaText(JSON.stringify(initialSchema, null, 2));
    setShowJsonSource(false);
    setStages([
      {
        id: 'stage_1',
        name: '主管审批',
        mode: 'any',
        assigneeType: 'users',
        assigneeIds: [firstUser],
      },
    ]);
    setSelectedStageIdx(0);
    setActiveTab('basic');
    setStatusMsg(null);
  };

  const currentSchema = (): Record<string, unknown> => {
    if (showJsonSource) {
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
        queryClient.invalidateQueries({ queryKey: ['template-versions'] }),
      ]);
    },
    onError: (err) => setStatusMsg(`发布失败：${err.message}`),
  });

  let previewSchema: RJSFSchema;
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

  const isDirty = Boolean(
    editing
      ? editing.name !== name ||
          editing.description !== description ||
          JSON.stringify(editing.formSchema) !== JSON.stringify(previewSchema) ||
          JSON.stringify(editing.flowConfig.stages) !== JSON.stringify(stages)
      : code.trim().length > 0,
  );

  const handleSelectTemplate = (tpl: AdminTemplate) => {
    if (tpl.id === editing?.id) return;
    if (isDirty) {
      setPendingSwitchTpl(tpl);
      return;
    }
    loadTemplate(tpl);
  };

  const activeField = fields[selectedFieldIdx] ?? null;
  const activeStage = stages[selectedStageIdx] ?? null;
  const parsedCondition = parseSimpleFeel(activeStage?.conditionFeel);

  const moveField = (idx: number, delta: number) => {
    const target = idx + delta;
    if (target < 0 || target >= fields.length) return;
    const next = [...fields];
    const [item] = next.splice(idx, 1);
    next.splice(target, 0, item);
    setFields(next);
    setSelectedFieldIdx(target);
  };

  const approverSummary = (st: AdminTemplate['flowConfig']['stages'][number]) => {
    const t = st.assigneeType ?? 'users';
    if (t === 'manager') return '发起人直属主管';
    if (t === 'role') return `角色：${st.assigneeRole || '未设置'}`;
    if (st.assigneeIds.length === 0) return '未指定审批人';
    return st.assigneeIds.map((id) => userMap.get(id) ?? id).join('、');
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <h1 className="text-xl font-semibold tracking-tight">模板管理</h1>
          {editing && (
            <Badge variant={editing.status === 'published' ? 'success' : 'secondary'}>
              {editing.status === 'published'
                ? `已发布 v${editing.latestVersionNo}`
                : '草稿'}
            </Badge>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={startNewTemplate}>
            <Plus className="h-4 w-4" />
            新建模板
          </Button>
          <Button
            size="sm"
            variant="outline"
            data-testid="save-draft-btn"
            disabled={saveMutation.isPending}
            onClick={() => saveMutation.mutate()}
          >
            <Save className="h-4 w-4" />
            保存草稿
            {isDirty && (
              <Badge variant="secondary" className="ml-1 h-4 px-1 text-[10px]">
                未保存
              </Badge>
            )}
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
      </div>

      {statusMsg && (
        <div className="rounded-lg border bg-muted/40 px-4 py-2.5 text-sm text-foreground">
          {statusMsg}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[220px_1fr]">
        <div className="space-y-1.5">
          {templates.map((tpl) => {
            const isSelected = editing?.id === tpl.id;
            return (
              <button
                key={tpl.id}
                type="button"
                onClick={() => handleSelectTemplate(tpl)}
                className={cn(
                  'w-full rounded-lg border px-3 py-2.5 text-left transition-colors cursor-pointer',
                  isSelected
                    ? 'border-foreground/25 bg-accent/70 shadow-2xs'
                    : 'border-transparent bg-transparent hover:bg-muted/60',
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-medium">{tpl.name}</span>
                  <Badge variant={tpl.status === 'published' ? 'success' : 'secondary'}>
                    {tpl.status === 'published' ? `v${tpl.latestVersionNo}` : '草稿'}
                  </Badge>
                </div>
                <div className="mt-0.5 truncate text-xs text-muted-foreground">
                  {tpl.code}
                </div>
              </button>
            );
          })}
        </div>

        <div className="min-w-0">
          <Tabs
            value={activeTab}
            onValueChange={(v) => setActiveTab(v as typeof activeTab)}
          >
            <TabsList>
              <TabsTrigger value="basic">基础信息</TabsTrigger>
              <TabsTrigger value="form">表单设计</TabsTrigger>
              <TabsTrigger value="flow">审批流程</TabsTrigger>
              <TabsTrigger value="versions">版本历史</TabsTrigger>
            </TabsList>

            <TabsContent value="basic" className="mt-4">
              <div className="rounded-xl border bg-card p-6 space-y-6">
                <div className="grid gap-5 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-muted-foreground">
                      模板名称
                    </label>
                    <Input
                      data-testid="tpl-name-input"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-muted-foreground">
                      模板编码
                    </label>
                    <Input value={code} onChange={(e) => setCode(e.target.value)} />
                  </div>
                </div>
                <Separator />
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground">
                    模板说明
                  </label>
                  <Textarea
                    rows={3}
                    placeholder="用于说明该审批单的适用场景与填写要求"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                  />
                </div>
              </div>
            </TabsContent>

            <TabsContent value="form" className="mt-4">
              <div className="grid gap-4 lg:grid-cols-[210px_1fr_270px]">
                {/* 左栏：字段列表 */}
                <div className="rounded-xl border bg-card p-3 space-y-2">
                  <div className="flex items-center justify-between px-1">
                    <span className="text-xs font-semibold text-muted-foreground">
                      表单字段 ({fields.length})
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs"
                      onClick={() => {
                        const nextIdx = fields.length;
                        setFields((prev) => [
                          ...prev,
                          createEmptyFieldDraft(prev.length + 1),
                        ]);
                        setSelectedFieldIdx(nextIdx);
                      }}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      添加
                    </Button>
                  </div>
                  <div className="space-y-1">
                    {fields.map((f, idx) => (
                      <div
                        key={idx}
                        onClick={() => setSelectedFieldIdx(idx)}
                        className={cn(
                          'flex items-center justify-between rounded-md px-2.5 py-2 text-sm cursor-pointer transition-colors',
                          selectedFieldIdx === idx
                            ? 'bg-accent text-accent-foreground font-medium'
                            : 'hover:bg-muted/60',
                        )}
                      >
                        <span className="truncate">
                          {f.title || f.key}
                          {f.required && (
                            <span className="ml-1 text-destructive">*</span>
                          )}
                        </span>
                        <span className="text-[11px] text-muted-foreground">
                          {f.type === 'number'
                            ? '数字'
                            : f.type === 'boolean'
                              ? '开关'
                              : f.format === 'date'
                                ? '日期'
                                : '文本'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* 中栏：实时预览 / JSON 源码 */}
                <div className="rounded-xl border bg-card p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      {showJsonSource ? 'JSON Schema 源视图' : '表单实时预览'}
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 gap-1.5 px-2 text-xs"
                      onClick={() => {
                        if (!showJsonSource) {
                          setRawSchemaText(
                            JSON.stringify(
                              fieldsToSchema(fields, baseSchema),
                              null,
                              2,
                            ),
                          );
                          setShowJsonSource(true);
                        } else {
                          try {
                            const parsed = JSON.parse(rawSchemaText) as Record<
                              string,
                              unknown
                            >;
                            setBaseSchema(parsed);
                            setFields(schemaToFields(parsed));
                            setShowJsonSource(false);
                          } catch {
                            setStatusMsg('JSON Schema 格式无效，无法切回预览');
                          }
                        }
                      }}
                    >
                      <Code2 className="h-3.5 w-3.5" />
                      {showJsonSource ? '返回预览' : 'JSON Schema'}
                    </Button>
                  </div>
                  {showJsonSource ? (
                    <Textarea
                      rows={14}
                      className="font-mono text-xs"
                      value={rawSchemaText}
                      onChange={(e) => setRawSchemaText(e.target.value)}
                    />
                  ) : (
                    <div className="rounded-lg border bg-muted/20 p-4">
                      <Form
                        schema={previewSchema}
                        validator={validator}
                        widgets={{ date: RjsfDateWidget, DateWidget: RjsfDateWidget }}
                      >
                        <span />
                      </Form>
                    </div>
                  )}
                </div>

                {/* 右栏：字段属性面板 */}
                <div className="rounded-xl border bg-card p-4 space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-muted-foreground">
                      字段属性
                    </span>
                    {activeField && (
                      <div className="flex items-center gap-1">
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7"
                          disabled={selectedFieldIdx === 0}
                          onClick={() => moveField(selectedFieldIdx, -1)}
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7"
                          disabled={selectedFieldIdx >= fields.length - 1}
                          onClick={() => moveField(selectedFieldIdx, 1)}
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7 text-destructive"
                          disabled={fields.length <= 1}
                          onClick={() => {
                            setFields((prev) =>
                              prev.filter((_, i) => i !== selectedFieldIdx),
                            );
                            setSelectedFieldIdx(Math.max(0, selectedFieldIdx - 1));
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    )}
                  </div>

                  {activeField ? (
                    <div className="space-y-3.5">
                      <div className="space-y-1">
                        <label className="text-xs text-muted-foreground">
                          显示名称
                        </label>
                        <Input
                          value={activeField.title}
                          onChange={(e) =>
                            setFields((prev) =>
                              prev.map((item, i) =>
                                i === selectedFieldIdx
                                  ? { ...item, title: e.target.value }
                                  : item,
                              ),
                            )
                          }
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs text-muted-foreground">
                          字段 Key
                        </label>
                        <Input
                          value={activeField.key}
                          onChange={(e) =>
                            setFields((prev) =>
                              prev.map((item, i) =>
                                i === selectedFieldIdx
                                  ? { ...item, key: e.target.value }
                                  : item,
                              ),
                            )
                          }
                        />
                      </div>
                      {!activeField.editable ? (
                        <div className="rounded-md border bg-muted/40 p-2.5 text-xs text-muted-foreground">
                          字段类型 <span className="font-mono font-medium text-foreground">{activeField.type}</span>{' '}
                          包含复杂结构，已原样保留。请切换「JSON 源码」模式编辑。
                        </div>
                      ) : (
                        <>
                          <div className="grid grid-cols-2 gap-2">
                            <div className="space-y-1">
                              <label className="text-xs text-muted-foreground">
                                类型
                              </label>
                              <Select
                                value={activeField.type}
                                onValueChange={(v) =>
                                  setFields((prev) =>
                                    prev.map((item, i) =>
                                      i === selectedFieldIdx
                                        ? {
                                            ...item,
                                            type: v as EditableFieldType,
                                          }
                                        : item,
                                    ),
                                  )
                                }
                              >
                                <SelectTrigger className="h-8 text-xs">
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="string">文本</SelectItem>
                                  <SelectItem value="number">数字</SelectItem>
                                  <SelectItem value="integer">整数</SelectItem>
                                  <SelectItem value="boolean">开关</SelectItem>
                                </SelectContent>
                              </Select>
                            </div>
                            <div className="space-y-1">
                              <label className="text-xs text-muted-foreground">
                                格式
                              </label>
                              {activeField.format && activeField.format !== 'date' ? (
                                <Input
                                  className="h-8 text-xs font-mono"
                                  disabled
                                  value={activeField.format}
                                  title="保留非日期 format，请在 JSON 源码模式编辑"
                                />
                              ) : (
                                <Select
                                  value={activeField.format || 'none'}
                                  onValueChange={(v) =>
                                    setFields((prev) =>
                                      prev.map((item, i) =>
                                        i === selectedFieldIdx
                                          ? {
                                              ...item,
                                              format: v === 'date' ? 'date' : '',
                                            }
                                          : item,
                                      ),
                                    )
                                  }
                                >
                                  <SelectTrigger className="h-8 text-xs">
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="none">默认</SelectItem>
                                    <SelectItem value="date">日期</SelectItem>
                                  </SelectContent>
                                </Select>
                              )}
                            </div>
                          </div>
                          <div className="space-y-1">
                            <label className="text-xs text-muted-foreground">
                              可选项（逗号分隔）
                            </label>
                            {!activeField.enumEditable ? (
                              <Input
                                disabled
                                value="包含数字或含逗号枚举项（已原样保留，请在 JSON 源码编辑）"
                              />
                            ) : (
                              <Input
                                placeholder="如：年假, 病假, 事假"
                                value={activeField.enumCsv}
                                onChange={(e) =>
                                  setFields((prev) =>
                                    prev.map((item, i) =>
                                      i === selectedFieldIdx
                                        ? { ...item, enumCsv: e.target.value }
                                        : item,
                                    ),
                                  )
                                }
                              />
                            )}
                          </div>
                        </>
                      )}
                      <label className="flex items-center gap-2 pt-1 text-sm cursor-pointer">
                        <Checkbox
                          checked={activeField.required}
                          onCheckedChange={(checked) =>
                            setFields((prev) =>
                              prev.map((item, i) =>
                                i === selectedFieldIdx
                                  ? { ...item, required: checked }
                                  : item,
                              ),
                            )
                          }
                        />
                        必填字段
                      </label>
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      请选择左侧字段进行编辑
                    </p>
                  )}
                </div>
              </div>
            </TabsContent>

            <TabsContent value="flow" className="mt-4">
              <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
                {/* 左侧：纵向流程图 */}
                <div className="rounded-xl border bg-muted/20 p-6 flex flex-col items-center">
                  <div className="rounded-full border bg-background px-4 py-1.5 text-xs font-medium shadow-2xs">
                    员工提交申请
                  </div>

                  {stages.map((st, idx) => {
                    const condText = formatFeelHuman(st.conditionFeel, fields);
                    const isSelected = selectedStageIdx === idx;
                    return (
                      <div key={st.id} className="flex flex-col items-center w-full">
                        <div className="h-5 w-px bg-border" />
                        {condText && (
                          <>
                            <div className="inline-flex items-center gap-1.5 rounded-full border bg-background px-3 py-1 text-xs text-muted-foreground shadow-2xs">
                              <GitBranch className="h-3 w-3" />
                              <span>{condText}</span>
                            </div>
                            <div className="h-4 w-px bg-border" />
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => setSelectedStageIdx(idx)}
                          className={cn(
                            'w-full max-w-sm rounded-xl border bg-card p-4 text-left transition-all cursor-pointer',
                            isSelected
                              ? 'border-foreground/40 ring-2 ring-ring/20 shadow-sm'
                              : 'hover:border-foreground/25 shadow-2xs',
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="flex items-center gap-2 text-sm font-medium">
                              <UserCheck className="h-4 w-4 text-muted-foreground" />
                              {st.name}
                            </span>
                            <Badge variant="secondary">
                              {st.mode === 'all' ? '会签' : '或签'}
                            </Badge>
                          </div>
                          <p className="mt-1.5 text-xs text-muted-foreground">
                            审批人：{approverSummary(st)}
                          </p>
                        </button>
                      </div>
                    );
                  })}

                  <div className="h-5 w-px bg-border" />
                  <Button
                    size="sm"
                    variant="outline"
                    className="rounded-full"
                    onClick={() => {
                      const nextIdx = stages.length;
                      setStages((prev) => [
                        ...prev,
                        {
                          id: `stage_${prev.length + 1}`,
                          name: `审批环节 ${prev.length + 1}`,
                          mode: 'any',
                          assigneeType: 'users',
                          assigneeIds: [usersQuery.data?.users[0]?.id ?? 'u_mgr'],
                        },
                      ]);
                      setSelectedStageIdx(nextIdx);
                    }}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    添加审批环节
                  </Button>
                  <div className="h-5 w-px bg-border" />
                  <div className="inline-flex items-center gap-1.5 rounded-full border bg-background px-4 py-1.5 text-xs font-medium text-muted-foreground">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    审批完成
                  </div>
                </div>

                {/* 右侧：环节配置面板 */}
                <div className="rounded-xl border bg-card p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold">环节配置</span>
                    {activeStage && (
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7 text-destructive"
                        disabled={stages.length <= 1}
                        onClick={() => {
                          setStages((prev) =>
                            prev.filter((_, i) => i !== selectedStageIdx),
                          );
                          setSelectedStageIdx(Math.max(0, selectedStageIdx - 1));
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>

                  {activeStage && (
                    <div className="space-y-4">
                      <div className="space-y-1.5">
                        <label className="text-xs font-medium text-muted-foreground">
                          环节名称
                        </label>
                        <Input
                          value={activeStage.name}
                          onChange={(e) =>
                            setStages((prev) =>
                              prev.map((s, i) =>
                                i === selectedStageIdx
                                  ? { ...s, name: e.target.value }
                                  : s,
                              ),
                            )
                          }
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-1.5">
                          <label className="text-xs font-medium text-muted-foreground">
                            审批方式
                          </label>
                          <Select
                            value={activeStage.mode}
                            onValueChange={(v) =>
                              setStages((prev) =>
                                prev.map((s, i) =>
                                  i === selectedStageIdx
                                    ? { ...s, mode: v as 'all' | 'any' }
                                    : s,
                                ),
                              )
                            }
                          >
                            <SelectTrigger className="h-9 text-xs">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="any">或签（一人通过）</SelectItem>
                              <SelectItem value="all">会签（全员通过）</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>

                        <div className="space-y-1.5">
                          <label className="text-xs font-medium text-muted-foreground">
                            审批人来源
                          </label>
                          <Select
                            value={activeStage.assigneeType ?? 'users'}
                            onValueChange={(v) =>
                              setStages((prev) =>
                                prev.map((s, i) =>
                                  i === selectedStageIdx
                                    ? {
                                        ...s,
                                        assigneeType: v as
                                          | 'users'
                                          | 'manager'
                                          | 'role',
                                      }
                                    : s,
                                ),
                              )
                            }
                          >
                            <SelectTrigger className="h-9 text-xs">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="users">指定成员</SelectItem>
                              <SelectItem value="manager">直属主管</SelectItem>
                              <SelectItem value="role">按角色</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                      </div>

                      {(activeStage.assigneeType ?? 'users') === 'users' && (
                        <div className="space-y-2 rounded-lg border bg-muted/20 p-3">
                          <span className="text-xs font-medium text-muted-foreground">
                            选择成员（支持多选）
                          </span>
                          <div className="space-y-2">
                            {(usersQuery.data?.users ?? []).map((u) => {
                              const checked = activeStage.assigneeIds.includes(u.id);
                              return (
                                <label
                                  key={u.id}
                                  className="flex items-center gap-2 text-sm cursor-pointer"
                                >
                                  <Checkbox
                                    checked={checked}
                                    onCheckedChange={(isChecked) =>
                                      setStages((prev) =>
                                        prev.map((s, i) => {
                                          if (i !== selectedStageIdx) return s;
                                          const nextIds = isChecked
                                            ? [...s.assigneeIds, u.id]
                                            : s.assigneeIds.filter((x) => x !== u.id);
                                          return { ...s, assigneeIds: nextIds };
                                        }),
                                      )
                                    }
                                  />
                                  <span>{u.displayName}</span>
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {activeStage.assigneeType === 'role' && (
                        <div className="space-y-1.5">
                          <label className="text-xs font-medium text-muted-foreground">
                            目标角色编码
                          </label>
                          <Input
                            placeholder="如 admin / finance_reviewer"
                            value={activeStage.assigneeRole ?? ''}
                            onChange={(e) =>
                              setStages((prev) =>
                                prev.map((s, i) =>
                                  i === selectedStageIdx
                                    ? { ...s, assigneeRole: e.target.value }
                                    : s,
                                ),
                              )
                            }
                          />
                        </div>
                      )}

                      <Separator />

                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between">
                          <label className="text-xs font-medium text-muted-foreground">
                            进入条件（可选）
                          </label>
                          <button
                            type="button"
                            className="text-[11px] text-muted-foreground underline hover:text-foreground cursor-pointer"
                            onClick={() => setShowRawFeel((v) => !v)}
                          >
                            {showRawFeel ? '可视化配置' : '高级表达式'}
                          </button>
                        </div>

                        {showRawFeel ? (
                          <Input
                            placeholder="例如：form.amount >= 5000"
                            value={activeStage.conditionFeel ?? ''}
                            onChange={(e) =>
                              setStages((prev) =>
                                prev.map((s, i) =>
                                  i === selectedStageIdx
                                    ? {
                                        ...s,
                                        conditionFeel: e.target.value || undefined,
                                      }
                                    : s,
                                ),
                              )
                            }
                          />
                        ) : (
                          <div className="space-y-2">
                            <Select
                              value={parsedCondition?.field ?? '__always__'}
                              onValueChange={(fieldKey) => {
                                if (fieldKey === '__always__') {
                                  setStages((prev) =>
                                    prev.map((s, i) =>
                                      i === selectedStageIdx
                                        ? { ...s, conditionFeel: undefined }
                                        : s,
                                    ),
                                  );
                                  return;
                                }
                                const op = parsedCondition?.op ?? '>=';
                                const val = parsedCondition?.value ?? '0';
                                setStages((prev) =>
                                  prev.map((s, i) =>
                                    i === selectedStageIdx
                                      ? {
                                          ...s,
                                          conditionFeel: `form.${fieldKey} ${op} ${val}`,
                                        }
                                      : s,
                                  ),
                                );
                              }}
                            >
                              <SelectTrigger className="h-8 text-xs">
                                <SelectValue placeholder="无条件（必经环节）" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="__always__">
                                  无条件（必经环节）
                                </SelectItem>
                                {fields.map((f) => (
                                  <SelectItem key={f.key} value={f.key}>
                                    {f.title || f.key}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>

                            {parsedCondition && (
                              <div className="grid grid-cols-[110px_1fr] gap-2">
                                <Select
                                  value={parsedCondition.op}
                                  onValueChange={(op) =>
                                    setStages((prev) =>
                                      prev.map((s, i) =>
                                        i === selectedStageIdx
                                          ? {
                                              ...s,
                                              conditionFeel: `form.${parsedCondition.field} ${op} ${parsedCondition.value}`,
                                            }
                                          : s,
                                      ),
                                    )
                                  }
                                >
                                  <SelectTrigger className="h-8 text-xs">
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {Object.entries(OP_LABELS).map(([op, label]) => (
                                      <SelectItem key={op} value={op}>
                                        {label}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                                <Input
                                  className="h-8 text-xs"
                                  value={parsedCondition.value}
                                  onChange={(e) => {
                                    const nextVal = e.target.value;
                                    const fieldDef = fields.find(
                                      (f) => f.key === parsedCondition.field,
                                    );
                                    const formatted =
                                      fieldDef?.type === 'number' ||
                                      /^\d+(\.\d+)?$/.test(nextVal)
                                        ? nextVal
                                        : `"${nextVal}"`;
                                    setStages((prev) =>
                                      prev.map((s, i) =>
                                        i === selectedStageIdx
                                          ? {
                                              ...s,
                                              conditionFeel: `form.${parsedCondition.field} ${parsedCondition.op} ${formatted}`,
                                            }
                                          : s,
                                      ),
                                    );
                                  }}
                                />
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </TabsContent>

            <TabsContent value="versions" className="mt-4">
              <div className="rounded-xl border bg-card">
                {versionsQuery.isLoading ? (
                  <div className="p-6 text-sm text-muted-foreground">
                    加载版本历史…
                  </div>
                ) : (versionsQuery.data?.versions.length ?? 0) === 0 ? (
                  <div className="p-8 text-center text-sm text-muted-foreground">
                    尚未发布任何版本
                  </div>
                ) : (
                  <div className="divide-y">
                    {versionsQuery.data?.versions.map((v) => (
                      <div
                        key={v.id}
                        className="flex items-center justify-between px-5 py-3.5 text-sm"
                      >
                        <div className="flex items-center gap-3">
                          <History className="h-4 w-4 text-muted-foreground" />
                          <span className="font-medium">版本 v{v.versionNo}</span>
                          <span className="text-xs text-muted-foreground">
                            {v.fieldCount} 个字段 · {v.stageCount} 个审批环节
                          </span>
                        </div>
                        <span className="text-xs text-muted-foreground">
                          {new Date(v.publishedAt).toLocaleString('zh-CN')}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </TabsContent>
          </Tabs>
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(pendingSwitchTpl)}
        onOpenChange={(open) => !open && setPendingSwitchTpl(null)}
        title="放弃未保存的模板修改"
        description="当前模板存在未保存的修改，切换模板将丢失这些更改，确认继续吗？"
        confirmLabel="放弃并切换"
        variant="destructive"
        onConfirm={() => {
          if (pendingSwitchTpl) loadTemplate(pendingSwitchTpl);
          setPendingSwitchTpl(null);
        }}
      />
    </div>
  );
}
