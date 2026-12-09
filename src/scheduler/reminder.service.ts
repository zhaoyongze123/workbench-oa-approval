import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { and, eq, isNotNull, lte } from 'drizzle-orm';
import type { DatabaseContext } from '../db/database.js';
import { approvalTasks, notifications, userPreferences } from '../db/schema.js';
import { DB_CONTEXT } from '../approval/template.service.js';
import { SettingsService } from '../settings/settings.service.js';

const REMINDER_COOLDOWN_MS = 4 * 60 * 60 * 1000; // 4 hours between repeated reminders

@Injectable()
export class ReminderService {
  constructor(
    @Inject(DB_CONTEXT) private readonly dbCtx: DatabaseContext,
    @Optional() private readonly settings?: SettingsService,
  ) {}

  @Cron(CronExpression.EVERY_5_MINUTES)
  handleCron() {
    this.scanAndSendOverdueReminders();
  }

  scanAndSendOverdueReminders(nowIso = new Date().toISOString()): number {
    const notifCfg = this.settings?.getAllSettings().notification;
    if (
      notifCfg &&
      (notifCfg.reminderEnabled === false || notifCfg.inAppEnabled === false)
    ) {
      return 0;
    }
    const cooldownMs =
      (notifCfg?.reminderCooldownHours ?? 4) * 60 * 60 * 1000 ||
      REMINDER_COOLDOWN_MS;
    const nowMs = new Date(nowIso).getTime();
    const overdueTasks = this.dbCtx.db
      .select()
      .from(approvalTasks)
      .where(
        and(
          eq(approvalTasks.status, 'pending'),
          isNotNull(approvalTasks.dueAt),
          lte(approvalTasks.dueAt, nowIso),
        ),
      )
      .all();

    let sentCount = 0;

    const tx = this.dbCtx.sqlite.transaction(() => {
      for (const task of overdueTasks) {
        const personalPreferences = this.dbCtx.db
          .select({ value: userPreferences.notificationPreferencesJson })
          .from(userPreferences)
          .where(eq(userPreferences.userId, task.assigneeId))
          .get();
        if (personalPreferences) {
          try {
            const value = JSON.parse(personalPreferences.value) as { reminder?: boolean };
            if (value.reminder === false) continue;
          } catch {
            // Malformed personal preferences retain the default enabled behavior.
          }
        }
        if (task.remindedAt) {
          const lastMs = new Date(task.remindedAt).getTime();
          if (nowMs - lastMs < cooldownMs) {
            continue;
          }
        }

        const nextCount = (task.remindCount ?? 0) + 1;
        const dedupeKey = `reminder:${task.id}:${nextCount}`;

        const inserted = this.dbCtx.db
          .insert(notifications)
          .values({
            id: randomUUID(),
            userId: task.assigneeId,
            instanceId: task.instanceId,
            type: 'task_overdue_reminder',
            title: '审批待办超时催办',
            content: `您在节点「${task.stageId}」的审批任务已超时，请尽快处理（第 ${nextCount} 次提醒）。`,
            isRead: 0,
            dedupeKey,
            createdAt: nowIso,
          })
          .onConflictDoNothing()
          .run();

        if (inserted.changes > 0) {
          this.dbCtx.db
            .update(approvalTasks)
            .set({
              remindedAt: nowIso,
              remindCount: nextCount,
            })
            .where(eq(approvalTasks.id, task.id))
            .run();
          sentCount += 1;
        }
      }
    });

    tx();
    return sentCount;
  }
}
