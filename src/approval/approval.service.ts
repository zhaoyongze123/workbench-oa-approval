import { createHash, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import AjvModule from 'ajv';
import addFormatsModule from 'ajv-formats';
import { and, desc, eq, inArray, like, or, sql } from 'drizzle-orm';
import type { DatabaseContext } from '../db/database.js';
import {
  approvalComments,
  approvalInstances,
  approvalTasks,
  auditLogs,
  notifications,
  users,
} from '../db/schema.js';
import { BpmnWorkflowAdapter } from '../workflow/bpmn-workflow.adapter.js';
import { ApprovalAccessPolicy } from './approval.policy.js';
import { toInstanceDetailDto, toInstanceSummaryDto } from './dto.js';
import {
  DB_CONTEXT,
  type FlowRulesMap,
  TemplateService,
} from './template.service.js';

export type ActionChannel = 'web' | 'gateway';

export interface CreateInstanceInput {
  templateId: string;
  formData: Record<string, unknown>;
  idempotencyKey?: string;
  channel?: ActionChannel;
}

export interface DecideTaskInput {
  instanceId: string;
  taskId: string;
  decision: 'approved' | 'rejected';
  comment?: string;
  channel?: ActionChannel;
  injectFailureBeforeNotify?: boolean;
}

export interface TransferTaskInput {
  instanceId: string;
  taskId: string;
  targetUserId: string;
  comment?: string;
  channel?: ActionChannel;
}

export interface ListInstancesQuery {
  scope?: 'all' | 'initiated' | 'todo' | 'done';
  status?: 'pending' | 'approved' | 'rejected' | 'withdrawn';
  search?: string;
  limit?: number;
  offset?: number;
}

function canonicalStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalStringify).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
      a.localeCompare(b),
    );
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalStringify(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function computeIdempotencyHash(
  templateId: string,
  formData: Record<string, unknown>,
): string {
  return createHash('sha256')
    .update(canonicalStringify({ templateId, formData }))
    .digest('hex');
}

@Injectable()
export class ApprovalService {
  private readonly ajv: InstanceType<typeof AjvModule.default>;

  constructor(
    @Inject(DB_CONTEXT) private readonly dbCtx: DatabaseContext,
    private readonly templates: TemplateService,
    private readonly policy: ApprovalAccessPolicy,
    private readonly bpmn: BpmnWorkflowAdapter,
  ) {
    const AjvCtor =
      (AjvModule as unknown as { default: typeof AjvModule.default }).default ??
      AjvModule;
    const addFormats =
      (addFormatsModule as unknown as { default: typeof addFormatsModule.default })
        .default ?? addFormatsModule;
    this.ajv = new AjvCtor({ allErrors: true, useDefaults: true });
    addFormats(this.ajv);
  }

  private validateFormData(
    formSchemaJson: string,
    formData: Record<string, unknown>,
  ): void {
    const schema = JSON.parse(formSchemaJson);
    const validate = this.ajv.compile(schema);
    const valid = validate(formData);
    if (!valid) {
      throw new BadRequestException({
        message: '表单数据校验失败',
        errors: validate.errors,
      });
    }
  }

  private resolveStageAssignees(
    stageId: string,
    rule: FlowRulesMap[string] | undefined,
    requesterId: string,
  ): string[] {
    if (!rule) {
      throw new BadRequestException(`流程环节 ${stageId} 未配置审批人规则`);
    }
    const type = rule.assigneeType ?? 'users';
    if (type === 'manager') {
      const requester = this.dbCtx.db
        .select({ managerId: users.managerId })
        .from(users)
        .where(eq(users.id, requesterId))
        .get();
      if (!requester?.managerId) {
        throw new BadRequestException('发起人未配置直属主管，无法提交该流程');
      }
      return [requester.managerId];
    }
    if (type === 'role') {
      if (!rule.assigneeRole) {
        throw new BadRequestException(`流程环节 ${stageId} 未指定审批角色`);
      }
      const members = this.dbCtx.db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.role, rule.assigneeRole))
        .all();
      if (members.length === 0) {
        throw new BadRequestException(
          `角色 "${rule.assigneeRole}" 下暂无可用审批人`,
        );
      }
      return members.map((m) => m.id);
    }
    if (!rule.assigneeIds || rule.assigneeIds.length === 0) {
      throw new BadRequestException(`流程环节 ${stageId} 未配置审批人`);
    }
    return Array.from(new Set(rule.assigneeIds));
  }

  async createInstance(requesterId: string, input: CreateInstanceInput) {
    const payloadHash = input.idempotencyKey
      ? computeIdempotencyHash(input.templateId, input.formData)
      : null;

    // 幂等检查：相同发起人 + idempotencyKey 必须匹配相同的请求载荷
    if (input.idempotencyKey) {
      const existing = this.dbCtx.db
        .select()
        .from(approvalInstances)
        .where(
          and(
            eq(approvalInstances.requesterId, requesterId),
            eq(approvalInstances.idempotencyKey, input.idempotencyKey),
          ),
        )
        .get();
      if (existing) {
        if (existing.idempotencyPayloadHash !== payloadHash) {
          throw new ConflictException('幂等键已用于不同的审批请求内容');
        }
        return this.getInstance(requesterId, existing.id);
      }
    }

    const version = this.templates.getLatestPublishedVersion(input.templateId);
    this.validateFormData(version.formSchemaJson, input.formData);
    const flowRules = JSON.parse(version.flowRulesJson) as FlowRulesMap;

    const step = await this.bpmn.startProcess(version.bpmnXml, {
      form: input.formData,
      requesterId,
    });

    const instanceId = randomUUID();
    const now = new Date().toISOString();
    const channel: ActionChannel = input.channel ?? 'web';
    const nextAssignees =
      step.status === 'waiting' && step.waitingStageId
        ? this.resolveStageAssignees(
            step.waitingStageId,
            flowRules[step.waitingStageId],
            requesterId,
          )
        : [];

    const commitTx = this.dbCtx.sqlite.transaction(() => {
      // 并发幂等竞态兜底
      if (input.idempotencyKey) {
        const dup = this.dbCtx.db
          .select({
            id: approvalInstances.id,
            hash: approvalInstances.idempotencyPayloadHash,
          })
          .from(approvalInstances)
          .where(
            and(
              eq(approvalInstances.requesterId, requesterId),
              eq(approvalInstances.idempotencyKey, input.idempotencyKey),
            ),
          )
          .get();
        if (dup) {
          if (dup.hash !== payloadHash) {
            throw new ConflictException('幂等键已用于不同的审批请求内容');
          }
          return dup.id;
        }
      }

      this.dbCtx.db
        .insert(approvalInstances)
        .values({
          id: instanceId,
          templateId: version.templateId,
          templateVersionId: version.id,
          requesterId,
          idempotencyKey: input.idempotencyKey ?? null,
          idempotencyPayloadHash: payloadHash,
          status: step.status === 'waiting' ? 'pending' : 'approved',
          currentStageId: step.waitingStageId,
          formDataJson: JSON.stringify(input.formData),
          bpmnStateJson: step.stateJson,
          lockVersion: 0,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      for (const assigneeId of nextAssignees) {
        this.dbCtx.db
          .insert(approvalTasks)
          .values({
            id: randomUUID(),
            instanceId,
            stageId: step.waitingStageId!,
            assigneeId,
            status: 'pending',
            createdAt: now,
          })
          .run();

        this.dbCtx.db
          .insert(notifications)
          .values({
            id: randomUUID(),
            userId: assigneeId,
            instanceId,
            type: 'task_assigned',
            title: '您有新的待审批任务',
            content: `审批单 ${instanceId} 等待您处理（环节：${step.waitingStageId}）`,
            isRead: 0,
            createdAt: now,
          })
          .run();
      }

      this.dbCtx.db
        .insert(auditLogs)
        .values({
          id: randomUUID(),
          instanceId,
          actorId: requesterId,
          channel,
          action: 'instance_created',
          payloadJson: JSON.stringify({
            templateVersionId: version.id,
            versionNo: version.versionNo,
            waitingStageId: step.waitingStageId,
          }),
          createdAt: now,
        })
        .run();

      return instanceId;
    });

    const finalId = commitTx();
    return this.getInstance(requesterId, finalId);
  }

  async decideTask(actorUserId: string, input: DecideTaskInput) {
    const instance = this.dbCtx.db
      .select()
      .from(approvalInstances)
      .where(eq(approvalInstances.id, input.instanceId))
      .get();
    if (!instance) {
      throw new NotFoundException('审批实例不存在');
    }
    if (instance.status !== 'pending') {
      throw new ConflictException('审批实例已结束，无法继续审批');
    }

    const stageTasks = this.dbCtx.db
      .select()
      .from(approvalTasks)
      .where(
        and(
          eq(approvalTasks.instanceId, instance.id),
          eq(approvalTasks.stageId, instance.currentStageId!),
        ),
      )
      .all();

    const targetTask = stageTasks.find((t) => t.id === input.taskId);
    if (!targetTask) {
      throw new NotFoundException('审批任务不存在或不在当前环节');
    }

    this.policy.assertCanActOnTask(actorUserId, targetTask);

    const version = this.templates.getVersionById(instance.templateVersionId);
    const flowRules = JSON.parse(version.flowRulesJson) as FlowRulesMap;
    const currentStageId = instance.currentStageId!;
    const stageRule = flowRules[currentStageId] ?? { mode: 'any', assigneeIds: [] };

    // P0-1 修复：只统计当前有效任务，排除历史已转交 (transferred) 任务
    const activeSiblingTasks = stageTasks.filter(
      (t) => t.id !== targetTask.id && t.status !== 'transferred',
    );
    let stageOutcome: 'stay_pending' | 'approved' | 'rejected' = 'stay_pending';
    const tasksToCancel: string[] = [];

    if (input.decision === 'rejected') {
      stageOutcome = 'rejected';
      for (const t of activeSiblingTasks) {
        if (t.status === 'pending') tasksToCancel.push(t.id);
      }
    } else if (stageRule.mode === 'any') {
      stageOutcome = 'approved';
      for (const t of activeSiblingTasks) {
        if (t.status === 'pending') tasksToCancel.push(t.id);
      }
    } else {
      const allActiveOthersApproved = activeSiblingTasks.every(
        (t) => t.status === 'approved' || t.status === 'canceled',
      );
      if (allActiveOthersApproved) {
        stageOutcome = 'approved';
      }
    }

    let nextInstanceStatus = instance.status;
    let nextStageId: string | null = currentStageId;
    let nextBpmnStateJson = instance.bpmnStateJson;
    let nextStageAssignees: string[] = [];

    if (stageOutcome === 'rejected') {
      const step = await this.bpmn.signalStage(
        instance.bpmnStateJson,
        currentStageId,
        {
          approved: false,
          outcome: 'rejected',
          form: JSON.parse(instance.formDataJson),
        },
      );
      // P0-2 修复：强断言 BPMN 引擎必须进入终态，不允许业务 rejected 与引擎 waiting 撕裂
      if (step.status !== 'completed') {
        throw new InternalServerErrorException(
          `BPMN 驳回状态不一致：预期 completed，实际 ${step.status} (${step.waitingStageId ?? 'none'})`,
        );
      }
      nextBpmnStateJson = step.stateJson;
      nextInstanceStatus = 'rejected';
      nextStageId = null;
    } else if (stageOutcome === 'approved') {
      const step = await this.bpmn.signalStage(
        instance.bpmnStateJson,
        currentStageId,
        {
          approved: true,
          outcome: 'approved',
          form: JSON.parse(instance.formDataJson),
        },
      );
      nextBpmnStateJson = step.stateJson;
      if (step.status === 'waiting' && step.waitingStageId) {
        nextInstanceStatus = 'pending';
        nextStageId = step.waitingStageId;
        nextStageAssignees = this.resolveStageAssignees(
          step.waitingStageId,
          flowRules[step.waitingStageId],
          instance.requesterId,
        );
      } else {
        nextInstanceStatus = 'approved';
        nextStageId = null;
      }
    }

    const now = new Date().toISOString();
    const channel: ActionChannel = input.channel ?? 'web';
    const expectedLockVersion = instance.lockVersion;

    const commitTx = this.dbCtx.sqlite.transaction(() => {
      const casRes = this.dbCtx.db
        .update(approvalInstances)
        .set({
          status: nextInstanceStatus,
          currentStageId: nextStageId,
          bpmnStateJson: nextBpmnStateJson,
          lockVersion: expectedLockVersion + 1,
          updatedAt: now,
        })
        .where(
          and(
            eq(approvalInstances.id, instance.id),
            eq(approvalInstances.lockVersion, expectedLockVersion),
          ),
        )
        .run();

      if (casRes.changes !== 1) {
        throw new ConflictException('并发审批冲突，请刷新后重试');
      }

      const taskUpdateRes = this.dbCtx.db
        .update(approvalTasks)
        .set({
          status: input.decision,
          decision: input.decision,
          comment: input.comment ?? null,
          handledAt: now,
        })
        .where(
          and(
            eq(approvalTasks.id, targetTask.id),
            eq(approvalTasks.status, 'pending'),
          ),
        )
        .run();

      if (taskUpdateRes.changes !== 1) {
        throw new ConflictException('审批任务已被处理');
      }

      for (const cancelId of tasksToCancel) {
        this.dbCtx.db
          .update(approvalTasks)
          .set({ status: 'canceled', handledAt: now })
          .where(
            and(
              eq(approvalTasks.id, cancelId),
              eq(approvalTasks.status, 'pending'),
            ),
          )
          .run();
      }

      for (const assigneeId of nextStageAssignees) {
        this.dbCtx.db
          .insert(approvalTasks)
          .values({
            id: randomUUID(),
            instanceId: instance.id,
            stageId: nextStageId!,
            assigneeId,
            status: 'pending',
            createdAt: now,
          })
          .run();

        this.dbCtx.db
          .insert(notifications)
          .values({
            id: randomUUID(),
            userId: assigneeId,
            instanceId: instance.id,
            type: 'task_assigned',
            title: '您有新的待审批任务',
            content: `审批单 ${instance.id} 已流转至环节 ${nextStageId}`,
            isRead: 0,
            createdAt: now,
          })
          .run();
      }

      if (input.injectFailureBeforeNotify) {
        throw new Error('Simulated DB write failure before notification commit');
      }

      if (nextInstanceStatus === 'approved' || nextInstanceStatus === 'rejected') {
        this.dbCtx.db
          .insert(notifications)
          .values({
            id: randomUUID(),
            userId: instance.requesterId,
            instanceId: instance.id,
            type: `instance_${nextInstanceStatus}`,
            title:
              nextInstanceStatus === 'approved' ? '审批已通过' : '审批已驳回',
            content: `您的审批单 ${instance.id} 最终结果为：${nextInstanceStatus}`,
            isRead: 0,
            createdAt: now,
          })
          .run();
      }

      this.dbCtx.db
        .insert(auditLogs)
        .values({
          id: randomUUID(),
          instanceId: instance.id,
          actorId: actorUserId,
          channel,
          action: `task_${input.decision}`,
          payloadJson: JSON.stringify({
            taskId: targetTask.id,
            stageId: currentStageId,
            stageOutcome,
            nextInstanceStatus,
            comment: input.comment ?? null,
          }),
          createdAt: now,
        })
        .run();
    });

    commitTx();
    return this.getInstance(actorUserId, instance.id);
  }

  transferTask(actorUserId: string, input: TransferTaskInput) {
    const now = new Date().toISOString();
    const channel: ActionChannel = input.channel ?? 'web';

    const commitTx = this.dbCtx.sqlite.transaction(() => {
      const instance = this.dbCtx.db
        .select()
        .from(approvalInstances)
        .where(eq(approvalInstances.id, input.instanceId))
        .get();
      if (!instance) {
        throw new NotFoundException('审批实例不存在');
      }
      if (instance.status !== 'pending') {
        throw new ConflictException('审批实例已结束');
      }

      const task = this.dbCtx.db
        .select()
        .from(approvalTasks)
        .where(
          and(
            eq(approvalTasks.id, input.taskId),
            eq(approvalTasks.instanceId, instance.id),
          ),
        )
        .get();
      if (!task) {
        throw new NotFoundException('审批任务不存在');
      }

      this.policy.assertCanActOnTask(actorUserId, task);

      if (input.targetUserId === actorUserId) {
        throw new BadRequestException('不能转交给自己');
      }

      const casRes = this.dbCtx.db
        .update(approvalInstances)
        .set({
          lockVersion: instance.lockVersion + 1,
          updatedAt: now,
        })
        .where(
          and(
            eq(approvalInstances.id, instance.id),
            eq(approvalInstances.lockVersion, instance.lockVersion),
          ),
        )
        .run();
      if (casRes.changes !== 1) {
        throw new ConflictException('并发冲突，请重试');
      }

      this.dbCtx.db
        .update(approvalTasks)
        .set({
          status: 'transferred',
          comment: input.comment ?? null,
          handledAt: now,
        })
        .where(eq(approvalTasks.id, task.id))
        .run();

      const newTaskId = randomUUID();
      this.dbCtx.db
        .insert(approvalTasks)
        .values({
          id: newTaskId,
          instanceId: instance.id,
          stageId: task.stageId,
          assigneeId: input.targetUserId,
          status: 'pending',
          transferredFrom: actorUserId,
          createdAt: now,
        })
        .run();

      this.dbCtx.db
        .insert(notifications)
        .values({
          id: randomUUID(),
          userId: input.targetUserId,
          instanceId: instance.id,
          type: 'task_transferred',
          title: '收到转交的审批任务',
          content: `${actorUserId} 将审批单 ${instance.id} 转交给您处理`,
          isRead: 0,
          createdAt: now,
        })
        .run();

      this.dbCtx.db
        .insert(auditLogs)
        .values({
          id: randomUUID(),
          instanceId: instance.id,
          actorId: actorUserId,
          channel,
          action: 'task_transferred',
          payloadJson: JSON.stringify({
            fromTaskId: task.id,
            newTaskId,
            targetUserId: input.targetUserId,
            comment: input.comment ?? null,
          }),
          createdAt: now,
        })
        .run();

      return newTaskId;
    });

    const newTaskId = commitTx();
    return {
      ...this.getInstance(input.targetUserId, input.instanceId),
      newTaskId,
    };
  }

  withdrawInstance(
    actorUserId: string,
    instanceId: string,
    channel: ActionChannel = 'web',
  ) {
    const now = new Date().toISOString();
    const commitTx = this.dbCtx.sqlite.transaction(() => {
      const instance = this.dbCtx.db
        .select()
        .from(approvalInstances)
        .where(eq(approvalInstances.id, instanceId))
        .get();
      if (!instance) {
        throw new NotFoundException('审批实例不存在');
      }
      if (instance.requesterId !== actorUserId) {
        throw new ForbiddenException('仅发起人可撤回审批单');
      }
      if (instance.status !== 'pending') {
        throw new ConflictException('仅审批中的单据可撤回');
      }

      const casRes = this.dbCtx.db
        .update(approvalInstances)
        .set({
          status: 'withdrawn',
          currentStageId: null,
          bpmnStateJson: JSON.stringify({
            terminated: true,
            reason: 'withdrawn',
            terminatedAt: now,
          }),
          lockVersion: instance.lockVersion + 1,
          updatedAt: now,
        })
        .where(
          and(
            eq(approvalInstances.id, instance.id),
            eq(approvalInstances.lockVersion, instance.lockVersion),
          ),
        )
        .run();
      if (casRes.changes !== 1) {
        throw new ConflictException('并发冲突，请重试');
      }

      this.dbCtx.db
        .update(approvalTasks)
        .set({ status: 'canceled', handledAt: now })
        .where(
          and(
            eq(approvalTasks.instanceId, instance.id),
            eq(approvalTasks.status, 'pending'),
          ),
        )
        .run();

      this.dbCtx.db
        .insert(auditLogs)
        .values({
          id: randomUUID(),
          instanceId: instance.id,
          actorId: actorUserId,
          channel,
          action: 'instance_withdrawn',
          payloadJson: JSON.stringify({}),
          createdAt: now,
        })
        .run();
    });

    commitTx();
    return this.getInstance(actorUserId, instanceId);
  }

  addComment(
    actorUserId: string,
    instanceId: string,
    content: string,
    channel: ActionChannel = 'web',
  ) {
    const detail = this.getInstance(actorUserId, instanceId);
    const now = new Date().toISOString();
    const commentId = randomUUID();

    this.dbCtx.sqlite.transaction(() => {
      this.dbCtx.db
        .insert(approvalComments)
        .values({
          id: commentId,
          instanceId: detail.instance.id,
          authorId: actorUserId,
          content: content.trim(),
          createdAt: now,
        })
        .run();

      this.dbCtx.db
        .insert(auditLogs)
        .values({
          id: randomUUID(),
          instanceId: detail.instance.id,
          actorId: actorUserId,
          channel,
          action: 'comment_added',
          payloadJson: JSON.stringify({ commentId }),
          createdAt: now,
        })
        .run();
    })();

    return this.getInstance(actorUserId, instanceId);
  }

  getInstance(actorUserId: string, instanceId: string) {
    const instance = this.dbCtx.db
      .select()
      .from(approvalInstances)
      .where(eq(approvalInstances.id, instanceId))
      .get();
    if (!instance) {
      throw new NotFoundException('审批实例不存在');
    }
    const tasks = this.dbCtx.db
      .select()
      .from(approvalTasks)
      .where(eq(approvalTasks.instanceId, instanceId))
      .all();

    this.policy.assertCanViewInstance(actorUserId, instance, tasks);

    const comments = this.dbCtx.db
      .select()
      .from(approvalComments)
      .where(eq(approvalComments.instanceId, instanceId))
      .all();

    const logs = this.dbCtx.db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.instanceId, instanceId))
      .all();

    return toInstanceDetailDto(instance, tasks, comments, logs);
  }

  listInstances(actorUserId: string, query: ListInstancesQuery = {}) {
    const scope = query.scope ?? 'all';
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 100);
    const offset = Math.max(query.offset ?? 0, 0);

    const taskInstanceRows = this.dbCtx.db
      .selectDistinct({ instanceId: approvalTasks.instanceId })
      .from(approvalTasks)
      .where(
        scope === 'todo'
          ? and(
              eq(approvalTasks.assigneeId, actorUserId),
              eq(approvalTasks.status, 'pending'),
            )
          : scope === 'done'
            ? and(
                eq(approvalTasks.assigneeId, actorUserId),
                inArray(approvalTasks.status, ['approved', 'rejected', 'transferred']),
              )
            : eq(approvalTasks.assigneeId, actorUserId),
      )
      .all();

    const taskInstanceIds = taskInstanceRows.map((r) => r.instanceId);

    let scopeCond;
    if (scope === 'initiated') {
      scopeCond = eq(approvalInstances.requesterId, actorUserId);
    } else if (scope === 'todo' || scope === 'done') {
      if (taskInstanceIds.length === 0) {
        return { items: [], total: 0, limit, offset };
      }
      scopeCond = inArray(approvalInstances.id, taskInstanceIds);
    } else {
      scopeCond =
        taskInstanceIds.length > 0
          ? or(
              eq(approvalInstances.requesterId, actorUserId),
              inArray(approvalInstances.id, taskInstanceIds),
            )
          : eq(approvalInstances.requesterId, actorUserId);
    }

    const filters = [scopeCond];
    if (query.status) {
      filters.push(eq(approvalInstances.status, query.status));
    }
    if (query.search?.trim()) {
      const pattern = `%${query.search.trim()}%`;
      filters.push(
        or(
          like(approvalInstances.id, pattern),
          like(approvalInstances.formDataJson, pattern),
        )!,
      );
    }
    const whereCond = filters.length === 1 ? filters[0] : and(...filters);

    const totalRow = this.dbCtx.db
      .select({ count: sql<number>`count(*)` })
      .from(approvalInstances)
      .where(whereCond)
      .get();
    const total = Number(totalRow?.count ?? 0);

    const rows = this.dbCtx.db
      .select()
      .from(approvalInstances)
      .where(whereCond)
      .orderBy(desc(approvalInstances.createdAt))
      .limit(limit)
      .offset(offset)
      .all();

    return {
      items: rows.map(toInstanceSummaryDto),
      total,
      limit,
      offset,
    };
  }

  listMyTodoTasks(actorUserId: string) {
    return this.dbCtx.db
      .select()
      .from(approvalTasks)
      .where(
        and(
          eq(approvalTasks.assigneeId, actorUserId),
          eq(approvalTasks.status, 'pending'),
        ),
      )
      .all();
  }

  listNotifications(userId: string, unreadOnly = false) {
    return this.dbCtx.db
      .select()
      .from(notifications)
      .where(
        unreadOnly
          ? and(eq(notifications.userId, userId), eq(notifications.isRead, 0))
          : eq(notifications.userId, userId),
      )
      .orderBy(desc(notifications.createdAt))
      .all();
  }

  markNotificationRead(userId: string, notificationId: string) {
    const res = this.dbCtx.db
      .update(notifications)
      .set({ isRead: 1 })
      .where(
        and(
          eq(notifications.id, notificationId),
          eq(notifications.userId, userId),
        ),
      )
      .run();
    if (res.changes === 0) {
      throw new NotFoundException('站内信不存在');
    }
    return { ok: true };
  }

  markAllNotificationsRead(userId: string) {
    this.dbCtx.db
      .update(notifications)
      .set({ isRead: 1 })
      .where(and(eq(notifications.userId, userId), eq(notifications.isRead, 0)))
      .run();
    return { ok: true };
  }
}
