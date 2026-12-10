import { Inject, Injectable } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import type { DatabaseContext } from '../db/database.js';
import { departments, userGroupMembers, users } from '../db/schema.js';
import type {
  ApproverAssigneeType,
  CompiledCcRuleV2,
  CompiledStageRuleV2,
  EmptyApproverPolicy,
} from '../workflow/flow-model.js';
import { DB_CONTEXT } from './template.service.js';

export interface ResolveApproversInput {
  rule: Pick<
    CompiledStageRuleV2,
    | 'nodeId'
    | 'assigneeType'
    | 'assigneeIds'
    | 'assigneeGroupIds'
    | 'assigneeRole'
    | 'managerLevel'
    | 'formFieldKey'
    | 'emptyApproverPolicy'
    | 'fallbackUserId'
    | 'duplicatePolicy'
  >;
  requesterId: string;
  formData: Record<string, unknown>;
  selectedApprovers?: Record<string, string[]>;
  priorApprovedUserIds: Set<string>;
}

export interface ResolveApproversResult {
  assigneeIds: string[];
  autoPassedReason?: 'empty_approver_auto_pass' | 'duplicate_approver_auto_pass';
}

@Injectable()
export class ApproverResolver {
  constructor(@Inject(DB_CONTEXT) private readonly dbCtx: DatabaseContext) {}

  resolveStageApprovers(input: ResolveApproversInput): ResolveApproversResult {
    const { rule, requesterId, formData, selectedApprovers, priorApprovedUserIds } = input;
    const rawIds = this.resolveByType({
      nodeId: rule.nodeId,
      assigneeType: rule.assigneeType,
      assigneeIds: rule.assigneeIds,
      assigneeGroupIds: rule.assigneeGroupIds,
      assigneeRole: rule.assigneeRole,
      managerLevel: rule.managerLevel,
      formFieldKey: rule.formFieldKey,
      requesterId,
      formData,
      selectedApprovers,
    });

    const dedupedRaw = [...new Set(rawIds)];

    if (dedupedRaw.length === 0) {
      return this.applyEmptyPolicy(rule.emptyApproverPolicy, rule.fallbackUserId);
    }

    if (rule.duplicatePolicy === 'auto_pass') {
      const remaining = dedupedRaw.filter(
        (id) => id !== requesterId && !priorApprovedUserIds.has(id),
      );
      if (remaining.length === 0) {
        return { assigneeIds: [], autoPassedReason: 'duplicate_approver_auto_pass' };
      }
      return { assigneeIds: remaining };
    }

    return { assigneeIds: dedupedRaw };
  }

  resolveCcRecipients(
    rule: CompiledCcRuleV2,
    requesterId: string,
    formData: Record<string, unknown>,
  ): string[] {
    return [
      ...new Set(
        this.resolveByType({
          nodeId: rule.nodeId,
          assigneeType: rule.assigneeType,
          assigneeIds: rule.assigneeIds,
          assigneeGroupIds: rule.assigneeGroupIds,
          assigneeRole: rule.assigneeRole,
          managerLevel: rule.managerLevel,
          formFieldKey: rule.formFieldKey,
          requesterId,
          formData,
        }),
      ),
    ];
  }

  private resolveByType(params: {
    nodeId: string;
    assigneeType: ApproverAssigneeType;
    assigneeIds: string[];
    assigneeGroupIds?: string[];
    assigneeRole?: string;
    managerLevel?: number;
    formFieldKey?: string;
    requesterId: string;
    formData: Record<string, unknown>;
    selectedApprovers?: Record<string, string[]>;
  }): string[] {
    const {
      nodeId,
      assigneeType,
      assigneeIds,
      assigneeGroupIds,
      assigneeRole,
      managerLevel,
      formFieldKey,
      requesterId,
      formData,
      selectedApprovers,
    } = params;

    if (assigneeType === 'users') {
      return this.filterExistingUsers(assigneeIds);
    }

    if (assigneeType === 'user_group') {
      const groupIds = (assigneeGroupIds ?? []).filter(Boolean);
      if (groupIds.length === 0) return [];
      return this.dbCtx.db
        .select({ userId: userGroupMembers.userId })
        .from(userGroupMembers)
        .innerJoin(users, eq(users.id, userGroupMembers.userId))
        .where(
          and(
            inArray(userGroupMembers.groupId, groupIds),
            eq(users.isActive, 1),
            eq(users.platformActive, 1),
          ),
        )
        .all()
        .map((r) => r.userId);
    }

    if (assigneeType === 'manager' || assigneeType === 'multi_manager') {
      const targetLevel = assigneeType === 'multi_manager' ? (managerLevel ?? 1) : 1;
      const chain: string[] = [];
      let cursorId: string | null = requesterId;
      for (let i = 0; i < targetLevel && cursorId; i++) {
        const userRow = this.dbCtx.db
          .select({ managerId: users.managerId })
          .from(users)
          .where(eq(users.id, cursorId))
          .get();
        if (!userRow?.managerId || chain.includes(userRow.managerId)) break;
        const exists = this.dbCtx.db
          .select({ id: users.id })
          .from(users)
          .where(eq(users.id, userRow.managerId))
          .get();
        if (!exists) break;
        chain.push(exists.id);
        cursorId = exists.id;
      }
      return this.filterExistingUsers(chain);
    }

    if (assigneeType === 'role') {
      const role = assigneeRole?.trim();
      if (!role) return [];
      return this.dbCtx.db
        .select({ id: users.id })
        .from(users)
        .where(
          and(
            eq(users.role, role),
            eq(users.isActive, 1),
            eq(users.platformActive, 1),
          ),
        )
        .all()
        .map((u) => u.id);
    }

    if (assigneeType === 'dept_head') {
      const requester = this.dbCtx.db
        .select({
          departmentId: users.departmentId,
          department: users.department,
        })
        .from(users)
        .where(eq(users.id, requesterId))
        .get();
      if (!requester) return [];

      let dept: { headUserId: string | null } | undefined;
      if (requester.departmentId) {
        dept = this.dbCtx.db
          .select({ headUserId: departments.headUserId })
          .from(departments)
          .where(eq(departments.id, requester.departmentId))
          .get();
      } else if (requester.department) {
        dept = this.dbCtx.db
          .select({ headUserId: departments.headUserId })
          .from(departments)
          .where(eq(departments.name, requester.department))
          .get();
      }
      if (!dept?.headUserId) return [];
      return this.filterExistingUsers([dept.headUserId]);
    }

    if (assigneeType === 'form_user') {
      if (!formFieldKey) return [];
      const raw = formData[formFieldKey];
      const candidates = Array.isArray(raw)
        ? raw.filter((v): v is string => typeof v === 'string')
        : typeof raw === 'string' && raw.trim()
          ? [raw.trim()]
          : [];
      return this.filterExistingUsers(candidates);
    }

    if (assigneeType === 'self_select') {
      const chosen = selectedApprovers?.[nodeId] ?? [];
      return this.filterExistingUsers(chosen);
    }

    return [];
  }

  private filterExistingUsers(ids: string[]): string[] {
    if (ids.length === 0) return [];
    const orderedIds = [...new Set(ids)];
    const activeIds = new Set(
      this.dbCtx.db
        .select({ id: users.id })
        .from(users)
        .where(
          and(
            inArray(users.id, orderedIds),
            eq(users.isActive, 1),
            eq(users.platformActive, 1),
          ),
        )
        .all()
        .map((user) => user.id),
    );
    return orderedIds.filter((id) => activeIds.has(id));
  }

  private applyEmptyPolicy(
    policy: EmptyApproverPolicy,
    fallbackUserId?: string,
  ): ResolveApproversResult {
    if (policy === 'auto_pass') {
      return { assigneeIds: [], autoPassedReason: 'empty_approver_auto_pass' };
    }
    if (policy === 'fallback_user' && fallbackUserId) {
      const found = this.filterExistingUsers([fallbackUserId]);
      if (found.length > 0) return { assigneeIds: found };
    }
    if (policy !== 'admin' && policy !== 'fallback_user') {
      throw new Error('流程未匹配到有效审批人，且没有配置可用的兜底规则');
    }
    const admins = this.dbCtx.db
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          eq(users.role, 'admin'),
          eq(users.isActive, 1),
          eq(users.platformActive, 1),
        ),
      )
      .all()
      .map((u) => u.id);
    if (admins.length > 0) return { assigneeIds: [admins[0]] };
    throw new Error('流程没有匹配到审批人，且系统没有有效的管理员兜底人');
  }
}
