import {
  AbilityBuilder,
  createMongoAbility,
  type MongoAbility,
} from '@casl/ability';
import { packRules } from '@casl/ability/extra';
import { ForbiddenException, Injectable } from '@nestjs/common';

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

export interface AbilityActor {
  userId: string;
  role: string;
  isActive: boolean;
}

@Injectable()
export class AbilityFactory {
  createForActor(actor: AbilityActor): AppAbility {
    const { can, cannot, build } = new AbilityBuilder<AppAbility>(
      createMongoAbility,
    );

    if (!actor.isActive) {
      return build();
    }

    if (actor.role === 'admin') {
      can('manage', 'all');
      return build();
    }

    // Standard member permissions (lightweight 2-role model, resource/field rules)
    can('read', 'Template');
    can('read', 'User');
    can('read', 'UserGroup');
    can('create', 'Instance');
    can('read', 'Instance');
    can('withdraw', 'Instance');
    can(['approve', 'reject', 'transfer'], 'Task');
    can(['read', 'create'], 'Attachment');
    can('read', 'AgentAction');

    cannot('manage', [
      'User',
      'UserGroup',
      'Template',
      'Analytics',
      'Settings',
      'AuditLog',
    ]);

    return build();
  }

  packForActor(actor: AbilityActor) {
    const ability = this.createForActor(actor);
    return packRules(ability.rules);
  }

  assertCan(
    actor: AbilityActor,
    action: AppAction,
    subject: AppSubject,
    message = '当前身份无权执行该操作',
  ): void {
    const ability = this.createForActor(actor);
    if (!ability.can(action, subject)) {
      throw new ForbiddenException(message);
    }
  }
}
