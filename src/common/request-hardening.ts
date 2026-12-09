import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import express, { type NextFunction, type Request, type Response } from 'express';
import type { RuntimeConfig } from '../config/runtime-config.js';
import { isSourceAllowed } from './ip-allowlist.js';
import type { StructuredLogger } from './structured-logger.js';

/** 仅开发/测试使用的请求头；非开发层级一律剥离，生产逻辑永不读取。 */
export const DEV_ONLY_HEADERS = [
  'x-dev-user-id',
  'x-oa-test-user',
  'x-oa-test-role',
] as const;

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
const HEALTH_PATH_PREFIX = '/api/health';

export function sanitizeRequestId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return REQUEST_ID_PATTERN.test(trimmed) ? trimmed : undefined;
}

/** 客户端 IP 仅用于日志与限流；是否信任转发头由 OA_TRUST_PROXY 显式开启。 */
export function resolveClientIp(req: Request, trustProxy: boolean): string {
  if (trustProxy) {
    const forwarded = req.headers['x-forwarded-for'];
    const raw = Array.isArray(forwarded) ? forwarded[0] : forwarded;
    const first = raw?.split(',')[0]?.trim();
    if (first) return first;
  }
  return req.socket?.remoteAddress ?? 'unknown';
}

interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: number;
}

export class InMemoryRateLimiter {
  private readonly hits = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly windowMs: number,
    private readonly max: number,
  ) {}

  consume(key: string, now = Date.now()): RateLimitResult {
    const existing = this.hits.get(key);
    if (!existing || existing.resetAt <= now) {
      const entry = { count: 1, resetAt: now + this.windowMs };
      this.hits.set(key, entry);
      return {
        allowed: true,
        remaining: Math.max(0, this.max - 1),
        resetAt: entry.resetAt,
      };
    }
    existing.count += 1;
    if (this.hits.size > 10_000) this.prune(now);
    return {
      allowed: existing.count <= this.max,
      remaining: Math.max(0, this.max - existing.count),
      resetAt: existing.resetAt,
    };
  }

  private prune(now: number): void {
    for (const [key, entry] of this.hits) {
      if (entry.resetAt <= now) this.hits.delete(key);
    }
  }
}

export function stripDevOnlyHeaders(
  headers: Record<string, unknown>,
): string[] {
  const stripped: string[] = [];
  for (const header of DEV_ONLY_HEADERS) {
    if (headers[header] !== undefined) {
      delete headers[header];
      stripped.push(header);
    }
  }
  return stripped;
}

function isApiPath(path: string): boolean {
  return path.startsWith('/api/') || path.startsWith('/integration/');
}

export function createRequestHardeningMiddleware(
  config: RuntimeConfig,
  logger: StructuredLogger,
): express.RequestHandler {
  const rateLimit = config.rateLimit;
  const limiter = rateLimit
    ? new InMemoryRateLimiter(rateLimit.windowMs, rateLimit.max)
    : null;
  const enforceSource =
    !config.sourceAllowlistDisabled && config.sourceAllowlist.length > 0;

  return (req: Request, res: Response, next: NextFunction) => {
    const requestId = sanitizeRequestId(req.headers['x-request-id']) ?? randomUUID();
    res.setHeader('X-Request-Id', requestId);
    const startedAt = Date.now();
    const remoteAddress = req.socket?.remoteAddress;
    const clientIp = resolveClientIp(req, config.trustProxy);
    const isHealth = req.path.startsWith(HEALTH_PATH_PREFIX);

    if (enforceSource && !isSourceAllowed(remoteAddress, config.sourceAllowlist)) {
      logger.emit('warn', '源站访问被拒绝', {
        requestId,
        path: req.path,
        remoteAddress: remoteAddress ?? 'unknown',
      });
      res.status(403).json({ message: '源站访问被拒绝' });
      return;
    }

    if (!config.devAuth) {
      const stripped = stripDevOnlyHeaders(
        req.headers as unknown as Record<string, unknown>,
      );
      if (stripped.length > 0) {
        logger.emit('warn', '已剥离仅开发环境使用的请求头', {
          requestId,
          headers: stripped,
        });
      }
    }

    if (limiter && rateLimit && !isHealth) {
      const result = limiter.consume(clientIp);
      res.setHeader('X-RateLimit-Limit', String(rateLimit.max));
      res.setHeader('X-RateLimit-Remaining', String(result.remaining));
      if (!result.allowed) {
        logger.emit('warn', '请求触发限流', {
          requestId,
          path: req.path,
          ip: clientIp,
        });
        res.status(429).json({ message: '请求过于频繁，请稍后重试' });
        return;
      }
    }

    if (config.requestTimeoutMs > 0) {
      res.setTimeout(config.requestTimeoutMs, () => {
        logger.emit('warn', '请求处理超时', {
          requestId,
          path: req.path,
          timeoutMs: config.requestTimeoutMs,
        });
        if (!res.headersSent) {
          res.status(503).json({ message: '请求处理超时' });
        }
      });
    }

    res.on('finish', () => {
      const durationMs = Date.now() - startedAt;
      const status = res.statusCode;
      const level =
        status >= 500
          ? 'error'
          : status >= 400
            ? 'warn'
            : isHealth || !isApiPath(req.path)
              ? 'debug'
              : 'info';
      logger.emit(level, 'request', {
        requestId,
        method: req.method,
        path: req.path,
        status,
        durationMs,
        ip: clientIp,
      });
    });

    next();
  };
}

export function applyRequestHardening(
  app: INestApplication,
  config: RuntimeConfig,
  logger: StructuredLogger,
): void {
  app.use(createRequestHardeningMiddleware(config, logger));
}
