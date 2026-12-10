import type { PersonalPreferences, PersonalPreferencesPatch } from './api';

export function diffPreferences(base: PersonalPreferences, next: PersonalPreferences): PersonalPreferencesPatch {
  const patch: PersonalPreferencesPatch = {};
  const notifications: Partial<PersonalPreferences['notifications']> = {};
  for (const key of ['task', 'result', 'cc', 'reminder'] as const) {
    if (base.notifications[key] !== next.notifications[key]) notifications[key] = next.notifications[key];
  }
  if (Object.keys(notifications).length) patch.notifications = notifications;
  if (base.defaultWorkbench !== next.defaultWorkbench) patch.defaultWorkbench = next.defaultWorkbench;
  if (JSON.stringify(base.commonComments) !== JSON.stringify(next.commonComments)) patch.commonComments = next.commonComments;
  if (JSON.stringify(base.favoriteTemplateIds) !== JSON.stringify(next.favoriteTemplateIds)) patch.favoriteTemplateIds = next.favoriteTemplateIds;
  return patch;
}

export function applyPreferencesPatch(base: PersonalPreferences, patch: PersonalPreferencesPatch): PersonalPreferences {
  return { ...base, ...patch, notifications: { ...base.notifications, ...patch.notifications } };
}

/** Reapply favorite additions/removals instead of replacing another session's list. */
export function rebasePreferencesPatch(original: PersonalPreferences, latest: PersonalPreferences, patch: PersonalPreferencesPatch): PersonalPreferences {
  if (!patch.favoriteTemplateIds) return applyPreferencesPatch(latest, patch);
  const removed = new Set(original.favoriteTemplateIds.filter(id => !patch.favoriteTemplateIds!.includes(id)));
  const added = patch.favoriteTemplateIds.filter(id => !original.favoriteTemplateIds.includes(id));
  return applyPreferencesPatch(latest, { ...patch, favoriteTemplateIds: [...new Set([...latest.favoriteTemplateIds.filter(id => !removed.has(id)), ...added])] });
}
