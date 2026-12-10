import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

export const settingsCategorySchema = z.enum(['general', 'approval', 'notification', 'file', 'data', 'security']);
export const writableSettingsCategorySchema = z.enum(['general', 'approval', 'notification', 'file']);
export type SettingsCategory = z.infer<typeof settingsCategorySchema>;

export const settingsSchemas = {
  general: z.object({ appName: z.string().trim().min(1).max(100) }).strict(),
  approval: z.object({
    defaultEmptyPolicy: z.enum(['admin', 'auto_pass']),
    allowWithdraw: z.boolean(),
    requireRejectComment: z.boolean(),
  }).strict(),
  notification: z.object({
    reminderEnabled: z.boolean(),
    reminderCooldownHours: z.number().int().min(1).max(72),
    inAppEnabled: z.boolean(),
  }).strict(),
  file: z.object({
    maxSizeMb: z.number().int().min(1).max(50),
    orphanRetentionHours: z.number().int().min(1).max(8760),
  }).strict(),
  data: z.object({
    backupRetentionDays: z.number().int().min(1).max(365),
    lastBackupAt: z.string().datetime().nullable(),
  }).strict(),
  security: z.object({
    auditRetentionDays: z.number().int().min(7).max(3650),
  }).strict(),
};

export function validateSettingsPatch(category: SettingsCategory, patch: unknown, internal = false): Record<string, unknown> {
  const schema = category === 'data' && !internal
    ? settingsSchemas.data.omit({ lastBackupAt: true })
    : settingsSchemas[category];
  const parsed = schema.partial().safeParse(patch);
  if (!parsed.success || Object.keys(parsed.data).length === 0) {
    throw new BadRequestException('设置字段未知、为空或不符合类型及范围约束');
  }
  return parsed.data;
}
