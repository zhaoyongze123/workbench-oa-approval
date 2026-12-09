import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { publishVersion } from '../scripts/contract-release.mjs';

describe('本地契约发布记录（不代表真实平台验收）', () => {
  it('未知结果后保留原载荷和 revision，拒绝不同载荷，成功后幂等跳过，隔离应用并防并发发布', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'oa-release-'));
    const statePath = path.join(directory, 'contract.json');
    const binding = { url: 'https://example.invalid', applicationId: '101' };
    const document = { openapi: '3.0.3' };
    try {
      const input = { statePath, binding, version: 'v1', document };
      const target = path.join(directory, 'do-not-overwrite.txt');
      fs.writeFileSync(target, 'preserved');
      fs.symlinkSync(target, `${statePath}.${process.pid}.tmp`);
      await expect(
        publishVersion({
          ...input,
          publish: async () => {
            throw new Error('lost response');
          },
        }),
      ).rejects.toThrow('lost response');
      expect(
        JSON.parse(fs.readFileSync(statePath, 'utf8')).pending.expectedRevision,
      ).toBeNull();
      await expect(
        publishVersion({ ...input, version: 'v2', publish: async () => '2' }),
      ).rejects.toThrow('上次发布');
      const calls: unknown[] = [];
      const publish = async (...args: unknown[]) => {
        calls.push(args);
        return '1';
      };
      await expect(publishVersion({ ...input, publish })).resolves.toMatchObject({
        revision: '1',
        skipped: false,
      });
      expect(calls).toEqual([[document, 'v1', null]]);
      await expect(publishVersion({ ...input, publish })).resolves.toMatchObject({
        skipped: true,
      });
      expect(calls).toHaveLength(1);
      expect(fs.readFileSync(target, 'utf8')).toBe('preserved');
      await expect(
        publishVersion({
          ...input,
          binding: { ...binding, applicationId: '102' },
          publish,
        }),
      ).rejects.toThrow('其他目标');
      await expect(
        publishVersion({ ...input, document: { changed: true }, publish }),
      ).rejects.toThrow('同一版本');
      await publishVersion({
        ...input,
        version: 'v2',
        publish: async (_doc, _version, revision) => {
          expect(revision).toBe('1');
          return '2';
        },
      });
      await expect(publishVersion({ ...input, publish })).rejects.toThrow('历史版本');
      fs.writeFileSync(`${statePath}.lock`, '');
      await expect(publishVersion({ ...input, publish })).rejects.toThrow('发布锁');
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
});
