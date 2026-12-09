import { PREVIEW_FORMATS } from './preview-contract';

export interface AttachmentMeta {
  id?: string;
  name: string;
  size?: number;
  type?: string;
}

export type FileCategory = 'image' | 'pdf' | 'word' | 'excel' | 'csv' | 'text' | 'other';

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function getFileExtension(name: string): string {
  const idx = name.lastIndexOf('.');
  if (idx <= 0) return '';
  return name.slice(idx).toLowerCase();
}

export function getFileCategory(name: string, mimeType = ''): FileCategory {
  const ext = getFileExtension(name);
  const declared = PREVIEW_FORMATS.find((format) =>
    (format.extensions as readonly string[]).includes(ext),
  );
  if (declared) return declared.category;
  const mime = mimeType.toLowerCase();
  if (['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(mime))
    return 'image';
  if (mime === 'application/pdf') return 'pdf';
  if (mime === 'text/csv') return 'csv';
  if (mime.startsWith('text/') || mime === 'application/json') return 'text';
  return 'other';
}

export function isPreviewableFile(name: string, mimeType = ''): boolean {
  return getFileCategory(name, mimeType) !== 'other';
}

export function getFileCategoryLabel(category: FileCategory): string {
  switch (category) {
    case 'image':
      return '图片';
    case 'pdf':
      return 'PDF';
    case 'word':
      return 'Word';
    case 'excel':
      return 'Excel';
    case 'csv':
      return 'CSV';
    case 'text':
      return '文本';
    default:
      return '文件';
  }
}

export function parseCsvRows(raw: string): string[][] {
  return parseCsvPreview(raw).rows;
}

/** 引号状态与原解析语义共用；超出范围的列不构建字符串，达到行数后不再扫描后续数据。 */
export function parseCsvPreview(
  raw: string,
  maxRows = Infinity,
  maxColumns = Infinity,
): { rows: string[][]; truncated: boolean } {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  let column = 0;
  let rowStarted = false;
  let truncated = false;
  const append = (character: string) => {
    if (column < maxColumns) cell += character;
  };
  const endCell = () => {
    if (column < maxColumns) row.push(cell);
    else truncated = true;
    column += 1;
    cell = '';
  };
  for (let index = 0; index < raw.length; index += 1) {
    const character = raw[index];
    rowStarted = true;
    if (inQuotes) {
      if (character === '"' && raw[index + 1] === '"') {
        append('"');
        index += 1;
      } else if (character === '"') inQuotes = false;
      else append(character);
    } else if (character === '"') inQuotes = true;
    else if (character === ',') endCell();
    else if (character === '\n' || character === '\r') {
      if (character === '\r' && raw[index + 1] === '\n') index += 1;
      endCell();
      rows.push(row);
      if (rows.length >= maxRows)
        return { rows, truncated: truncated || index + 1 < raw.length };
      row = [];
      cell = '';
      column = 0;
      rowStarted = false;
    } else append(character);
  }
  if (rowStarted) {
    endCell();
    rows.push(row);
  }
  return { rows, truncated };
}
