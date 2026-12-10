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
  const { title, items, canAdd, onAddClick, disabled, readonly, schema, formData } =
    props;
  const isDisabled = Boolean(disabled || readonly);

  const itemSchema = (schema.items ?? {}) as {
    properties?: Record<string, { title?: string; type?: string }>;
  };
  const columnEntries = Object.entries(itemSchema.properties ?? {});
  const rows = Array.isArray(formData) ? formData : [];

  const xOa = ((schema as Record<string, unknown>)['x-oa'] ?? {}) as {
    subtableSummaryKeys?: string[];
  };
  const summaryKeys = new Set(xOa.subtableSummaryKeys ?? []);

  const numericTotals: Record<string, number> = {};
  for (const [colKey, colDef] of columnEntries) {
    if (
      summaryKeys.has(colKey) ||
      colDef.type === 'number' ||
      colDef.type === 'integer'
    ) {
      let sum = 0;
      for (const row of rows) {
        if (row && typeof row === 'object') {
          const val = Number((row as Record<string, unknown>)[colKey]);
          if (Number.isFinite(val)) sum += val;
        }
      }
      numericTotals[colKey] = Math.round(sum * 100) / 100;
    }
  }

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
            <Plus data-oa-icon-motion="add" className="h-3.5 w-3.5" />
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
                <TableHead className="w-10 text-center">#</TableHead>
                {columnEntries.length > 0 ? (
                  columnEntries.map(([colKey, colDef]) => (
                    <TableHead key={colKey} className="min-w-[120px] text-xs">
                      {colDef.title || colKey}
                    </TableHead>
                  ))
                ) : (
                  <TableHead>明细内容</TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((element, index) => (
                <TableRow key={element.key ?? index}>
                  <TableCell className="text-center align-top pt-3 text-xs text-muted-foreground tabular-nums">
                    {index + 1}
                  </TableCell>
                  <TableCell
                    colSpan={Math.max(1, columnEntries.length)}
                    className="oa-subtable-row py-2"
                  >
                    {element}
                  </TableCell>
                </TableRow>
              ))}
              {rows.length > 0 && Object.keys(numericTotals).length > 0 && (
                <TableRow className="bg-muted/30 font-medium">
                  <TableCell className="text-center text-xs text-muted-foreground">
                    合计
                  </TableCell>
                  {columnEntries.map(([colKey]) => (
                    <TableCell key={colKey} className="text-xs tabular-nums">
                      {colKey in numericTotals
                        ? numericTotals[colKey].toLocaleString('zh-CN', {
                            minimumFractionDigits: 0,
                            maximumFractionDigits: 2,
                          })
                        : '—'}
                    </TableCell>
                  ))}
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
