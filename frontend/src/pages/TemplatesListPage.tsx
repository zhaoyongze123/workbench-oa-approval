import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Layers, Plus, Search, SlidersHorizontal } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { api, type AdminTemplate } from '@/lib/api';

const CATEGORIES = [
  { value: 'all', label: '全部分类' },
  { value: '人事行政', label: '人事行政' },
  { value: '财务管理', label: '财务管理' },
  { value: '采购资产', label: '采购资产' },
  { value: '法务综合', label: '法务综合' },
  { value: '通用', label: '通用' },
];

export function TemplatesListPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newCode, setNewCode] = useState('');
  const [newCategory, setNewCategory] = useState('通用');
  const [newDescription, setNewDescription] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);

  const templatesQuery = useQuery({
    queryKey: ['admin-templates'],
    queryFn: api.listAdminTemplates,
  });

  const duplicateMutation = useMutation({
    mutationFn: (id: string) => api.duplicateTemplate(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['admin-templates'] });
    },
  });

  const statusMutation = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      api.setTemplateStatus(id, enabled),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['admin-templates'] });
      await queryClient.invalidateQueries({ queryKey: ['templates'] });
    },
  });

  const createMutation = useMutation({
    mutationFn: async () => {
      const code = newCode.trim() || `tpl_${Date.now()}`;
      const name = newName.trim();
      if (!name) throw new Error('请输入模板名称');
      return api.saveTemplate({
        code,
        name,
        description: newDescription.trim(),
        category: newCategory,
        formSchema: {
          type: 'object',
          properties: {
            reason: {
              type: 'string',
              title: '申请事由',
              'x-oa': { controlType: 'textarea' },
            },
          },
          required: ['reason'],
        },
        uiSchema: {
          reason: { 'ui:widget': 'textarea', 'ui:placeholder': '请输入申请事由' },
          'ui:order': ['reason', '*'],
        },
        flowDefinition: {
          schemaVersion: 2,
          nodes: [
            {
              id: 'start_0',
              kind: 'start',
              data: { title: '发起人' },
            },
            {
              id: 'stage_manager',
              kind: 'approval',
              data: {
                title: '直属主管审批',
                mode: 'any',
                assigneeType: 'manager',
                emptyApproverPolicy: 'admin',
              },
            },
            {
              id: 'end_0',
              kind: 'end',
              data: { title: '流程结束' },
            },
          ],
        },
      });
    },
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: ['admin-templates'] });
      setCreateOpen(false);
      setNewName('');
      setNewCode('');
      setNewDescription('');
      setCreateError(null);
      void navigate(`/templates/${created.id}/studio`);
    },
    onError: (err) => {
      setCreateError(err instanceof Error ? err.message : '创建失败');
    },
  });

  const templates = useMemo(
    () => templatesQuery.data?.templates ?? [],
    [templatesQuery.data],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return templates.filter((t) => {
      if (categoryFilter !== 'all' && t.category !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.code.toLowerCase().includes(q) ||
        (t.description ?? '').toLowerCase().includes(q)
      );
    });
  }, [templates, search, categoryFilter]);

  const countFields = (tpl: AdminTemplate) => {
    const props = (tpl.formSchema?.properties ?? {}) as Record<string, unknown>;
    return Object.keys(props).length;
  };

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold tracking-tight">审批模板管理</h1>

        <Sheet open={createOpen} onOpenChange={setCreateOpen}>
          <SheetTrigger asChild>
            <Button size="sm" className="gap-1.5">
              <Plus className="h-4 w-4" />
              新建模板
            </Button>
          </SheetTrigger>
          <SheetContent>
            <SheetHeader>
              <SheetTitle>新建审批模板</SheetTitle>
            </SheetHeader>
            <div className="mt-5 space-y-4 text-sm">
              <div className="space-y-1.5">
                <label className="text-xs font-medium">模板名称</label>
                <Input
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="例如：出差申请"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium">模板编码（可选）</label>
                <Input
                  value={newCode}
                  onChange={(e) => setNewCode(e.target.value)}
                  placeholder="例如：business_trip"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium">所属分类</label>
                <Select value={newCategory} onValueChange={setNewCategory}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CATEGORIES.filter((c) => c.value !== 'all').map((c) => (
                      <SelectItem key={c.value} value={c.value}>
                        {c.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium">模板说明</label>
                <Input
                  value={newDescription}
                  onChange={(e) => setNewDescription(e.target.value)}
                  placeholder="适用场景说明"
                />
              </div>
              {createError && (
                <p className="text-xs text-destructive">{createError}</p>
              )}
              <Button
                className="w-full"
                disabled={createMutation.isPending}
                onClick={() => createMutation.mutate()}
              >
                {createMutation.isPending ? '创建中...' : '创建并进入设计器'}
              </Button>
            </div>
          </SheetContent>
        </Sheet>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {CATEGORIES.map((cat) => (
            <Button
              key={cat.value}
              type="button"
              size="sm"
              variant={categoryFilter === cat.value ? 'secondary' : 'ghost'}
              className="h-8 text-xs"
              onClick={() => setCategoryFilter(cat.value)}
            >
              {cat.label}
            </Button>
          ))}
        </div>
        <div className="relative w-64">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索模板名称或编码..."
            className="h-9 pl-8 text-sm"
          />
        </div>
      </div>

      <div className="rounded-lg border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>模板名称</TableHead>
              <TableHead>分类</TableHead>
              <TableHead>字段数</TableHead>
              <TableHead>版本状态</TableHead>
              <TableHead>启停状态</TableHead>
              <TableHead className="text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {templatesQuery.isLoading ? (
              <TableRow>
                <TableCell colSpan={6} className="py-10 text-center text-sm text-muted-foreground">
                  加载模板列表中...
                </TableCell>
              </TableRow>
            ) : filtered.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="py-10 text-center text-sm text-muted-foreground">
                  暂无匹配的审批模板
                </TableCell>
              </TableRow>
            ) : (
              filtered.map((tpl) => (
                <TableRow key={tpl.id}>
                  <TableCell>
                    <div className="font-medium text-foreground">{tpl.name}</div>
                    <div className="text-xs text-muted-foreground">{tpl.code}</div>
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline" className="font-normal">
                      {tpl.category || '通用审批'}
                    </Badge>
                  </TableCell>
                  <TableCell className="tabular-nums text-muted-foreground">
                    {countFields(tpl)} 项
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={tpl.latestVersionNo > 0 ? 'secondary' : 'outline'}
                    >
                      {tpl.latestVersionNo > 0
                        ? `v${tpl.latestVersionNo} 已发布`
                        : '草稿'}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-xs"
                      disabled={statusMutation.isPending}
                      onClick={() =>
                        statusMutation.mutate({
                          id: tpl.id,
                          enabled: !tpl.enabled,
                        })
                      }
                    >
                      <Badge variant={tpl.enabled ? 'default' : 'secondary'}>
                        {tpl.enabled ? '已启用' : '已停用'}
                      </Badge>
                    </Button>
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-8 gap-1 text-xs"
                        disabled={duplicateMutation.isPending}
                        onClick={() => duplicateMutation.mutate(tpl.id)}
                      >
                        <Copy className="h-3.5 w-3.5" />
                        复制
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-8 gap-1 text-xs"
                        onClick={() => void navigate(`/templates/${tpl.id}/studio`)}
                      >
                        <SlidersHorizontal className="h-3.5 w-3.5" />
                        进入设计
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Layers className="h-3.5 w-3.5" />
        <span>共 {templates.length} 个审批模板</span>
      </div>
    </div>
  );
}
