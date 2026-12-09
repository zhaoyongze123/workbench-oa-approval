import { Inject, Injectable } from '@nestjs/common';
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
