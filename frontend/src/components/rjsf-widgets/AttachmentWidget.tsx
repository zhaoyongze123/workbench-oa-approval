import { useRef } from 'react';
import type { WidgetProps } from '@rjsf/utils';
import { FileText, Paperclip, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';

export interface AttachmentMeta {
  name: string;
  size: number;
  type: string;
}

function normalizeAttachments(value: unknown): AttachmentMeta[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is AttachmentMeta =>
      Boolean(item) &&
      typeof item === 'object' &&
      typeof (item as AttachmentMeta).name === 'string',
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function AttachmentWidget(props: WidgetProps) {
  const { id, value, disabled, readonly, onChange } = props;
  const inputRef = useRef<HTMLInputElement | null>(null);
  const files = normalizeAttachments(value);
  const isDisabled = Boolean(disabled || readonly);

  const handleFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const added: AttachmentMeta[] = Array.from(fileList).map((f) => ({
      name: f.name,
      size: f.size,
      type: f.type || 'application/octet-stream',
    }));
    const next = [...files, ...added];
    onChange(next);
  };

  const removeAt = (idx: number) => {
    const next = files.filter((_, i) => i !== idx);
    onChange(next.length > 0 ? next : undefined);
  };

  return (
    <div className="space-y-2">
      {!isDisabled && (
        <div className="flex items-center gap-2">
          <input
            ref={inputRef}
            id={id}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              handleFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => inputRef.current?.click()}
            className="gap-1.5"
          >
            <Paperclip className="h-3.5 w-3.5" />
            添加附件
          </Button>
          <span className="text-xs text-muted-foreground">
            支持多文件上传（记录文件元信息）
          </span>
        </div>
      )}

      {files.length > 0 ? (
        <div className="divide-y rounded-md border bg-muted/20">
          {files.map((file, idx) => (
            <div
              key={`${file.name}-${idx}`}
              className="flex items-center justify-between px-3 py-2 text-xs"
            >
              <div className="flex min-w-0 items-center gap-2">
                <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate font-medium">{file.name}</span>
                <span className="shrink-0 text-muted-foreground">
                  {formatBytes(file.size)}
                </span>
              </div>
              {!isDisabled && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-6 w-6 p-0 text-muted-foreground hover:text-destructive"
                  onClick={() => removeAt(idx)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>
          ))}
        </div>
      ) : (
        isDisabled && (
          <p className="text-xs text-muted-foreground">暂无附件</p>
        )
      )}
    </div>
  );
}
