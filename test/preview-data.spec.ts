import { describe, expect, it } from 'vitest';
import { readPreviewBytes } from '../frontend/src/components/files/preview-data.js';
import {
  parseCsvPreview,
  parseCsvRows,
} from '../frontend/src/components/files/file-utils.js';

describe('bounded preview data', () => {
  it('cancels an unknown-length stream at the byte limit rather than buffering the whole response', async () => {
    let reads = 0;
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          reads++;
          controller.enqueue(new Uint8Array(4));
        },
        cancel() {
          cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
    await expect(readPreviewBytes(new Response(stream), 8)).rejects.toThrow('超过 20 MB');
    expect(reads).toBe(3);
    expect(cancelled).toBe(true);
  });
  it('accepts the exact limit and preserves byte order', async () => {
    const response = new Response(new Uint8Array([1, 2, 3, 4]));
    expect(new Uint8Array(await readPreviewBytes(response, 4))).toEqual(
      new Uint8Array([1, 2, 3, 4]),
    );
  });
  it('keeps quoted comma, multiline cell, escaped quote and empty cells', () => {
    expect(parseCsvRows('a,b,c\r\n1,"two,three","line\nnext"\r\n,"a""b",')).toEqual([
      ['a', 'b', 'c'],
      ['1', 'two,three', 'line\nnext'],
      ['', 'a"b', ''],
    ]);
    expect(parseCsvRows('""')).toEqual([['']]);
  });
  it('bounds rows and columns while reporting truncation', () => {
    const csv = Array.from({ length: 10_000 }, (_, row) => `${row},"a,b",c,d`).join('\n');
    const result = parseCsvPreview(csv, 200, 3);
    expect(result.truncated).toBe(true);
    expect(result.rows).toHaveLength(200);
    expect(result.rows[199]).toEqual(['199', 'a,b', 'c']);
    expect(parseCsvPreview('a,b\n1,2\n', 2, 2)).toEqual({
      rows: [
        ['a', 'b'],
        ['1', '2'],
      ],
      truncated: false,
    });
    expect(parseCsvPreview('a,b,c', 2, 2)).toEqual({
      rows: [['a', 'b']],
      truncated: true,
    });
  });
});
