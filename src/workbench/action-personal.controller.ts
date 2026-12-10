import { Controller, ForbiddenException, Get, Header, Query } from '@nestjs/common';
import type { Actor } from '@basilos-ai/workbench-sdk';
import { ExposeApi, WorkbenchActor } from '@basilos-ai/workbench-sdk/nestjs';
import { z } from 'zod';
import { UserPreferencesService } from '../users/user-preferences.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { UserService } from './user.service.js';

const noParameters = z.object({}).strict();

@Controller('api/actions/personal')
export class PersonalActionsController {
  constructor(
    private readonly users: UserService,
    private readonly preferences: UserPreferencesService,
    private readonly settings: SettingsService,
  ) {}

  @Get('context')
  @Header('Cache-Control', 'no-store, private')
  @ExposeApi({ id: 'oa.context.get', scope: 'oa:read', identities: ['user_delegated'] })
  getContext(@WorkbenchActor() actor: Actor, @Query() query: unknown) {
    noParameters.parse(query);
    const workbenchUserId = actor.userId();
    if (!workbenchUserId) throw new ForbiddenException('需要当前成员的用户委托身份');
    // 执行者只来自已验签Actor；不接受可被替换成其他成员的查询ID。
    const user = this.users.assertActive(
      this.users.ensureByWorkbenchId(
        workbenchUserId,
        actor.getUserDisplayName() ?? undefined,
      ),
    );
    return {
      user: this.users.getSessionProfile(user.id),
      preferences: this.preferences.get(user.id),
      globalNotificationsEnabled:
        this.settings.getAllSettings().notification.inAppEnabled,
    };
  }
}
