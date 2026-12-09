import { Body, Controller, Get, Header, Put, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { BrowserIdentityGuard, type MemberRequest } from '../workbench/browser-identity.guard.js';
import { SettingsService } from '../settings/settings.service.js';
import { UserPreferencesService } from './user-preferences.service.js';

const preferencesSchema = z.object({
  notifications: z.object({ task: z.boolean(), result: z.boolean(), cc: z.boolean(), reminder: z.boolean() }),
  commonComments: z.array(z.string().trim().min(1).max(120)).max(8),
  defaultWorkbench: z.enum(['todo', 'all', 'initiated']),
  favoriteTemplateIds: z.array(z.string().min(1)).max(100),
});

@Controller('api/me/preferences')
@UseGuards(BrowserIdentityGuard)
export class UserPreferencesController {
  constructor(
    private readonly preferences: UserPreferencesService,
    private readonly settings: SettingsService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store, private')
  get(@Req() req: MemberRequest) {
    return {
      preferences: this.preferences.get(req.member.localUserId),
      globalNotificationsEnabled: this.settings.getAllSettings().notification.inAppEnabled,
    };
  }

  @Put()
  @Header('Cache-Control', 'no-store, private')
  update(@Req() req: MemberRequest, @Body() body: unknown) {
    return { preferences: this.preferences.update(req.member.localUserId, preferencesSchema.parse(body)) };
  }
}
