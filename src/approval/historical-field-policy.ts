import { sql, type SQLWrapper } from 'drizzle-orm';

const permissionLevels = new Set(['hidden', 'readonly', 'editable']);
function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Non-requesters use the union of hidden fields of the instance's immutable version.
 * null means the version's permissions cannot be trusted: deny form reads and forecasts.
 */
export function historicalHiddenFields(version: number, rulesJson: string): Set<string> | null {
  if (version === 1) return new Set();
  if (version !== 2) return null;
  try {
    const rules: unknown = JSON.parse(rulesJson);
    if (!record(rules)) return null;
    const hidden = new Set<string>();
    for (const [id, stage] of Object.entries(rules)) {
      if (id === '__ccRules') continue;
      if (!record(stage)) return null;
      if (stage.fieldPermissions === undefined) continue;
      if (!record(stage.fieldPermissions)) return null;
      for (const [key, permission] of Object.entries(stage.fieldPermissions)) {
        if (typeof permission !== 'string' || !permissionLevels.has(permission)) return null;
        if (permission === 'hidden') hidden.add(key);
      }
    }
    return hidden;
  } catch { return null; }
}

/** Equivalent SQL policy for predicates BEFORE count, pagination or aggregation. */
export function historicalFieldVisibleSql(rules: SQLWrapper, field: SQLWrapper | string) {
  const safe = sql`CASE WHEN json_valid(${rules}) THEN ${rules} ELSE '{}' END`;
  const stage = sql`CASE WHEN r.type = 'object' THEN r.value ELSE '{}' END`;
  return sql`(
    json_valid(${rules}) = 1 AND json_type(${safe}) = 'object'
    AND NOT EXISTS (
      SELECT 1 FROM json_each(${safe}) r
      WHERE r.key <> '__ccRules' AND (
        r.type <> 'object'
        OR (json_type(${stage}, '$.fieldPermissions') IS NOT NULL
          AND json_type(${stage}, '$.fieldPermissions') <> 'object')
        OR EXISTS (
          SELECT 1 FROM json_each(${stage}, '$.fieldPermissions') p
          WHERE p.type <> 'text' OR p.value NOT IN ('hidden','readonly','editable')
             OR (p.key = ${field} AND p.value = 'hidden')
        )
      )
    )
  )`;
}
