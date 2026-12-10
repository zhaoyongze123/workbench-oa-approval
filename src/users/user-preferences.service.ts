import { createHash } from 'node:crypto';
import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import type { DatabaseContext } from '../db/database.js';
import { userPreferences } from '../db/schema.js';
import { DB_CONTEXT } from '../approval/template.service.js';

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

const commonPatch = z.object({
  notifications: notificationPatchSchema.optional(),
  commonComments: z.array(z.string().trim().min(1).max(120)).max(8).optional(),
  defaultWorkbench: z.enum(['todo', 'all', 'initiated']).optional(),
}).strict();
const digestSchema = z.string().regex(/^[a-f0-9]{64}$/);
const notEmpty = (value: object) => Object.keys(value).length > 0;

export const personalPreferencesPatchSchema = z.object({
  expectedDigest: digestSchema,
  patch: commonPatch.refine(notEmpty, '至少提供一项偏好'),
}).strict();

/** Browser only: ACE remains unable to mutate resource favorites. */
export const webPreferencesPatchSchema = z.object({
  expectedDigest: digestSchema,
  patch: commonPatch.extend({
    favoriteTemplateIds: z.array(z.string().min(1)).max(100).refine(ids => new Set(ids).size === ids.length, '收藏模板不能重复').optional(),
  }).strict().refine(notEmpty, '至少提供一项偏好'),
}).strict();

const DEFAULT_PERSONAL_PREFERENCES: PersonalPreferences = {
  notifications: { task: true, result: true, cc: true, reminder: true },
  commonComments: ['已核对，同意', '请补充材料后重新提交'],
  defaultWorkbench: 'todo',
  favoriteTemplateIds: [],
};

@Injectable()
export class UserPreferencesService {
  constructor(@Inject(DB_CONTEXT) private readonly dbCtx: DatabaseContext) {}

  get(userId: string): PersonalPreferences {
    const row = this.dbCtx.db
      .select()
      .from(userPreferences)
      .where(eq(userPreferences.userId, userId))
      .get();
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
    const preferences = this.get(userId);
    return { preferences, preferencesDigest: this.digest(userId, preferences) };
  }

  patch(userId: string, input: z.infer<typeof personalPreferencesPatchSchema>) {
    return this.applyPatch(userId, personalPreferencesPatchSchema.parse(input));
  }

  patchWeb(userId: string, input: z.infer<typeof webPreferencesPatchSchema>, assertCanFavorite: (id: string) => void) {
    return this.applyPatch(userId, webPreferencesPatchSchema.parse(input), assertCanFavorite);
  }

  private applyPatch(userId: string, parsed: z.infer<typeof webPreferencesPatchSchema>, assertCanFavorite?: (id: string) => void) {
    return this.dbCtx.sqlite.transaction(() => {
      const current = this.snapshot(userId);
      if (current.preferencesDigest !== parsed.expectedDigest) {
        throw new ConflictException({
          code: 'PREFERENCES_CONFLICT',
          message: '本人偏好已变化，请重新读取后确认修改',
        });
      }
      if (parsed.patch.favoriteTemplateIds) {
        const existing = new Set(current.preferences.favoriteTemplateIds);
        for (const id of parsed.patch.favoriteTemplateIds) if (!existing.has(id)) assertCanFavorite?.(id);
      }
      const next = {
        ...current.preferences,
        ...parsed.patch,
        notifications: {
          ...current.preferences.notifications,
          ...parsed.patch.notifications,
        },
      };
      if (this.digest(userId, next) !== current.preferencesDigest) {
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
    const now = new Date().toISOString();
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
  }

  private parseJson<T>(raw: string, fallback: T): T {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }
}
