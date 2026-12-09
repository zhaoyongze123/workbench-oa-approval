/** 在线预览的能力声明；格式覆盖测试从这里枚举，新增格式必须同时提供有效样本。 */
export const PREVIEW_FORMATS = [
  {
    category: 'image',
    extensions: ['.png', '.jpg', '.jpeg', '.webp', '.gif'],
    mode: '原图阅读',
  },
  { category: 'pdf', extensions: ['.pdf'], mode: '分页阅读' },
  { category: 'word', extensions: ['.docx'], mode: '版式阅读' },
  { category: 'excel', extensions: ['.xlsx', '.xls'], mode: '数据阅读' },
  { category: 'csv', extensions: ['.csv'], mode: '数据阅读' },
  { category: 'text', extensions: ['.txt', '.md', '.json', '.log'], mode: '文本阅读' },
] as const;

export const PREVIEW_LIMITS = { bytes: 20 * 1024 * 1024, rows: 200, columns: 50 };
export interface PreviewLayout {
  width: number;
  height: number;
  count: number;
  mode: 'continuous' | 'segments' | 'pages';
}
export interface DocumentPreviewProps {
  buffer: ArrayBuffer;
  scale: number;
  page: number;
  onReady: (layout: PreviewLayout) => void;
  onError: (message: string) => void;
}
export interface PreviewSheet {
  name: string;
  rows: string[][];
  truncated: boolean;
}
export type PreviewPayload =
  | { kind: 'image'; url: string }
  | { kind: 'word' | 'pdf'; buffer: ArrayBuffer }
  | { kind: 'text'; text: string }
  | { kind: 'csv'; sheet: PreviewSheet }
  | { kind: 'excel'; sheets: PreviewSheet[] };
