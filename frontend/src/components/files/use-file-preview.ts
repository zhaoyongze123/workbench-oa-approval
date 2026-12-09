import { useEffect, useState } from 'react';
import { api, getDevUserId } from '@/lib/api';
import { type AttachmentMeta, getFileCategory, parseCsvPreview } from './file-utils';
import { readPreviewBytes } from './preview-data';
import { PREVIEW_LIMITS, type PreviewPayload } from './preview-contract';

type PreviewState =
  | { status: 'loading' }
  | { status: 'ready'; payload: PreviewPayload }
  | { status: 'error'; message: string }
  | { status: 'unsupported'; message: string };

function readText(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const encoding =
    bytes[0] === 0xff && bytes[1] === 0xfe
      ? 'utf-16le'
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? 'utf-16be'
        : 'utf-8';
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    throw new Error('无法识别文本编码，请下载原件查看');
  }
}

export function useFilePreview(file: AttachmentMeta, retry: number): PreviewState {
  const [state, setState] = useState<PreviewState>({ status: 'loading' });
  const category = getFileCategory(file.name, file.type);
  const userId = getDevUserId();
  useEffect(() => {
    const controller = new AbortController();
    let objectUrl: string | undefined;
    const update = (next: PreviewState) => {
      if (!controller.signal.aborted) setState(next);
    };
    void (async () => {
      if (!file.id) {
        update({ status: 'error', message: '附件尚未上传，无法预览' });
        return;
      }
      if (category === 'other') {
        update({ status: 'unsupported', message: '当前文件格式暂不支持在线预览' });
        return;
      }
      if (file.size && file.size > PREVIEW_LIMITS.bytes) {
        update({
          status: 'unsupported',
          message: '此文件超过 20 MB 在线预览范围，请下载原件查看',
        });
        return;
      }
      update({ status: 'loading' });
      try {
        const response = await fetch(
          api.getAttachmentUrl(file.id, {
            inline: category === 'image' || category === 'pdf',
          }),
          { signal: controller.signal, headers: { 'x-dev-user-id': userId } },
        );
        if (!response.ok) {
          throw new Error(
            response.status === 403
              ? '没有权限查看此附件'
              : response.status === 404
                ? '附件不存在或已被删除'
                : `附件加载失败（${response.status}）`,
          );
        }
        const length = Number(response.headers.get('content-length'));
        if (length > PREVIEW_LIMITS.bytes) {
          await response.body?.cancel();
          throw new Error('此文件超过 20 MB 在线预览范围，请下载原件查看');
        }
        // 不信任客户端元数据或缺省 Content-Length，实际字节也必须经过同一上限。
        const buffer = await readPreviewBytes(response, PREVIEW_LIMITS.bytes);
        if (buffer.byteLength > PREVIEW_LIMITS.bytes)
          throw new Error('此文件超过 20 MB 在线预览范围，请下载原件查看');
        if (controller.signal.aborted) return;
        if (category === 'image') {
          objectUrl = URL.createObjectURL(
            new Blob([buffer], {
              type: response.headers.get('content-type') ?? file.type,
            }),
          );
          update({ status: 'ready', payload: { kind: 'image', url: objectUrl } });
        } else if (category === 'pdf' || category === 'word') {
          update({ status: 'ready', payload: { kind: category, buffer } });
        } else if (category === 'text') {
          update({ status: 'ready', payload: { kind: 'text', text: readText(buffer) } });
        } else if (category === 'csv') {
          const { rows, truncated } = parseCsvPreview(
            readText(buffer),
            PREVIEW_LIMITS.rows,
            PREVIEW_LIMITS.columns,
          );
          update({
            status: 'ready',
            payload: {
              kind: 'csv',
              sheet: {
                name: file.name,
                rows,
                truncated,
              },
            },
          });
        } else {
          const XLSX = await import('xlsx');
          if (controller.signal.aborted) return;
          const workbook = XLSX.read(buffer, {
            type: 'array',
            sheetRows: PREVIEW_LIMITS.rows + 1,
            cellFormula: false,
          });
          const sheets = workbook.SheetNames.map((name) => {
            const sheet = workbook.Sheets[name];
            if (!sheet['!ref']) return { name, rows: [], truncated: false };
            const full = XLSX.utils.decode_range(sheet['!fullref'] ?? sheet['!ref']);
            const range = {
              s: full.s,
              e: {
                r: Math.min(full.e.r, full.s.r + PREVIEW_LIMITS.rows - 1),
                c: Math.min(full.e.c, full.s.c + PREVIEW_LIMITS.columns - 1),
              },
            };
            const rows = XLSX.utils
              .sheet_to_json<unknown[]>(sheet, {
                header: 1,
                defval: '',
                raw: false,
                range,
              })
              .map((row) => row.map((cell) => (cell == null ? '' : String(cell))));
            return {
              name,
              rows,
              truncated: full.e.r > range.e.r || full.e.c > range.e.c,
            };
          });
          update({ status: 'ready', payload: { kind: 'excel', sheets } });
        }
      } catch (error) {
        if (!controller.signal.aborted)
          update({
            status: 'error',
            message:
              error instanceof Error &&
              /^(没有权限|附件不存在|附件加载失败|此文件超过|无法识别)/.test(
                error.message,
              )
                ? error.message
                : category === 'excel'
                  ? '工作簿无法解析，可能已损坏，请下载原件查看'
                  : '附件加载失败，请重试或下载原件查看',
          });
      }
    })();
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [file.id, file.name, file.size, file.type, category, userId, retry]);
  return state;
}
