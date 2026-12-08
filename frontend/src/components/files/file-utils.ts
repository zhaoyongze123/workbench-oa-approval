export interface AttachmentMeta {
  id?: string;
  name: string;
  size?: number;
  type?: string;
}

export type FileCategory =
  | 'image'
  | 'pdf'
  | 'word'
  | 'excel'
  | 'csv'
  | 'text'
  | 'other';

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
  const mime = mimeType.toLowerCase();

  if (
    ['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext) ||
    mime.startsWith('image/')
  ) {
    return 'image';
  }
  if (ext === '.pdf' || mime === 'application/pdf') {
    return 'pdf';
  }
  if (ext === '.docx') {
    return 'word';
  }
  if (ext === '.xlsx' || ext === '.xls') {
    return 'excel';
  }
  if (ext === '.csv' || mime === 'text/csv') {
    return 'csv';
  }
  if (
    ['.txt', '.md', '.json', '.log'].includes(ext) ||
    mime.startsWith('text/') ||
    mime === 'application/json'
  ) {
    return 'text';
  }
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
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (inQuotes) {
      if (ch === '"' && raw[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && raw[i + 1] === '\n') {
        i += 1;
      }
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}
