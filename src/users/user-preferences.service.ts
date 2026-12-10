import { createHash } from 'node:crypto';
import { ConflictException, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import type { DatabaseContext } from '../db/database.js';
import { userPreferences, users } from '../db/schema.js';
import { DB_CONTEXT, TemplateService } from '../approval/template.service.js';

export interface PersonalPreferences {
  notifications: { task: boolean; result: boolean; cc: boolean; reminder: boolean };
  commonComments: string[];
  defaultWorkbench: 'todo' | 'all' | 'initiated';
  favoriteTemplateIds: string[];
}

const notificationPatchSchema = z.object({
  task: z.boolean().optional(),
  result: z.boolean().optional(),
  cc: z.boolean().optional(),
  reminder: z.boolean().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, '至少提供一项通知偏好');

export const personalPreferencesPatchSchema = z.object({
  expectedDigest: z.string().regex(/^[a-f0-9]{64}$/),
  patch: z.object({
    notifications: notificationPatchSchema.optional(),
    commonComments: z.array(z.string().trim().min(1).max(120)).max(8).optional(),
    defaultWorkbench: z.enum(['todo', 'all', 'initiated']).optional(),
    favoriteTemplateIds: z.array(z.string().min(1).max(100)).max(100).refine(ids => new Set(ids).size === ids.length, '收藏模板ID不能重复').optional(),
  }).strict().refine((value) => Object.keys(value).length > 0, '至少提供一项偏好'),
}).strict();

const DEFAULT_PERSONAL_PREFERENCES: PersonalPreferences = {
  notifications: { task: true, result: true, cc: true, reminder: true },
  commonComments: ['已核对，同意', '请补充材料后重新提交'],
  defaultWorkbench: 'todo',
  favoriteTemplateIds: [],
};

@Injectable()
export class UserPreferencesService {
  constructor(@Inject(DB_CONTEXT) private readonly dbCtx: DatabaseContext, private readonly templates: TemplateService) {}

  get(userId: string): PersonalPreferences {
    const row = this.dbCtx.db
      .select()
      .from(userPreferences)
      .where(eq(userPreferences.userId, userId))
      .get();
    return this.decode(row);
  }

  private decode(row: typeof userPreferences.$inferSelect | undefined): PersonalPreferences {
    if (!row) return structuredClone(DEFAULT_PERSONAL_PREFERENCES);
    return {
      notifications: {
        ...DEFAULT_PERSONAL_PREFERENCES.notifications,
        ...this.parseJson<Partial<PersonalPreferences['notifications']>>(
          row.notificationPreferencesJson,
          {},
        ),
      },
      commonComments: this.parseJson(row.commonCommentsJson, DEFAULT_PERSONAL_PREFERENCES.commonComments),
      defaultWorkbench: row.defaultWorkbench as PersonalPreferences['defaultWorkbench'],
      favoriteTemplateIds: this.parseJson(row.favoriteTemplateIdsJson, []),
    };
  }

  snapshot(userId: string) {
    const row = this.dbCtx.db.select().from(userPreferences).where(eq(userPreferences.userId, userId)).get();
    const preferences = this.decode(row);
    return { preferences, preferencesDigest: createHash('sha256').update(JSON.stringify([this.digest(userId, preferences), row?.updatedAt ?? null])).digest('hex') };
  }

  patch(userId: string, input: z.infer<typeof personalPreferencesPatchSchema>) {
    const parsed = personalPreferencesPatchSchema.parse(input);
    return this.dbCtx.sqlite.transaction(() => {
      const actor = this.dbCtx.db.select().from(users).where(eq(users.id, userId)).get();
      if (!actor || actor.isActive !== 1 || actor.platformActive !== 1) throw new ForbiddenException('账号不可用');
      const current = this.snapshot(userId);
      if (current.preferencesDigest !== parsed.expectedDigest) {
        throw new ConflictException({
          code: 'PREFERENCES_CONFLICT',
          message: '本人偏好已变化，请重新读取后确认修改',
        });
      }
      // Existing stale favorites may be retained or removed; newly added favorites must be launchable now.
      for (const id of parsed.patch.favoriteTemplateIds ?? []) {
        if (!current.preferences.favoriteTemplateIds.includes(id)) this.templates.assertCanLaunchTemplate(userId, id);
      }
      const next = {
        ...current.preferences,
        ...parsed.patch,
        notifications: {
          ...current.preferences.notifications,
          ...parsed.patch.notifications,
        },
      };
      if (this.digest(userId, next) !== this.digest(userId, current.preferences)) {
        this.update(userId, next);
      }
      return this.snapshot(userId);
    }).immediate();
  }

  private digest(userId: string, value: PersonalPreferences): string {
    // 固定字段顺序，并绑定本人身份；不同成员相同的偏好也不能复用摘要。
    return createHash('sha256').update(JSON.stringify([
      userId,
      value.notifications.task,
      value.notifications.result,
      value.notifications.cc,
      value.notifications.reminder,
      value.commonComments,
      value.defaultWorkbench,
      value.favoriteTemplateIds,
    ])).digest('hex');
  }

  update(userId: string, value: PersonalPreferences): PersonalPreferences {
    return this.dbCtx.sqlite.transaction(() => {
      const previous = this.dbCtx.db.select({ updatedAt: userPreferences.updatedAt }).from(userPreferences).where(eq(userPreferences.userId, userId)).get();
      const timestamp = Date.parse(previous?.updatedAt ?? '');
      const now = new Date(Math.max(Date.now(), Number.isFinite(timestamp) ? timestamp + 1 : 0)).toISOString();
      this.dbCtx.db
        .insert(userPreferences)
        .values({
          userId,
          notificationPreferencesJson: JSON.stringify(value.notifications),
          commonCommentsJson: JSON.stringify(value.commonComments),
          defaultWorkbench: value.defaultWorkbench,
          favoriteTemplateIdsJson: JSON.stringify(value.favoriteTemplateIds),
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: userPreferences.userId,
          set: {
            notificationPreferencesJson: JSON.stringify(value.notifications),
            commonCommentsJson: JSON.stringify(value.commonComments),
            defaultWorkbench: value.defaultWorkbench,
            favoriteTemplateIdsJson: JSON.stringify(value.favoriteTemplateIds),
            updatedAt: now,
          },
        })
        .run();
      return this.get(userId);
    }).immediate();
  }

  private parseJson<T>(raw: string, fallback: T): T {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }
}
