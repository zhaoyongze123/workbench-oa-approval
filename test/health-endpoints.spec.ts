import { ServiceUnavailableException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import type { DatabaseContext } from '../src/db/database.js';
import { HealthController } from '../src/workbench/health.controller.js';

function createController(databaseAvailable = true): HealthController {
  const dbCtx = {
    db: {
      get: () => {
        if (!databaseAvailable) throw new Error('database is down');
        return { ok: 1 };
      },
    },
  } as unknown as DatabaseContext;
  return new HealthController(dbCtx);
}

describe('健康检查端点', () => {
  it('存活探针不依赖数据库并携带版本、构建与层级信息', () => {
    const result = createController(false).live();
    expect(result).toMatchObject({ status: 'ok', tier: expect.any(String) });
    expect(result.version).toBeTruthy();
    expect(result.commit).toBeTruthy();
    expect(typeof result.uptimeSeconds).toBe('number');
  });

  it('就绪探针在数据库可用时返回检查结果', () => {
    expect(createController().ready()).toMatchObject({
      status: 'ok',
      checks: { database: 'ok' },
    });
  });

  it('就绪探针在数据库不可用时抛出 503', () => {
    expect(() => createController(false).ready()).toThrow(ServiceUnavailableException);
  });
});
