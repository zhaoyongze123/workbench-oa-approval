import { useRef, useState } from 'react';
import type { WidgetProps } from '@rjsf/utils';
import { useQuery } from '@tanstack/react-query';
import { Paperclip, UploadCloud } from 'lucide-react';
import { FileAttachmentList } from '@/components/files/FileAttachmentList';
import {
  type AttachmentMeta,
  getFileExtension,
} from '@/components/files/file-utils';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';

export type { AttachmentMeta };

function normalizeAttachments(value: unknown): AttachmentMeta[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is AttachmentMeta =>
      Boolean(item) &&
      typeof item === 'object' &&
      typeof (item as AttachmentMeta).name === 'string',
  );
}

export function AttachmentWidget(props: WidgetProps) {
  const { id, value, disabled, readonly, onChange } = props;
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const files = normalizeAttachments(value);
  const isDisabled = Boolean(disabled || readonly);

  const configQuery = useQuery({
    queryKey: ['attachment-config'],
    queryFn: api.getAttachmentConfig,
    staleTime: 60_000,
  });

  const maxSizeMb = configQuery.data?.maxSizeMb ?? 10;
  const allowedExtensions = configQuery.data?.allowedExtensions;

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || isDisabled) return;
    setUploading(true);
    setUploadError(null);
    try {
      const uploaded: AttachmentMeta[] = [];
      for (const f of Array.from(fileList)) {
        if (f.size <= 0) {
          throw new Error(`文件 "${f.name}" 为空文件`);
        }
        if (f.size > maxSizeMb * 1024 * 1024) {
          throw new Error(
            `文件 "${f.name}" 超过大小限制（最大 ${maxSizeMb} MB）`,
          );
        }
        const ext = getFileExtension(f.name);
        if (allowedExtensions && (!ext || !allowedExtensions.includes(ext))) {
          throw new Error(`不支持的文件类型：${ext || '未知'}`);
        }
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
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            void handleFiles(e.dataTransfer.files);
          }}
          className={`flex flex-wrap items-center justify-between gap-2 rounded-md border border-dashed px-3 py-2.5 transition-colors ${
            dragActive
              ? 'border-primary bg-primary/5'
              : 'border-border bg-muted/20'
          }`}
        >
          <input
            ref={inputRef}
            id={id}
            type="file"
            multiple
            accept={allowedExtensions?.join(',')}
            className="hidden"
            onChange={(e) => {
              void handleFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <UploadCloud className="h-4 w-4 shrink-0" />
            <span>
              拖拽文件到此处，或点击上传（支持图片/PDF/Word/Excel/CSV/文本，单文件最大{' '}
              {maxSizeMb}MB）
            </span>
          </div>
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
        </div>
      )}

      {uploadError && (
        <p className="text-xs text-destructive">{uploadError}</p>
      )}

      <FileAttachmentList
        files={files}
        onRemove={isDisabled ? undefined : (idx) => void removeAt(idx)}
        emptyText={isDisabled ? '暂无附件' : undefined}
      />
    </div>
  );
}
