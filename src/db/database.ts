import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import * as schema from './schema.js';

export type AppDb = BetterSQLite3Database<typeof schema>;

export interface DatabaseContext {
  sqlite: Database.Database;
  db: AppDb;
}

export function initSchema(sqlite: Database.Database): void {
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('busy_timeout = 5000');

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      workbench_user_id TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      email TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL DEFAULT 'member',
      manager_id TEXT,
      sync_version INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS approval_templates (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      draft_form_schema_json TEXT NOT NULL,
      draft_flow_config_json TEXT NOT NULL,
      latest_version_no INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS approval_template_versions (
      id TEXT PRIMARY KEY,
      template_id TEXT NOT NULL REFERENCES approval_templates(id),
      version_no INTEGER NOT NULL,
      form_schema_json TEXT NOT NULL,
      flow_rules_json TEXT NOT NULL,
      bpmn_xml TEXT NOT NULL,
      published_at TEXT NOT NULL,
      UNIQUE(template_id, version_no)
    );

    CREATE TABLE IF NOT EXISTS approval_instances (
      id TEXT PRIMARY KEY,
      template_id TEXT NOT NULL REFERENCES approval_templates(id),
      template_version_id TEXT NOT NULL REFERENCES approval_template_versions(id),
      requester_id TEXT NOT NULL REFERENCES users(id),
      status TEXT NOT NULL,
      current_stage_id TEXT,
      form_data_json TEXT NOT NULL,
      bpmn_state_json TEXT NOT NULL,
      lock_version INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS approval_tasks (
      id TEXT PRIMARY KEY,
      instance_id TEXT NOT NULL REFERENCES approval_instances(id),
      stage_id TEXT NOT NULL,
      assignee_id TEXT NOT NULL REFERENCES users(id),
      status TEXT NOT NULL,
      decision TEXT,
      comment TEXT,
      transferred_from TEXT,
      created_at TEXT NOT NULL,
      handled_at TEXT
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      instance_id TEXT NOT NULL REFERENCES approval_instances(id),
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      instance_id TEXT NOT NULL REFERENCES approval_instances(id),
      actor_id TEXT NOT NULL REFERENCES users(id),
      channel TEXT NOT NULL,
      action TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
}

export function createDatabase(filename = ':memory:'): DatabaseContext {
  const sqlite = new Database(filename);
  initSchema(sqlite);
  const db = drizzle(sqlite, { schema });
  return { sqlite, db };
}
