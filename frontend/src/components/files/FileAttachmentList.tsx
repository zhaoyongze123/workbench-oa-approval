import { useState } from 'react';
import {
  Download,
  Eye,
  FileArchive,
  FileSpreadsheet,
  FileType2,
  FileText,
  Image as ImageIcon,
  Trash2,
} from 'lucide-react';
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
    return <ImageIcon className="h-4 w-4 shrink-0 text-muted-foreground" />;
  }
  if (category === 'excel' || category === 'csv') {
    return <FileSpreadsheet className="h-4 w-4 shrink-0 text-muted-foreground" />;
  }
  if (category === 'word') {
    return <FileType2 className="h-4 w-4 shrink-0 text-muted-foreground" />;
  }
  if (category === 'other') {
    return <FileArchive className="h-4 w-4 shrink-0 text-muted-foreground" />;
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
      <div className="space-y-1">
        {files.map((file, idx) => {
          const category = getFileCategory(file.name, file.type);
          return (
            <div
              key={`${file.id ?? file.name}-${idx}`}
              className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-md px-3 py-2 text-xs hover:bg-muted/40"
            >
              <div className="flex min-w-0 flex-1 items-start gap-2">
                <FileCategoryIcon name={file.name} type={file.type} />
                <div className="min-w-0 flex-1">
                  <button
                    type="button"
                    disabled={!file.id}
                    onClick={() => file.id && setPreviewIdx(idx)}
                    className="block w-full break-all text-left font-medium text-foreground hover:text-foreground hover:underline disabled:cursor-default disabled:no-underline"
                  >
                    {file.name}
                  </button>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                    <span>{getFileCategoryLabel(category)}</span>
                    {typeof file.size === 'number' && (
                      <span className="tabular-nums">{formatFileSize(file.size)}</span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex min-w-0 flex-wrap items-center gap-1">
                {file.id && (
                  <>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 gap-1 px-2 text-muted-foreground hover:text-foreground"
                      onClick={() => setPreviewIdx(idx)}
                      aria-label={`预览 ${file.name}`}
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>预览</span>
                    </Button>
                    <Button
                      asChild
                      variant="ghost"
                      size="sm"
                      className="h-7 gap-1 px-2 text-muted-foreground hover:text-foreground"
                    >
                      <a
                        href={api.getAttachmentUrl(file.id)}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`下载 ${file.name}`}
                      >
                        <Download data-oa-icon-motion="down" className="h-3.5 w-3.5" />
                        <span>下载</span>
                      </a>
                    </Button>
                  </>
                )}
                {onRemove && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 gap-1 px-2 text-muted-foreground hover:text-destructive"
                    onClick={() => onRemove(idx)}
                    aria-label={`移除 ${file.name}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>移除</span>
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
