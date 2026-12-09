import {
  BadRequestException,
  Injectable,
  type INestApplication,
  type NestMiddleware,
} from '@nestjs/common';
import express, { type NextFunction, type Request, type Response } from 'express';

export const PAYLOAD_LIMITS = {
  maxBodyBytes: '256kb',
  maxDepth: 20,
  maxArrayLength: 500,
  maxObjectKeys: 200,
  maxTotalNodes: 5000,
} as const;

export type PayloadLimitsConfig = typeof PAYLOAD_LIMITS;

/**
 * 在进入 Zod Schema 校验前校验请求体结构，防止深层嵌套或超大集合导致内存/CPU 耗尽。
 */
export function assertSafePayloadStructure(
  value: unknown,
  limits: PayloadLimitsConfig = PAYLOAD_LIMITS,
): void {
  if (value == null || typeof value !== 'object') return;

  const stack: Array<{ node: unknown; depth: number }> = [{ node: value, depth: 1 }];
  let totalNodes = 0;

  while (stack.length > 0) {
    const current = stack.pop()!;
    totalNodes += 1;
    if (totalNodes > limits.maxTotalNodes) {
      throw new BadRequestException(
        `请求体结构节点总数超过限制（最多 ${limits.maxTotalNodes} 个节点）`,
      );
    }

    if (current.depth > limits.maxDepth) {
      throw new BadRequestException(
        `请求体嵌套深度超过限制（最多 ${limits.maxDepth} 层）`,
      );
    }

    const { node, depth } = current;
    if (node == null || typeof node !== 'object') continue;

    if (Array.isArray(node)) {
      if (node.length > limits.maxArrayLength) {
        throw new BadRequestException(
          `请求体数组长度超过限制（最多 ${limits.maxArrayLength} 项）`,
        );
      }
      for (let i = 0; i < node.length; i += 1) {
        const item = node[i];
        if (item != null && typeof item === 'object') {
          stack.push({ node: item, depth: depth + 1 });
        } else {
          totalNodes += 1;
          if (totalNodes > limits.maxTotalNodes) {
            throw new BadRequestException(
              `请求体结构节点总数超过限制（最多 ${limits.maxTotalNodes} 个节点）`,
            );
          }
        }
      }
      continue;
    }

    const keys = Object.keys(node as Record<string, unknown>);
    if (keys.length > limits.maxObjectKeys) {
      throw new BadRequestException(
        `请求体对象键数量超过限制（最多 ${limits.maxObjectKeys} 个字段）`,
      );
    }
    const record = node as Record<string, unknown>;
    for (let i = 0; i < keys.length; i += 1) {
      const child = record[keys[i]!];
      if (child != null && typeof child === 'object') {
        stack.push({ node: child, depth: depth + 1 });
      } else {
        totalNodes += 1;
        if (totalNodes > limits.maxTotalNodes) {
          throw new BadRequestException(
            `请求体结构节点总数超过限制（最多 ${limits.maxTotalNodes} 个节点）`,
          );
        }
      }
    }
  }
}

@Injectable()
export class PayloadStructureMiddleware implements NestMiddleware {
  use(req: Request, _res: Response, next: NextFunction): void {
    if (req.body != null && typeof req.body === 'object') {
      assertSafePayloadStructure(req.body);
    }
    next();
  }
}

export function applyBodyParsers(app: INestApplication): void {
  app.use(express.json({ limit: PAYLOAD_LIMITS.maxBodyBytes }));
  app.use(express.urlencoded({ extended: true, limit: PAYLOAD_LIMITS.maxBodyBytes }));
}
