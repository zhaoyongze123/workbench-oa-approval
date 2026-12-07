import { useState } from 'react';
import Form from '@rjsf/shadcn';
import type { RJSFSchema } from '@rjsf/utils';
import validator from '@rjsf/validator-ajv8';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { api, type PublishedTemplate } from '@/lib/api';
import { cn } from '@/lib/utils';

export function NewApprovalPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<PublishedTemplate | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [formData, setFormData] = useState<Record<string, unknown>>({});
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() =>
    crypto.randomUUID(),
  );

  const templatesQuery = useQuery({
    queryKey: ['templates'],
    queryFn: api.listTemplates,
  });

  const templates = templatesQuery.data?.templates ?? [];
  const activeTemplate = selected ?? templates[0] ?? null;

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
        <div className="space-y-2">
          {templates.map((tpl) => {
            const isSelected = activeTemplate?.id === tpl.id;
            return (
              <button
                key={tpl.id}
                type="button"
                data-testid={`tpl-card-${tpl.code}`}
                onClick={() => {
                  setSelected(tpl);
                  setFormData({});
                  setIdempotencyKey(crypto.randomUUID());
                  setSubmitError(null);
                }}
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
          })}
        </div>

        <Card>
          <CardHeader>
            <CardTitle>{activeTemplate?.name ?? '选择审批模板'}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {submitError && (
              <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {submitError}
              </div>
            )}
            {activeTemplate ? (
              <Form
                key={activeTemplate.versionId}
                schema={activeTemplate.formSchema as RJSFSchema}
                formData={formData}
                validator={validator}
                onChange={(evt) => {
                  setFormData((evt.formData ?? {}) as Record<string, unknown>);
                  if (submitError) {
                    setIdempotencyKey(crypto.randomUUID());
                    setSubmitError(null);
                  }
                }}
                onSubmit={({ formData: submitted }) =>
                  createMutation.mutate((submitted ?? {}) as Record<string, unknown>)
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
      </div>
    </div>
  );
}
