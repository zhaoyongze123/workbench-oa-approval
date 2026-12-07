import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  CheckCircle2,
  GitBranch,
  History,
  Rocket,
  Save,
  Settings2,
} from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { api, type AdminTemplate } from '@/lib/api';
import { FormStudio } from '@/studio/form/FormStudio';

const CATEGORY_OPTIONS = [
  '考勤休假',
  '财务费控',
  '采购资产',
  '法务合同',
  '人事行政',
  '通用审批',
];

export function TemplateStudioPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const templatesQuery = useQuery({
    queryKey: ['admin-templates'],
    queryFn: api.listAdminTemplates,
  });

  const template =
    (templatesQuery.data?.templates ?? []).find((t) => t.id === id) ?? null;

  if (templatesQuery.isLoading) {
    return (
      <div className="p-8 text-center text-sm text-muted-foreground">
        正在加载模板工作台...
      </div>
    );
  }

  if (!template) {
    return (
      <div className="mx-auto max-w-xl space-y-4 p-10 text-center">
        <p className="text-sm text-muted-foreground">未找到该审批模板</p>
        <Button variant="outline" onClick={() => void navigate('/templates')}>
          返回模板列表
        </Button>
      </div>
    );
  }

  return <TemplateStudioEditor key={template.id} template={template} />;
}

function TemplateStudioEditor({ template }: { template: AdminTemplate }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [tab, setTab] = useState<'form' | 'flow' | 'settings' | 'versions'>('form');
  const [name, setName] = useState(() => template.name);
  const [code] = useState(() => template.code);
  const [category, setCategory] = useState(() => template.category || '通用审批');
  const [description, setDescription] = useState(() => template.description || '');
  const [formSchema, setFormSchema] = useState<Record<string, unknown>>(
    () => template.formSchema ?? { type: 'object', properties: {} },
  );
  const [uiSchema, setUiSchema] = useState<Record<string, unknown>>(
    () => template.uiSchema ?? {},
  );
  const [flowConfig] = useState<AdminTemplate['flowConfig']>(
    () => template.flowConfig,
  );
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const versionsQuery = useQuery({
    queryKey: ['template-versions', template.id],
    queryFn: () => api.listTemplateVersions(template.id),
    enabled: tab === 'versions',
  });

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!code.trim() || !name.trim()) {
        throw new Error('模板名称与编码不能为空');
      }
      return api.saveTemplate({
        code: code.trim(),
        name: name.trim(),
        description: description.trim(),
        category,
        formSchema,
        uiSchema,
        flowDefinition: flowConfig,
      });
    },
    onSuccess: async () => {
      setError(null);
      setNotice('草稿已保存');
      await queryClient.invalidateQueries({ queryKey: ['admin-templates'] });
    },
    onError: (err) => {
      setNotice(null);
      setError(err instanceof Error ? err.message : '保存失败');
    },
  });

  const publishMutation = useMutation({
    mutationFn: async () => {
      const saved = await saveMutation.mutateAsync();
      return api.publishTemplate(saved.id);
    },
    onSuccess: async (res) => {
      setError(null);
      setNotice(`已发布新版本 v${res.versionNo}`);
      await queryClient.invalidateQueries({ queryKey: ['admin-templates'] });
      await queryClient.invalidateQueries({ queryKey: ['templates'] });
      await queryClient.invalidateQueries({
        queryKey: ['template-versions', template.id],
      });
    },
    onError: (err) => {
      setNotice(null);
      setError(err instanceof Error ? err.message : '发布失败');
    },
  });

  const flowNodeCount =
    'schemaVersion' in flowConfig && flowConfig.schemaVersion === 2
      ? flowConfig.nodes.length
      : 'stages' in flowConfig
        ? flowConfig.stages.length
        : 0;

  return (
    <div className="flex h-[calc(100vh-3.5rem)] flex-col bg-background">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-2.5">
        <div className="flex items-center gap-3">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="gap-1.5"
            onClick={() => void navigate('/templates')}
          >
            <ArrowLeft className="h-4 w-4" />
            返回
          </Button>
          <div className="flex items-center gap-2">
            <h1 className="text-base font-semibold">{name || template.name}</h1>
            <Badge variant="outline" className="font-normal">
              {category}
            </Badge>
            <Badge variant={template.latestVersionNo > 0 ? 'secondary' : 'outline'}>
              {template.latestVersionNo > 0
                ? `v${template.latestVersionNo}`
                : '未发布'}
            </Badge>
          </div>
        </div>

        <Tabs
          value={tab}
          onValueChange={(v) =>
            setTab(v as 'form' | 'flow' | 'settings' | 'versions')
          }
        >
          <TabsList>
            <TabsTrigger value="form">1. 表单设计</TabsTrigger>
            <TabsTrigger value="flow">2. 流程设计</TabsTrigger>
            <TabsTrigger value="settings">3. 高级设置</TabsTrigger>
            <TabsTrigger value="versions">版本历史</TabsTrigger>
          </TabsList>
        </Tabs>

        <div className="flex items-center gap-2">
          {notice && (
            <span className="flex items-center gap-1 text-xs text-primary">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {notice}
            </span>
          )}
          {error && <span className="text-xs text-destructive">{error}</span>}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="gap-1.5"
            data-testid="save-draft-btn"
            disabled={saveMutation.isPending || publishMutation.isPending}
            onClick={() => saveMutation.mutate()}
          >
            <Save className="h-3.5 w-3.5" />
            保存草稿
          </Button>
          <Button
            type="button"
            size="sm"
            className="gap-1.5"
            disabled={saveMutation.isPending || publishMutation.isPending}
            onClick={() => publishMutation.mutate()}
          >
            <Rocket className="h-3.5 w-3.5" />
            发布版本
          </Button>
        </div>
      </header>

      <div className="flex-1 overflow-hidden p-4">
        <Tabs value={tab} className="flex h-full flex-col">
          <TabsContent value="form" className="mt-0 flex flex-1 overflow-hidden">
            <FormStudio
              formSchema={formSchema}
              uiSchema={uiSchema}
              onChange={({ formSchema: nextForm, uiSchema: nextUi }) => {
                setFormSchema(nextForm);
                setUiSchema(nextUi);
              }}
            />
          </TabsContent>

          <TabsContent value="flow" className="mt-0 flex-1 overflow-y-auto">
            <div className="mx-auto max-w-2xl py-8">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <GitBranch className="h-4 w-4" />
                    可视化流程工作台（{flowNodeCount} 个顶层节点）
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3 text-sm text-muted-foreground">
                  <p>
                    当前模板的流程定义已保留并支持 v2 条件分支、并行网关、办理节点与抄送节点。
                  </p>
                  <pre className="max-h-80 overflow-auto rounded-md border bg-muted/30 p-3 text-xs text-foreground">
                    {JSON.stringify(flowConfig, null, 2)}
                  </pre>
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          <TabsContent value="settings" className="mt-0 flex-1 overflow-y-auto">
            <div className="mx-auto max-w-xl py-6">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Settings2 className="h-4 w-4" />
                    模板基础信息
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4 text-sm">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium">模板名称</label>
                    <Input
                      data-testid="tpl-name-input"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium">模板编码</label>
                    <Input value={code} disabled />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium">所属分类</label>
                    <Select value={category} onValueChange={setCategory}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {CATEGORY_OPTIONS.map((c) => (
                          <SelectItem key={c} value={c}>
                            {c}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium">模板说明</label>
                    <Textarea
                      rows={3}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                    />
                  </div>
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          <TabsContent value="versions" className="mt-0 flex-1 overflow-y-auto">
            <div className="mx-auto max-w-3xl py-6">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <History className="h-4 w-4" />
                    已发布版本
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>版本号</TableHead>
                        <TableHead>字段数</TableHead>
                        <TableHead>节点数</TableHead>
                        <TableHead>发布时间</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {(versionsQuery.data?.versions ?? []).map((v) => (
                        <TableRow key={v.id}>
                          <TableCell className="font-medium">
                            v{v.versionNo}
                          </TableCell>
                          <TableCell>{v.fieldCount}</TableCell>
                          <TableCell>{v.stageCount}</TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {new Date(v.publishedAt).toLocaleString()}
                          </TableCell>
                        </TableRow>
                      ))}
                      {(versionsQuery.data?.versions ?? []).length === 0 && (
                        <TableRow>
                          <TableCell
                            colSpan={4}
                            className="py-6 text-center text-xs text-muted-foreground"
                          >
                            暂无已发布版本
                          </TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            </div>
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}

export default TemplateStudioPage;
