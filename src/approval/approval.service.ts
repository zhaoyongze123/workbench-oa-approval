import { createHash, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import AjvModule from 'ajv';
import addFormatsModule from 'ajv-formats';
import { and, desc, eq, inArray, like, or, sql } from 'drizzle-orm';
import { AttachmentService } from '../attachment/attachment.service.js';
import type { DatabaseContext } from '../db/database.js';
import { SettingsService } from '../settings/settings.service.js';
import {
  approvalComments,
  approvalInstances,
  approvalTasks,
  approvalTemplateVersions,
  auditLogs,
  notifications,
  userPreferences,
  users,
} from '../db/schema.js';
import { BpmnWorkflowAdapter } from '../workflow/bpmn-workflow.adapter.js';
import type { CompiledCcRuleV2, CompiledStageRuleV2 } from '../workflow/flow-model.js';
import { ApprovalAccessPolicy } from './approval.policy.js';
import { ApproverResolver } from './approver-resolver.js';
import { toInstanceDetailDto, toInstanceSummaryDto } from './dto.js';
import { FieldPermissionService } from './field-permission.service.js';
import {
  DB_CONTEXT,
  type FlowRulesMap,
  TemplateService,
} from './template.service.js';

export type ActionChannel = 'web' | 'gateway';

export interface CreateInstanceInput {
  templateId: string;
  formData: Record<string, unknown>;
  selectedApprovers?: Record<string, string[]>;
  idempotencyKey?: string;
  channel?: ActionChannel;
}

export interface DecideTaskInput {
  instanceId: string;
  taskId: string;
  decision: 'approved' | 'rejected';
  comment?: string;
  formDataPatch?: Record<string, unknown>;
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

export interface PreviewFlowStageDto {
  id: string;
  name: string;
  kind: 'approval' | 'handling' | 'cc';
  mode?: 'all' | 'any' | 'sequential';
  assigneeIds: string[];
  autoPassedReason?: string;
  unresolved?: boolean;
}

export interface ListInstancesQuery {
  scope?: 'all' | 'initiated' | 'todo' | 'done' | 'cc';
  templateId?: string;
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
  selectedApprovers?: Record<string, string[]>,
): string {
  return createHash('sha256')
    .update(canonicalStringify({
      templateId,
      formData,
      ...(selectedApprovers ? { selectedApprovers } : {}),
    }))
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
    private readonly approverResolver: ApproverResolver,
    private readonly fieldPermissions: FieldPermissionService,
    private readonly attachments: AttachmentService,
    @Optional() private readonly settings?: SettingsService,
  ) {
    const AjvCtor =
      (AjvModule as unknown as { default: typeof AjvModule.default }).default ??
      AjvModule;
    const addFormats =
      (addFormatsModule as unknown as { default: typeof addFormatsModule.default })
        .default ?? addFormatsModule;
    this.ajv = new AjvCtor({ allErrors: true, useDefaults: true });
    this.ajv.addKeyword('x-oa');
    addFormats(this.ajv);
  }

  private validateFormData(
    formSchemaOrJson: string | Record<string, unknown>,
    formData: Record<string, unknown>,
  ): void {
    const schema =
      typeof formSchemaOrJson === 'string'
        ? (JSON.parse(formSchemaOrJson) as Record<string, unknown>)
        : formSchemaOrJson;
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
      ? computeIdempotencyHash(input.templateId, input.formData, input.selectedApprovers)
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

    this.templates.assertCanLaunchTemplate(requesterId, input.templateId);
    const version = this.templates.getLatestPublishedVersion(input.templateId);
    const parsedSchema = JSON.parse(version.formSchemaJson) as Record<string, unknown>;
    const { formData: authoritativeFormData, effectiveSchema } =
      this.fieldPermissions.evaluateAuthoritativeForm(
        parsedSchema,
        input.formData,
        { phase: 'submit' },
      );
    this.validateFormData(effectiveSchema, authoritativeFormData);

    const isV2 = (version.flowSchemaVersion ?? 1) === 2;
    const rawRules = JSON.parse(version.flowRulesJson) as Record<string, unknown>;
    const ccRules = (rawRules.__ccRules ?? {}) as Record<string, CompiledCcRuleV2>;

    if (isV2) {
      return this.createInstanceV2({
        requesterId,
        input: { ...input, formData: authoritativeFormData },
        payloadHash,
        version,
        flowRules: rawRules as Record<string, CompiledStageRuleV2>,
        ccRules,
      });
    }

    const flowRules = rawRules as FlowRulesMap;

    const step = await this.bpmn.startProcess(version.bpmnXml, {
      form: authoritativeFormData,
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
          formDataJson: JSON.stringify(authoritativeFormData),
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

        this.insertNotification({
          id: randomUUID(),
          userId: assigneeId,
          instanceId,
          type: 'task_assigned',
          title: '您有新的待审批任务',
          content: `审批单 ${instanceId} 等待您处理（环节：${step.waitingStageId}）`,
          isRead: 0,
          createdAt: now,
        });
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
    this.attachments.linkInstanceAttachments(finalId, authoritativeFormData);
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

    if (input.decision === 'rejected') {
      const approvalCfg = this.settings?.getAllSettings().approval;
      if (approvalCfg?.requireRejectComment && !input.comment?.trim()) {
        throw new BadRequestException('系统要求驳回时必须填写原因');
      }
    }

    const version = this.templates.getVersionById(instance.templateVersionId);
    if ((version.flowSchemaVersion ?? 1) === 2) {
      return this.decideTaskV2(actorUserId, instance, version, input);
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

        this.insertNotification({
          id: randomUUID(),
          userId: assigneeId,
          instanceId: instance.id,
          type: 'task_assigned',
          title: '您有新的待审批任务',
          content: `审批单 ${instance.id} 已流转至环节 ${nextStageId}`,
          isRead: 0,
          createdAt: now,
        });
      }

      if (input.injectFailureBeforeNotify) {
        throw new Error('Simulated DB write failure before notification commit');
      }

      if (nextInstanceStatus === 'approved' || nextInstanceStatus === 'rejected') {
        this.insertNotification({
          id: randomUUID(),
          userId: instance.requesterId,
          instanceId: instance.id,
          type: `instance_${nextInstanceStatus}`,
          title:
            nextInstanceStatus === 'approved' ? '审批已通过' : '审批已驳回',
          content: `您的审批单 ${instance.id} 最终结果为：${nextInstanceStatus}`,
          isRead: 0,
          createdAt: now,
        });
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
      const transferTarget = this.dbCtx.db
        .select({ isActive: users.isActive, platformActive: users.platformActive })
        .from(users)
        .where(eq(users.id, input.targetUserId))
        .get();
      if (
        !transferTarget ||
        transferTarget.isActive === 0 ||
        transferTarget.platformActive === 0
      ) {
        throw new BadRequestException('待办承接人不存在或已停用');
      }

      const version = this.templates.getVersionById(instance.templateVersionId);
      if ((version.flowSchemaVersion ?? 1) === 2) {
        const flowRules = JSON.parse(version.flowRulesJson) as Record<
          string,
          CompiledStageRuleV2
        >;
        if (flowRules[task.stageId]?.actionPermissions?.transfer === false) {
          throw new ForbiddenException('当前审批环节禁止转交');
        }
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

      this.insertNotification({
        id: randomUUID(),
        userId: input.targetUserId,
        instanceId: instance.id,
        type: 'task_transferred',
        title: '收到转交的审批任务',
        content: `${actorUserId} 将审批单 ${instance.id} 转交给您处理`,
        isRead: 0,
        createdAt: now,
      });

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
    const approvalCfg = this.settings?.getAllSettings().approval;
    if (approvalCfg && approvalCfg.allowWithdraw === false) {
      throw new ForbiddenException('系统已关闭审批撤回功能');
    }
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
    if ('actionPermissions' in detail && detail.actionPermissions?.comment === false) {
      throw new ForbiddenException('当前审批环节禁止发表评论');
    }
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

      const recipientIds = new Set<string>();
      if (detail.instance.requesterId !== actorUserId) {
        recipientIds.add(detail.instance.requesterId);
      }
      for (const task of detail.tasks) {
        if (task.status === 'pending' && task.assigneeId !== actorUserId) {
          recipientIds.add(task.assigneeId);
        }
      }
      const snippet = content.trim().slice(0, 60);
      for (const uid of recipientIds) {
        this.insertNotification({
          id: randomUUID(),
          userId: uid,
          instanceId: detail.instance.id,
          type: 'comment',
          title: '审批单收到新评论',
          content: `${actorUserId} 评论：${snippet}`,
          isRead: 0,
          createdAt: now,
        });
      }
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

    const ccRow = this.dbCtx.db
      .select({ id: notifications.id })
      .from(notifications)
      .where(
        and(
          eq(notifications.instanceId, instanceId),
          eq(notifications.userId, actorUserId),
          eq(notifications.type, 'cc'),
        ),
      )
      .get();

    this.policy.assertCanViewInstance(actorUserId, instance, tasks, Boolean(ccRow));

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

    const version = this.templates.getVersionById(instance.templateVersionId);
    const rules = JSON.parse(version.flowRulesJson) as Record<string, unknown>;
    const ccRules = (rules.__ccRules ?? {}) as Record<string, unknown>;
    const stageNames: Record<string, string> = {};
    for (const [id, raw] of Object.entries({ ...rules, ...ccRules })) {
      if (
        raw &&
        typeof raw === 'object' &&
        'name' in raw &&
        typeof raw.name === 'string'
      ) {
        stageNames[id] = raw.name;
      }
    }
    // 历史申请必须按提交时的版本解读；仅提供展示定义，不暴露引擎状态或流程执行配置。
    const detail = {
      ...toInstanceDetailDto(instance, tasks, comments, logs),
      definition: {
        formSchema: JSON.parse(version.formSchemaJson) as Record<string, unknown>,
        uiSchema: JSON.parse(version.uiSchemaJson || '{}') as Record<string, unknown>,
        stageNames,
      },
    };
    if ((version.flowSchemaVersion ?? 1) === 2) {
      const actor = this.dbCtx.db
        .select({ role: users.role })
        .from(users)
        .where(eq(users.id, actorUserId))
        .get();
      const rawRules = JSON.parse(version.flowRulesJson) as Record<
        string,
        CompiledStageRuleV2
      >;
      const myPending = tasks.find(
        (t) => t.status === 'pending' && t.assigneeId === actorUserId,
      );
      if (myPending) {
        const rule = rawRules[myPending.stageId];
        if (rule?.fieldPermissions) {
          detail.instance.formData = this.fieldPermissions.maskHiddenFields(
            detail.instance.formData,
            rule.fieldPermissions,
          );
        }
        return {
          ...detail,
          fieldPermissions: rule?.fieldPermissions,
          actionPermissions: rule?.actionPermissions,
          returnPolicy: rule?.returnPolicy ?? 'reject_end',
          returnTargetStageId: rule?.returnTargetStageId,
        };
      }

      // Post-completion / non-pending viewer: continue masking hidden fields for non-admin, non-requester viewers
      if (actor?.role !== 'admin' && actorUserId !== instance.requesterId) {
        const myLatestTask = tasks
          .filter((t) => t.assigneeId === actorUserId)
          .at(-1);
        const rule = myLatestTask ? rawRules[myLatestTask.stageId] : undefined;
        if (rule?.fieldPermissions) {
          detail.instance.formData = this.fieldPermissions.maskHiddenFields(
            detail.instance.formData,
            rule.fieldPermissions,
          );
        }
      }
    }
    return detail;
  }

  async getInstanceWithUpcoming(actorUserId: string, instanceId: string) {
    const detail = this.getInstance(actorUserId, instanceId);
    const upcomingStages: PreviewFlowStageDto[] = [];
    if (detail.instance.status !== 'pending') {
      return { ...detail, upcomingStages };
    }

    const row = this.dbCtx.db
      .select({
        bpmnStateJson: approvalInstances.bpmnStateJson,
        templateVersionId: approvalInstances.templateVersionId,
      })
      .from(approvalInstances)
      .where(eq(approvalInstances.id, instanceId))
      .get();
    if (!row?.bpmnStateJson) {
      return { ...detail, upcomingStages };
    }

    const version = this.templates.getVersionById(row.templateVersionId);
    if ((version.flowSchemaVersion ?? 1) !== 2) {
      return { ...detail, upcomingStages };
    }

    try {
      const rawRules = JSON.parse(version.flowRulesJson) as Record<string, unknown>;
      const flowRules = rawRules as Record<string, CompiledStageRuleV2>;
      const ccRules = (rawRules.__ccRules ?? {}) as Record<string, CompiledCcRuleV2>;

      const currentWaiting = detail.tasks
        .filter((t) => t.status === 'pending')
        .map((t) => t.stageId);
      const visitedStages = new Set<string>(currentWaiting);
      const visitedCc = new Set<string>();
      const toSignal = Array.from(visitedStages);
      let stateJson = row.bpmnStateJson;

      for (let hop = 0; hop < 15 && toSignal.length > 0; hop++) {
        const stageId = toSignal.shift()!;
        const step = await this.bpmn.signalStageV2(stateJson, stageId, {
          approved: true,
          outcome: 'approved',
          form: detail.instance.formData,
        });
        for (const ccId of step.ccTriggeredIds) {
          if (visitedCc.has(ccId)) continue;
          visitedCc.add(ccId);
          const ccRule = ccRules[ccId];
          if (!ccRule) continue;
          const recipients = this.approverResolver.resolveCcRecipients(
            ccRule,
            detail.instance.requesterId,
            detail.instance.formData,
          );
          upcomingStages.push({
            id: ccId,
            name: ccRule.name,
            kind: 'cc',
            assigneeIds: recipients,
          });
        }
        stateJson = step.stateJson;
        if (step.status === 'completed') break;

        for (const nextId of step.waitingStageIds) {
          if (visitedStages.has(nextId)) continue;
          visitedStages.add(nextId);
          toSignal.push(nextId);
          const rule = flowRules[nextId];
          if (!rule) continue;
          let assigneeIds: string[] = [];
          let autoPassedReason: string | undefined;
          let unresolved = false;
          try {
            const resolved = this.approverResolver.resolveStageApprovers({
              rule,
              requesterId: detail.instance.requesterId,
              formData: detail.instance.formData,
              priorApprovedUserIds: new Set(),
            });
            assigneeIds = resolved.assigneeIds;
            autoPassedReason = resolved.autoPassedReason;
          } catch {
            unresolved = true;
          }
          upcomingStages.push({
            id: nextId,
            name: rule.name,
            kind: rule.taskType ?? 'approval',
            mode: rule.mode,
            assigneeIds,
            autoPassedReason,
            unresolved,
          });
        }
      }
    } catch {
      // Ignore simulation errors on historical snapshots so detail view remains available
    }

    return { ...detail, upcomingStages };
  }

  async previewFlow(
    actorUserId: string,
    input: {
      templateId: string;
      formData: Record<string, unknown>;
      selectedApprovers?: Record<string, string[]>;
    },
  ): Promise<{ stages: PreviewFlowStageDto[] }> {
    this.templates.assertCanLaunchTemplate(actorUserId, input.templateId);
    const version = this.templates.getLatestPublishedVersion(input.templateId);
    const parsedSchema = JSON.parse(version.formSchemaJson) as Record<string, unknown>;
    const { formData: evaluatedFormData } =
      this.fieldPermissions.evaluateAuthoritativeForm(
        parsedSchema,
        input.formData,
        { phase: 'submit' },
      );

    const isV2 = (version.flowSchemaVersion ?? 1) === 2;
    const rawRules = JSON.parse(version.flowRulesJson) as Record<string, unknown>;
    const stages: PreviewFlowStageDto[] = [];

    if (!isV2) {
      const flowRules = rawRules as FlowRulesMap;
      for (const [stageId, rule] of Object.entries(flowRules)) {
        if (!rule) continue;
        let assigneeIds: string[] = [];
        let unresolved = false;
        try {
          assigneeIds = this.resolveStageAssignees(stageId, rule, actorUserId);
        } catch {
          unresolved = true;
        }
        stages.push({
          id: stageId,
          name: (rule as { name?: string }).name ?? stageId,
          kind: 'approval',
          mode: rule.mode,
          assigneeIds,
          unresolved,
        });
      }
      return { stages };
    }

    const flowRules = rawRules as Record<string, CompiledStageRuleV2>;
    const ccRules = (rawRules.__ccRules ?? {}) as Record<string, CompiledCcRuleV2>;
    let step = await this.bpmn.startProcessV2(version.bpmnXml, {
      form: evaluatedFormData,
      requesterId: actorUserId,
    });

    const visitedStages = new Set<string>();
    const visitedCc = new Set<string>();
    const toSignal: string[] = [];
    const priorApprovedUserIds = new Set<string>([actorUserId]);

    const recordCc = (ccIds: string[]) => {
      for (const ccId of ccIds) {
        if (visitedCc.has(ccId)) continue;
        visitedCc.add(ccId);
        const ccRule = ccRules[ccId];
        if (!ccRule) continue;
        const recipients = this.approverResolver.resolveCcRecipients(
          ccRule,
          actorUserId,
          evaluatedFormData,
        );
        stages.push({
          id: ccId,
          name: ccRule.name,
          kind: 'cc',
          assigneeIds: recipients,
        });
      }
    };

    const recordWaiting = (waitingIds: string[]) => {
      for (const stageId of waitingIds) {
        if (visitedStages.has(stageId)) continue;
        visitedStages.add(stageId);
        toSignal.push(stageId);
        const rule = flowRules[stageId];
        if (!rule) continue;
        let assigneeIds: string[] = [];
        let autoPassedReason: string | undefined;
        let unresolved = false;
        try {
          const resolved = this.approverResolver.resolveStageApprovers({
            rule,
            requesterId: actorUserId,
            formData: evaluatedFormData,
            selectedApprovers: input.selectedApprovers,
            priorApprovedUserIds,
          });
          assigneeIds = resolved.assigneeIds;
          autoPassedReason = resolved.autoPassedReason;
          if (!autoPassedReason) {
            for (const uid of assigneeIds) priorApprovedUserIds.add(uid);
          }
        } catch {
          unresolved = true;
        }
        stages.push({
          id: stageId,
          name: rule.name,
          kind: rule.taskType ?? 'approval',
          mode: rule.mode,
          assigneeIds,
          autoPassedReason,
          unresolved,
        });
      }
    };

    recordCc(step.ccTriggeredIds);
    if (step.status === 'waiting') {
      recordWaiting(step.waitingStageIds);
    }

    for (let hop = 0; hop < 20 && step.status === 'waiting' && toSignal.length > 0; hop++) {
      const stageId = toSignal.shift()!;
      step = await this.bpmn.signalStageV2(step.stateJson, stageId, {
        approved: true,
        outcome: 'approved',
        form: evaluatedFormData,
      });
      recordCc(step.ccTriggeredIds);
      if (step.status === 'waiting') {
        recordWaiting(step.waitingStageIds);
      }
    }

    return { stages };
  }

  remindInstance(
    actorUserId: string,
    instanceId: string,
    channel: ActionChannel = 'web',
  ) {
    const instance = this.dbCtx.db
      .select()
      .from(approvalInstances)
      .where(eq(approvalInstances.id, instanceId))
      .get();
    if (!instance) {
      throw new NotFoundException('审批实例不存在');
    }
    if (instance.requesterId !== actorUserId) {
      throw new ForbiddenException('仅发起人可催办');
    }
    if (instance.status !== 'pending') {
      throw new ConflictException('审批实例已结束，无法催办');
    }

    const latestRemind = this.dbCtx.db
      .select({ createdAt: auditLogs.createdAt })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.instanceId, instanceId),
          eq(auditLogs.action, 'instance_reminded'),
        ),
      )
      .orderBy(desc(auditLogs.createdAt))
      .limit(1)
      .get();

    if (latestRemind) {
      const elapsedMs = Date.now() - new Date(latestRemind.createdAt).getTime();
      const cooldownMs = 5 * 60 * 1000;
      if (elapsedMs < cooldownMs) {
        const remainSec = Math.max(1, Math.ceil((cooldownMs - elapsedMs) / 1000));
        throw new BadRequestException(
          `催办过于频繁，请在 ${remainSec} 秒后再试`,
        );
      }
    }

    const pendingTasks = this.dbCtx.db
      .select()
      .from(approvalTasks)
      .where(
        and(
          eq(approvalTasks.instanceId, instanceId),
          eq(approvalTasks.status, 'pending'),
        ),
      )
      .all();

    if (pendingTasks.length === 0) {
      throw new ConflictException('当前没有待处理的审批任务');
    }

    const remindedUserIds = Array.from(
      new Set(pendingTasks.map((t) => t.assigneeId)),
    );
    const now = new Date().toISOString();
    const formData = JSON.parse(instance.formDataJson) as Record<string, unknown>;
    const titleText = String(
      formData.title ?? formData.subject ?? instance.id.slice(0, 8),
    );

    const commitTx = this.dbCtx.sqlite.transaction(() => {
      for (const userId of remindedUserIds) {
        this.insertNotification({
          id: randomUUID(),
          userId,
          instanceId: instance.id,
          type: 'reminder',
          title: '审批催办提醒',
          content: `发起人催办审批单「${titleText}」，请尽快处理`,
          isRead: 0,
          createdAt: now,
        });
      }
      this.dbCtx.db
        .insert(auditLogs)
        .values({
          id: randomUUID(),
          instanceId: instance.id,
          actorId: actorUserId,
          channel,
          action: 'instance_reminded',
          payloadJson: JSON.stringify({ remindedUserIds }),
          createdAt: now,
        })
        .run();
    });

    commitTx();
    return { ok: true, remindedUserIds };
  }

  async batchApprove(
    actorUserId: string,
    items: Array<{ instanceId: string; taskId: string }>,
    comment?: string,
    channel: ActionChannel = 'web',
  ) {
    const deduped: Array<{ instanceId: string; taskId: string }> = [];
    const seen = new Set<string>();
    for (const item of items.slice(0, 50)) {
      if (seen.has(item.taskId)) continue;
      seen.add(item.taskId);
      deduped.push(item);
    }

    const results: Array<{
      instanceId: string;
      taskId: string;
      ok: boolean;
      error?: string;
    }> = [];

    for (const item of deduped) {
      try {
        const taskRow = this.dbCtx.db
          .select({ taskType: approvalTasks.taskType })
          .from(approvalTasks)
          .where(
            and(
              eq(approvalTasks.id, item.taskId),
              eq(approvalTasks.instanceId, item.instanceId),
            ),
          )
          .get();
        if (taskRow?.taskType === 'handling') {
          results.push({
            ...item,
            ok: false,
            error: '办理节点需进入详情页填写并完成办理，不支持批量同意',
          });
          continue;
        }
        await this.decideTask(actorUserId, {
          instanceId: item.instanceId,
          taskId: item.taskId,
          decision: 'approved',
          comment,
          channel,
        });
        results.push({ ...item, ok: true });
      } catch (err) {
        const message = err instanceof Error ? err.message : '审批失败';
        results.push({ ...item, ok: false, error: message });
      }
    }

    const succeededCount = results.filter((r) => r.ok).length;
    return {
      results,
      succeededCount,
      failedCount: results.length - succeededCount,
    };
  }

  async returnTask(
    actorUserId: string,
    input: {
      instanceId: string;
      taskId: string;
      targetStageId?: string;
      comment: string;
      channel?: ActionChannel;
    },
  ) {
    const instance = this.dbCtx.db
      .select()
      .from(approvalInstances)
      .where(eq(approvalInstances.id, input.instanceId))
      .get();
    if (!instance) {
      throw new NotFoundException('审批实例不存在');
    }
    if (instance.status !== 'pending') {
      throw new ConflictException('审批实例已结束，无法退回');
    }

    const allTasks = this.dbCtx.db
      .select()
      .from(approvalTasks)
      .where(eq(approvalTasks.instanceId, instance.id))
      .all();
    const targetTask = allTasks.find((t) => t.id === input.taskId);
    if (!targetTask) {
      throw new NotFoundException('审批任务不存在');
    }
    this.policy.assertCanActOnTask(actorUserId, targetTask);

    const version = this.templates.getVersionById(instance.templateVersionId);
    if ((version.flowSchemaVersion ?? 1) !== 2) {
      throw new BadRequestException('当前模板版本不支持退回指定节点');
    }

    const flowRules = JSON.parse(version.flowRulesJson) as Record<
      string,
      CompiledStageRuleV2
    >;
    const currentRule = flowRules[targetTask.stageId];
    const returnPolicy = currentRule?.returnPolicy ?? 'reject_end';
    if (returnPolicy === 'reject_end') {
      throw new ForbiddenException('当前节点未开启退回功能');
    }

    let resolvedTargetStageId: string | undefined;
    if (returnPolicy === 'return_to_stage') {
      resolvedTargetStageId =
        input.targetStageId ?? currentRule?.returnTargetStageId;
    } else if (returnPolicy === 'return_to_previous') {
      const prevApproved = allTasks
        .filter(
          (t) =>
            t.status === 'approved' && t.stageId !== targetTask.stageId,
        )
        .at(-1);
      resolvedTargetStageId = prevApproved?.stageId;
    }

    if (!resolvedTargetStageId) {
      throw new BadRequestException('当前为首节点或未配置退回目标节点，无法退回');
    }
    if (resolvedTargetStageId === targetTask.stageId) {
      throw new BadRequestException('不能退回到当前所在节点');
    }
    const destRule = flowRules[resolvedTargetStageId];
    if (!destRule) {
      throw new BadRequestException('目标退回节点不存在');
    }

    const formData = JSON.parse(instance.formDataJson) as Record<
      string,
      unknown
    >;

    // Rewind BPMN state by replaying from start until waitingStageIds includes resolvedTargetStageId
    let step = await this.bpmn.startProcessV2(version.bpmnXml, {
      form: formData,
      requesterId: instance.requesterId,
    });

    for (let hop = 0; hop < 20 && step.status === 'waiting'; hop++) {
      if (step.waitingStageIds.includes(resolvedTargetStageId)) {
        break;
      }
      const nextToSignal = step.waitingStageIds[0];
      if (!nextToSignal) break;
      step = await this.bpmn.signalStageV2(step.stateJson, nextToSignal, {
        approved: true,
        outcome: 'approved',
        form: formData,
      });
    }

    if (
      step.status !== 'waiting' ||
      !step.waitingStageIds.includes(resolvedTargetStageId)
    ) {
      throw new BadRequestException('目标退回节点不在当前审批路径中');
    }

    const resolvedAssignees = this.approverResolver.resolveStageApprovers({
      rule: destRule,
      requesterId: instance.requesterId,
      formData,
      priorApprovedUserIds: new Set(),
    });
    const nextAssigneeIds =
      destRule.mode === 'sequential'
        ? resolvedAssignees.assigneeIds.slice(0, 1)
        : resolvedAssignees.assigneeIds;
    if (nextAssigneeIds.length === 0) {
      throw new BadRequestException('目标退回节点未匹配到可用审批人');
    }

    const now = new Date().toISOString();
    const channel: ActionChannel = input.channel ?? 'web';
    const expectedLockVersion = instance.lockVersion;

    const commitTx = this.dbCtx.sqlite.transaction(() => {
      const casRes = this.dbCtx.db
        .update(approvalInstances)
        .set({
          currentStageId: resolvedTargetStageId,
          bpmnStateJson: step.stateJson,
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
        throw new ConflictException('并发冲突，请重试');
      }

      this.dbCtx.db
        .update(approvalTasks)
        .set({
          status: 'returned',
          decision: 'returned',
          comment: input.comment,
          handledAt: now,
        })
        .where(eq(approvalTasks.id, targetTask.id))
        .run();

      for (const other of allTasks) {
        if (other.id !== targetTask.id && other.status === 'pending') {
          this.dbCtx.db
            .update(approvalTasks)
            .set({ status: 'canceled', handledAt: now })
            .where(eq(approvalTasks.id, other.id))
            .run();
        }
      }

      const destDueAt = destRule.timeoutHours
        ? new Date(Date.now() + destRule.timeoutHours * 3600_000).toISOString()
        : null;

      nextAssigneeIds.forEach((assigneeId, idx) => {
        this.dbCtx.db
          .insert(approvalTasks)
          .values({
            id: randomUUID(),
            instanceId: instance.id,
            stageId: resolvedTargetStageId!,
            assigneeId,
            taskType: destRule.taskType,
            stepOrder: idx,
            dueAt: destDueAt,
            status: 'pending',
            createdAt: now,
          })
          .run();
        this.insertNotification({
          id: randomUUID(),
          userId: assigneeId,
          instanceId: instance.id,
          type: 'task_returned',
          title: '审批单已退回至您的环节',
          content: `审批单 ${instance.id} 被退回至「${destRule.name}」，原因：${input.comment}`,
          isRead: 0,
          createdAt: now,
        });
      });

      this.dbCtx.db
        .insert(auditLogs)
        .values({
          id: randomUUID(),
          instanceId: instance.id,
          actorId: actorUserId,
          channel,
          action: 'task_returned',
          payloadJson: JSON.stringify({
            fromTaskId: targetTask.id,
            fromStageId: targetTask.stageId,
            targetStageId: resolvedTargetStageId,
            comment: input.comment,
          }),
          createdAt: now,
        })
        .run();
    });

    commitTx();
    return this.getInstanceWithUpcoming(actorUserId, instance.id);
  }

  private async resolveV2AutoPasses(params: {
    initialStep: Awaited<ReturnType<BpmnWorkflowAdapter['startProcessV2']>>;
    flowRules: Record<string, CompiledStageRuleV2>;
    requesterId: string;
    formData: Record<string, unknown>;
    selectedApprovers?: Record<string, string[]>;
    priorApprovedUserIds: Set<string>;
    existingWaitingStageIds: Set<string>;
  }) {
    let step = params.initialStep;
    const allCcIds = [...step.ccTriggeredIds];
    const autoPassEvents: Array<{ stageId: string; reason: string }> = [];
    const newStageTasks: Array<{
      stageId: string;
      rule: CompiledStageRuleV2;
      assigneeIds: string[];
    }> = [];

    for (let hop = 0; hop < 20 && step.status === 'waiting'; hop++) {
      const newlyEntered = step.waitingStageIds.filter(
        (id) => !params.existingWaitingStageIds.has(id),
      );
      if (newlyEntered.length === 0) break;

      let autoPassedStageId: string | null = null;
      for (const stageId of newlyEntered) {
        const rule = params.flowRules[stageId];
        if (!rule) {
          throw new BadRequestException(`流程环节 ${stageId} 未配置规则`);
        }
        const resolved = this.approverResolver.resolveStageApprovers({
          rule,
          requesterId: params.requesterId,
          formData: params.formData,
          selectedApprovers: params.selectedApprovers,
          priorApprovedUserIds: params.priorApprovedUserIds,
        });
        if (resolved.autoPassedReason) {
          autoPassedStageId = stageId;
          autoPassEvents.push({ stageId, reason: resolved.autoPassedReason });
          break;
        }
      }

      if (autoPassedStageId) {
        step = await this.bpmn.signalStageV2(step.stateJson, autoPassedStageId, {
          approved: true,
          outcome: 'approved',
          form: params.formData,
        });
        allCcIds.push(...step.ccTriggeredIds);
        continue;
      }

      for (const stageId of newlyEntered) {
        const rule = params.flowRules[stageId]!;
        const resolved = this.approverResolver.resolveStageApprovers({
          rule,
          requesterId: params.requesterId,
          formData: params.formData,
          selectedApprovers: params.selectedApprovers,
          priorApprovedUserIds: params.priorApprovedUserIds,
        });
        newStageTasks.push({
          stageId,
          rule,
          assigneeIds:
            rule.mode === 'sequential'
              ? resolved.assigneeIds.slice(0, 1)
              : resolved.assigneeIds,
        });
      }
      break;
    }

    return { step, allCcIds, autoPassEvents, newStageTasks };
  }

  private async createInstanceV2(params: {
    requesterId: string;
    input: CreateInstanceInput;
    payloadHash: string | null;
    version: ReturnType<TemplateService['getLatestPublishedVersion']>;
    flowRules: Record<string, CompiledStageRuleV2>;
    ccRules: Record<string, CompiledCcRuleV2>;
  }) {
    const { requesterId, input, payloadHash, version, flowRules, ccRules } = params;
    const initialStep = await this.bpmn.startProcessV2(version.bpmnXml, {
      form: input.formData,
      requesterId,
    });

    const resolved = await this.resolveV2AutoPasses({
      initialStep,
      flowRules,
      requesterId,
      formData: input.formData,
      selectedApprovers: input.selectedApprovers,
      priorApprovedUserIds: new Set<string>(),
      existingWaitingStageIds: new Set<string>(),
    });

    const instanceId = randomUUID();
    const now = new Date().toISOString();
    const channel: ActionChannel = input.channel ?? 'web';
    const nextStatus = resolved.step.status === 'waiting' ? 'pending' : 'approved';
    const currentStageSummary =
      resolved.step.waitingStageIds.length > 0
        ? resolved.step.waitingStageIds.join(',')
        : null;

    const commitTx = this.dbCtx.sqlite.transaction(() => {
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
          status: nextStatus,
          currentStageId: currentStageSummary,
          formDataJson: JSON.stringify(input.formData),
          bpmnStateJson: resolved.step.stateJson,
          lockVersion: 0,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      for (const st of resolved.newStageTasks) {
        const dueAt = st.rule.timeoutHours
          ? new Date(Date.now() + st.rule.timeoutHours * 3600_000).toISOString()
          : null;
        st.assigneeIds.forEach((assigneeId, idx) => {
          this.dbCtx.db
            .insert(approvalTasks)
            .values({
              id: randomUUID(),
              instanceId,
              stageId: st.stageId,
              assigneeId,
              taskType: st.rule.taskType,
              stepOrder: idx,
              dueAt,
              status: 'pending',
              createdAt: now,
            })
            .run();

          this.insertNotification({
            id: randomUUID(),
            userId: assigneeId,
            instanceId,
            type: 'task_assigned',
            title: st.rule.taskType === 'handling' ? '您有新的待办理任务' : '您有新的待审批任务',
            content: `审批单 ${instanceId} 等待您处理（环节：${st.rule.name}）`,
            isRead: 0,
            createdAt: now,
          });
        });
      }

      this.insertCcNotifications(instanceId, resolved.allCcIds, ccRules, requesterId, input.formData, now);

      for (const ev of resolved.autoPassEvents) {
        this.dbCtx.db
          .insert(auditLogs)
          .values({
            id: randomUUID(),
            instanceId,
            actorId: requesterId,
            channel,
            action: 'stage_auto_passed',
            payloadJson: JSON.stringify(ev),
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
            waitingStageIds: resolved.step.waitingStageIds,
          }),
          createdAt: now,
        })
        .run();

      return instanceId;
    });

    const finalId = commitTx();
    this.attachments.linkInstanceAttachments(finalId, input.formData);
    return this.getInstance(requesterId, finalId);
  }

  private async decideTaskV2(
    actorUserId: string,
    instance: typeof approvalInstances.$inferSelect,
    version: ReturnType<TemplateService['getVersionById']>,
    input: DecideTaskInput,
  ) {
    const allTasks = this.dbCtx.db
      .select()
      .from(approvalTasks)
      .where(eq(approvalTasks.instanceId, instance.id))
      .all();

    const targetTask = allTasks.find((t) => t.id === input.taskId);
    if (!targetTask || targetTask.status !== 'pending') {
      throw new NotFoundException('待办任务不存在或已处理');
    }
    this.policy.assertCanActOnTask(actorUserId, targetTask);

    const rawRules = JSON.parse(version.flowRulesJson) as Record<string, unknown>;
    const ccRules = (rawRules.__ccRules ?? {}) as Record<string, CompiledCcRuleV2>;
    const flowRules = rawRules as Record<string, CompiledStageRuleV2>;
    const stageRule = flowRules[targetTask.stageId];
    if (!stageRule) {
      throw new NotFoundException(`环节 ${targetTask.stageId} 规则不存在`);
    }

    if (input.decision === 'approved' && !stageRule.actionPermissions.approve) {
      throw new ForbiddenException('当前环节不允许同意操作');
    }
    if (input.decision === 'rejected' && !stageRule.actionPermissions.reject) {
      throw new ForbiddenException('当前环节不允许驳回操作');
    }

    const parsedSchema = JSON.parse(version.formSchemaJson) as Record<string, unknown>;
    const currentFormData = JSON.parse(instance.formDataJson) as Record<string, unknown>;
    const { formData: updatedFormData, effectiveSchema } =
      this.fieldPermissions.applyAuthorizedFormPatchWithSchema(
        currentFormData,
        input.formDataPatch,
        stageRule.fieldPermissions,
        parsedSchema,
      );
    if (input.formDataPatch && Object.keys(input.formDataPatch).length > 0) {
      this.validateFormData(effectiveSchema, updatedFormData);
    }

    const stageTasks = allTasks.filter((t) => t.stageId === targetTask.stageId);
    const activeSiblingTasks = stageTasks.filter(
      (t) => t.id !== targetTask.id && t.status !== 'transferred',
    );

    let stageOutcome: 'stay_pending' | 'next_sequential' | 'approved' | 'rejected' =
      'stay_pending';
    const tasksToCancel: string[] = [];
    let nextSeqAssignee: { assigneeId: string; stepOrder: number } | null = null;

    if (input.decision === 'rejected') {
      stageOutcome = 'rejected';
      for (const t of allTasks) {
        if (t.id !== targetTask.id && t.status === 'pending') {
          tasksToCancel.push(t.id);
        }
      }
    } else if (stageRule.mode === 'any') {
      stageOutcome = 'approved';
      for (const t of activeSiblingTasks) {
        if (t.status === 'pending') tasksToCancel.push(t.id);
      }
    } else if (stageRule.mode === 'sequential') {
      const priorIds = new Set(
        allTasks.filter((t) => t.status === 'approved').map((t) => t.assigneeId),
      );
      priorIds.add(actorUserId);
      const fullAssignees = this.approverResolver.resolveStageApprovers({
        rule: stageRule,
        requesterId: instance.requesterId,
        formData: updatedFormData,
        priorApprovedUserIds: new Set<string>(),
      }).assigneeIds;
      const nextIdx = (targetTask.stepOrder ?? 0) + 1;
      if (nextIdx < fullAssignees.length) {
        stageOutcome = 'next_sequential';
        nextSeqAssignee = { assigneeId: fullAssignees[nextIdx], stepOrder: nextIdx };
      } else {
        stageOutcome = 'approved';
      }
    } else {
      const allOthersApproved = activeSiblingTasks.every(
        (t) => t.status === 'approved' || t.status === 'canceled',
      );
      if (allOthersApproved) stageOutcome = 'approved';
    }

    let nextInstanceStatus = instance.status;
    let nextStageSummary: string | null = instance.currentStageId;
    let nextBpmnStateJson = instance.bpmnStateJson;
    let newStageTasks: Array<{
      stageId: string;
      rule: CompiledStageRuleV2;
      assigneeIds: string[];
    }> = [];
    let allCcIds: string[] = [];
    let autoPassEvents: Array<{ stageId: string; reason: string }> = [];

    if (stageOutcome === 'rejected') {
      nextInstanceStatus = 'rejected';
      nextStageSummary = null;
      nextBpmnStateJson = JSON.stringify({
        terminated: true,
        reason: 'rejected',
        stageId: targetTask.stageId,
      });
    } else if (stageOutcome === 'approved') {
      const existingWaiting = new Set(
        allTasks
          .filter((t) => t.stageId !== targetTask.stageId && t.status === 'pending')
          .map((t) => t.stageId),
      );
      const step = await this.bpmn.signalStageV2(
        instance.bpmnStateJson,
        targetTask.stageId,
        { approved: true, outcome: 'approved', form: updatedFormData },
      );

      const priorApprovedUserIds = new Set(
        allTasks.filter((t) => t.status === 'approved').map((t) => t.assigneeId),
      );
      priorApprovedUserIds.add(actorUserId);

      const resolved = await this.resolveV2AutoPasses({
        initialStep: step,
        flowRules,
        requesterId: instance.requesterId,
        formData: updatedFormData,
        priorApprovedUserIds,
        existingWaitingStageIds: existingWaiting,
      });
      nextBpmnStateJson = resolved.step.stateJson;
      allCcIds = resolved.allCcIds;
      autoPassEvents = resolved.autoPassEvents;
      newStageTasks = resolved.newStageTasks;

      const activeStages = new Set([
        ...existingWaiting,
        ...resolved.step.waitingStageIds,
      ]);
      if (resolved.step.status === 'waiting' && activeStages.size > 0) {
        nextInstanceStatus = 'pending';
        nextStageSummary = [...activeStages].join(',');
      } else {
        nextInstanceStatus = 'approved';
        nextStageSummary = null;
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
          currentStageId: nextStageSummary,
          formDataJson: JSON.stringify(updatedFormData),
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

      const taskRes = this.dbCtx.db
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
      if (taskRes.changes !== 1) {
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

      if (nextSeqAssignee) {
        const seqDueAt = stageRule.timeoutHours
          ? new Date(Date.now() + stageRule.timeoutHours * 3600_000).toISOString()
          : null;
        this.dbCtx.db
          .insert(approvalTasks)
          .values({
            id: randomUUID(),
            instanceId: instance.id,
            stageId: targetTask.stageId,
            assigneeId: nextSeqAssignee.assigneeId,
            taskType: stageRule.taskType,
            stepOrder: nextSeqAssignee.stepOrder,
            dueAt: seqDueAt,
            status: 'pending',
            createdAt: now,
          })
          .run();
      }

      for (const st of newStageTasks) {
        const stageDueAt = st.rule.timeoutHours
          ? new Date(Date.now() + st.rule.timeoutHours * 3600_000).toISOString()
          : null;
        st.assigneeIds.forEach((assigneeId, idx) => {
          this.dbCtx.db
            .insert(approvalTasks)
            .values({
              id: randomUUID(),
              instanceId: instance.id,
              stageId: st.stageId,
              assigneeId,
              taskType: st.rule.taskType,
              stepOrder: idx,
              dueAt: stageDueAt,
              status: 'pending',
              createdAt: now,
            })
            .run();
          this.insertNotification({
            id: randomUUID(),
            userId: assigneeId,
            instanceId: instance.id,
            type: 'task_assigned',
            title: st.rule.taskType === 'handling' ? '您有新的待办理任务' : '您有新的待审批任务',
            content: `审批单 ${instance.id} 已流转至环节 ${st.rule.name}`,
            isRead: 0,
            createdAt: now,
          });
        });
      }

      this.insertCcNotifications(
        instance.id,
        allCcIds,
        ccRules,
        instance.requesterId,
        updatedFormData,
        now,
      );

      for (const ev of autoPassEvents) {
        this.dbCtx.db
          .insert(auditLogs)
          .values({
            id: randomUUID(),
            instanceId: instance.id,
            actorId: actorUserId,
            channel,
            action: 'stage_auto_passed',
            payloadJson: JSON.stringify(ev),
            createdAt: now,
          })
          .run();
      }

      if (nextInstanceStatus === 'approved' || nextInstanceStatus === 'rejected') {
        this.insertNotification({
          id: randomUUID(),
          userId: instance.requesterId,
          instanceId: instance.id,
          type: `instance_${nextInstanceStatus}`,
          title: nextInstanceStatus === 'approved' ? '审批已通过' : '审批已驳回',
          content: `您的审批单 ${instance.id} 最终结果为：${nextInstanceStatus}`,
          isRead: 0,
          createdAt: now,
        });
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
            stageId: targetTask.stageId,
            stageOutcome,
            nextInstanceStatus,
            comment: input.comment ?? null,
          }),
          createdAt: now,
        })
        .run();
    });

    commitTx();
    if (input.formDataPatch) {
      this.attachments.linkInstanceAttachments(instance.id, updatedFormData);
    }
    return this.getInstance(actorUserId, instance.id);
  }

  private insertCcNotifications(
    instanceId: string,
    ccNodeIds: string[],
    ccRules: Record<string, CompiledCcRuleV2>,
    requesterId: string,
    formData: Record<string, unknown>,
    now: string,
  ) {
    for (const ccId of [...new Set(ccNodeIds)]) {
      const rule = ccRules[ccId];
      if (!rule) continue;
      const recipients = this.approverResolver.resolveCcRecipients(
        rule,
        requesterId,
        formData,
      );
      for (const userId of recipients) {
        const deliveryVisible =
          this.isPersonalNotificationEnabled(userId, 'cc') &&
          this.settings?.getAllSettings().notification.inAppEnabled !== false;
        this.dbCtx.db
          .insert(notifications)
          .values({
            id: randomUUID(),
            userId,
            instanceId,
            type: 'cc',
            title: `抄送通知：${rule.name}`,
            content: `审批单 ${instanceId} 抄送给您知悉`,
            isRead: 0,
            deliveryVisible: deliveryVisible ? 1 : 0,
            dedupeKey: `cc:${instanceId}:${ccId}`,
            createdAt: now,
          })
          .onConflictDoNothing()
          .run();
      }
      this.dbCtx.db
        .insert(auditLogs)
        .values({
          id: randomUUID(),
          instanceId,
          actorId: requesterId,
          channel: 'web',
          action: 'cc_sent',
          payloadJson: JSON.stringify({ ccNodeId: ccId, recipients }),
          createdAt: now,
        })
        .run();
    }
  }

  getWorkbenchSummary(actorUserId: string) {
    const todoRow = this.dbCtx.db
      .select({ count: sql<number>`count(*)` })
      .from(approvalInstances)
      .where(
        sql`${approvalInstances.id} IN (SELECT t.instance_id FROM approval_tasks t WHERE t.assignee_id = ${actorUserId} AND t.status = 'pending')`,
      )
      .get();
    const doneRow = this.dbCtx.db
      .select({ count: sql<number>`count(*)` })
      .from(approvalInstances)
      .where(
        sql`${approvalInstances.id} IN (SELECT t.instance_id FROM approval_tasks t WHERE t.assignee_id = ${actorUserId} AND t.status IN ('approved', 'rejected', 'transferred'))`,
      )
      .get();
    const initiatedRow = this.dbCtx.db
      .select({ count: sql<number>`count(*)` })
      .from(approvalInstances)
      .where(eq(approvalInstances.requesterId, actorUserId))
      .get();
    const ccRow = this.dbCtx.db
      .select({ count: sql<number>`count(*)` })
      .from(approvalInstances)
      .where(
        sql`${approvalInstances.id} IN (SELECT n.instance_id FROM notifications n WHERE n.user_id = ${actorUserId} AND n.type = 'cc' AND n.instance_id IS NOT NULL)`,
      )
      .get();
    const unreadNotificationsRow = this.dbCtx.db
      .select({ count: sql<number>`count(*)` })
      .from(notifications)
      .where(
        and(
          eq(notifications.userId, actorUserId),
          eq(notifications.deliveryVisible, 1),
          eq(notifications.isRead, 0),
        ),
      )
      .get();

    return {
      todo: Number(todoRow?.count ?? 0),
      done: Number(doneRow?.count ?? 0),
      initiated: Number(initiatedRow?.count ?? 0),
      cc: Number(ccRow?.count ?? 0),
      unreadNotifications: Number(unreadNotificationsRow?.count ?? 0),
    };
  }

  listInstances(actorUserId: string, query: ListInstancesQuery = {}) {
    const scope = query.scope ?? 'all';
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 100);
    const offset = Math.max(query.offset ?? 0, 0);

    let scopeCond;
    if (scope === 'initiated') {
      scopeCond = eq(approvalInstances.requesterId, actorUserId);
    } else if (scope === 'todo') {
      scopeCond = sql`${approvalInstances.id} IN (SELECT t.instance_id FROM approval_tasks t WHERE t.assignee_id = ${actorUserId} AND t.status = 'pending')`;
    } else if (scope === 'done') {
      scopeCond = sql`${approvalInstances.id} IN (SELECT t.instance_id FROM approval_tasks t WHERE t.assignee_id = ${actorUserId} AND t.status IN ('approved', 'rejected', 'transferred'))`;
    } else if (scope === 'cc') {
      scopeCond = sql`${approvalInstances.id} IN (SELECT n.instance_id FROM notifications n WHERE n.user_id = ${actorUserId} AND n.type = 'cc' AND n.instance_id IS NOT NULL)`;
    } else {
      scopeCond = or(
        eq(approvalInstances.requesterId, actorUserId),
        sql`${approvalInstances.id} IN (SELECT t.instance_id FROM approval_tasks t WHERE t.assignee_id = ${actorUserId})`,
        sql`${approvalInstances.id} IN (SELECT n.instance_id FROM notifications n WHERE n.user_id = ${actorUserId} AND n.type = 'cc' AND n.instance_id IS NOT NULL)`,
      )!;
    }

    const filters = [scopeCond];
    if (query.templateId) {
      filters.push(eq(approvalInstances.templateId, query.templateId));
    }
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
      .select({
        instance: approvalInstances,
        flowSchemaVersion: approvalTemplateVersions.flowSchemaVersion,
        flowRulesJson: approvalTemplateVersions.flowRulesJson,
        myPendingTaskId:
          scope === 'todo'
            ? sql<string | null>`(SELECT t.id FROM approval_tasks t WHERE t.instance_id = ${approvalInstances.id} AND t.assignee_id = ${actorUserId} AND t.status = 'pending' LIMIT 1)`
            : sql<string | null>`NULL`,
        myPendingDueAt:
          scope === 'todo'
            ? sql<string | null>`(SELECT t.due_at FROM approval_tasks t WHERE t.instance_id = ${approvalInstances.id} AND t.assignee_id = ${actorUserId} AND t.status = 'pending' LIMIT 1)`
            : sql<string | null>`NULL`,
      })
      .from(approvalInstances)
      .innerJoin(
        approvalTemplateVersions,
        eq(approvalTemplateVersions.id, approvalInstances.templateVersionId),
      )
      .where(whereCond)
      .orderBy(desc(approvalInstances.createdAt))
      .limit(limit)
      .offset(offset)
      .all();

    return {
      items: rows.map(
        ({
          instance,
          flowSchemaVersion,
          flowRulesJson,
          myPendingTaskId,
          myPendingDueAt,
        }) => {
        const dto = toInstanceSummaryDto(instance);
        if (
          instance.requesterId !== actorUserId &&
          (flowSchemaVersion ?? 1) === 2
        ) {
          const rules = JSON.parse(flowRulesJson) as Record<
            string,
            CompiledStageRuleV2
          >;
          const hiddenKeys = new Set<string>();
          for (const r of Object.values(rules)) {
            if (!r?.fieldPermissions) continue;
            for (const [fk, level] of Object.entries(r.fieldPermissions)) {
              if (level === 'hidden') hiddenKeys.add(fk);
            }
          }
          if (hiddenKeys.size > 0) {
            const masked: Record<string, unknown> = {};
            for (const [k, v] of Object.entries(dto.formData)) {
              if (!hiddenKeys.has(k)) masked[k] = v;
            }
            dto.formData = masked;
          }
        }
        return {
          ...dto,
          myPendingTaskId: myPendingTaskId ?? null,
          myPendingDueAt: myPendingDueAt ?? null,
        };
      }),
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
          ? and(
              eq(notifications.userId, userId),
              eq(notifications.deliveryVisible, 1),
              eq(notifications.isRead, 0),
            )
          : and(
              eq(notifications.userId, userId),
              eq(notifications.deliveryVisible, 1),
            ),
      )
      .orderBy(desc(notifications.createdAt))
      .all();
  }

  listNotificationsPaged(
    userId: string,
    query: {
      unreadOnly?: boolean;
      category?: 'all' | 'task' | 'result' | 'cc' | 'reminder';
      limit?: number;
      offset?: number;
    } = {},
  ) {
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 100);
    const offset = Math.max(query.offset ?? 0, 0);
    const conds = [
      eq(notifications.userId, userId),
      eq(notifications.deliveryVisible, 1),
    ];
    if (query.unreadOnly) {
      conds.push(eq(notifications.isRead, 0));
    }
    if (query.category && query.category !== 'all') {
      const typeMap: Record<string, string[]> = {
        task: ['task_assigned', 'task_transferred', 'task_returned'],
        result: ['instance_approved', 'instance_rejected'],
        cc: ['cc'],
        reminder: ['reminder', 'task_overdue_reminder'],
      };
      const types = typeMap[query.category];
      if (types && types.length > 0) {
        conds.push(inArray(notifications.type, types));
      }
    }
    const whereCond = conds.length === 1 ? conds[0] : and(...conds);
    const totalRow = this.dbCtx.db
      .select({ count: sql<number>`count(*)` })
      .from(notifications)
      .where(whereCond)
      .get();
    const unreadRow = this.dbCtx.db
      .select({ count: sql<number>`count(*)` })
      .from(notifications)
      .where(
        and(
          eq(notifications.userId, userId),
          eq(notifications.deliveryVisible, 1),
          eq(notifications.isRead, 0),
        ),
      )
      .get();
    const rows = this.dbCtx.db
      .select()
      .from(notifications)
      .where(whereCond)
      .orderBy(desc(notifications.createdAt))
      .limit(limit)
      .offset(offset)
      .all();
    return {
      notifications: rows,
      total: Number(totalRow?.count ?? 0),
      unreadCount: Number(unreadRow?.count ?? 0),
      limit,
      offset,
    };
  }

  markNotificationRead(userId: string, notificationId: string) {
    const res = this.dbCtx.db
      .update(notifications)
      .set({ isRead: 1 })
      .where(
        and(
          eq(notifications.id, notificationId),
          eq(notifications.userId, userId),
          eq(notifications.deliveryVisible, 1),
        ),
      )
      .run();
    if (res.changes === 0) {
      throw new NotFoundException('站内信不存在');
    }
    return { ok: true };
  }

  private insertNotification(values: typeof notifications.$inferInsert): void {
    const category = this.notificationPreferenceCategory(values.type);
    if (category && !this.isPersonalNotificationEnabled(values.userId, category)) {
      return;
    }
    if (
      values.type !== 'cc' &&
      this.settings?.getAllSettings().notification.inAppEnabled === false
    ) {
      return;
    }
    this.dbCtx.db.insert(notifications).values(values).run();
  }

  private notificationPreferenceCategory(
    type: string,
  ): 'task' | 'result' | 'cc' | 'reminder' | null {
    if (type === 'cc') return 'cc';
    if (type === 'reminder' || type === 'task_overdue_reminder') return 'reminder';
    if (type === 'instance_approved' || type === 'instance_rejected') return 'result';
    return 'task';
  }

  private isPersonalNotificationEnabled(
    userId: string,
    category: 'task' | 'result' | 'cc' | 'reminder',
  ): boolean {
    const row = this.dbCtx.db
      .select({ value: userPreferences.notificationPreferencesJson })
      .from(userPreferences)
      .where(eq(userPreferences.userId, userId))
      .get();
    if (!row) return true;
    try {
      const value = JSON.parse(row.value) as Partial<Record<typeof category, boolean>>;
      return value[category] !== false;
    } catch {
      return true;
    }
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
