import { assertActionReadBudget } from '../common/action-response-budget.js';
import { Body, Controller, ForbiddenException, Get, Header, HttpCode, Post, Query } from '@nestjs/common';
import type { Actor } from '@basilos-ai/workbench-sdk';
import { ExposeApi, WorkbenchActor } from '@basilos-ai/workbench-sdk/nestjs';
import { z } from 'zod';
import { personalPreferencesPatchSchema, UserPreferencesService } from '../users/user-preferences.service.js';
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
    return assertActionReadBudget({
      user: this.users.getSessionProfile(user.id),
      ...this.preferences.snapshot(user.id),
      globalNotificationsEnabled:
        this.settings.getAllSettings().notification.inAppEnabled,
    }, '响应超出上下文预算，请缩小分页或选择更小分区后重新读取');
  }

  @Post('preferences/update')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store, private')
  @ExposeApi({ id: 'oa.preferences.update', scope: 'oa:write', identities: ['user_delegated'] })
  updatePreferences(@WorkbenchActor() actor: Actor, @Body() body: unknown) {
    const input = personalPreferencesPatchSchema.parse(body);
    const workbenchUserId = actor.userId();
    if (!workbenchUserId) throw new ForbiddenException('需要当前成员的用户委托身份');
    const user = this.users.assertActive(
      this.users.ensureByWorkbenchId(workbenchUserId, actor.getUserDisplayName() ?? undefined),
    );
    return this.preferences.patch(user.id, input);
  }
}
