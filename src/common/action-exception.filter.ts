import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { ZodError } from 'zod';

const STATUS_RECOVERY: Record<
  number,
  { code: string; retryable: boolean; recoveryHint: string }
> = {
  [HttpStatus.BAD_REQUEST]: {
    code: 'VALIDATION_ERROR',
    retryable: false,
    recoveryHint: '请根据 errors[].path 与 message 修正请求参数后重新提交，切勿盲目重试相同无效参数。',
  },
  [HttpStatus.UNAUTHORIZED]: {
    code: 'UNAUTHORIZED',
    retryable: false,
    recoveryHint: '缺少或无效的用户委托身份凭证，请先完成平台授权。',
  },
  [HttpStatus.FORBIDDEN]: {
    code: 'FORBIDDEN',
    retryable: false,
    recoveryHint: '当前用户缺少所需 OA 角色或 Scope 权限，请勿更换用户或绕过校验。',
  },
  [HttpStatus.NOT_FOUND]: {
    code: 'NOT_FOUND',
    retryable: false,
    recoveryHint: '目标资源不存在，请先调用列表或搜索接口确认最新 ID。',
  },
  [HttpStatus.CONFLICT]: {
    code: 'CONFLICT',
    retryable: false,
    recoveryHint:
      '发生版本或状态冲突：请先重新读取最新数据与差异，由用户或业务规则确认是否合并，切勿直接带新 lockVersion 自动覆盖。',
  },
  [HttpStatus.PAYLOAD_TOO_LARGE]: {
    code: 'PAYLOAD_TOO_LARGE',
    retryable: false,
    recoveryHint: '响应或请求体超出上下文预算，请缩小分页 limit 或通过 sections/section 分区按需读取。',
  },
  [HttpStatus.UNPROCESSABLE_ENTITY]: {
    code: 'UNPROCESSABLE_ENTITY',
    retryable: false,
    recoveryHint: '业务规则校验未通过，请先修正设计或表单数据后再提交。',
  },
  [HttpStatus.TOO_MANY_REQUESTS]: {
    code: 'RATE_LIMITED',
    retryable: true,
    recoveryHint: '请求过于频繁，请稍后重试。',
  },
  [HttpStatus.SERVICE_UNAVAILABLE]: {
    code: 'SERVICE_UNAVAILABLE',
    retryable: true,
    recoveryHint: '服务暂不可用，写操作请先通过 oa.approval.recover 或查询接口核验状态后再决定是否重试。',
  },
};

@Catch(ZodError, HttpException)
export class ActionExceptionFilter implements ExceptionFilter {
  catch(exception: ZodError | HttpException, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const request = ctx.getRequest<Request>();
    const response = ctx.getResponse<Response>();
    const isActionRoute = (request.path ?? request.url ?? '').startsWith('/api/actions/');

    if (exception instanceof ZodError) {
      const base = {
        statusCode: HttpStatus.BAD_REQUEST,
        message: '请求参数校验失败',
        errors: exception.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
          code: issue.code,
        })),
      };
      if (!isActionRoute) {
        response.status(HttpStatus.BAD_REQUEST).json(base);
        return;
      }
      const meta = STATUS_RECOVERY[HttpStatus.BAD_REQUEST];
      response.status(HttpStatus.BAD_REQUEST).json({
        ...base,
        code: meta.code,
        retryable: meta.retryable,
        recoveryHint: meta.recoveryHint,
      });
      return;
    }

    const status = exception.getStatus();
    const raw = exception.getResponse();
    if (!isActionRoute) {
      if (typeof raw === 'string') {
        response.status(status).json({ statusCode: status, message: raw });
      } else {
        response.status(status).json(raw);
      }
      return;
    }

    const fallback = STATUS_RECOVERY[status] ?? {
      code: status >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR',
      retryable: status >= 500,
      recoveryHint:
        status >= 500
          ? '服务端内部异常，写操作请先核验业务状态后再决定是否重试。'
          : '请检查请求参数与当前业务状态。',
    };
    const body: Record<string, unknown> =
      typeof raw === 'string'
        ? { statusCode: status, message: raw }
        : { statusCode: status, ...(raw as Record<string, unknown>) };

    if (typeof body.code !== 'string' || !body.code) {
      body.code = fallback.code;
    }
    if (typeof body.retryable !== 'boolean') {
      body.retryable = fallback.retryable;
    }
    if (typeof body.recoveryHint !== 'string' || !body.recoveryHint) {
      body.recoveryHint = fallback.recoveryHint;
    }
    response.status(status).json(body);
  }
}
