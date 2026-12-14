import { useState } from 'react';
import { ChevronLeft, ChevronRight, MoreHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';

export interface DataTablePaginationProps {
  /** 1-indexed current page number */
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  pageSizeOptions?: number[];
  className?: string;
}

function buildPageTokens(
  current: number,
  totalPages: number,
): Array<number | 'ellipsis-left' | 'ellipsis-right'> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const tokens: Array<number | 'ellipsis-left' | 'ellipsis-right'> = [1];
  const left = Math.max(2, current - 1);
  const right = Math.min(totalPages - 1, current + 1);

  if (left > 2) {
    tokens.push('ellipsis-left');
  }
  for (let p = left; p <= right; p += 1) {
    tokens.push(p);
  }
  if (right < totalPages - 1) {
    tokens.push('ellipsis-right');
  }
  tokens.push(totalPages);
  return tokens;
}

export function DataTablePagination({
  page,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 20, 50],
  className,
}: DataTablePaginationProps) {
  const totalPages = Math.max(1, Math.ceil(total / Math.max(1, pageSize)));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const [jumpInput, setJumpInput] = useState('');

  if (total <= 0) {
    return null;
  }

  const pageTokens = buildPageTokens(safePage, totalPages);

  const commitJump = () => {
    const trimmed = jumpInput.trim();
    if (!trimmed) return;
    const parsed = Number.parseInt(trimmed, 10);
    if (!Number.isNaN(parsed)) {
      const target = Math.min(Math.max(1, parsed), totalPages);
      if (target !== safePage) {
        onPageChange(target);
      }
    }
    setJumpInput('');
  };

  return (
    <nav
      aria-label="表格分页"
      className={cn(
        'flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground',
        className,
      )}
    >
      <div className="flex items-center gap-3">
        <span>共 {total} 条</span>
        {onPageSizeChange && (
          <div className="flex items-center gap-1.5">
            <span>每页</span>
            <Select
              value={String(pageSize)}
              onValueChange={(value) => onPageSizeChange(Number(value))}
            >
              <SelectTrigger
                className="h-7 w-24 text-xs"
                aria-label="每页条数"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {pageSizeOptions.map((opt) => (
                  <SelectItem key={opt} value={String(opt)}>
                    {opt} 条
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-7 gap-1 px-2 text-xs"
          disabled={safePage <= 1}
          onClick={() => onPageChange(safePage - 1)}
          aria-label="上一页"
        >
          <ChevronLeft data-oa-icon-motion="back" className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">上一页</span>
        </Button>

        <div className="flex items-center gap-1">
          {pageTokens.map((token) =>
            typeof token === 'number' ? (
              <Button
                key={token}
                type="button"
                variant={token === safePage ? 'default' : 'outline'}
                size="sm"
                className="h-7 min-w-7 px-2 text-xs tabular-nums"
                onClick={() => onPageChange(token)}
                aria-current={token === safePage ? 'page' : undefined}
              >
                {token}
              </Button>
            ) : (
              <span
                key={token}
                className="flex h-7 w-7 items-center justify-center text-muted-foreground"
                aria-hidden="true"
              >
                <MoreHorizontal className="h-3.5 w-3.5" />
              </span>
            ),
          )}
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-7 gap-1 px-2 text-xs"
          disabled={safePage >= totalPages}
          onClick={() => onPageChange(safePage + 1)}
          aria-label="下一页"
        >
          <span className="hidden sm:inline">下一页</span>
          <ChevronRight data-oa-icon-motion="forward" className="h-3.5 w-3.5" />
        </Button>

        {totalPages > 1 && (
          <div className="ml-1 flex items-center gap-1">
            <span>跳至</span>
            <Input
              type="text"
              inputMode="numeric"
              aria-label="跳转页码"
              value={jumpInput}
              onChange={(e) =>
                setJumpInput(e.target.value.replace(/[^\d]/g, ''))
              }
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitJump();
                }
              }}
              onBlur={commitJump}
              placeholder={String(safePage)}
              className="h-7 w-12 px-1.5 text-center text-xs tabular-nums"
            />
            <span>页</span>
          </div>
        )}
      </div>
    </nav>
  );
}
