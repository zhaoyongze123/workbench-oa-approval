import { useRef, useState } from 'react';
import type { WidgetProps } from '@rjsf/utils';
import { Download, FileText, Paperclip, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';

export interface AttachmentMeta {
  id?: string;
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
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const files = normalizeAttachments(value);
  const isDisabled = Boolean(disabled || readonly);

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setUploading(true);
    setUploadError(null);
    try {
      const uploaded: AttachmentMeta[] = [];
      for (const f of Array.from(fileList)) {
        const meta = await api.uploadAttachment(f);
        uploaded.push(meta);
      }
      onChange([...files, ...uploaded]);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : '附件上传失败');
    } finally {
      setUploading(false);
    }
  };

  const removeAt = async (idx: number) => {
    const target = files[idx];
    const next = files.filter((_, i) => i !== idx);
    onChange(next.length > 0 ? next : undefined);
    if (target?.id) {
      await api.deleteAttachment(target.id).catch(() => undefined);
    }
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
              void handleFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={uploading}
            onClick={() => inputRef.current?.click()}
            className="gap-1.5"
          >
            <Paperclip className="h-3.5 w-3.5" />
            {uploading ? '上传中...' : '添加附件'}
          </Button>
          <span className="text-xs text-muted-foreground">
            支持 PDF/图片/Office 文档（最大 10MB）
          </span>
        </div>
      )}

      {uploadError && (
        <p className="text-xs text-destructive">{uploadError}</p>
      )}

      {files.length > 0 ? (
        <div className="divide-y rounded-md border bg-muted/20">
          {files.map((file, idx) => (
            <div
              key={`${file.id ?? file.name}-${idx}`}
              className="flex items-center justify-between px-3 py-2 text-xs"
            >
              <div className="flex min-w-0 items-center gap-2">
                <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate font-medium">{file.name}</span>
                <span className="shrink-0 text-muted-foreground">
                  {formatBytes(file.size)}
                </span>
              </div>
              <div className="flex items-center gap-1">
                {file.id && (
                  <a
                    href={`/api/attachments/${file.id}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:text-foreground"
                    title="下载附件"
                  >
                    <Download className="h-3.5 w-3.5" />
                  </a>
                )}
                {!isDisabled && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-6 w-6 p-0 text-muted-foreground hover:text-destructive"
                    onClick={() => void removeAt(idx)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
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
