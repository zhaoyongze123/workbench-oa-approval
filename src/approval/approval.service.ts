import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import AjvModule from 'ajv';
import addFormatsModule from 'ajv-formats';
import { and, eq } from 'drizzle-orm';
import type { DatabaseContext } from '../db/database.js';
import {
  approvalInstances,
  approvalTasks,
  auditLogs,
  notifications,
} from '../db/schema.js';
import { BpmnWorkflowAdapter } from '../workflow/bpmn-workflow.adapter.js';
import { ApprovalAccessPolicy } from './approval.policy.js';
import {
  DB_CONTEXT,
  type FlowRulesMap,
  TemplateService,
} from './template.service.js';

export type ActionChannel = 'web' | 'gateway';

export interface CreateInstanceInput {
  templateId: string;
  formData: Record<string, unknown>;
  channel?: ActionChannel;
}

export interface DecideTaskInput {
  instanceId: string;
  taskId: string;
  decision: 'approved' | 'rejected';
  comment?: string;
  channel?: ActionChannel;
  /** 测试专用故障注入：在同步事务写站内信前抛出异常以验证回滚 */
  injectFailureBeforeNotify?: boolean;
}

export interface TransferTaskInput {
  instanceId: string;
  taskId: string;
  targetUserId: string;
  comment?: string;
  channel?: ActionChannel;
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
    const AjvCtor = (AjvModule as unknown as { default: typeof AjvModule.default }).default ?? AjvModule;
    const addFormats = (addFormatsModule as unknown as { default: typeof addFormatsModule.default }).default ?? addFormatsModule;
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

  async createInstance(requesterId: string, input: CreateInstanceInput) {
    const version = this.templates.getLatestPublishedVersion(input.templateId);
    this.validateFormData(version.formSchemaJson, input.formData);
    const flowRules = JSON.parse(version.flowRulesJson) as FlowRulesMap;

    // 事务外执行 BPMN 启动，不产生外部持久化副作用
    const step = await this.bpmn.startProcess(version.bpmnXml, {
      form: input.formData,
      requesterId,
    });

    const instanceId = randomUUID();
    const now = new Date().toISOString();
    const channel: ActionChannel = input.channel ?? 'web';
    const nextAssignees =
      step.status === 'waiting' && step.waitingStageId
        ? (flowRules[step.waitingStageId]?.assigneeIds ?? [])
        : [];

    if (step.status === 'waiting' && nextAssignees.length === 0) {
      throw new BadRequestException(
        `流程环节 ${step.waitingStageId} 未配置审批人`,
      );
    }

    const commitTx = this.dbCtx.sqlite.transaction(() => {
      this.dbCtx.db
        .insert(approvalInstances)
        .values({
          id: instanceId,
          templateId: version.templateId,
          templateVersionId: version.id,
          requesterId,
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
    });

    commitTx();
    return this.getInstance(requesterId, instanceId);
  }

  async decideTask(actorUserId: string, input: DecideTaskInput) {
    // 1. 事务外读取快照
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

    // 2. 事务外计算环节聚合结果，决定是否推进 BPMN
    const siblingTasks = stageTasks.filter((t) => t.id !== targetTask.id);
    let stageOutcome: 'stay_pending' | 'approved' | 'rejected' = 'stay_pending';
    const tasksToCancel: string[] = [];

    if (input.decision === 'rejected') {
      stageOutcome = 'rejected';
      for (const t of siblingTasks) {
        if (t.status === 'pending') tasksToCancel.push(t.id);
      }
    } else if (stageRule.mode === 'any') {
      // 或签：一人同意即通过，取消其他待办
      stageOutcome = 'approved';
      for (const t of siblingTasks) {
        if (t.status === 'pending') tasksToCancel.push(t.id);
      }
    } else {
      // 会签：全部同意才推进
      const allOthersApproved = siblingTasks.every(
        (t) => t.status === 'approved' || t.status === 'canceled',
      );
      if (allOthersApproved) {
        stageOutcome = 'approved';
      }
    }

    let nextInstanceStatus = instance.status;
    let nextStageId: string | null = currentStageId;
    let nextBpmnStateJson = instance.bpmnStateJson;
    let nextStageAssignees: string[] = [];

    if (stageOutcome === 'rejected') {
      // 推进 BPMN（传递 approved=false），或直接终结实例
      const step = await this.bpmn.signalStage(
        instance.bpmnStateJson,
        currentStageId,
        {
          approved: false,
          outcome: 'rejected',
          form: JSON.parse(instance.formDataJson),
        },
      );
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
        nextStageAssignees = flowRules[step.waitingStageId]?.assigneeIds ?? [];
        if (nextStageAssignees.length === 0) {
          throw new BadRequestException(
            `流程环节 ${step.waitingStageId} 未配置审批人`,
          );
        }
      } else {
        nextInstanceStatus = 'approved';
        nextStageId = null;
      }
    }

    // 3. 同步 SQLite 事务（CAS + 任务 + 站内信 + 审计）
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
              nextInstanceStatus === 'approved'
                ? '审批已通过'
                : '审批已驳回',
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
      instance: this.getInstance(input.targetUserId, input.instanceId),
      newTaskId,
    };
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

    const logs = this.dbCtx.db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.instanceId, instanceId))
      .all();

    return { instance, tasks, auditLogs: logs };
  }

  listMyInstances(actorUserId: string) {
    const allInstances = this.dbCtx.db.select().from(approvalInstances).all();
    const allTasks = this.dbCtx.db.select().from(approvalTasks).all();
    return allInstances.filter((inst) => {
      const tasks = allTasks.filter((t) => t.instanceId === inst.id);
      return this.policy.canViewInstance(actorUserId, inst, tasks);
    });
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

  listNotifications(userId: string) {
    return this.dbCtx.db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, userId))
      .all();
  }
}
