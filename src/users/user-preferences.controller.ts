import { Body, Controller, Get, Header, Headers, HttpException, Patch, Put, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { BrowserIdentityGuard, type MemberRequest } from '../workbench/browser-identity.guard.js';
import { SettingsService } from '../settings/settings.service.js';
import { TemplateService } from '../approval/template.service.js';
import { UserPreferencesService, webPreferencesPatchSchema } from './user-preferences.service.js';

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
    private readonly templates: TemplateService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store, private')
  get(@Req() req: MemberRequest) {
    return {
      ...this.preferences.snapshot(req.member.localUserId),
      globalNotificationsEnabled: this.settings.getAllSettings().notification.inAppEnabled,
    };
  }

  @Patch()
  @Header('Cache-Control', 'no-store, private')
  patch(@Req() req: MemberRequest, @Body() body: unknown) {
    const userId = req.member.localUserId;
    return this.preferences.patchWeb(userId, webPreferencesPatchSchema.parse(body), (id) => this.templates.assertCanLaunchTemplate(userId, id));
  }

  // Full replacement is conditional as well; never allow legacy blind writes.
  @Put()
  @Header('Cache-Control', 'no-store, private')
  update(@Req() req: MemberRequest, @Body() body: unknown, @Headers('if-match') ifMatch?: string) {
    const expectedDigest = ifMatch?.match(/^"([a-f0-9]{64})"$/)?.[1];
    if (!expectedDigest) throw new HttpException('A valid If-Match preference digest is required', 428);
    const userId = req.member.localUserId;
    return this.preferences.patchWeb(userId, { expectedDigest, patch: preferencesSchema.parse(body) }, (id) => this.templates.assertCanLaunchTemplate(userId, id));
  }
}
