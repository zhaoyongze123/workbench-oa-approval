import { useDirtyNavigation } from '@/lib/view-state';
import { useSessionViewState } from '@/lib/view-state';
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Layers, Power, Search } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { EmptyState } from '@/components/composite/EmptyState';
import { FormDialog } from '@/components/composite/FormDialog';
import {
  CopyAnimatedIcon,
  PlusAnimatedIcon,
  SlidersAnimatedIcon,
} from '@/components/motion';
import { PresenceSlide, SegmentedFilter } from '@/components/motion/MotionPrimitives';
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { api, type AdminTemplate } from '@/lib/api';
import { cn } from '@/lib/utils';

const DEFAULT_TEMPLATE_CATEGORIES = [
  '人事行政',
  '财务管理',
  '采购管理',
  '法务综合',
  '通用',
];

export function TemplatesListPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [search, setSearch] = useSessionViewState('templateslist:search', '');
  const [categoryFilter, setCategoryFilter] = useSessionViewState('templateslist:categoryFilter', 'all');
  const [createOpen, setCreateOpen] = useState(false);
  const [createdDestination, setCreatedDestination] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [newCode, setNewCode] = useState('');
  const [newCategory, setNewCategory] = useState('通用');
  const [newDescription, setNewDescription] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const templatesQuery = useQuery({
    queryKey: ['admin-templates'],
    queryFn: api.listAdminTemplates,
  });

  const duplicateMutation = useMutation({
    mutationFn: (id: string) => api.duplicateTemplate(id),
    onSuccess: async () => {
      toast.success('已复制生成新模板');
      await queryClient.invalidateQueries({ queryKey: ['admin-templates'] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : '复制失败');
    },
  });

  const statusMutation = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      api.setTemplateStatus(id, enabled),
    onSuccess: async (_, vars) => {
      toast.success(vars.enabled ? '模板已启用' : '模板已停用');
      await queryClient.invalidateQueries({ queryKey: ['admin-templates'] });
      await queryClient.invalidateQueries({ queryKey: ['templates'] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : '状态切换失败');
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
      toast.success('模板已创建，正在进入设计器');
      setCreatedDestination(`/templates/${created.id}/studio`);
    },
    onError: (err) => {
      setCreateError(err instanceof Error ? err.message : '创建失败');
    },
  });

  useDirtyNavigation(createOpen && Boolean(newName.trim() || newCode.trim() || newDescription.trim()), createMutation.isPending);
  useEffect(() => {
    if (createdDestination && !createMutation.isPending) void navigate(createdDestination);
  }, [createdDestination, createMutation.isPending, navigate]);

  const templates = useMemo(
    () => templatesQuery.data?.templates ?? [],
    [templatesQuery.data],
  );

  const filterCategories = useMemo(() => {
    const present = Array.from(
      new Set(
        templates
          .map((t) => (t.category || '').trim())
          .filter((c): c is string => Boolean(c)),
      ),
    );
    const list = present.length > 0 ? present : DEFAULT_TEMPLATE_CATEGORIES;
    return [
      { value: 'all', label: '全部分类' },
      ...list.map((c) => ({ value: c, label: c })),
    ];
  }, [templates]);

  const createCategoryOptions = useMemo(() => {
    const merged = new Set(DEFAULT_TEMPLATE_CATEGORIES);
    for (const tpl of templates) {
      const cat = (tpl.category || '').trim();
      if (cat) merged.add(cat);
    }
    return Array.from(merged);
  }, [templates]);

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
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold tracking-tight">审批模板管理</h1>

        <Button
          size="sm"
          className="gap-1.5"
          onClick={() => {
            setCreateError(null);
            setShowAdvanced(false);
            setCreateOpen(true);
          }}
        >
          <PlusAnimatedIcon className="h-4 w-4" />
          新建模板
        </Button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedFilter
          layoutId="templates-category-pill"
          value={categoryFilter}
          options={filterCategories}
          onChange={setCategoryFilter}
          ariaLabel="模板分类筛选"
        />
        <div className="group/search relative w-64">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground transition-[color,transform] duration-[var(--motion-fast)] ease-[var(--ease-out-expo)] group-focus-within/search:scale-105 group-focus-within/search:text-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索模板名称或说明…"
            className="h-9 pl-8 text-sm"
          />
        </div>
      </div>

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
                <TableCell
                  colSpan={6}
                  className="py-10 text-center text-sm text-muted-foreground"
                >
                  加载模板列表中...
                </TableCell>
              </TableRow>
            ) : filtered.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="p-0">
                  <EmptyState
                    icon={<Layers className="h-5 w-5" />}
                    title="暂无匹配的审批模板"
                    description="尝试调整搜索条件，或点击右上角「新建模板」创建业务审批流。"
                  />
                </TableCell>
              </TableRow>
            ) : (
              filtered.map((tpl, idx) => (
                <TableRow
                  key={`${categoryFilter}-${tpl.id}`}
                  className="oa-motion-row-in"
                  style={
                    {
                      '--oa-row-delay': `${Math.min(idx * 28, 180)}ms`,
                    } as React.CSSProperties
                  }
                >
                  <TableCell>
                    <div className="font-medium text-foreground">{tpl.name}</div>
                    <div className="line-clamp-1 text-xs text-muted-foreground">
                      {tpl.description || '暂无说明'}
                    </div>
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
                    <Badge
                      variant={tpl.enabled ? 'success' : 'secondary'}
                      className="gap-1.5"
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          'h-1.5 w-1.5 rounded-full',
                          tpl.enabled
                            ? 'bg-emerald-500'
                            : 'bg-muted-foreground/60',
                        )}
                      />
                      {tpl.enabled ? '已启用' : '已停用'}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex items-center justify-end gap-1.5">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className={cn(
                          'h-8 gap-1 px-2 text-xs text-muted-foreground',
                          tpl.enabled
                            ? 'hover:text-destructive'
                            : 'hover:text-emerald-600 dark:hover:text-emerald-400',
                        )}
                        disabled={statusMutation.isPending}
                        onClick={() =>
                          statusMutation.mutate({
                            id: tpl.id,
                            enabled: !tpl.enabled,
                          })
                        }
                      >
                        <Power className="h-3.5 w-3.5" />
                        {tpl.enabled ? '停用' : '启用'}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-8 gap-1 text-xs"
                        disabled={duplicateMutation.isPending}
                        onClick={() => duplicateMutation.mutate(tpl.id)}
                      >
                        <CopyAnimatedIcon className="h-3.5 w-3.5" />
                        复制
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-8 gap-1 text-xs"
                        onClick={() => void navigate(`/templates/${tpl.id}/studio`)}
                      >
                        <SlidersAnimatedIcon className="h-3.5 w-3.5" />
                        进入设计
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
      </Table>

      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Layers className="h-3.5 w-3.5" />
        <span>共 {templates.length} 个审批模板</span>
      </div>

      <FormDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        title="新建审批模板"
        description="填写模板基础信息后将自动进入表单与流程设计器。"
        size="sm"
        submitLabel="创建并进入设计器"
        submitting={createMutation.isPending}
        submitDisabled={!newName.trim()}
        onSubmit={() => createMutation.mutate()}
      >
        <div className="space-y-4 text-sm">
          <div className="space-y-1.5">
            <label className="text-xs font-medium">模板名称</label>
            <Input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="例如：出差申请"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium">所属分类</label>
            <Select value={newCategory} onValueChange={setNewCategory}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {createCategoryOptions.map((cat) => (
                  <SelectItem key={cat} value={cat}>
                    {cat}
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
          <div className="rounded-md border bg-muted/20 px-3 py-2 text-xs">
            <button
              type="button"
              aria-expanded={showAdvanced}
              onClick={() => setShowAdvanced((v) => !v)}
              className="flex w-full cursor-pointer items-center justify-between font-medium text-muted-foreground transition-colors duration-150 hover:text-foreground"
            >
              <span>高级选项（可选）</span>
              <ChevronDown
                data-oa-icon-static="true"
                className={cn(
                  'h-3.5 w-3.5 transition-transform duration-[var(--motion-normal)] ease-[var(--ease-spring-glide)]',
                  showAdvanced && 'rotate-180',
                )}
              />
            </button>
            <PresenceSlide show={showAdvanced}>
              <div className="mt-2 space-y-1.5 pt-1">
                <label className="text-xs font-medium">自定义标识（留空自动生成）</label>
                <Input
                  value={newCode}
                  onChange={(e) => setNewCode(e.target.value)}
                  placeholder="例如：business_trip"
                />
              </div>
            </PresenceSlide>
          </div>
          {createError && (
            <p
              key={createError}
              role="alert"
              className="oa-motion-error-shake text-xs text-destructive"
            >
              {createError}
            </p>
          )}
        </div>
      </FormDialog>
    </div>
  );
}
