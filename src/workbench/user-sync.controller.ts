import {
  BadRequestException,
  ForbiddenException,
  ServiceUnavailableException,
  UnauthorizedException,
  Body,
  Controller,
  HttpCode,
  Param,
  Put,
  Req,
} from '@nestjs/common';
import {
  receiveUserSync,
  WorkbenchError,
  WorkbenchClient,
} from '@basilos-ai/workbench-sdk';
import { ExposeApi } from '@basilos-ai/workbench-sdk/nestjs';
import type { Request } from 'express';
import { UserService } from './user.service.js';

const userSyncApi = {
  id: 'users.sync',
  scope: 'users.sync',
  name: '同步成员资料',
  identities: ['application'] as const,
};

@Controller('integration/users')
export class UserSyncController {
  constructor(
    private readonly sdk: WorkbenchClient,
    private readonly users: UserService,
  ) {}

  @Put(':workbenchUserId')
  @HttpCode(204)
  @ExposeApi(userSyncApi)
  async syncUser(
    @Param('workbenchUserId') workbenchUserId: string,
    @Req() req: Request,
    @Body() body: unknown,
  ): Promise<void> {
    try {
      await receiveUserSync(
        this.sdk,
        req.headers,
        req.method,
        workbenchUserId,
        body,
        async (id, update) => this.users.applyWorkbenchUpdate(id, update),
      );
    } catch (error) {
      if (error instanceof WorkbenchError) {
        if (error.code === 'invalid_token') throw new UnauthorizedException();
        if (['identity_not_allowed', 'insufficient_scope'].includes(error.code)) {
          throw new ForbiddenException();
        }
        throw new ServiceUnavailableException('暂时无法验证 Workbench 用户同步请求');
      }
      if (
        error instanceof TypeError &&
        /^(PUT required|Invalid user sync request|Invalid profile|Invalid profile field(?: .*)?)$/.test(
          error.message,
        )
      ) {
        throw new BadRequestException('Workbench 用户同步请求格式无效');
      }
      throw error;
    }
  }
}
