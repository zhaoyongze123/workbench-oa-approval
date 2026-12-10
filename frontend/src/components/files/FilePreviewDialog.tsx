import { lazy, Suspense, useCallback, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Expand,
  FileWarning,
  Loader2,
  Minimize,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { api, getDevUserId } from '@/lib/api';
import {
  type AttachmentMeta,
  formatFileSize,
  getFileCategory,
  getFileCategoryLabel,
} from './file-utils';
import { FilePreviewWorkspace } from './FilePreviewWorkspace';
import { PreviewDataGrid } from './PreviewDataGrid';
import { PREVIEW_FORMATS, PREVIEW_LIMITS, type PreviewLayout } from './preview-contract';
import { useFilePreview } from './use-file-preview';

const WordPreview = lazy(() =>
  import('./renderers/WordPreview').then((module) => ({ default: module.WordPreview })),
);
const PdfPreview = lazy(() =>
  import('./renderers/PdfPreview').then((module) => ({ default: module.PdfPreview })),
);

interface FilePreviewDialogProps {
  files: AttachmentMeta[];
  activeIndex: number | null;
  onActiveIndexChange: (index: number | null) => void;
}

export function FilePreviewDialog({
  files,
  activeIndex,
  onActiveIndexChange,
}: FilePreviewDialogProps) {
  const [attempt, setAttempt] = useState(0);
  const file = activeIndex === null ? undefined : files[activeIndex];
  if (!file || activeIndex === null) return null;
  return (
    <Dialog open onOpenChange={(open) => !open && onActiveIndexChange(null)}>
      <FilePreviewSession
        key={`${activeIndex}:${file.id}:${file.name}:${getDevUserId()}:${attempt}`}
        files={files}
        index={activeIndex}
        onSelect={onActiveIndexChange}
        onRetry={() => setAttempt((value) => value + 1)}
      />
    </Dialog>
  );
}

function LoadingPreview() {
  return (
    <div
      role="status"
      className="flex min-h-40 items-center justify-center gap-2 text-sm text-muted-foreground"
    >
      <Loader2 className="size-4 motion-safe:animate-spin" />
      正在加载预览...
    </div>
  );
}

function FilePreviewSession({
  files,
  index,
  onSelect,
  onRetry,
}: {
  files: AttachmentMeta[];
  index: number;
  onSelect: (index: number | null) => void;
  onRetry: () => void;
}) {
  const file = files[index];
  const category = getFileCategory(file.name, file.type);
  const state = useFilePreview(file, 0);
  const payload = state.status === 'ready' ? state.payload : null;
  const [fullscreen, setFullscreen] = useState(false);
  const [zoom, setZoom] = useState<number | 'fit'>('fit');
  const [page, setPage] = useState(1);
  const [sheetIndex, setSheetIndex] = useState(0);
  const [layout, setLayout] = useState<PreviewLayout | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [availableWidth, setAvailableWidth] = useState(700);
  const ready = useCallback(
    (next: PreviewLayout) =>
      setLayout((previous) =>
        previous &&
        previous.width === next.width &&
        previous.height === next.height &&
        previous.count === next.count &&
        previous.mode === next.mode
          ? previous
          : next,
      ),
    [],
  );
  const failed = useCallback(
    () => setRenderError('文件无法解析，可能已损坏，请下载原件查看'),
    [],
  );

  const scale =
    zoom === 'fit'
      ? Math.min(
          2,
          Math.max(0.05, (availableWidth - 2) / (layout?.width ?? availableWidth)),
        )
      : zoom / 100;
  const canZoom =
    ['word', 'pdf', 'image'].includes(category) && Boolean(layout) && !renderError;
  const zoomBy = (delta: number) =>
    setZoom(Math.min(200, Math.max(25, Math.round((scale * 100) / 25) * 25 + delta)));
  const count = layout?.count ?? 0;
  const paged = (category === 'pdf' || layout?.mode === 'segments') && count > 0;
  const isPdf = category === 'pdf';
  const sheet =
    payload?.kind === 'csv'
      ? payload.sheet
      : payload?.kind === 'excel'
        ? payload.sheets[sheetIndex]
        : undefined;
  const error =
    state.status === 'error' || state.status === 'unsupported'
      ? state.message
      : renderError;

  return (
    <FilePreviewWorkspace
      name={file.name}
      onViewportResize={setAvailableWidth}
      fullscreen={fullscreen}
      metadata={
        <>
          <span>{getFileCategoryLabel(category)}</span>
          {typeof file.size === 'number' && <span>{formatFileSize(file.size)}</span>}
          <span>
            {PREVIEW_FORMATS.find((format) => format.category === category)?.mode}
          </span>
        </>
      }
      toolbar={
        <>
          <div className="flex flex-wrap items-center gap-1">
            {files.length > 1 && (
              <>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8"
                  aria-label="上一个附件"
                  disabled={index === 0}
                  onClick={() => onSelect(index - 1)}
                >
                  <ChevronLeft data-oa-icon-motion="back" className="size-4" />
                </Button>
                <span className="px-1 text-xs tabular-nums text-muted-foreground">
                  附件 {index + 1} / {files.length}
                </span>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8"
                  aria-label="下一个附件"
                  disabled={index === files.length - 1}
                  onClick={() => onSelect(index + 1)}
                >
                  <ChevronRight data-oa-icon-motion="forward" className="size-4" />
                </Button>
              </>
            )}
            {canZoom && (
              <>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8"
                  aria-label="缩小"
                  disabled={scale <= 0.25}
                  onClick={() => zoomBy(-25)}
                >
                  <ZoomOut className="size-4" />
                </Button>
                <span
                  aria-label="当前缩放"
                  className="w-12 text-center text-xs tabular-nums"
                >
                  {Math.round(scale * 100)}%
                </span>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8"
                  aria-label="放大"
                  disabled={scale >= 2}
                  onClick={() => zoomBy(25)}
                >
                  <ZoomIn className="size-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label="适合宽度"
                  aria-pressed={zoom === 'fit'}
                  onClick={() => setZoom('fit')}
                >
                  适宽
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label="实际大小"
                  aria-pressed={zoom === 100}
                  onClick={() => setZoom(100)}
                >
                  100%
                </Button>
              </>
            )}
            {paged && (
              <div className="flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8"
                  aria-label={isPdf ? '上一页' : '上一分段'}
                  disabled={page <= 1}
                  onClick={() => setPage((value) => value - 1)}
                >
                  <ChevronLeft data-oa-icon-motion="back" className="size-4" />
                </Button>
                {isPdf ? (
                  <>
                    <Input
                      key={page}
                      aria-label="PDF 页码"
                      type="number"
                      min={1}
                      max={count}
                      defaultValue={page}
                      className="h-8 w-14 text-center text-xs"
                      onBlur={(event) => {
                        const next = Number(event.target.value);
                        setPage(
                          Number.isFinite(next)
                            ? Math.min(count, Math.max(1, Math.floor(next)))
                            : page,
                        );
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') event.currentTarget.blur();
                      }}
                    />
                    <span className="text-xs tabular-nums">/ {count} 页</span>
                  </>
                ) : (
                  <span className="text-xs tabular-nums">
                    分段 {page} / {count}
                  </span>
                )}
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8"
                  aria-label={isPdf ? '下一页' : '下一分段'}
                  disabled={page >= count}
                  onClick={() => setPage((value) => value + 1)}
                >
                  <ChevronRight data-oa-icon-motion="forward" className="size-4" />
                </Button>
              </div>
            )}
            {category === 'word' && layout?.mode === 'continuous' && (
              <span className="px-2 text-xs text-muted-foreground">连续阅读</span>
            )}
            {payload?.kind === 'excel' && payload.sheets.length > 0 && (
              <Select
                value={String(sheetIndex)}
                onValueChange={(value) => setSheetIndex(Number(value))}
              >
                <SelectTrigger aria-label="工作表" className="h-8 w-44 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {payload.sheets.map((item, sheetNumber) => (
                    <SelectItem key={item.name} value={String(sheetNumber)}>
                      {item.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
          <div className="ml-auto flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              className="size-8"
              aria-label={fullscreen ? '退出全屏' : '全屏预览'}
              aria-pressed={fullscreen}
              onClick={() => setFullscreen((value) => !value)}
            >
              {fullscreen ? (
                <Minimize className="size-4" />
              ) : (
                <Expand className="size-4" />
              )}
            </Button>
            {file.id && (
              <Button asChild variant="outline" size="sm">
                <a href={api.getAttachmentUrl(file.id)} target="_blank" rel="noreferrer">
                  <Download data-oa-icon-motion="down" className="size-4" />
                  下载
                </a>
              </Button>
            )}
          </div>
        </>
      }
      footer={
        category === 'word' || sheet?.truncated ? (
          <>
            {category === 'word' && (
              <span>版式阅读保留可还原的原稿样式，复杂排版以下载原件为准。</span>
            )}
            {sheet?.truncated && (
              <span>
                仅展示前 {PREVIEW_LIMITS.rows} 行、{PREVIEW_LIMITS.columns}{' '}
                列，完整内容请下载后查看。
              </span>
            )}
          </>
        ) : undefined
      }
    >
      <div className="min-h-full min-w-0">
        {state.status === 'loading' && <LoadingPreview />}
        {error && (
          <div
            role="alert"
            className="flex min-h-40 flex-col items-center justify-center gap-3 text-center"
          >
            <FileWarning className="size-8 text-muted-foreground" />
            <p className="max-w-md break-words text-sm">{error}</p>
            {state.status !== 'unsupported' && (
              <Button variant="outline" size="sm" onClick={onRetry}>
                <RotateCcw className="size-4" />
                重新加载
              </Button>
            )}
          </div>
        )}
        {!error && payload && (
          <Suspense fallback={<LoadingPreview />}>
            {payload.kind === 'word' && (
              <WordPreview
                buffer={payload.buffer}
                scale={scale}
                page={page}
                onReady={ready}
                onError={failed}
              />
            )}
            {payload.kind === 'pdf' && (
              <PdfPreview
                buffer={payload.buffer}
                scale={scale}
                page={page}
                onReady={ready}
                onError={failed}
              />
            )}
            {payload.kind === 'image' && (
              <div
                className="mx-auto"
                style={{ width: layout ? layout.width * scale : '100%' }}
              >
                <img
                  alt={file.name}
                  src={payload.url}
                  className="block max-w-none"
                  style={
                    layout
                      ? { width: layout.width * scale, height: layout.height * scale }
                      : { maxWidth: '100%' }
                  }
                  onLoad={(event) =>
                    ready({
                      width: event.currentTarget.naturalWidth,
                      height: event.currentTarget.naturalHeight,
                      count: 1,
                      mode: 'continuous',
                    })
                  }
                  onError={failed}
                />
              </div>
            )}
            {payload.kind === 'text' && (
              <pre className="mx-auto max-w-5xl whitespace-pre-wrap break-words rounded-md border bg-background p-5 font-mono text-sm leading-relaxed">
                {payload.text || '（空文件）'}
              </pre>
            )}
            {sheet && <PreviewDataGrid sheet={sheet} />}
            {payload.kind === 'excel' && !payload.sheets.length && (
              <p className="py-12 text-center text-sm text-muted-foreground">
                工作簿为空
              </p>
            )}
          </Suspense>
        )}
      </div>
    </FilePreviewWorkspace>
  );
}
