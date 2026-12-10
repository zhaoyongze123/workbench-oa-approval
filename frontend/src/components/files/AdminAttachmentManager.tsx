import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Eye, Search, Trash2, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { api } from '@/lib/api';
import { FilePreviewDialog } from './FilePreviewDialog';
import {
  type AttachmentMeta,
  formatFileSize,
  getFileCategory,
  getFileCategoryLabel,
} from './file-utils';

export function AdminAttachmentManager() {
  const qc = useQueryClient();
  const [status, setStatus] = useState<'all' | 'linked' | 'orphan'>('all');
  const [keyword, setKeyword] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 10;

  const [previewFiles, setPreviewFiles] = useState<AttachmentMeta[]>([]);
  const [previewIdx, setPreviewIdx] = useState<number | null>(null);
  const [confirmCleanup, setConfirmCleanup] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{
    id: string;
    name: string;
  } | null>(null);

  const listQuery = useQuery({
    queryKey: ['admin-attachments', status, keyword, page],
    queryFn: () =>
      api.listAttachments({
        scope: 'all',
        status,
        q: keyword,
        page,
        pageSize,
      }),
  });

  const cleanupMutation = useMutation({
    mutationFn: () => api.cleanupOrphanAttachments(),
    onSuccess: (res) => {
      toast.success(
        `已清理 ${res.deletedCount} 个过期孤立附件，释放 ${formatFileSize(res.freedBytes)}`,
      );
      setConfirmCleanup(false);
      void qc.invalidateQueries({ queryKey: ['admin-attachments'] });
      void qc.invalidateQueries({ queryKey: ['system-status'] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : '清理失败');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deleteAttachment(id),
    onSuccess: () => {
      toast.success('附件已删除');
      setDeleteTarget(null);
      void qc.invalidateQueries({ queryKey: ['admin-attachments'] });
      void qc.invalidateQueries({ queryKey: ['system-status'] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : '删除失败');
    },
  });

  const data = listQuery.data;
  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / pageSize));

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">附件存储与孤立文件管理</CardTitle>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={() => setConfirmCleanup(true)}
            disabled={cleanupMutation.isPending}
          >
            <Sparkles className="h-3.5 w-3.5" />
            清理过期孤立附件
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {data?.stats && (
          <div className="grid gap-3 sm:grid-cols-4">
            <div className="rounded-md border bg-muted/20 p-3">
              <div className="text-xs text-muted-foreground">附件总数</div>
              <div className="text-lg font-semibold tabular-nums">
                {data.stats.totalCount}
              </div>
            </div>
            <div className="rounded-md border bg-muted/20 p-3">
              <div className="text-xs text-muted-foreground">总占用空间</div>
              <div className="text-lg font-semibold tabular-nums">
                {formatFileSize(data.stats.totalBytes)}
              </div>
            </div>
            <div className="rounded-md border bg-muted/20 p-3">
              <div className="text-xs text-muted-foreground">未关联孤立文件</div>
              <div className="text-lg font-semibold tabular-nums">
                {data.stats.orphanCount}
              </div>
            </div>
            <div className="rounded-md border bg-muted/20 p-3">
              <div className="text-xs text-muted-foreground">可回收空间</div>
              <div className="text-lg font-semibold tabular-nums">
                {formatFileSize(data.stats.orphanBytes)}
              </div>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              value={keyword}
              onChange={(e) => {
                setKeyword(e.target.value);
                setPage(1);
              }}
              placeholder="搜索文件名..."
              className="h-8 pl-8 text-xs"
            />
          </div>
          <Select
            value={status}
            onValueChange={(v: 'all' | 'linked' | 'orphan') => {
              setStatus(v);
              setPage(1);
            }}
          >
            <SelectTrigger className="h-8 w-[140px] text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部附件</SelectItem>
              <SelectItem value="linked">已关联审批单</SelectItem>
              <SelectItem value="orphan">未关联孤立文件</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="overflow-x-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="text-xs">文件名</TableHead>
                <TableHead className="text-xs">类型 / 大小</TableHead>
                <TableHead className="text-xs">上传人</TableHead>
                <TableHead className="text-xs">关联审批单</TableHead>
                <TableHead className="text-xs">上传时间</TableHead>
                <TableHead className="text-right text-xs">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {listQuery.isLoading ? (
                <TableRow>
                  <TableCell
                    colSpan={6}
                    className="py-8 text-center text-xs text-muted-foreground"
                  >
                    加载附件列表中...
                  </TableCell>
                </TableRow>
              ) : !data || data.items.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={6}
                    className="py-8 text-center text-xs text-muted-foreground"
                  >
                    暂无符合条件的附件
                  </TableCell>
                </TableRow>
              ) : (
                data.items.map((item, idx) => (
                  <TableRow key={item.id}>
                    <TableCell className="max-w-[220px] truncate text-xs font-medium">
                      {item.name}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-xs">
                      <Badge variant="outline" className="mr-1.5 text-[10px]">
                        {getFileCategoryLabel(
                          getFileCategory(item.name, item.type),
                        )}
                      </Badge>
                      <span className="text-muted-foreground tabular-nums">
                        {formatFileSize(item.size)}
                      </span>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-xs">
                      {item.uploaderName}
                    </TableCell>
                    <TableCell className="max-w-[180px] truncate text-xs">
                      {item.instanceId ? (
                        <Badge variant="secondary" className="text-[10px]">
                          {item.instanceTitle || item.instanceId.slice(0, 8)}
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="text-[10px]">
                          未关联
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-xs text-muted-foreground tabular-nums">
                      {new Date(item.createdAt).toLocaleString('zh-CN')}
                    </TableCell>
                    <TableCell className="text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 w-7 p-0"
                          title="预览"
                          aria-label={`预览 ${item.name}`}
                          onClick={() => {
                            setPreviewFiles(
                              data.items.map((f) => ({
                                id: f.id,
                                name: f.name,
                                size: f.size,
                                type: f.type,
                              })),
                            );
                            setPreviewIdx(idx);
                          }}
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </Button>
                        <a
                          href={api.getAttachmentUrl(item.id)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:text-foreground"
                          title="下载"
                          aria-label={`下载 ${item.name}`}
                        >
                          <Download data-oa-icon-motion="down" className="h-3.5 w-3.5" />
                        </a>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
                          disabled={Boolean(item.instanceId)}
                          title={item.instanceId ? "已关联审批的附件不可删除" : "删除"}
                          aria-label={`删除 ${item.name}`}
                          onClick={() =>
                            setDeleteTarget({ id: item.id, name: item.name })
                          }
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>

        {data && data.total > pageSize && (
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span className="tabular-nums">
              共 {data.total} 条，第 {page} / {totalPages} 页
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 px-2.5 text-xs"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                上一页
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 px-2.5 text-xs"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                下一页
              </Button>
            </div>
          </div>
        )}
      </CardContent>

      <FilePreviewDialog
        files={previewFiles}
        activeIndex={previewIdx}
        onActiveIndexChange={setPreviewIdx}
      />

      <ConfirmDialog
        open={confirmCleanup}
        onOpenChange={setConfirmCleanup}
        title="清理过期孤立附件？"
        description="将永久删除超过保留时长的未关联审批单附件并释放磁盘空间。"
        confirmLabel="确认清理"
        cancelLabel="取消"
        variant="destructive"
        onConfirm={() => cleanupMutation.mutate()}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title={`删除附件「${deleteTarget?.name ?? ''}」？`}
        description="仅未关联审批的孤立附件可删除。删除后文件将从磁盘与数据库中永久移除。"
        confirmLabel="确认删除"
        cancelLabel="取消"
        variant="destructive"
        onConfirm={() => {
          if (deleteTarget) deleteMutation.mutate(deleteTarget.id);
        }}
      />
    </Card>
  );
}
