import {
  Inject,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { WorkbenchClient, WorkbenchError } from '@basilos-ai/workbench-sdk';
import type { Request } from 'express';
import { resolveDeploymentTier } from '../config/runtime-config.js';
import { UserService } from './user.service.js';

export const APPLICATION_ID = Symbol('APPLICATION_ID');

interface AuthenticatedMember {
  localUserId: string;
  workbenchUserId: string;
  role: string;
  displayName: string;
  devAuthEnabled: boolean;
}

export interface MemberRequest extends Request {
  member: AuthenticatedMember;
}

export function isDevAuthEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  // 仅 development 层级允许开发身份；staging 与 production 一律关闭。
  if (resolveDeploymentTier(env) !== 'development') return false;
  return env.OA_DEV_AUTH === 'true';
}

@Injectable()
export class BrowserIdentityGuard implements CanActivate {
  constructor(
    private readonly sdk: WorkbenchClient,
    @Inject(APPLICATION_ID) private readonly applicationId: string,
    private readonly users: UserService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<MemberRequest>();
    const hasGatewayHeader =
      request.headers['x-workbench-user-assertion'] !== undefined;

    if (!hasGatewayHeader && isDevAuthEnabled()) {
      const requestedId = String(
        request.headers['x-dev-user-id'] ?? 'u_req',
      ).trim();
      const localUser =
        this.users.getById(requestedId) ?? this.users.getById('u_req');
      if (!localUser) {
        throw new UnauthorizedException('开发模式用户不存在，请开启 OA_SEED_DEMO=true');
      }
      this.users.assertActive(localUser);
      request.member = {
        localUserId: localUser.id,
        workbenchUserId: localUser.workbenchUserId,
        role: localUser.role,
        displayName: localUser.displayName,
        devAuthEnabled: true,
      };
      return true;
    }

    try {
      const browserUser = await this.sdk.getBrowserUser(
        request.headers,
        this.applicationId,
      );
      if (request.headers['x-workbench-request-context'] !== undefined) {
        const context = await this.sdk.readUserContext(request.headers);
        if (context.userId !== browserUser.userId()) {
          throw new UnauthorizedException('Workbench 用户上下文与浏览器身份不匹配');
        }
      }
      const localUser = this.users.assertActive(this.users.ensureByWorkbenchId(
        browserUser.userId(),
        browserUser.getUserDisplayName() ?? browserUser.getUsername(),
      ));
      request.member = {
        localUserId: localUser.id,
        workbenchUserId: localUser.workbenchUserId,
        role: localUser.role,
        displayName: localUser.displayName,
        devAuthEnabled: isDevAuthEnabled(),
      };
      return true;
    } catch (error) {
      if (!(error instanceof WorkbenchError)) throw error;
      if (error.code === 'invalid_token') {
        throw new UnauthorizedException('请从 Workbench 应用入口访问');
      }
      throw new ServiceUnavailableException('暂时无法验证 Workbench 身份');
    }
  }
}
