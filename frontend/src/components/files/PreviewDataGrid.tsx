import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { PreviewSheet } from './preview-contract';

export function PreviewDataGrid({ sheet }: { sheet: PreviewSheet }) {
  if (!sheet.rows.length || sheet.rows.every((row) => row.every((cell) => cell === '')))
    return <p className="py-12 text-center text-sm text-muted-foreground">表格无数据</p>;
  const [header, ...body] = sheet.rows;
  const columns = Math.max(...sheet.rows.map((row) => row.length));
  return (
    <div data-testid="preview-data-grid" className="min-w-0 bg-background">
      <Table>
        <TableHeader>
          <TableRow>
            {Array.from({ length: columns }, (_, index) => (
              <TableHead key={index} className="whitespace-nowrap text-xs">
                {header[index] || `列 ${index + 1}`}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {body.map((row, index) => (
            <TableRow key={index}>
              {Array.from({ length: columns }, (_, column) => (
                <TableCell key={column} className="whitespace-nowrap text-xs">
                  {row[column] ?? ''}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
