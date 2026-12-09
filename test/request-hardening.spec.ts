import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  assertValidAllowlistEntry,
  isLoopbackAddress,
  isSourceAllowed,
  matchesAllowlistEntry,
  normalizeAddress,
} from '../src/common/ip-allowlist.js';
import {
  DEV_ONLY_HEADERS,
  InMemoryRateLimiter,
  createRequestHardeningMiddleware,
  resolveClientIp,
  sanitizeRequestId,
  stripDevOnlyHeaders,
} from '../src/common/request-hardening.js';
import {
  StructuredLogger,
  formatLogRecord,
  redact,
} from '../src/common/structured-logger.js';
import type { RuntimeConfig } from '../src/config/runtime-config.js';

function createConfig(overrides: Partial<RuntimeConfig> = {}): RuntimeConfig {
  return {
    tier: 'development',
    hardened: false,
    port: 3108,
    host: '127.0.0.1',
    dbPath: ':memory:',
    uploadDir: '/tmp/oa-uploads',
    backupDir: '/tmp/oa-backups',
    logLevel: 'debug',
    logFormat: 'json',
    trustProxy: false,
    requestTimeoutMs: 0,
    rateLimit: null,
    sourceAllowlist: [],
    sourceAllowlistDisabled: false,
    devAuth: false,
    seedDemo: false,
    bootstrapAdminWorkbenchIds: [],
    ...overrides,
  };
}

function createSilentLogger(): StructuredLogger {
  return new StructuredLogger('Test', { level: 'debug', format: 'json' }, () => {});
}

function createApp(config: RuntimeConfig, remoteAddress?: string) {
  const app = express();
  if (remoteAddress) {
    app.use((req, _res, next) => {
      Object.defineProperty(req.socket, 'remoteAddress', {
        value: remoteAddress,
        configurable: true,
      });
      next();
    });
  }
  app.use(createRequestHardeningMiddleware(config, createSilentLogger()));
  app.get('/api/health/ready', (_req, res) => {
    res.json({ status: 'ok' });
  });
  app.get('/api/echo', (req, res) => {
    res.json({
      devUserId: req.headers['x-dev-user-id'] ?? null,
      requestId: res.getHeader('X-Request-Id') ?? null,
    });
  });
  return app;
}

describe('源站允许列表', () => {
  it('归一化 IPv4 映射地址并匹配 CIDR 与精确地址', () => {
    expect(normalizeAddress('::ffff:10.0.0.8')).toBe('10.0.0.8');
    expect(matchesAllowlistEntry('10.0.0.8', '10.0.0.0/24')).toBe(true);
    expect(matchesAllowlistEntry('10.0.1.8', '10.0.0.0/24')).toBe(false);
    expect(matchesAllowlistEntry('192.168.10.5', '192.168.10.5')).toBe(true);
    expect(matchesAllowlistEntry('2001:db8::1', '2001:db8::1')).toBe(true);
    expect(() => assertValidAllowlistEntry('10.0.0.0/64')).toThrow('CIDR 前缀无效');
    expect(() => assertValidAllowlistEntry('not-an-ip')).toThrow('无效地址');
  });

  it('回环地址始终放行，未配置允许列表时不限制', () => {
    expect(isLoopbackAddress('127.0.0.1')).toBe(true);
    expect(isLoopbackAddress('::1')).toBe(true);
    expect(isSourceAllowed('127.0.0.1', ['10.0.0.0/24'])).toBe(true);
    expect(isSourceAllowed('203.0.113.10', [])).toBe(true);
    expect(isSourceAllowed('203.0.113.10', ['10.0.0.0/24'])).toBe(false);
    expect(isSourceAllowed(undefined, ['10.0.0.0/24'])).toBe(false);
  });
});

describe('请求头净化与限流器', () => {
  it('只接受安全的请求 ID', () => {
    expect(sanitizeRequestId('abc-123')).toBe('abc-123');
    expect(sanitizeRequestId('bad id')).toBeUndefined();
    expect(sanitizeRequestId(42)).toBeUndefined();
  });

  it('剥离仅开发环境使用的请求头', () => {
    const headers: Record<string, unknown> = {
      'x-dev-user-id': 'u_admin',
      'x-oa-test-role': 'admin',
      authorization: 'Bearer token',
    };
    expect(stripDevOnlyHeaders(headers)).toEqual(['x-dev-user-id', 'x-oa-test-role']);
    expect(headers['x-dev-user-id']).toBeUndefined();
    expect(headers.authorization).toBe('Bearer token');
    expect(DEV_ONLY_HEADERS).toContain('x-dev-user-id');
  });

  it('限流器在窗口内计数并在窗口结束后重置', () => {
    const limiter = new InMemoryRateLimiter(1000, 2);
    expect(limiter.consume('a', 0).allowed).toBe(true);
    expect(limiter.consume('a', 10).allowed).toBe(true);
    expect(limiter.consume('a', 20).allowed).toBe(false);
    expect(limiter.consume('b', 20).allowed).toBe(true);
    expect(limiter.consume('a', 1001).allowed).toBe(true);
  });

  it('仅在显式信任代理时采用转发头中的客户端 IP', () => {
    const req = {
      headers: { 'x-forwarded-for': '203.0.113.10, 10.0.0.1' },
      socket: { remoteAddress: '10.0.0.2' },
    } as unknown as express.Request;
    expect(resolveClientIp(req, false)).toBe('10.0.0.2');
    expect(resolveClientIp(req, true)).toBe('203.0.113.10');
  });
});

describe('请求加固中间件', () => {
  it('非开发层级剥离开发身份头并回传请求 ID', async () => {
    const app = createApp(createConfig({ devAuth: false }));
    const response = await request(app)
      .get('/api/echo')
      .set('x-dev-user-id', 'u_admin')
      .set('x-request-id', 'req-123');
    expect(response.status).toBe(200);
    expect(response.body.devUserId).toBeNull();
    expect(response.body.requestId).toBe('req-123');
    expect(response.headers['x-request-id']).toBe('req-123');
  });

  it('开发层级保留开发身份头', async () => {
    const app = createApp(createConfig({ devAuth: true }));
    const response = await request(app).get('/api/echo').set('x-dev-user-id', 'u_req');
    expect(response.body.devUserId).toBe('u_req');
  });

  it('拒绝允许列表之外的源站', async () => {
    const app = createApp(
      createConfig({ sourceAllowlist: ['10.0.0.0/24'] }),
      '203.0.113.10',
    );
    const blocked = await request(app).get('/api/echo');
    expect(blocked.status).toBe(403);
    const loopback = await request(createApp(createConfig({ sourceAllowlist: ['10.0.0.0/24'] })))
      .get('/api/echo');
    expect(loopback.status).toBe(200);
  });

  it('触发限流时返回 429，且健康探针不受限流影响', async () => {
    const app = createApp(createConfig({ rateLimit: { windowMs: 60_000, max: 1 } }));
    expect((await request(app).get('/api/echo')).status).toBe(200);
    expect((await request(app).get('/api/echo')).status).toBe(429);
    expect((await request(app).get('/api/health/ready')).status).toBe(200);
  });
});

describe('结构化日志', () => {
  it('脱敏敏感字段并限制结构深度', () => {
    expect(
      redact({
        authorization: 'Bearer secret',
        nested: { clientSecret: 'value', keep: 'ok' },
      }),
    ).toEqual({
      authorization: '[redacted]',
      nested: { clientSecret: '[redacted]', keep: 'ok' },
    });
    expect(redact('x'.repeat(2100))).toHaveLength(2001);
  });

  it('按级别过滤并输出 JSON 或文本格式', () => {
    const lines: string[] = [];
    const logger = new StructuredLogger(
      'Unit',
      { level: 'warn', format: 'json' },
      (line) => lines.push(line),
    );
    logger.emit('info', 'ignored');
    logger.emit('warn', 'kept', { token: 'secret-value' });
    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines[0]!) as {
      level: string;
      context: string;
      message: string;
      fields: { token: string };
    };
    expect(parsed).toMatchObject({
      level: 'warn',
      context: 'Unit',
      message: 'kept',
      fields: { token: '[redacted]' },
    });

    expect(
      formatLogRecord(
        {
          timestamp: '2026-01-01T00:00:00.000Z',
          level: 'info',
          context: 'OA',
          message: 'started',
        },
        'text',
      ),
    ).toBe('2026-01-01T00:00:00.000Z INFO [OA] started');
  });
});
