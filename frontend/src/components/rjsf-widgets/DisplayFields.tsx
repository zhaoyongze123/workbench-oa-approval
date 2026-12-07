import type { FieldProps } from '@rjsf/utils';
import { Info } from 'lucide-react';
import { Separator } from '@/components/ui/separator';

export function DividerField(props: FieldProps) {
  const { schema } = props;
  return (
    <div className="space-y-1.5 pt-2">
      <div className="flex items-center gap-2">
        <span className="text-xs font-semibold tracking-wide text-foreground">
          {schema.title || '分组'}
        </span>
        <Separator className="flex-1" />
      </div>
      {schema.description && (
        <p className="text-xs text-muted-foreground">{schema.description}</p>
      )}
    </div>
  );
}

export function NoteField(props: FieldProps) {
  const { schema } = props;
  return (
    <div className="flex items-start gap-2 rounded-md border bg-muted/40 px-3 py-2.5 text-xs text-muted-foreground">
      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
      <div className="space-y-0.5">
        {schema.title && (
          <div className="font-medium text-foreground">{schema.title}</div>
        )}
        <div>{schema.description || '填写说明文字'}</div>
      </div>
    </div>
  );
}
