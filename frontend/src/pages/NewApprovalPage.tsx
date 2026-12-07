import { useMemo, useState } from 'react';
import Form from '@rjsf/shadcn';
import type { RJSFSchema } from '@rjsf/utils';
import validator from '@rjsf/validator-ajv8';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, Search, UserCheck } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { RjsfDateWidget } from '@/components/RjsfDateWidget';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import { api, type DirectoryUser, type PublishedTemplate } from '@/lib/api';
import { cn } from '@/lib/utils';

interface FlowRulePreview {
  mode: 'all' | 'any';
  assigneeType?: 'users' | 'manager' | 'role';
  assigneeIds?: string[];
  assigneeRole?: string;
}

function hasFormContent(data: Record<string, unknown>): boolean {
  return Object.values(data).some(
    (v) => v !== undefined && v !== null && v !== '',
  );
}

export function NewApprovalPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<PublishedTemplate | null>(null);
  const [pendingSwitch, setPendingSwitch] = useState<PublishedTemplate | null>(
    null,
  );
  const [tplSearch, setTplSearch] = useState('');
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [formData, setFormData] = useState<Record<string, unknown>>({});
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() =>
    crypto.randomUUID(),
  );

  const templatesQuery = useQuery({
    queryKey: ['templates'],
    queryFn: api.listTemplates,
  });
  const usersQuery = useQuery({
    queryKey: ['users'],
    queryFn: api.listUsers,
  });

  const userMap = useMemo(
    () =>
      new Map<string, DirectoryUser>(
        (usersQuery.data?.users ?? []).map((u) => [u.id, u]),
      ),
    [usersQuery.data],
  );

  const templates = useMemo(
    () => templatesQuery.data?.templates ?? [],
    [templatesQuery.data],
  );
  const filteredTemplates = useMemo(() => {
    const q = tplSearch.trim().toLowerCase();
    if (!q) return templates;
    return templates.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q),
    );
  }, [templates, tplSearch]);

  const activeTemplate = selected ?? templates[0] ?? null;

  const flowEntries = useMemo(
    () =>
      Object.entries(
        (activeTemplate?.flowRules ?? {}) as Record<string, FlowRulePreview>,
      ),
    [activeTemplate],
  );

  const applyTemplateSwitch = (tpl: PublishedTemplate) => {
    setSelected(tpl);
    setFormData({});
    setIdempotencyKey(crypto.randomUUID());
    setSubmitError(null);
  };

  const handleSelectTemplate = (tpl: PublishedTemplate) => {
    if (tpl.id === activeTemplate?.id) return;
    if (hasFormContent(formData)) {
      setPendingSwitch(tpl);
      return;
    }
    applyTemplateSwitch(tpl);
  };

  const createMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) => {
      if (!activeTemplate) throw new Error('请选择审批模板');
      return api.createInstance({
        templateId: activeTemplate.id,
        formData: payload,
        idempotencyKey,
      });
    },
    onSuccess: async () => {
      setIdempotencyKey(crypto.randomUUID());
      await queryClient.invalidateQueries({ queryKey: ['instances'] });
      void navigate('/');
    },
    onError: (err) => setSubmitError(err.message),
  });

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold tracking-tight">发起审批</h1>

      <div className="grid gap-6 md:grid-cols-[280px_1fr]">
        <div className="space-y-3">
          <div className="relative">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="搜索审批模板…"
              value={tplSearch}
              onChange={(e) => setTplSearch(e.target.value)}
              className="pl-8"
            />
          </div>

          <div className="space-y-2">
            {filteredTemplates.length === 0 ? (
              <div className="rounded-lg border p-4 text-center text-xs text-muted-foreground">
                未找到匹配的审批模板
              </div>
            ) : (
              filteredTemplates.map((tpl) => {
                const isSelected = activeTemplate?.id === tpl.id;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    data-testid={`tpl-card-${tpl.code}`}
                    onClick={() => handleSelectTemplate(tpl)}
                    className={cn(
                      'w-full rounded-lg border p-3.5 text-left transition-colors cursor-pointer',
                      isSelected
                        ? 'border-foreground/25 bg-accent/70 shadow-2xs'
                        : 'bg-card hover:bg-muted/50',
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-sm font-medium">
                        <FileText className="h-4 w-4 text-muted-foreground" />
                        {tpl.name}
                      </span>
                      <Badge variant="secondary">v{tpl.versionNo}</Badge>
                    </div>
                    {tpl.description && (
                      <p className="mt-1.5 line-clamp-2 text-xs text-muted-foreground">
                        {tpl.description}
                      </p>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>

        <div className="space-y-5">
          <Card>
            <CardHeader>
              <CardTitle>{activeTemplate?.name ?? '选择审批模板'}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {submitError && (
                <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                  提交审批失败：{submitError}（请检查填写内容后重试）
                </div>
              )}
              {activeTemplate ? (
                <Form
                  key={activeTemplate.versionId}
                  schema={activeTemplate.formSchema as RJSFSchema}
                  formData={formData}
                  validator={validator}
                  widgets={{ date: RjsfDateWidget, DateWidget: RjsfDateWidget }}
                  onChange={(evt) => {
                    setFormData((evt.formData ?? {}) as Record<string, unknown>);
                    if (submitError) {
                      setIdempotencyKey(crypto.randomUUID());
                      setSubmitError(null);
                    }
                  }}
                  onSubmit={({ formData: submitted }) =>
                    createMutation.mutate(
                      (submitted ?? {}) as Record<string, unknown>,
                    )
                  }
                >
                  <div className="pt-2">
                    <Button
                      type="submit"
                      data-testid="submit-approval-btn"
                      disabled={createMutation.isPending}
                    >
                      {createMutation.isPending ? '提交中…' : '提交审批'}
                    </Button>
                  </div>
                </Form>
              ) : (
                <p className="text-sm text-muted-foreground">暂无可用模板</p>
              )}
            </CardContent>
          </Card>

          {activeTemplate && flowEntries.length > 0 && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-sm font-semibold">
                  <UserCheck className="h-4 w-4 text-muted-foreground" />
                  审批流程预览
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="relative pl-5 space-y-3 before:absolute before:left-1.5 before:top-2 before:bottom-2 before:w-px before:bg-border">
                  {flowEntries.map(([stageId, rule], idx) => {
                    const approverLabel =
                      rule.assigneeType === 'manager'
                        ? '直属主管'
                        : rule.assigneeType === 'role'
                          ? `角色：${rule.assigneeRole ?? '未指定'}`
                          : (rule.assigneeIds ?? [])
                              .map((id) => userMap.get(id)?.displayName ?? id)
                              .join('、') || '指定成员';
                    return (
                      <div key={stageId} className="relative flex items-center justify-between gap-2 text-sm">
                        <span className="absolute -left-5 top-1.5 h-2.5 w-2.5 rounded-full border-2 border-background bg-foreground/70" />
                        <div className="min-w-0">
                          <span className="font-medium">
                            第 {idx + 1} 级 · {stageId}
                          </span>
                          <Separator orientation="vertical" className="mx-2 inline-block h-3" />
                          <span className="text-xs text-muted-foreground">
                            {approverLabel}
                          </span>
                        </div>
                        <Badge variant="outline" className="shrink-0 text-[11px]">
                          {rule.mode === 'all' ? '会签' : '或签'}
                        </Badge>
                      </div>
                    );
                  })}
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(pendingSwitch)}
        onOpenChange={(open) => !open && setPendingSwitch(null)}
        title="切换审批模板"
        description="当前表单已填写内容，切换模板将清空已填数据，确认继续吗？"
        confirmLabel="确认切换"
        onConfirm={() => {
          if (pendingSwitch) applyTemplateSwitch(pendingSwitch);
          setPendingSwitch(null);
        }}
      />
    </div>
  );
}
