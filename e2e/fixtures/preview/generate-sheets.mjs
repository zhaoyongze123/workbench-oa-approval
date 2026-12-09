import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as XLSX from '../../../frontend/node_modules/xlsx/xlsx.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const headers = Array.from(
  { length: 51 },
  (_, column) => `字段_${String(column + 1).padStart(2, '0')}`,
);
const records = [headers];
for (let row = 1; row <= 201; row += 1) {
  records.push(
    headers.map(
      (_, column) =>
        `行${String(row).padStart(3, '0')}_列${String(column + 1).padStart(2, '0')}`,
    ),
  );
}
function build(pathname, bookType) {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.aoa_to_sheet([
      ['样本字段', '内容'],
      ['说明', '多工作表与分页边界验收'],
      ['Unicode', '中文／日本語／emoji 🧭'],
    ]),
    '概览',
  );
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(records), '大表201x51');
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([]), '空白Sheet');
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.aoa_to_sheet([['尾页标记', 'PREVIEW_SHEET_LAST']]),
    '末页',
  );
  fs.writeFileSync(
    path.join(root, pathname),
    XLSX.write(workbook, { type: 'buffer', bookType }),
  );
}
build('preview-workbook.xlsx', 'xlsx');
build('preview-workbook.xls', 'biff8');
