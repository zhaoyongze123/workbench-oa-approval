import {
  Body,
  Controller,
  HttpCode,
  Param,
  Put,
  Req,
} from '@nestjs/common';
import {
  receiveUserSync,
  WorkbenchClient,
} from '@basilos-ai/workbench-sdk';
import { WorkbenchPublic } from '@basilos-ai/workbench-sdk/nestjs';
import type { Request } from 'express';
import { UserService } from './user.service.js';

@Controller('integration/users')
export class UserSyncController {
  constructor(
    private readonly sdk: WorkbenchClient,
    private readonly users: UserService,
  ) {}

  @Put(':workbenchUserId')
  @HttpCode(204)
  @WorkbenchPublic()
  async syncUser(
    @Param('workbenchUserId') workbenchUserId: string,
    @Req() req: Request,
    @Body() body: unknown,
  ): Promise<void> {
    await receiveUserSync(
      this.sdk,
      req.headers,
      req.method,
      workbenchUserId,
      body,
      async (id, update) => {
        await this.users.applyWorkbenchUpdate(id, update);
      },
    );
  }
}
