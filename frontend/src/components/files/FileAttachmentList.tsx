import { useState } from 'react';
import {
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Trash2,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { FilePreviewDialog } from './FilePreviewDialog';
import {
  type AttachmentMeta,
  formatFileSize,
  getFileCategory,
  getFileCategoryLabel,
} from './file-utils';

interface FileAttachmentListProps {
  files: AttachmentMeta[];
  onRemove?: (index: number) => void;
  emptyText?: string;
}

function FileCategoryIcon({ name, type }: { name: string; type?: string }) {
  const category = getFileCategory(name, type);
  if (category === 'image') {
    return <ImageIcon className="h-4 w-4 shrink-0 text-primary" />;
  }
  if (category === 'excel' || category === 'csv') {
    return <FileSpreadsheet className="h-4 w-4 shrink-0 text-success" />;
  }
  return <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />;
}

export function FileAttachmentList({
  files,
  onRemove,
  emptyText,
}: FileAttachmentListProps) {
  const [previewIdx, setPreviewIdx] = useState<number | null>(null);

  if (files.length === 0) {
    return emptyText ? (
      <p className="text-xs text-muted-foreground">{emptyText}</p>
    ) : null;
  }

  return (
    <>
      <div className="divide-y rounded-md border bg-muted/20">
        {files.map((file, idx) => {
          const category = getFileCategory(file.name, file.type);
          return (
            <div
              key={`${file.id ?? file.name}-${idx}`}
              className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
            >
              <div className="flex min-w-0 items-center gap-2">
                <FileCategoryIcon name={file.name} type={file.type} />
                <button
                  type="button"
                  disabled={!file.id}
                  onClick={() => file.id && setPreviewIdx(idx)}
                  className="truncate text-left font-medium hover:text-primary hover:underline disabled:cursor-default disabled:no-underline"
                >
                  {file.name}
                </button>
                <Badge variant="outline" className="shrink-0 text-[10px]">
                  {getFileCategoryLabel(category)}
                </Badge>
                {typeof file.size === 'number' && (
                  <span className="shrink-0 text-muted-foreground tabular-nums">
                    {formatFileSize(file.size)}
                  </span>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-1">
                {file.id && (
                  <>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-6 w-6 p-0 text-muted-foreground hover:text-foreground"
                      onClick={() => setPreviewIdx(idx)}
                      title="在线预览"
                      aria-label={`预览 ${file.name}`}
                    >
                      <Eye className="h-3.5 w-3.5" />
                    </Button>
                    <a
                      href={api.getAttachmentUrl(file.id)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:text-foreground"
                      title="下载附件"
                      aria-label={`下载 ${file.name}`}
                    >
                      <Download className="h-3.5 w-3.5" />
                    </a>
                  </>
                )}
                {onRemove && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-6 w-6 p-0 text-muted-foreground hover:text-destructive"
                    onClick={() => onRemove(idx)}
                    title="移除附件"
                    aria-label={`移除 ${file.name}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <FilePreviewDialog
        files={files}
        activeIndex={previewIdx}
        onActiveIndexChange={setPreviewIdx}
      />
    </>
  );
}
