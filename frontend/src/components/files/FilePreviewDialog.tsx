import { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileWarning,
  Loader2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api, getDevUserId } from '@/lib/api';
import {
  type AttachmentMeta,
  formatFileSize,
  getFileCategory,
  getFileCategoryLabel,
  parseCsvRows,
} from './file-utils';

interface FilePreviewDialogProps {
  files: AttachmentMeta[];
  activeIndex: number | null;
  onActiveIndexChange: (index: number | null) => void;
}

type PreviewPayload =
  | { kind: 'blob-url'; url: string; mode: 'image' | 'pdf' }
  | { kind: 'text'; text: string }
  | { kind: 'csv'; rows: string[][]; truncated: boolean }
  | { kind: 'word'; html: string }
  | {
      kind: 'excel';
      sheets: Array<{ name: string; rows: string[][]; truncated: boolean }>;
    }
  | { kind: 'unsupported' };

const MAX_TABLE_ROWS = 200;

export function FilePreviewDialog({
  files,
  activeIndex,
  onActiveIndexChange,
}: FilePreviewDialogProps) {
  const open = activeIndex !== null && Boolean(files[activeIndex]);
  const file = activeIndex !== null ? files[activeIndex] : undefined;
  const category = file ? getFileCategory(file.name, file.type) : 'other';

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [payload, setPayload] = useState<PreviewPayload | null>(null);
  const [zoomState, setZoomState] = useState<{
    index: number | null;
    zoom: number;
  }>({ index: null, zoom: 100 });
  const zoom = zoomState.index === activeIndex ? zoomState.zoom : 100;
  const updateZoom = (delta: number) =>
    setZoomState((prev) => {
      const base = prev.index === activeIndex ? prev.zoom : 100;
      return {
        index: activeIndex,
        zoom: Math.min(200, Math.max(50, base + delta)),
      };
    });

  useEffect(() => {
    if (!open || !file?.id || category === 'other') {
      return;
    }

    let cancelled = false;
    let objectUrl: string | null = null;

    const loadPreview = async () => {
      await Promise.resolve();
      if (cancelled) return;
      setLoading(true);
      setError(null);
      setPayload(null);
      try {
        const res = await fetch(
          api.getAttachmentUrl(file.id!, {
            inline: category === 'image' || category === 'pdf',
          }),
          { headers: { 'x-dev-user-id': getDevUserId() } },
        );
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as {
            message?: string;
          };
          throw new Error(body.message || `加载失败 (${res.status})`);
        }

        if (category === 'image' || category === 'pdf') {
          const blob = await res.blob();
          objectUrl = URL.createObjectURL(blob);
          if (!cancelled) {
            setPayload({ kind: 'blob-url', url: objectUrl, mode: category });
          }
          return;
        }

        if (category === 'text') {
          const text = await res.text();
          if (!cancelled) {
            setPayload({ kind: 'text', text });
          }
          return;
        }

        if (category === 'csv') {
          const text = await res.text();
          const allRows = parseCsvRows(text);
          if (!cancelled) {
            setPayload({
              kind: 'csv',
              rows: allRows.slice(0, MAX_TABLE_ROWS),
              truncated: allRows.length > MAX_TABLE_ROWS,
            });
          }
          return;
        }

        const buffer = await res.arrayBuffer();

        if (category === 'word') {
          const [{ default: mammoth }, { default: DOMPurify }] =
            await Promise.all([import('mammoth'), import('dompurify')]);
          const result = await mammoth.convertToHtml({ arrayBuffer: buffer });
          const cleanHtml = DOMPurify.sanitize(result.value);
          if (!cancelled) {
            setPayload({ kind: 'word', html: cleanHtml });
          }
          return;
        }

        if (category === 'excel') {
          const XLSX = await import('xlsx');
          const workbook = XLSX.read(buffer, { type: 'array' });
          const sheets = workbook.SheetNames.map((name) => {
            const sheet = workbook.Sheets[name];
            const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
              header: 1,
              defval: '',
            });
            const normalized = rawRows.slice(0, MAX_TABLE_ROWS).map((row) =>
              (Array.isArray(row) ? row : []).map((cell) =>
                cell == null ? '' : String(cell),
              ),
            );
            return {
              name,
              rows: normalized,
              truncated: rawRows.length > MAX_TABLE_ROWS,
            };
          });
          if (!cancelled) {
            setPayload({ kind: 'excel', sheets });
          }
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : '附件预览失败');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void loadPreview();

    return () => {
      cancelled = true;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [open, file?.id, category]);

  const canPrev = activeIndex !== null && activeIndex > 0;
  const canNext = activeIndex !== null && activeIndex < files.length - 1;

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onActiveIndexChange(null);
      }}
    >
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
            <div className="flex min-w-0 items-center gap-2">
              <DialogTitle className="truncate text-base">
                {file?.name ?? '附件预览'}
              </DialogTitle>
              <Badge variant="outline">{getFileCategoryLabel(category)}</Badge>
              {typeof file?.size === 'number' && (
                <span className="text-xs text-muted-foreground">
                  {formatFileSize(file.size)}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              {files.length > 1 && activeIndex !== null && (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 px-2"
                    disabled={!canPrev}
                    onClick={() => onActiveIndexChange(activeIndex - 1)}
                    aria-label="上一个附件"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </Button>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {activeIndex + 1} / {files.length}
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 px-2"
                    disabled={!canNext}
                    onClick={() => onActiveIndexChange(activeIndex + 1)}
                    aria-label="下一个附件"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </Button>
                </>
              )}
              {category === 'image' && (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 px-2"
                    disabled={zoom <= 50}
                    onClick={() => updateZoom(-25)}
                    aria-label="缩小"
                  >
                    <ZoomOut className="h-3.5 w-3.5" />
                  </Button>
                  <span className="w-10 text-center text-xs text-muted-foreground tabular-nums">
                    {zoom}%
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 px-2"
                    disabled={zoom >= 200}
                    onClick={() => updateZoom(25)}
                    aria-label="放大"
                  >
                    <ZoomIn className="h-3.5 w-3.5" />
                  </Button>
                </>
              )}
              {file?.id && (
                <Button asChild variant="outline" size="sm" className="h-7 gap-1">
                  <a
                    href={api.getAttachmentUrl(file.id)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    下载
                  </a>
                </Button>
              )}
            </div>
          </div>
        </DialogHeader>

        <div className="min-h-[320px] max-h-[70vh] overflow-auto rounded-md border bg-muted/20 p-3">
          {loading && (
            <div className="flex h-64 items-center justify-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              正在加载预览...
            </div>
          )}

          {!loading && error && (
            <div className="flex h-64 flex-col items-center justify-center gap-2 text-sm text-destructive">
              <FileWarning className="h-8 w-8" />
              <p>{error}</p>
            </div>
          )}

          {!loading && !error && payload?.kind === 'blob-url' && payload.mode === 'image' && (
            <div className="flex min-h-[280px] items-center justify-center overflow-auto">
              <img
                src={payload.url}
                alt={file?.name ?? '附件图片'}
                style={{ width: `${zoom}%` }}
                className="max-w-none rounded object-contain shadow-sm"
              />
            </div>
          )}

          {!loading && !error && payload?.kind === 'blob-url' && payload.mode === 'pdf' && (
            <iframe
              src={payload.url}
              title={file?.name ?? 'PDF 预览'}
              className="h-[64vh] w-full rounded border bg-background"
            />
          )}

          {!loading && !error && payload?.kind === 'text' && (
            <pre className="whitespace-pre-wrap break-words rounded bg-background p-4 font-mono text-xs leading-relaxed">
              {payload.text || '（空文件）'}
            </pre>
          )}

          {!loading && !error && payload?.kind === 'csv' && (
            <PreviewGridTable rows={payload.rows} truncated={payload.truncated} />
          )}

          {!loading && !error && payload?.kind === 'word' && (
            <div
              className="prose prose-sm max-w-none rounded bg-background p-5 text-foreground"
              dangerouslySetInnerHTML={{
                __html: payload.html || '<p>文档内容为空</p>',
              }}
            />
          )}

          {!loading && !error && payload?.kind === 'excel' && (
            payload.sheets.length > 0 ? (
              <Tabs defaultValue={payload.sheets[0].name} className="space-y-3">
                <TabsList>
                  {payload.sheets.map((s) => (
                    <TabsTrigger key={s.name} value={s.name}>
                      {s.name}
                    </TabsTrigger>
                  ))}
                </TabsList>
                {payload.sheets.map((s) => (
                  <TabsContent key={s.name} value={s.name}>
                    <PreviewGridTable rows={s.rows} truncated={s.truncated} />
                  </TabsContent>
                ))}
              </Tabs>
            ) : (
              <p className="py-12 text-center text-sm text-muted-foreground">
                工作簿为空
              </p>
            )
          )}

          {!loading &&
            !error &&
            (category === 'other' || payload?.kind === 'unsupported') && (
            <div className="flex h-64 flex-col items-center justify-center gap-3 text-center">
              <FileWarning className="h-10 w-10 text-muted-foreground" />
              <div className="space-y-1">
                <p className="text-sm font-medium">
                  当前文件格式暂不支持在线预览
                </p>
                <p className="text-xs text-muted-foreground">
                  {file?.name}
                  {typeof file?.size === 'number'
                    ? ` · ${formatFileSize(file.size)}`
                    : ''}
                </p>
              </div>
              {file?.id && (
                <Button asChild size="sm" className="gap-1.5">
                  <a
                    href={api.getAttachmentUrl(file.id)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    下载到本地查看
                  </a>
                </Button>
              )}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function PreviewGridTable({
  rows,
  truncated,
}: {
  rows: string[][];
  truncated: boolean;
}) {
  if (rows.length === 0) {
    return (
      <p className="py-10 text-center text-sm text-muted-foreground">
        表格无数据
      </p>
    );
  }
  const [header, ...body] = rows;
  const colCount = Math.max(...rows.map((r) => r.length));

  return (
    <div className="space-y-2">
      <div className="overflow-auto rounded-md border bg-background">
        <Table>
          <TableHeader>
            <TableRow>
              {Array.from({ length: colCount }).map((_, ci) => (
                <TableHead key={ci} className="whitespace-nowrap text-xs">
                  {header[ci] || `列 ${ci + 1}`}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {body.map((row, ri) => (
              <TableRow key={ri}>
                {Array.from({ length: colCount }).map((_, ci) => (
                  <TableCell key={ci} className="whitespace-nowrap text-xs">
                    {row[ci] ?? ''}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {truncated && (
        <p className="text-xs text-muted-foreground">
          仅展示前 {MAX_TABLE_ROWS} 行数据，完整内容请下载后查看。
        </p>
      )}
    </div>
  );
}
