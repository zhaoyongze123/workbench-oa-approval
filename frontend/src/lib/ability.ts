import { createMongoAbility, type MongoAbility } from '@casl/ability';
import { unpackRules, type PackRule } from '@casl/ability/extra';
import { AbilityProvider, Can, useAbility } from '@casl/react';

export type AppAction =
  | 'manage'
  | 'read'
  | 'create'
  | 'update'
  | 'delete'
  | 'approve'
  | 'reject'
  | 'transfer'
  | 'withdraw'
  | 'export'
  | 'sync';

export type AppSubject =
  | 'User'
  | 'UserGroup'
  | 'Template'
  | 'Instance'
  | 'Task'
  | 'Attachment'
  | 'Analytics'
  | 'Settings'
  | 'AuditLog'
  | 'AgentAction'
  | 'all';

export type AppAbility = MongoAbility<[AppAction, AppSubject]>;

export function buildAbilityFromPacked(
  packed: Array<PackRule<AppAbility['rules'][number]>>,
): AppAbility {
  return createMongoAbility<[AppAction, AppSubject]>(unpackRules(packed));
}

export { AbilityProvider, Can, useAbility };
