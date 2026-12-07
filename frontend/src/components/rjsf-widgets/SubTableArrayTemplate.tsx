import type { ArrayFieldTemplateProps } from '@rjsf/utils';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

export function SubTableArrayTemplate(props: ArrayFieldTemplateProps) {
  const { title, items, canAdd, onAddClick, disabled, readonly } = props;
  const isDisabled = Boolean(disabled || readonly);

  return (
    <div className="space-y-2 rounded-lg border bg-card p-3">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium">{title || '明细子表'}</span>
        {canAdd && !isDisabled && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onAddClick}
            className="h-7 gap-1 text-xs"
          >
            <Plus className="h-3.5 w-3.5" />
            添加明细
          </Button>
        )}
      </div>

      {items.length === 0 ? (
        <div className="rounded-md border border-dashed py-4 text-center text-xs text-muted-foreground">
          暂无明细行，点击右上角「添加明细」
        </div>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-12 text-center">#</TableHead>
                <TableHead>明细内容</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((element, index) => (
                <TableRow key={element.key ?? index}>
                  <TableCell className="text-center text-xs text-muted-foreground tabular-nums">
                    {index + 1}
                  </TableCell>
                  <TableCell className="py-2">{element}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
