import { z } from 'zod';
import { personalPreferencesPatchSchema } from '../users/user-preferences.service.js';
import type { ActionDefinitions } from './action-definition.js';

export const personalActionDefinitions = {
  'oa.preferences.update': {
    summary: '修改本人部分业务偏好及授权收藏模板（须携带读取摘要）',
    input: personalPreferencesPatchSchema,
    inputLocation: 'body',
    output: z.object({
      preferences: z.object({
        notifications: z.object({ task: z.boolean(), result: z.boolean(), cc: z.boolean(), reminder: z.boolean() }),
        commonComments: z.array(z.string()),
        defaultWorkbench: z.enum(['todo', 'all', 'initiated']),
        favoriteTemplateIds: z.array(z.string()),
      }),
      preferencesDigest: z.string().regex(/^[a-f0-9]{64}$/),
    }),
    responseCode: 200,
  },
} satisfies ActionDefinitions;
