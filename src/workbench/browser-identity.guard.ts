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
import { UserService } from './user.service.js';

export const APPLICATION_ID = Symbol('APPLICATION_ID');

export interface AuthenticatedMember {
  localUserId: string;
  workbenchUserId: string;
  role: string;
  displayName: string;
}

export interface MemberRequest extends Request {
  member: AuthenticatedMember;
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
    try {
      const browserUser = await this.sdk.getBrowserUser(
        request.headers,
        this.applicationId,
      );
      const localUser = this.users.ensureByWorkbenchId(
        browserUser.userId(),
        browserUser.getUserDisplayName() ?? browserUser.getUsername(),
      );
      request.member = {
        localUserId: localUser.id,
        workbenchUserId: localUser.workbenchUserId,
        role: localUser.role,
        displayName: localUser.displayName,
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
