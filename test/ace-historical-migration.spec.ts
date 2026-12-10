import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createDatabase } from '../src/db/database.js';

const migrations = fileURLToPath(new URL('../drizzle/', import.meta.url));
const journal = JSON.parse(fs.readFileSync(path.join(migrations, 'meta/_journal.json'), 'utf8')) as {
  entries: Array<{ idx: number; tag: string }>;
};
const at = '2026-01-01T00:00:00.000Z';

describe('ACE historical SQLite migration', () => {
  it.each([0, 5, 7, 8])('preserves historical rows from migration %i and can reopen without repeating migration', (revision) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oa-ace-migration-'));
    const historical = path.join(root, 'historical');
    fs.mkdirSync(path.join(historical, 'meta'), { recursive: true });
    const entries = journal.entries.filter(entry => entry.idx <= revision);
    fs.writeFileSync(path.join(historical, 'meta/_journal.json'), JSON.stringify({ ...journal, entries }));
    for (const entry of entries) fs.copyFileSync(path.join(migrations, entry.tag + '.sql'), path.join(historical, entry.tag + '.sql'));
    const dbFile = path.join(root, 'legacy.sqlite');
    let ctx: ReturnType<typeof createDatabase> | undefined;
    try {
      ctx = createDatabase(dbFile, historical);
      const db = ctx.sqlite;
      const insert = (table: string, values: Record<string, string | number | null>) => {
        const columns = Object.keys(values);
        db.prepare('INSERT INTO ' + table + ' (' + columns.join(',') + ') VALUES (' + columns.map(() => '?').join(',') + ')').run(...Object.values(values));
      };
      insert('users', { id: 'req', workbench_user_id: '100', display_name: '历史发起人', sync_version: 47, updated_at: at });
      insert('users', { id: 'app', workbench_user_id: '101', display_name: '历史审批人', role: 'admin', updated_at: at });
      insert('approval_templates', { id: 'tpl', code: 'legacy', name: '历史模板', status: 'published', draft_form_schema_json: '{}', draft_flow_config_json: '{}', latest_version_no: 1, created_at: at, updated_at: at });
      insert('approval_template_versions', { id: 'ver', template_id: 'tpl', version_no: 1, form_schema_json: '{}', flow_rules_json: '{}', bpmn_xml: '<definitions/>', published_at: at });
      insert('approval_instances', { id: 'inst', template_id: 'tpl', template_version_id: 'ver', requester_id: 'req', idempotency_key: 'key', status: 'pending', current_stage_id: 'stage1', form_data_json: '{"subject":"保留"}', bpmn_state_json: '{}', lock_version: 2, created_at: at, updated_at: at });
      insert('approval_tasks', { id: 'task', instance_id: 'inst', stage_id: 'stage1', assignee_id: 'app', status: 'pending', created_at: at });
      insert('approval_comments', { id: 'comment', instance_id: 'inst', author_id: 'req', content: '历史评论', created_at: at });
      insert('notifications', { id: 'notice', user_id: 'app', instance_id: 'inst', type: 'task_assigned', title: '待办', content: '历史消息', created_at: at });
      insert('audit_logs', { id: 'audit', instance_id: 'inst', actor_id: 'req', channel: 'web', action: 'instance_created', payload_json: '{}', created_at: at });
      if (revision >= 5) {
        insert('attachments', { id: 'file', instance_id: 'inst', uploader_id: 'req', original_name: '历史.txt', storage_key: 'legacy.txt', mime_type: 'text/plain', size_bytes: 7, created_at: at });
        insert('system_settings', { key: 'general', category: 'general', value_json: '{"appName":"历史系统"}', updated_at: at });
        insert('permission_audit_logs', { id: 'perm', actor_id: 'app', target_type: 'template', target_id: 'tpl', action: 'publish', created_at: at });
      }
      if (revision >= 7) db.prepare('UPDATE users SET workbench_sync_version=? WHERE id=?').run('47', 'req');
      if (revision >= 8) {
        insert('user_preferences', { user_id: 'req', notification_preferences_json: '{"inAppEnabled":false}', common_comments_json: '["历史意见"]', default_workbench: 'initiated', favorite_template_ids_json: '["tpl"]', updated_at: at });
        db.prepare('UPDATE notifications SET delivery_visible=0 WHERE id=?').run('notice');
      }
      const tables = ['users','approval_templates','approval_template_versions','approval_instances','approval_tasks','approval_comments','notifications','audit_logs', ...(revision >= 5 ? ['attachments','system_settings','permission_audit_logs'] : []), ...(revision >= 8 ? ['user_preferences'] : [])];
      const snapshots = tables.map(table => ({ table, rows: db.prepare('SELECT * FROM ' + table).all() as Array<Record<string, unknown>> }));
      db.close(); ctx = undefined;
      for (let pass = 0; pass < 2; pass++) {
        ctx = createDatabase(dbFile);
        const migrated = ctx.sqlite;
        for (const { table, rows } of snapshots) {
          const after = migrated.prepare('SELECT * FROM ' + table).all();
          expect(after).toHaveLength(rows.length);
          for (const row of rows) expect(after).toContainEqual(expect.objectContaining(row));
        }
        expect(migrated.prepare('SELECT workbench_sync_version FROM users WHERE id=?').get('req')).toEqual({ workbench_sync_version: '47' });
        expect(migrated.prepare('SELECT current_activation_id FROM approval_instances WHERE id=?').get('inst')).toEqual({ current_activation_id: null });
        expect(migrated.prepare('SELECT design_snapshot_json FROM approval_template_versions WHERE id=?').get('ver')).toEqual({ design_snapshot_json: null });
        expect(migrated.prepare('SELECT activation_id FROM approval_tasks WHERE id=?').get('task')).toEqual({ activation_id: null });
        expect(migrated.prepare('SELECT COUNT(*) AS n FROM approval_workflow_checkpoints').get()).toEqual({ n: 0 });
        expect(migrated.pragma('integrity_check')).toEqual([{ integrity_check: 'ok' }]);
        expect(migrated.pragma('foreign_key_check')).toEqual([]);
        expect(migrated.prepare('SELECT COUNT(*) AS n FROM __drizzle_migrations').get()).toEqual({ n: journal.entries.length });
        expect(() => migrated.prepare('INSERT INTO approval_instances (id,template_id,template_version_id,requester_id,idempotency_key,status,form_data_json,bpmn_state_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)').run('duplicate','tpl','ver','req','key','pending','{}','{}',at,at)).toThrow(/UNIQUE/);
        migrated.close(); ctx = undefined;
      }
    } finally {
      ctx?.sqlite.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
