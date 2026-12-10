import { eq } from 'drizzle-orm';
import type { DatabaseContext } from '../db/database.js';
import { notifications, userPreferences } from '../db/schema.js';

export function personalNotificationEnabled(db: DatabaseContext, userId: string, category: 'task' | 'result' | 'cc' | 'reminder'): boolean {
  const row = db.db.select({ value: userPreferences.notificationPreferencesJson })
    .from(userPreferences).where(eq(userPreferences.userId, userId)).get();
  if (!row) return true;
  try { return (JSON.parse(row.value) as Partial<Record<typeof category, boolean>>)[category] !== false; }
  catch { return true; }
}

export function deliverNotification(db: DatabaseContext, globallyEnabled: boolean, value: typeof notifications.$inferInsert) {
  const category = value.type === 'cc' ? 'cc' :
    value.type === 'reminder' || value.type === 'task_overdue_reminder' ? 'reminder' :
    ['instance_approved','instance_rejected','instance_withdrawn'].includes(value.type) ? 'result' : 'task';
  if (!globallyEnabled || !personalNotificationEnabled(db, value.userId, category)) return false;
  return db.db.insert(notifications).values(value).onConflictDoNothing().run().changes === 1;
}
