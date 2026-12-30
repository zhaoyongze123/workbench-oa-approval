import { createHash, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  PayloadTooLargeException,
  Optional,
} from '@nestjs/common';
import AjvModule from 'ajv';
import addFormatsModule from 'ajv-formats';
import { and, asc, desc, eq, gte, inArray, isNull, like, lte, or, sql } from 'drizzle-orm';
import { AttachmentService } from '../attachment/attachment.service.js';
import type { DatabaseContext } from '../db/database.js';
import { SettingsService } from '../settings/settings.service.js';
import {
  approvalComments,
  approvalInstances,
  approvalTasks,
  approvalTemplates,
  approvalTemplateVersions,
  approvalWorkflowCheckpoints,
  auditLogs,
  notifications,
  users,
} from '../db/schema.js';
import {
  buildApprovalEventPayload,
  OA_EVENT_KEYS,
  type OaEventKey,
} from '../workbench/oa-events.js';
import { WorkbenchEventPublisherService } from '../workbench/workbench-event-publisher.service.js';
import { BpmnWorkflowAdapter } from '../workflow/bpmn-workflow.adapter.js';
import type { CompiledCcRuleV2, CompiledStageRuleV2 } from '../workflow/flow-model.js';
import { ApprovalAccessPolicy } from './approval.policy.js';
import { ApproverResolver } from './approver-resolver.js';
import { toInstanceDetailDto, toInstanceSummaryDto } from './dto.js';
import { FieldPermissionService } from './field-permission.service.js';
import { deliverNotification, personalNotificationEnabled } from './notification-delivery.js';
import { historicalHiddenFields, historicalFieldVisibleSql } from './historical-field-policy.js';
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

interface ReturnCandidateDto {
  targetStageId: string;
  targetStageName: string;
  reopenedStages: Array<{
    stageId: string;
    name: string;
    mode: 'all' | 'any' | 'sequential';
    assigneeCount: number;
    autoPassed: boolean;
    unresolved: boolean;
  }>;
}

interface ReturnCandidateInternal extends ReturnCandidateDto {
  activationId: string;
}

function taskNodeBudget(flowRules: Record<string, CompiledStageRuleV2>): number {
  return Object.entries(flowRules).filter(
    ([id, rule]) => !id.startsWith('__') && Boolean(rule && typeof rule === 'object'),
  ).length;
}

export interface ListInstancesQuery {
  scope?: 'all' | 'initiated' | 'todo' | 'done' | 'cc';
  templateId?: string;
  status?: 'pending' | 'approved' | 'rejected' | 'withdrawn';
  search?: string;
  requesterId?: string;
  createdFrom?: string;
  createdTo?: string;
  order?: 'asc' | 'desc';
  filters?: Array<{ field: string; operator: 'eq' | 'gt' | 'gte' | 'lt' | 'lte'; value: string | number | boolean }>;
  sort?: Array<{ field: string; direction: 'asc' | 'desc' }>;
  dueBefore?: string;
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

/**
 * 动态预览会在用户尚未填完表单时请求；FEEL 条件引用缺失字段属于"暂时无法模拟"，
 * 不是服务端故障。其余引擎异常仍需抛出，避免掩盖真实流程问题。
 */
function isPreviewFormIncomplete(error: unknown): boolean {
  const message =
    error instanceof Error
      ? error.message
      : typeof (error as { message?: unknown })?.message === 'string'
        ? (error as { message: string }).message
        : String(error);
  return /Key '[^']+' not found in/.test(message);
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
    @Optional() private readonly eventPublisher?: WorkbenchEventPublisherService,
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

  private insertWorkflowCheckpoint(input: {
    activationId: string;
    instanceId: string;
    parentActivationId: string | null;
    stateJson: string;
    waitingStageIds: string[];
    selectedApprovers?: Record<string, string[]>;
    createdAt: string;
  }) {
    this.dbCtx.db
      .insert(approvalWorkflowCheckpoints)
      .values({
        id: input.activationId,
        instanceId: input.instanceId,
        parentActivationId: input.parentActivationId,
        stateJson: input.stateJson,
        waitingStageIdsJson: JSON.stringify(input.waitingStageIds),
        selectedApproversJson: JSON.stringify(input.selectedApprovers ?? {}),
        createdAt: input.createdAt,
      })
      .run();
  }

  private getReturnCandidates(
    instance: typeof approvalInstances.$inferSelect,
    tasks: Array<typeof approvalTasks.$inferSelect>,
    currentTask: typeof approvalTasks.$inferSelect,
    flowRules: Record<string, CompiledStageRuleV2>,
    returnPolicy: 'reject_end' | 'return_to_previous' | 'return_to_stage',
    returnTargetStageId?: string,
  ): ReturnCandidateInternal[] {
    if (returnPolicy === 'reject_end' || !instance.currentActivationId) return [];

    const checkpoints = this.dbCtx.db
      .select()
      .from(approvalWorkflowCheckpoints)
      .where(eq(approvalWorkflowCheckpoints.instanceId, instance.id))
      .all();
    const byId = new Map(checkpoints.map((checkpoint) => [checkpoint.id, checkpoint]));
    const current = byId.get(instance.currentActivationId);
    if (!current) return [];

    const lineage: typeof checkpoints = [];
    const seen = new Set<string>();
    let cursor: (typeof checkpoints)[number] | undefined = current;
    let invalidLineage = false;
    while (cursor && !seen.has(cursor.id)) {
      seen.add(cursor.id);
      lineage.push(cursor);
      if (cursor.parentActivationId) {
        const parent = byId.get(cursor.parentActivationId);
        if (!parent) {
          invalidLineage = true;
          break;
        }
        cursor = parent;
      } else {
        cursor = undefined;
      }
    }
    if (cursor || invalidLineage) return [];
    lineage.reverse();
    if (lineage.length < 2) return [];

    const currentRule = flowRules[currentTask.stageId];
    if (!currentRule) return [];
    const latestByStage = new Map<string, ReturnCandidateInternal>();
    for (let checkpointIndex = 0; checkpointIndex < lineage.length - 1; checkpointIndex++) {
      const checkpoint = lineage[checkpointIndex]!;
      const waitingStageIds = JSON.parse(checkpoint.waitingStageIdsJson) as string[];
      // 等待批次中包含当前节点时，它只是同一并行激活的兄弟节点，不是前置节点。
      if (waitingStageIds.includes(currentTask.stageId)) continue;
      const selectedApprovers = JSON.parse(
        checkpoint.selectedApproversJson || '{}',
      ) as Record<string, string[]>;
      const ancestorIds = new Set(lineage.slice(0, checkpointIndex).map((c) => c.id));
      const priorApprovedUserIds = new Set(
        tasks
          .filter(
            (task) =>
              task.status === 'approved' &&
              task.activationId !== null &&
              ancestorIds.has(task.activationId),
          )
          .map((task) => task.assigneeId),
      );

      for (const targetStageId of waitingStageIds) {
        if (returnPolicy === 'return_to_stage' && targetStageId !== returnTargetStageId) {
          continue;
        }
        const targetRule = flowRules[targetStageId];
        const targetWasHandled = tasks.some(
          (task) =>
            task.activationId === checkpoint.id &&
            task.stageId === targetStageId &&
            task.status === 'approved',
        );
        if (!targetRule || !targetWasHandled) continue;

        const reopenedStages = waitingStageIds.map((stageId) => {
          const rule = flowRules[stageId];
          if (!rule) {
            return {
              stageId,
              name: stageId,
              mode: 'any' as const,
              assigneeCount: 0,
              autoPassed: false,
              unresolved: true,
            };
          }
          try {
            const resolved = this.approverResolver.resolveStageApprovers({
              rule,
              requesterId: instance.requesterId,
              formData: JSON.parse(instance.formDataJson) as Record<string, unknown>,
              selectedApprovers,
              priorApprovedUserIds,
            });
            return {
              stageId,
              name: rule.name,
              mode: rule.mode,
              assigneeCount: resolved.assigneeIds.length,
              autoPassed: Boolean(resolved.autoPassedReason),
              unresolved: false,
            };
          } catch {
            return {
              stageId,
              name: rule.name,
              mode: rule.mode,
              assigneeCount: 0,
              autoPassed: false,
              unresolved: true,
            };
          }
        });
        latestByStage.set(targetStageId, {
          targetStageId,
          targetStageName: targetRule.name,
          reopenedStages,
          activationId: checkpoint.id,
        });
      }
    }

    return [...latestByStage.values()];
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
    this.assertActiveWriter(requesterId);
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
      this.assertActiveWriter(requesterId);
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
      this.templates.assertCanLaunchTemplate(requesterId, version.templateId);
      if (this.templates.getLatestPublishedVersion(version.templateId).id !== version.id) {
        throw new ConflictException('审批模板版本已变化，请重新读取后发起');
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
        this.assertActiveWriter(assigneeId);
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

      this.attachments.linkInstanceAttachments(requesterId, instanceId, authoritativeFormData);
      this.enqueueLifecycleEvent({
        eventKey: OA_EVENT_KEYS.CREATED,
        instanceId,
        lockVersion: 0,
        templateId: version.templateId,
        occurredAt: now,
      });
      if (step.status !== 'waiting') {
        this.enqueueLifecycleEvent({
          eventKey: OA_EVENT_KEYS.APPROVED,
          instanceId,
          lockVersion: 0,
          templateId: version.templateId,
          occurredAt: now,
        });
      }
      return instanceId;
    });

    const finalId = commitTx.immediate();
    this.eventPublisher?.scheduleFlush();
    return this.getInstance(requesterId, finalId);
  }

  private enqueueLifecycleEvent(params: {
    eventKey: OaEventKey;
    instanceId: string;
    lockVersion: number;
    templateId: string;
    occurredAt: string;
  }) {
    if (!this.eventPublisher) return;
    const tpl = this.dbCtx.db
      .select({
        code: approvalTemplates.code,
        category: approvalTemplates.category,
      })
      .from(approvalTemplates)
      .where(eq(approvalTemplates.id, params.templateId))
      .get();
    this.eventPublisher.enqueueInTransaction({
      eventKey: params.eventKey,
      idempotencyKey: `${params.eventKey}:v1:${params.instanceId}:v${params.lockVersion}`,
      occurredAt: params.occurredAt,
      data: buildApprovalEventPayload({
        approvalId: params.instanceId,
        templateId: params.templateId,
        templateCode: tpl?.code ?? null,
        category: tpl?.category ?? null,
      }),
    });
  }

  private operationId(actorId: string, instanceId: string, key: string, kind: string) {
    return 'op_' + createHash('sha256').update(JSON.stringify([actorId, instanceId, kind, key])).digest('hex');
  }

  private taskOperationHash(action: string, input: Record<string, unknown>) {
    const payload = Object.fromEntries(Object.entries(input).filter(([k, v]) =>
      k !== 'channel' && k !== 'injectFailureBeforeNotify' && v !== undefined));
    return createHash('sha256').update(canonicalStringify({ action, payload })).digest('hex');
  }

  private assertActiveWriter(actorId: string) {
    const actor = this.dbCtx.db.select({ active: users.isActive, platform: users.platformActive })
      .from(users).where(eq(users.id, actorId)).get();
    if (!actor || actor.active !== 1 || actor.platform !== 1) throw new ForbiddenException('账号不可用');
  }

  private taskReplay(actorId: string, instanceId: string, taskId: string, hash: string) {
    this.assertActiveWriter(actorId);
    const row = this.dbCtx.db.select().from(auditLogs)
      .where(eq(auditLogs.id, this.operationId(actorId, instanceId, taskId, 'task'))).get();
    if (!row) return undefined;
    const payload = JSON.parse(row.payloadJson) as Record<string, unknown>;
    if (payload.operationHash !== hash) throw new ConflictException('该任务已提交不同操作，先查询终态');
    return payload;
  }

  recoverOperation(actorId: string, input: { kind: 'create' | 'task' | 'comment' | 'remind' | 'withdraw'; instanceId?: string; taskId?: string; idempotencyKey?: string }) {
    this.assertActiveWriter(actorId);
    const unknown = { found: false as const };
    if (input.kind === 'create') {
      const row = this.dbCtx.db.select({ id: approvalInstances.id, status: approvalInstances.status })
        .from(approvalInstances).where(and(eq(approvalInstances.requesterId, actorId),
          eq(approvalInstances.idempotencyKey, input.idempotencyKey!))).get();
      return row ? { found: true as const, instanceId: row.id, currentStatus: row.status, action: 'instance_created' } : unknown;
    }
    const row = this.dbCtx.db.select({ id: approvalInstances.id, status: approvalInstances.status, requesterId: approvalInstances.requesterId })
      .from(approvalInstances).where(and(eq(approvalInstances.id, input.instanceId!), this.instanceQueryWhere(actorId, {}))).get();
    if (!row) return unknown;
    const base = { instanceId: row.id, currentStatus: row.status };
    if (input.kind === 'task') {
      const task = this.dbCtx.db.select({ id: approvalTasks.id, status: approvalTasks.status })
        .from(approvalTasks).where(and(eq(approvalTasks.id, input.taskId!), eq(approvalTasks.instanceId, row.id),
          eq(approvalTasks.assigneeId, actorId))).get();
      if (!task) return unknown;
      const log = this.dbCtx.db.select().from(auditLogs).where(eq(auditLogs.id, this.operationId(actorId, row.id, task.id, 'task'))).get();
      const payload = log ? JSON.parse(log.payloadJson) as Record<string, unknown> : {};
      return { ...base, found: Boolean(log), taskId: task.id, taskStatus: task.status,
        ...(log ? { action: log.action, occurredAt: log.createdAt } : {}),
        ...(typeof payload.newTaskId === 'string' ? { newTaskId: payload.newTaskId } : {}) };
    }
    if (input.kind === 'comment') {
      const id = 'idem_' + createHash('sha256').update(JSON.stringify([actorId, row.id, input.idempotencyKey])).digest('hex');
      const comment = this.dbCtx.db.select({ id: approvalComments.id, createdAt: approvalComments.createdAt })
        .from(approvalComments).where(and(eq(approvalComments.id, id), eq(approvalComments.authorId, actorId), eq(approvalComments.instanceId, row.id))).get();
      return comment ? { ...base, found: true, action: 'comment_added', occurredAt: comment.createdAt } : unknown;
    }
    if (row.requesterId !== actorId) return unknown;
    if (input.kind === 'withdraw') return { ...base, found: row.status === 'withdrawn', ...(row.status === 'withdrawn' ? { action: 'instance_withdrawn' } : {}) };
    const log = this.dbCtx.db.select().from(auditLogs).where(eq(auditLogs.id,
      this.operationId(actorId, row.id, input.idempotencyKey!, 'remind'))).get();
    return log ? { ...base, found: true, action: log.action, occurredAt: log.createdAt } : unknown;
  }

  async decideTask(actorUserId: string, input: DecideTaskInput) {
    const operationHash = this.taskOperationHash('decide', { ...input });
    if (this.taskReplay(actorUserId, input.instanceId, input.taskId, operationHash)) {
      return this.getInstance(actorUserId, input.instanceId);
    }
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
      this.assertActiveWriter(actorUserId);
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
        this.assertActiveWriter(assigneeId);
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
        this.enqueueLifecycleEvent({
          eventKey:
            nextInstanceStatus === 'approved'
              ? OA_EVENT_KEYS.APPROVED
              : OA_EVENT_KEYS.REJECTED,
          instanceId: instance.id,
          lockVersion: expectedLockVersion + 1,
          templateId: instance.templateId,
          occurredAt: now,
        });
      }

      this.dbCtx.db
        .insert(auditLogs)
        .values({
          id: this.operationId(actorUserId, instance.id, input.taskId, 'task'),
          instanceId: instance.id,
          actorId: actorUserId,
          channel,
          action: `task_${input.decision}`,
          payloadJson: JSON.stringify({
            operationHash: this.taskOperationHash('decide', { ...input }),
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

    commitTx.immediate();
    this.eventPublisher?.scheduleFlush();
    return this.getInstance(actorUserId, instance.id);
  }

  transferTask(actorUserId: string, input: TransferTaskInput) {
    const operationHash = this.taskOperationHash('transfer', { ...input });
    const replay = this.taskReplay(actorUserId, input.instanceId, input.taskId, operationHash);
    if (replay) return { ...this.getInstance(actorUserId, input.instanceId), newTaskId: String(replay.newTaskId) };
    const now = new Date().toISOString();
    const channel: ActionChannel = input.channel ?? 'web';

    const commitTx = this.dbCtx.sqlite.transaction(() => {
      this.assertActiveWriter(actorUserId);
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

      const duplicate = this.dbCtx.db.select({ id: approvalTasks.id }).from(approvalTasks)
        .where(and(eq(approvalTasks.instanceId, instance.id), eq(approvalTasks.stageId, task.stageId),
          eq(approvalTasks.assigneeId, input.targetUserId), eq(approvalTasks.status, 'pending'))).get();
      if (duplicate) throw new ConflictException('承接人已有同环节待办');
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
          taskType: task.taskType,
          activationId: task.activationId,
          stepOrder: task.stepOrder,
          dueAt: task.dueAt,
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
          id: this.operationId(actorUserId, instance.id, input.taskId, 'task'),
          instanceId: instance.id,
          actorId: actorUserId,
          channel,
          action: 'task_transferred',
          payloadJson: JSON.stringify({
            operationHash,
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

    const newTaskId = commitTx.immediate();
    return {
      ...this.getInstance(actorUserId, input.instanceId),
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
      this.assertActiveWriter(actorUserId);
      if (instance.status === 'withdrawn') return;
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
      this.enqueueLifecycleEvent({
        eventKey: OA_EVENT_KEYS.WITHDRAWN,
        instanceId: instance.id,
        lockVersion: instance.lockVersion + 1,
        templateId: instance.templateId,
        occurredAt: now,
      });
    });

    commitTx.immediate();
    this.eventPublisher?.scheduleFlush();
    return this.getInstance(actorUserId, instanceId);
  }

  addComment(
    actorUserId: string,
    instanceId: string,
    content: string,
    channel: ActionChannel = 'web',
    idempotencyKey?: string,
  ) {
    this.assertActiveWriter(actorUserId);
    const normalized = content.trim();
    if (!normalized || normalized.length > 2000) throw new BadRequestException('评论内容必须为1至2000字符');
    const commentId = idempotencyKey
      ? 'idem_' + createHash('sha256').update(JSON.stringify([actorUserId, instanceId, idempotencyKey])).digest('hex')
      : randomUUID();
    const now = new Date().toISOString();
    this.dbCtx.sqlite.transaction(() => {
      this.assertActiveWriter(actorUserId);
      const detail = this.getInstance(actorUserId, instanceId);
      const existing = this.dbCtx.db.select().from(approvalComments).where(eq(approvalComments.id, commentId)).get();
      if (existing) {
        if (existing.content !== normalized) throw new ConflictException('评论幂等键已用于其他内容');
        return;
      }
      if ('actionPermissions' in detail && detail.actionPermissions?.comment === false) throw new ForbiddenException('当前审批环节禁止发表评论');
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
    }).immediate();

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
    let rules: Record<string, unknown> = {};
    try {
      const value: unknown = JSON.parse(version.flowRulesJson);
      if (value && typeof value === 'object' && !Array.isArray(value)) rules = value as Record<string, unknown>;
    } catch { /* fail closed below */ }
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
    const historicalHidden = actorUserId === instance.requesterId
      ? new Set<string>() : historicalHiddenFields(version.flowSchemaVersion, version.flowRulesJson);
    const restrictedFields = historicalHidden ?? new Set(Object.keys(detail.instance.formData));
    detail.auditLogs = detail.auditLogs.map(log => {
      const payload = { ...log.payload };
      delete payload.operationHash;
      return { ...log, payload };
    });
    if (actorUserId !== instance.requesterId) {
      detail.instance.formData = Object.fromEntries(Object.entries(detail.instance.formData).filter(([key]) => !restrictedFields.has(key)));
      detail.auditLogs = detail.auditLogs.map(log => ({ ...log, payload: {} }));
    }
    if ((version.flowSchemaVersion ?? 1) === 2) {
      const rawRules = rules as Record<string, CompiledStageRuleV2>;
      const myPending = tasks.filter(t => t.status === 'pending' && t.assigneeId === actorUserId)
        .sort((a,b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))[0];
      if (myPending) {
        const rule = rawRules[myPending.stageId];
        const permissions = { ...rule?.fieldPermissions };
        for (const key of restrictedFields) permissions[key] = 'hidden';
        return {
          ...detail,
          fieldPermissions: permissions,
          actionPermissions: rule?.actionPermissions,
          returnPolicy: rule?.returnPolicy ?? 'reject_end',
          returnTargetStageId: rule?.returnTargetStageId,
          returnCandidates: rule && historicalHidden
            ? this.getReturnCandidates(instance, tasks, myPending, rawRules,
                rule.returnPolicy ?? 'reject_end', rule.returnTargetStageId).map(candidate => ({
                  targetStageId: candidate.targetStageId,
                  targetStageName: candidate.targetStageName,
                  reopenedStages: candidate.reopenedStages,
                }))
            : [],
        };
      }
    }
    if (restrictedFields.size > 0) return { ...detail, fieldPermissions: Object.fromEntries([...restrictedFields].map(key => [key, 'hidden' as const])) };
    return detail;
  }

  async readInstanceSection(actorId: string, input: { instanceId: string; section: 'summary' | 'form' | 'tasks' | 'comments' | 'audit' | 'attachments' | 'upcoming'; limit: number; offset: number }) {
    const instance = this.dbCtx.db.select({
      id: approvalInstances.id, requesterId: approvalInstances.requesterId,
      templateId: approvalInstances.templateId, templateVersionId: approvalInstances.templateVersionId,
      status: approvalInstances.status, currentStageId: approvalInstances.currentStageId,
      lockVersion: approvalInstances.lockVersion, createdAt: approvalInstances.createdAt, updatedAt: approvalInstances.updatedAt,
    }).from(approvalInstances)
      .where(and(eq(approvalInstances.id, input.instanceId), this.instanceQueryWhere(actorId, {}))).get();
    if (!instance) throw new NotFoundException('审批实例不存在或不可见');
    const { id, requesterId, templateId, templateVersionId, status, currentStageId, lockVersion, createdAt, updatedAt } = instance;
    const { section, limit, offset } = input;
    const summary = { id, requesterId, templateId, templateVersionId, status, currentStageId, lockVersion, createdAt, updatedAt };
    const page = (items: unknown[], total: number) => {
      // Reserve envelope space; only emit complete items and advance by emitted count.
      const kept: unknown[] = [];
      let bytes = Buffer.byteLength(JSON.stringify(summary)) + 1024;
      for (const item of items) {
        const size = Buffer.byteLength(JSON.stringify(item)) + 1;
        if (bytes + size > 32 * 1024) {
          if (!kept.length) throw new PayloadTooLargeException('单项超过分区读取预算');
          break;
        }
        kept.push(item);
        bytes += size;
      }
      return { summary, section, items: kept, total, limit, offset,
        byteTruncated: kept.length < items.length,
        nextOffset: offset + kept.length < total ? offset + kept.length : null };
    };
    if (section === 'summary') return page(offset === 0 ? [summary] : [], 1);
    if (section === 'attachments') {
      const result = this.attachments.searchMetadata(actorId, { instanceId: id, limit, offset });
      return page(result.items, result.total);
    }
    if (section === 'tasks') {
      const where = eq(approvalTasks.instanceId, id);
      const total = this.dbCtx.db.select({ count: sql<number>`count(*)` }).from(approvalTasks).where(where).get()?.count ?? 0;
      const rows = this.dbCtx.db.select({
        id: approvalTasks.id, stageId: approvalTasks.stageId, assigneeId: approvalTasks.assigneeId,
        taskType: approvalTasks.taskType, status: approvalTasks.status, dueAt: approvalTasks.dueAt,
        createdAt: approvalTasks.createdAt, handledAt: approvalTasks.handledAt,
      }).from(approvalTasks).where(where).orderBy(asc(approvalTasks.createdAt), asc(approvalTasks.id)).limit(limit).offset(offset).all();
      return page(rows, total);
    }
    if (section === 'comments') {
      const where = eq(approvalComments.instanceId, id);
      const total = this.dbCtx.db.select({ count: sql<number>`count(*)` }).from(approvalComments).where(where).get()?.count ?? 0;
      const rows = this.dbCtx.db.select({ id: approvalComments.id, authorId: approvalComments.authorId,
        content: approvalComments.content, createdAt: approvalComments.createdAt }).from(approvalComments)
        .where(where).orderBy(desc(approvalComments.createdAt), desc(approvalComments.id)).limit(limit).offset(offset).all();
      return page(rows, total);
    }
    if (section === 'audit') {
      const where = eq(auditLogs.instanceId, id);
      const total = this.dbCtx.db.select({ count: sql<number>`count(*)` }).from(auditLogs).where(where).get()?.count ?? 0;
      const rows = this.dbCtx.db.select({ id: auditLogs.id, actorId: auditLogs.actorId, channel: auditLogs.channel,
        action: auditLogs.action, createdAt: auditLogs.createdAt }).from(auditLogs)
        .where(where).orderBy(desc(auditLogs.createdAt), desc(auditLogs.id)).limit(limit).offset(offset).all();
      return page(rows, total);
    }
    const version = this.templates.getVersionById(templateVersionId);
    const dataRow = this.dbCtx.db.select({ formDataJson: approvalInstances.formDataJson }).from(approvalInstances)
      .where(eq(approvalInstances.id, id)).get();
    if (!dataRow) throw new NotFoundException('审批实例不存在');
    const raw = JSON.parse(dataRow.formDataJson) as Record<string, unknown>;
    const hidden = actorId === requesterId ? new Set<string>() : historicalHiddenFields(version.flowSchemaVersion, version.flowRulesJson);
    if (section === 'upcoming') {
      // Engine snapshots may contain original hidden inputs. Do not simulate for a restricted viewer.
      if (!hidden || hidden.size > 0) return { ...page([], 0), prediction: { status: 'unavailable', truncated: false, reason: 'restricted_historical_fields', assumption: 'all_approved' } };
      const pendingStages = this.dbCtx.db.selectDistinct({ stageId: approvalTasks.stageId }).from(approvalTasks)
        .where(and(eq(approvalTasks.instanceId, id), eq(approvalTasks.status, 'pending'))).all().map(row => row.stageId);
      const result = await this.predictUpcoming({ ...summary, formData: raw }, pendingStages);
      return { ...page(result.upcomingStages.slice(offset, offset + limit), result.upcomingStages.length),
        prediction: { ...result.upcomingStatus, assumption: 'all_approved' } };
    }
    const keys = hidden ? Object.keys(raw).filter(key => !hidden.has(key)).sort() : [];
    // Do not silently truncate a field; return an explicit omission marker for oversized values.
    const rows = keys.slice(offset, offset + limit).map(field => {
      const value = raw[field];
      const bytes = Buffer.byteLength(JSON.stringify(value));
      return bytes > 4096 ? { field, omitted: true, bytes } : { field, value, omitted: false, bytes };
    });
    return page(rows, keys.length);
  }

  async getInstanceWithUpcoming(actorUserId: string, instanceId: string) {
    const detail = this.getInstance(actorUserId, instanceId);
    if (actorUserId !== detail.instance.requesterId && detail.instance.status === 'pending') {
      const version = this.templates.getVersionById(detail.instance.templateVersionId);
      const hidden = historicalHiddenFields(version.flowSchemaVersion, version.flowRulesJson);
      if (!hidden || hidden.size > 0) return { ...detail, upcomingStages: [], upcomingStatus: { status: 'unavailable' as const, truncated: false } };
    }
    return { ...detail, ...(await this.predictUpcoming(detail.instance, detail.tasks.filter(t => t.status === 'pending').map(t => t.stageId))) };
  }

  private async predictUpcoming(instance: { id: string; status: string; requesterId: string; formData: Record<string, unknown> }, currentWaiting: string[]) {
    const instanceId = instance.id;
    const upcomingStages: PreviewFlowStageDto[] = [];
    if (instance.status !== 'pending') {
      return {
        upcomingStages,
        upcomingStatus: { status: 'complete' as const, truncated: false },
      };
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
      return {
        upcomingStages,
        upcomingStatus: { status: 'unavailable' as const, truncated: false },
      };
    }

    const version = this.templates.getVersionById(row.templateVersionId);
    if ((version.flowSchemaVersion ?? 1) !== 2) {
      return {
        upcomingStages,
        upcomingStatus: { status: 'unavailable' as const, truncated: false },
      };
    }

    let simulationStatus: 'complete' | 'truncated' | 'failed' = 'complete';
    try {
      const rawRules = JSON.parse(version.flowRulesJson) as Record<string, unknown>;
      const flowRules = rawRules as Record<string, CompiledStageRuleV2>;
      const ccRules = (rawRules.__ccRules ?? {}) as Record<string, CompiledCcRuleV2>;

      const visitedStages = new Set<string>(currentWaiting);
      const visitedCc = new Set<string>();
      const toSignal = Array.from(visitedStages);
      let stateJson = row.bpmnStateJson;
      let signals = 0;
      const budget = taskNodeBudget(flowRules);

      while (toSignal.length > 0) {
        if (signals >= budget) {
          simulationStatus = 'truncated';
          break;
        }
        const stageId = toSignal.shift()!;
        signals += 1;
        const step = await this.bpmn.signalStageV2(stateJson, stageId, {
          approved: true,
          outcome: 'approved',
          form: instance.formData,
        });
        for (const ccId of step.ccTriggeredIds) {
          if (visitedCc.has(ccId)) continue;
          visitedCc.add(ccId);
          const ccRule = ccRules[ccId];
          if (!ccRule) continue;
          const recipients = this.approverResolver.resolveCcRecipients(
            ccRule,
            instance.requesterId,
            instance.formData,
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
              requesterId: instance.requesterId,
              formData: instance.formData,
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
      simulationStatus = 'failed';
    }

    return {
      upcomingStages,
      upcomingStatus: {
        status: simulationStatus,
        truncated: simulationStatus === 'truncated',
      },
    };
  }

  async previewFlow(
    actorUserId: string,
    input: {
      templateId: string;
      formData: Record<string, unknown>;
      selectedApprovers?: Record<string, string[]>;
    },
  ): Promise<{
    stages: PreviewFlowStageDto[];
    status: 'complete' | 'truncated' | 'not_simulated';
    truncated: boolean;
  }> {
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
      return { stages, status: 'not_simulated', truncated: false };
    }

    const flowRules = rawRules as Record<string, CompiledStageRuleV2>;
    const ccRules = (rawRules.__ccRules ?? {}) as Record<string, CompiledCcRuleV2>;
    let step: Awaited<ReturnType<BpmnWorkflowAdapter['startProcessV2']>>;
    try {
      step = await this.bpmn.startProcessV2(version.bpmnXml, {
        form: evaluatedFormData,
        requesterId: actorUserId,
      });
    } catch (error) {
      if (isPreviewFormIncomplete(error))
        return { stages: [], status: 'not_simulated', truncated: false };
      throw error;
    }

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

    const budget = taskNodeBudget(flowRules);
    let signals = 0;
    let truncated = false;
    while (step.status === 'waiting' && toSignal.length > 0) {
      if (signals >= budget) {
        truncated = true;
        break;
      }
      const stageId = toSignal.shift()!;
      signals += 1;
      try {
        step = await this.bpmn.signalStageV2(step.stateJson, stageId, {
          approved: true,
          outcome: 'approved',
          form: evaluatedFormData,
        });
      } catch (error) {
        if (isPreviewFormIncomplete(error))
          return { stages: [], status: 'not_simulated', truncated: false };
        throw error;
      }
      recordCc(step.ccTriggeredIds);
      if (step.status === 'waiting') {
        recordWaiting(step.waitingStageIds);
      }
    }

    truncated ||= step.status === 'waiting';
    return {
      stages,
      status: truncated ? 'truncated' : 'complete',
      truncated,
    };
  }

  remindInstance(
    actorUserId: string,
    instanceId: string,
    channel: ActionChannel = 'web',
    idempotencyKey?: string,
  ) {
    return this.dbCtx.sqlite.transaction(() => {
    this.assertActiveWriter(actorUserId);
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
    const receiptId = idempotencyKey ? this.operationId(actorUserId, instanceId, idempotencyKey, 'remind') : randomUUID();
    const replay = this.dbCtx.db.select().from(auditLogs).where(eq(auditLogs.id, receiptId)).get();
    if (replay) return { ok: true, remindedUserIds: (JSON.parse(replay.payloadJson) as { remindedUserIds: string[] }).remindedUserIds };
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

    const targetUserIds = Array.from(
      new Set(pendingTasks.map((t) => t.assigneeId)),
    );
    const now = new Date().toISOString();
    // Do not copy potentially hidden fields into durable notification text.
    const titleText = instance.id.slice(0, 8);

    const remindedUserIds: string[] = [];
      for (const userId of targetUserIds) {
        if (this.insertNotification({
          id: randomUUID(),
          userId,
          instanceId: instance.id,
          type: 'reminder',
          title: '审批催办提醒',
          content: `发起人催办审批单「${titleText}」，请尽快处理`,
          isRead: 0,
          createdAt: now,
        })) remindedUserIds.push(userId);
      }
      this.dbCtx.db
        .insert(auditLogs)
        .values({
          id: receiptId,
          instanceId: instance.id,
          actorId: actorUserId,
          channel,
          action: 'instance_reminded',
          payloadJson: JSON.stringify({ remindedUserIds }),
          createdAt: now,
        })
        .run();
    return { ok: true, remindedUserIds };
    }).immediate();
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
              eq(approvalTasks.assigneeId, actorUserId),
            ),
          )
          .get();
        if (!taskRow) throw new NotFoundException('待办任务不存在或不可见');
        if (taskRow.taskType === 'handling') {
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
      expectedLockVersion?: number;
      expectedReopenedStageIds?: string[];
      channel?: ActionChannel;
    },
  ) {
    const operationHash = this.taskOperationHash('return', { ...input });
    const replay = this.taskReplay(actorUserId, input.instanceId, input.taskId, operationHash);
    if (replay) return {
      ...(await this.getInstanceWithUpcoming(actorUserId, input.instanceId)),
      returnImpact: { targetStageId: String(replay.targetStageId),
        reopenedStageIds: replay.reopenedStageIds as string[], status: replay.committedStatus as 'pending' | 'approved' | 'rejected' },
    };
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
    if (
      input.expectedLockVersion !== undefined &&
      (!Number.isInteger(input.expectedLockVersion) ||
        input.expectedLockVersion !== instance.lockVersion)
    ) {
      throw new ConflictException('退回预览已过期，请刷新审批详情并重新确认影响范围');
    }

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
    if (!currentRule) {
      throw new BadRequestException('当前审批节点缺少有效流程规则，无法退回');
    }
    if (!instance.currentActivationId) {
      throw new ConflictException(
        '该历史审批单没有安全的流程恢复快照，无法自动退回。请驳回后由发起人重新提交，或联系管理员处理。',
      );
    }
    const candidates = this.getReturnCandidates(
      instance,
      allTasks,
      targetTask,
      flowRules,
      returnPolicy,
      currentRule.returnTargetStageId,
    );
    if (candidates.length === 0) {
      throw new BadRequestException('当前流程没有可安全退回的已处理节点');
    }

    if (returnPolicy === 'return_to_stage') {
      resolvedTargetStageId = currentRule.returnTargetStageId;
    } else if (input.targetStageId) {
      resolvedTargetStageId = input.targetStageId;
    } else if (candidates.length === 1) {
      resolvedTargetStageId = candidates[0]!.targetStageId;
    } else {
      throw new BadRequestException({
        message: '当前并行流程有多个可退回节点，请先选择退回目标',
        targetStageIds: candidates.map((candidate) => candidate.targetStageId),
      });
    }
    const selectedCandidate = candidates.find(
      (candidate) => candidate.targetStageId === resolvedTargetStageId,
    );
    if (!selectedCandidate) {
      throw new BadRequestException('目标节点不在本轮实际经过的可退回路径中');
    }
    if (input.expectedReopenedStageIds) {
      const expected = [...input.expectedReopenedStageIds].sort();
      const actual = selectedCandidate.reopenedStages.map((stage) => stage.stageId).sort();
      if (
        new Set(expected).size !== expected.length ||
        expected.length !== actual.length ||
        expected.some((stageId, index) => stageId !== actual[index])
      ) {
        throw new ConflictException('退回影响范围已变化，请刷新审批详情并重新确认');
      }
    }
    const targetCheckpoint = this.dbCtx.db
      .select()
      .from(approvalWorkflowCheckpoints)
      .where(
        and(
          eq(approvalWorkflowCheckpoints.id, selectedCandidate.activationId),
          eq(approvalWorkflowCheckpoints.instanceId, instance.id),
        ),
      )
      .get();
    if (!targetCheckpoint) {
      throw new ConflictException('目标流程活动快照已缺失，未提交退回');
    }

    const formData = JSON.parse(instance.formDataJson) as Record<string, unknown>;
    const selectedApprovers = JSON.parse(
      targetCheckpoint.selectedApproversJson || '{}',
    ) as Record<string, string[]>;
    const waitingStageIds = JSON.parse(
      targetCheckpoint.waitingStageIdsJson,
    ) as string[];
    const checkpointRows = this.dbCtx.db
      .select()
      .from(approvalWorkflowCheckpoints)
      .where(eq(approvalWorkflowCheckpoints.instanceId, instance.id))
      .all();
    const checkpointById = new Map(
      checkpointRows.map((checkpoint) => [checkpoint.id, checkpoint]),
    );
    const ancestorIds = new Set<string>();
    let ancestorId = targetCheckpoint.parentActivationId;
    while (ancestorId && !ancestorIds.has(ancestorId)) {
      ancestorIds.add(ancestorId);
      const ancestor = checkpointById.get(ancestorId);
      ancestorId = ancestor?.parentActivationId ?? null;
    }
    const priorApprovedUserIds = new Set(
      allTasks
        .filter(
          (task) =>
            task.status === 'approved' &&
            task.activationId !== null &&
            ancestorIds.has(task.activationId),
        )
        .map((task) => task.assigneeId),
    );

    // 直接恢复已持久化等待快照，不重放前缀条件；引擎只在后续signal时接收当前表单值。
    const resolved = await this.resolveV2AutoPasses({
      initialStep: {
        status: 'waiting',
        waitingStageIds,
        ccTriggeredIds: [],
        stateJson: targetCheckpoint.stateJson,
      },
      flowRules,
      requesterId: instance.requesterId,
      formData,
      selectedApprovers,
      priorApprovedUserIds,
      existingWaitingStageIds: new Set(),
      stageNodeBudget: taskNodeBudget(flowRules),
    });
    const restoredWaitingStageIds = resolved.step.waitingStageIds;
    const nextStatus =
      resolved.step.status === 'waiting' && restoredWaitingStageIds.length > 0
        ? 'pending'
        : 'approved';
    const nextActivationId = nextStatus === 'pending' ? randomUUID() : null;
    const nextStageSummary =
      nextStatus === 'pending' ? restoredWaitingStageIds.join(',') : null;

    const now = new Date().toISOString();
    const channel: ActionChannel = input.channel ?? 'web';
    const expectedLockVersion = instance.lockVersion;

    const commitTx = this.dbCtx.sqlite.transaction(() => {
      this.assertActiveWriter(actorUserId);
      const casRes = this.dbCtx.db
        .update(approvalInstances)
        .set({
          status: nextStatus,
          currentStageId: nextStageSummary,
          currentActivationId: nextActivationId,
          bpmnStateJson: resolved.step.stateJson,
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

      if (nextActivationId) {
        this.insertWorkflowCheckpoint({
          activationId: nextActivationId,
          instanceId: instance.id,
          // 从恢复节点截断旧分支，后续退回不会再次回到已作废的历史后缀。
          parentActivationId: targetCheckpoint.parentActivationId,
          stateJson: resolved.step.stateJson,
          waitingStageIds: restoredWaitingStageIds,
          selectedApprovers,
          createdAt: now,
        });
      }

      this.dbCtx.db
        .update(approvalTasks)
        .set({
          status: 'returned',
          decision: 'returned',
          comment: input.comment,
          handledAt: now,
        })
        .where(
          and(
            eq(approvalTasks.id, targetTask.id),
            eq(approvalTasks.status, 'pending'),
          ),
        )
        .run();

      for (const other of allTasks) {
        if (other.id !== targetTask.id && other.status === 'pending') {
          this.dbCtx.db
            .update(approvalTasks)
            .set({ status: 'canceled', handledAt: now })
            .where(
              and(
                eq(approvalTasks.id, other.id),
                eq(approvalTasks.status, 'pending'),
              ),
            )
            .run();
        }
      }

      for (const stage of resolved.newStageTasks) {
        const dueAt = stage.rule.timeoutHours
          ? new Date(Date.now() + stage.rule.timeoutHours * 3600_000).toISOString()
          : null;
        stage.assigneeIds.forEach((assigneeId, idx) => {
          this.assertActiveWriter(assigneeId);
          this.dbCtx.db
            .insert(approvalTasks)
            .values({
              id: randomUUID(),
              instanceId: instance.id,
              stageId: stage.stageId,
              assigneeId,
              taskType: stage.rule.taskType,
              activationId: nextActivationId,
              stepOrder: idx,
              dueAt,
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
            content: `审批单 ${instance.id} 已退回至「${stage.rule.name}」，原因：${input.comment}`,
            isRead: 0,
            createdAt: now,
          });
        });
      }

      this.insertCcNotifications(
        instance.id,
        resolved.allCcIds,
        ((JSON.parse(version.flowRulesJson) as Record<string, unknown>).__ccRules ??
          {}) as Record<string, CompiledCcRuleV2>,
        instance.requesterId,
        formData,
        now,
        actorUserId,
        channel,
      );

      if (nextStatus === 'approved') {
        this.insertNotification({
          id: randomUUID(),
          userId: instance.requesterId,
          instanceId: instance.id,
          type: 'instance_approved',
          title: '审批已通过',
          content: `您的审批单 ${instance.id} 最终结果为：approved`,
          isRead: 0,
          createdAt: now,
        });
      }

      for (const event of resolved.autoPassEvents) {
        this.dbCtx.db
          .insert(auditLogs)
          .values({
            id: randomUUID(),
            instanceId: instance.id,
            actorId: actorUserId,
            channel,
            action: 'stage_auto_passed',
            payloadJson: JSON.stringify(event),
            createdAt: now,
          })
          .run();
      }

      this.dbCtx.db
        .insert(auditLogs)
        .values({
          id: this.operationId(actorUserId, instance.id, input.taskId, 'task'),
          instanceId: instance.id,
          actorId: actorUserId,
          channel,
          action: 'task_returned',
          payloadJson: JSON.stringify({
            operationHash,
            committedStatus: nextStatus,
            fromTaskId: targetTask.id,
            fromStageId: targetTask.stageId,
            targetStageId: resolvedTargetStageId,
            reopenedStageIds: restoredWaitingStageIds,
            comment: input.comment,
          }),
          createdAt: now,
        })
        .run();
      if (nextStatus === 'approved') {
        this.enqueueLifecycleEvent({
          eventKey: OA_EVENT_KEYS.APPROVED,
          instanceId: instance.id,
          lockVersion: expectedLockVersion + 1,
          templateId: instance.templateId,
          occurredAt: now,
        });
      }
    });

    commitTx.immediate();
    this.eventPublisher?.scheduleFlush();
    return {
      ...(await this.getInstanceWithUpcoming(actorUserId, instance.id)),
      returnImpact: {
        targetStageId: resolvedTargetStageId,
        reopenedStageIds: restoredWaitingStageIds,
        status: nextStatus,
      },
    };
  }

  private async resolveV2AutoPasses(params: {
    initialStep: Awaited<ReturnType<BpmnWorkflowAdapter['startProcessV2']>>;
    flowRules: Record<string, CompiledStageRuleV2>;
    requesterId: string;
    formData: Record<string, unknown>;
    selectedApprovers?: Record<string, string[]>;
    priorApprovedUserIds: Set<string>;
    existingWaitingStageIds: Set<string>;
    stageNodeBudget: number;
  }) {
    let step = params.initialStep;
    const allCcIds = [...step.ccTriggeredIds];
    const autoPassEvents: Array<{ stageId: string; reason: string }> = [];
    const newStageTasks: Array<{
      stageId: string;
      rule: CompiledStageRuleV2;
      assigneeIds: string[];
    }> = [];

    const signaledStageIds = new Set<string>();
    while (step.status === 'waiting') {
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
        if (
          signaledStageIds.has(autoPassedStageId) ||
          signaledStageIds.size >= params.stageNodeBudget
        ) {
          throw new ConflictException(
            '流程推进超出模板审批节点预算，未提交本次状态变更',
          );
        }
        signaledStageIds.add(autoPassedStageId);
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
      stageNodeBudget: taskNodeBudget(flowRules),
    });

    const instanceId = randomUUID();
    const now = new Date().toISOString();
    const channel: ActionChannel = input.channel ?? 'web';
    const nextStatus = resolved.step.status === 'waiting' ? 'pending' : 'approved';
    const activationId = nextStatus === 'pending' ? randomUUID() : null;
    const currentStageSummary =
      resolved.step.waitingStageIds.length > 0
        ? resolved.step.waitingStageIds.join(',')
        : null;

    const commitTx = this.dbCtx.sqlite.transaction(() => {
      this.assertActiveWriter(requesterId);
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
      this.templates.assertCanLaunchTemplate(requesterId, version.templateId);
      if (this.templates.getLatestPublishedVersion(version.templateId).id !== version.id) {
        throw new ConflictException('审批模板版本已变化，请重新读取后发起');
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
          currentActivationId: activationId,
          formDataJson: JSON.stringify(input.formData),
          bpmnStateJson: resolved.step.stateJson,
          lockVersion: 0,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      if (activationId) {
        this.insertWorkflowCheckpoint({
          activationId,
          instanceId,
          parentActivationId: null,
          stateJson: resolved.step.stateJson,
          waitingStageIds: resolved.step.waitingStageIds,
          selectedApprovers: input.selectedApprovers,
          createdAt: now,
        });
      }

      for (const st of resolved.newStageTasks) {
        const dueAt = st.rule.timeoutHours
          ? new Date(Date.now() + st.rule.timeoutHours * 3600_000).toISOString()
          : null;
        st.assigneeIds.forEach((assigneeId, idx) => {
          this.assertActiveWriter(assigneeId);
          this.dbCtx.db
            .insert(approvalTasks)
            .values({
              id: randomUUID(),
              instanceId,
              stageId: st.stageId,
              assigneeId,
              taskType: st.rule.taskType,
              activationId,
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

      this.insertCcNotifications(instanceId, resolved.allCcIds, ccRules, requesterId, input.formData, now, requesterId, channel);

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

      this.attachments.linkInstanceAttachments(requesterId, instanceId, input.formData);
      this.enqueueLifecycleEvent({
        eventKey: OA_EVENT_KEYS.CREATED,
        instanceId,
        lockVersion: 0,
        templateId: version.templateId,
        occurredAt: now,
      });
      if (nextStatus === 'approved') {
        this.enqueueLifecycleEvent({
          eventKey: OA_EVENT_KEYS.APPROVED,
          instanceId,
          lockVersion: 0,
          templateId: version.templateId,
          occurredAt: now,
        });
      }
      return instanceId;
    });

    const finalId = commitTx.immediate();
    this.eventPublisher?.scheduleFlush();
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

    const currentCheckpoint = instance.currentActivationId
      ? this.dbCtx.db
          .select()
          .from(approvalWorkflowCheckpoints)
          .where(
            and(
              eq(approvalWorkflowCheckpoints.id, instance.currentActivationId),
              eq(approvalWorkflowCheckpoints.instanceId, instance.id),
            ),
          )
          .get()
      : undefined;
    if (instance.currentActivationId && !currentCheckpoint) {
      throw new ConflictException('流程活动快照缺失，未提交本次审批操作');
    }
    // 升级前已发起的实例没有历史checkpoint；只以数据库中当前引擎状态和待办建立迁移时的安全起点。
    const bootstrapActivationId = instance.currentActivationId ? null : randomUUID();
    const baseActivationId = instance.currentActivationId ?? bootstrapActivationId!;
    const checkpointSelectedApprovers = currentCheckpoint
      ? (JSON.parse(currentCheckpoint.selectedApproversJson || '{}') as Record<
          string,
          string[]
        >)
      : {};
    const checkpointWaitingStageIds = currentCheckpoint
      ? (JSON.parse(currentCheckpoint.waitingStageIdsJson) as string[])
      : [...new Set(allTasks.filter((task) => task.status === 'pending').map((task) => task.stageId))];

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
    if (actorUserId !== instance.requesterId && input.formDataPatch) {
      const hidden = historicalHiddenFields(version.flowSchemaVersion, version.flowRulesJson);
      if (!hidden || Object.keys(input.formDataPatch).some(key => hidden.has(key))) throw new ForbiddenException('不能修改历史版本中隐藏的字段');
    }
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
    let nextActivationId: string | null = baseActivationId;
    let nextCheckpointWaitingStageIds = checkpointWaitingStageIds;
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
      nextActivationId = null;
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
        selectedApprovers: checkpointSelectedApprovers,
        priorApprovedUserIds,
        existingWaitingStageIds: existingWaiting,
        stageNodeBudget: taskNodeBudget(flowRules),
      });
      nextBpmnStateJson = resolved.step.stateJson;
      nextCheckpointWaitingStageIds = resolved.step.waitingStageIds;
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
        nextActivationId = randomUUID();
      } else {
        nextInstanceStatus = 'approved';
        nextStageSummary = null;
        nextActivationId = null;
      }
    }

    const now = new Date().toISOString();
    const channel: ActionChannel = input.channel ?? 'web';
    const expectedLockVersion = instance.lockVersion;

    const commitTx = this.dbCtx.sqlite.transaction(() => {
      this.assertActiveWriter(actorUserId);
      const casRes = this.dbCtx.db
        .update(approvalInstances)
        .set({
          status: nextInstanceStatus,
          currentStageId: nextStageSummary,
          currentActivationId: nextActivationId,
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

      if (bootstrapActivationId) {
        this.insertWorkflowCheckpoint({
          activationId: bootstrapActivationId,
          instanceId: instance.id,
          parentActivationId: null,
          stateJson: instance.bpmnStateJson,
          waitingStageIds: checkpointWaitingStageIds,
          selectedApprovers: checkpointSelectedApprovers,
          createdAt: now,
        });
        // 旧实例没有激活记录，只能把这次事务前仍待办的阶段作为安全起点。
        // 不补造更早历史；为当前待办写入首次可证实的激活标识。
        this.dbCtx.db
          .update(approvalTasks)
          .set({ activationId: bootstrapActivationId })
          .where(
            and(
              eq(approvalTasks.instanceId, instance.id),
              eq(approvalTasks.status, 'pending'),
              isNull(approvalTasks.activationId),
            ),
          )
          .run();
      }
      if (nextActivationId && nextActivationId !== baseActivationId) {
        this.insertWorkflowCheckpoint({
          activationId: nextActivationId,
          instanceId: instance.id,
          parentActivationId: baseActivationId,
          stateJson: nextBpmnStateJson,
          waitingStageIds: nextCheckpointWaitingStageIds,
          selectedApprovers: checkpointSelectedApprovers,
          createdAt: now,
        });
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
            activationId: nextActivationId,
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
          this.assertActiveWriter(assigneeId);
          this.dbCtx.db
            .insert(approvalTasks)
            .values({
              id: randomUUID(),
              instanceId: instance.id,
              stageId: st.stageId,
              assigneeId,
              taskType: st.rule.taskType,
              activationId: nextActivationId,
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
        actorUserId,
        channel,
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
        this.enqueueLifecycleEvent({
          eventKey:
            nextInstanceStatus === 'approved'
              ? OA_EVENT_KEYS.APPROVED
              : OA_EVENT_KEYS.REJECTED,
          instanceId: instance.id,
          lockVersion: expectedLockVersion + 1,
          templateId: instance.templateId,
          occurredAt: now,
        });
      }

      this.dbCtx.db
        .insert(auditLogs)
        .values({
          id: this.operationId(actorUserId, instance.id, input.taskId, 'task'),
          instanceId: instance.id,
          actorId: actorUserId,
          channel,
          action: `task_${input.decision}`,
          payloadJson: JSON.stringify({
            operationHash: this.taskOperationHash('decide', { ...input }),
            taskId: targetTask.id,
            stageId: targetTask.stageId,
            stageOutcome,
            nextInstanceStatus,
            comment: input.comment ?? null,
          }),
          createdAt: now,
        })
        .run();
      if (input.formDataPatch) {
        this.attachments.linkInstanceAttachments(actorUserId, instance.id, updatedFormData, currentFormData);
      }
    });

    commitTx.immediate();
    this.eventPublisher?.scheduleFlush();
    return this.getInstance(actorUserId, instance.id);
  }

  private insertCcNotifications(
    instanceId: string,
    ccNodeIds: string[],
    ccRules: Record<string, CompiledCcRuleV2>,
    requesterId: string,
    formData: Record<string, unknown>,
    now: string,
    actorId: string,
    channel: ActionChannel,
  ) {
    for (const ccId of [...new Set(ccNodeIds)]) {
      const rule = ccRules[ccId];
      if (!rule) continue;
      const insertedRecipients: string[] = [];
      const recipients = this.approverResolver.resolveCcRecipients(
        rule,
        requesterId,
        formData,
      );
      for (const userId of recipients) {
        const deliveryVisible =
          this.isPersonalNotificationEnabled(userId, 'cc') &&
          this.settings?.getAllSettings().notification.inAppEnabled !== false;
        const inserted = this.dbCtx.db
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
        if (inserted.changes > 0) insertedRecipients.push(userId);
      }
      if (insertedRecipients.length === 0) continue;
      this.dbCtx.db
        .insert(auditLogs)
        .values({
          id: randomUUID(),
          instanceId,
          actorId,
          channel,
          action: 'cc_sent',
          payloadJson: JSON.stringify({ ccNodeId: ccId, recipients: insertedRecipients }),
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

  private instanceQueryWhere(actorUserId: string, query: ListInstancesQuery) {
    const scope = query.scope ?? 'all';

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
    if (query.requesterId) filters.push(eq(approvalInstances.requesterId, query.requesterId));
    if (query.createdFrom) filters.push(gte(approvalInstances.createdAt, query.createdFrom));
    if (query.createdTo) filters.push(lte(approvalInstances.createdAt, query.createdTo));
    if (query.search?.trim()) {
      const pattern = `%${query.search.trim()}%`;
      // 非发起人只能匹配历史版本中未被任一节点隐藏的顶层字段；
      // 必须在 count/pagination 前应用，不能从命中数推断隐藏值。
      const visibleFormMatch = sql`EXISTS (
        SELECT 1 FROM approval_template_versions v
        WHERE v.id = ${approvalInstances.templateVersionId}
          AND (
            (v.flow_schema_version = 1 AND ${like(approvalInstances.formDataJson, pattern)})
            OR (
              v.flow_schema_version = 2
              AND json_valid(v.flow_rules_json)
              AND EXISTS (
                SELECT 1 FROM json_each(
                  CASE WHEN json_valid(${approvalInstances.formDataJson})
                    THEN ${approvalInstances.formDataJson} ELSE '{}' END
                ) f
                WHERE (CAST(f.value AS TEXT) LIKE ${pattern} OR f.key LIKE ${pattern})
                  AND ${historicalFieldVisibleSql(sql.raw('v.flow_rules_json'), sql.raw('f.key'))}
              )
            )
          )
      )`;
      filters.push(or(
        like(approvalInstances.id, pattern),
        and(eq(approvalInstances.requesterId, actorUserId), like(approvalInstances.formDataJson, pattern)),
        visibleFormMatch,
      )!);
    }
    return filters.length === 1 ? filters[0] : and(...filters);
  }

  listInstances(actorUserId: string, query: ListInstancesQuery = {}) {
    const scope = query.scope ?? 'all';
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 100);
    const offset = Math.max(query.offset ?? 0, 0);
    const whereCond = this.instanceQueryWhere(actorUserId, query);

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
      .orderBy(desc(approvalInstances.createdAt), desc(approvalInstances.id))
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
        if (instance.requesterId !== actorUserId) {
          const hidden = historicalHiddenFields(flowSchemaVersion, flowRulesJson);
          dto.formData = hidden ? Object.fromEntries(Object.entries(dto.formData).filter(([key]) => !hidden.has(key))) : {};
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

  // Select a declared scalar business field from the instance's own published version.
  // A historical hidden permission excludes that field before WHERE/count/order, even for admins.
  private authorizedScalar(actorId: string, field: string, type: 'number' | 'string' | 'boolean') {
    const data = sql`CASE WHEN json_valid(${approvalInstances.formDataJson}) THEN ${approvalInstances.formDataJson} ELSE '{}' END`;
    const schema = sql`CASE WHEN json_valid(v.form_schema_json) THEN v.form_schema_json ELSE '{}' END`;
    const scalar = type === 'number' ? sql`f.type IN ('integer', 'real')` : type === 'string' ? sql`f.type = 'text'` : sql`f.type IN ('true','false')`;
    const declared = type === 'number' ? sql`json_extract(p.value, '$.type') IN ('integer','number')` : sql`json_extract(p.value, '$.type') = ${type}`;
    return sql`(SELECT f.value FROM approval_template_versions v
      JOIN json_each(${data}) f ON f.key = ${field}
      WHERE v.id = ${approvalInstances.templateVersionId} AND ${scalar}
        AND EXISTS (SELECT 1 FROM json_each(${schema}, '$.properties') p
          WHERE p.key = ${field} AND p.type = 'object' AND ${declared})
        AND (${approvalInstances.requesterId} = ${actorId} OR v.flow_schema_version = 1 OR (
          v.flow_schema_version = 2 AND ${historicalFieldVisibleSql(sql.raw('v.flow_rules_json'), field)}
        )) LIMIT 1)`;
  }

  searchInstances(actorUserId: string, query: ListInstancesQuery) {
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 100);
    const offset = Math.max(query.offset ?? 0, 0);
    if ((query.filters?.length || query.sort?.length) && !query.templateId) throw new BadRequestException('业务字段筛选排序必须指定模板');
    const filterSql = (query.filters ?? []).map((filter) => {
      const type = typeof filter.value;
      if (type !== 'number' && type !== 'string' && type !== 'boolean') throw new BadRequestException('仅支持标量筛选');
      const value = type === 'boolean' ? Number(filter.value) : filter.value;
      const field = this.authorizedScalar(actorUserId, filter.field, type);
      switch (filter.operator) {
        case 'eq': return sql`${field} = ${value}`;
        case 'gt': return sql`${field} > ${value}`;
        case 'gte': return sql`${field} >= ${value}`;
        case 'lt': return sql`${field} < ${value}`;
        case 'lte': return sql`${field} <= ${value}`;
      }
    });
    const sort = query.sort?.[0];
    const numericSort = sort ? this.authorizedScalar(actorUserId, sort.field, 'number') : undefined;
    const where = and(
      this.instanceQueryWhere(actorUserId, query), ...filterSql,
      numericSort ? sql`${numericSort} IS NOT NULL` : undefined,
      query.dueBefore ? sql`EXISTS (SELECT 1 FROM approval_tasks t WHERE t.instance_id = ${approvalInstances.id} AND t.assignee_id = ${actorUserId} AND t.status = 'pending' AND t.due_at <= ${query.dueBefore})` : undefined,
    );
    const direction = query.order === 'asc' ? asc : desc;
    const total = Number(this.dbCtx.db.select({ count: sql<number>`count(*)` })
      .from(approvalInstances).where(where).get()?.count ?? 0);
    const items = this.dbCtx.db.select({
      id: approvalInstances.id,
      templateId: approvalInstances.templateId,
      templateVersionId: approvalInstances.templateVersionId,
      requesterId: approvalInstances.requesterId,
      status: approvalInstances.status,
      currentStageId: approvalInstances.currentStageId,
      lockVersion: approvalInstances.lockVersion,
      createdAt: approvalInstances.createdAt,
      updatedAt: approvalInstances.updatedAt,
    }).from(approvalInstances).where(where)
      .orderBy(...(numericSort ? [(sort?.direction === 'asc' ? asc : desc)(numericSort)] : []), direction(approvalInstances.createdAt), direction(approvalInstances.id))
      .limit(limit).offset(offset).all();
    return { items, total, limit, offset, nextOffset: offset + items.length < total ? offset + items.length : null };
  }

  searchMyTodoTasks(actorUserId: string, query: { instanceId?: string; limit?: number; offset?: number }) {
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 100);
    const offset = Math.max(query.offset ?? 0, 0);
    const where = and(
      eq(approvalTasks.assigneeId, actorUserId),
      eq(approvalTasks.status, 'pending'),
      query.instanceId ? eq(approvalTasks.instanceId, query.instanceId) : undefined,
    );
    const total = Number(this.dbCtx.db.select({ count: sql<number>`count(*)` })
      .from(approvalTasks).where(where).get()?.count ?? 0);
    const items = this.dbCtx.db.select({
      id: approvalTasks.id,
      instanceId: approvalTasks.instanceId,
      stageId: approvalTasks.stageId,
      taskType: approvalTasks.taskType,
      status: approvalTasks.status,
      dueAt: approvalTasks.dueAt,
      createdAt: approvalTasks.createdAt,
    }).from(approvalTasks).where(where)
      .orderBy(desc(approvalTasks.createdAt), desc(approvalTasks.id))
      .limit(limit).offset(offset).all();
    return { items, total, limit, offset, nextOffset: offset + items.length < total ? offset + items.length : null };
  }

  listMyTodoTasks(actorUserId: string, limit = 100, offset = 0) {
    return this.dbCtx.db
      .select()
      .from(approvalTasks)
      .where(
        and(
          eq(approvalTasks.assigneeId, actorUserId),
          eq(approvalTasks.status, 'pending'),
        ),
      )
      .orderBy(desc(approvalTasks.createdAt), desc(approvalTasks.id))
      .limit(Math.min(100, limit)).offset(offset).all();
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
      .all().map(row => row.type === 'reminder' ? { ...row, content: '发起人催办审批单，请尽快处理' } : row);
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
        task: ['task_assigned', 'task_transferred', 'task_returned', 'comment'],
        result: ['instance_approved', 'instance_rejected', 'instance_withdrawn'],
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
      .orderBy(desc(notifications.createdAt), desc(notifications.id))
      .limit(limit)
      .offset(offset)
      .all();
    return {
      notifications: rows.map(row => row.type === 'reminder' ? { ...row, content: '发起人催办审批单，请尽快处理' } : row),
      total: Number(totalRow?.count ?? 0),
      unreadCount: Number(unreadRow?.count ?? 0),
      limit,
      offset,
    };
  }

  markNotificationRead(userId: string, notificationId: string) {
    this.markNotificationsRead(userId, [notificationId]);
    return { ok: true };
  }

  // undefined 表示本人全部可见消息；指定 ID 时先完整校验，再原子更新。
  markNotificationsRead(userId: string, ids?: string[]) {
    if (ids && (ids.length < 1 || ids.length > 100 || new Set(ids).size !== ids.length)) {
      throw new BadRequestException('消息ID必须为1至100个且不能重复');
    }
    return this.dbCtx.sqlite.transaction(() => {
      this.assertActiveWriter(userId);
      const where = and(
        eq(notifications.userId, userId),
        eq(notifications.deliveryVisible, 1),
        ids ? inArray(notifications.id, ids) : undefined,
      );
      if (ids) {
        const count = this.dbCtx.db.select({ count: sql<number>`count(*)` })
          .from(notifications).where(where).get()?.count ?? 0;
        if (Number(count) !== ids.length) throw new NotFoundException('部分站内信不存在');
      }
      const updatedCount = this.dbCtx.db.update(notifications).set({ isRead: 1 })
        .where(and(where, eq(notifications.isRead, 0))).run().changes;
      return { ok: true, updatedCount };
    }).immediate();
  }

  private insertNotification(values: typeof notifications.$inferInsert): boolean {
    return deliverNotification(this.dbCtx, this.settings?.getAllSettings().notification.inAppEnabled !== false, values);
  }

  private isPersonalNotificationEnabled(userId: string, category: 'task' | 'result' | 'cc' | 'reminder') {
    return personalNotificationEnabled(this.dbCtx, userId, category);
  }

  markAllNotificationsRead(userId: string) {
    this.markNotificationsRead(userId);
    return { ok: true };
  }
}
