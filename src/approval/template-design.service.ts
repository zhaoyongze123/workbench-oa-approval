import { assertActionReadBudget } from '../common/action-response-budget.js';
import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { desc, eq, sql } from 'drizzle-orm';
import type { Operation } from 'fast-json-patch';
import { DB_CONTEXT } from '../db/context.js';
import type { DatabaseContext } from '../db/database.js';
import {
  approvalInstances,
  approvalTemplates,
  approvalTemplateVersions,
  permissionAuditLogs,
} from '../db/schema.js';
import { TemplateService } from './template.service.js';
import {
  TemplateValidationService,
  type TemplateValidationReport,
} from './template-validation.service.js';
import { FlowSimulationService } from './flow-simulation.service.js';
import {
  applyDesignPatch,
  assertDesignJson,
  compareDesigns,
  definitionFromDraft,
  designDigest,
} from './template-design.document.js';
import {
  configureTemplateSchema,
  deleteDraftSchema,
  diffDraftSchema,
  duplicateDraftSchema,
  parseTemplateDefinition,
  patchDraftSchema,
  publishDraftSchema,
  restoreDraftSchema,
  saveDraftSchema,
  simulateDraftSchema,
  templateVersionsSchema,
  validateDraftSchema,
  type TemplateDefinition,
} from './template-design.schemas.js';

export interface DesignActor {
  id: string;
  role: string;
}

/** Web和Agent共用模板领域服务；这里仅编排设计、校验与版本意图，不建立另一套持久化模型。 */
@Injectable()
export class TemplateDesignService {
  constructor(
    @Inject(DB_CONTEXT) private readonly dbCtx: DatabaseContext,
    private readonly templates: TemplateService,
    private readonly validation: TemplateValidationService,
    private readonly simulation: FlowSimulationService,
  ) {}

  private assertAdmin(actor: DesignActor) {
    if (actor.role !== 'admin') throw new ForbiddenException('仅OA管理员可以设计模板');
    this.templates.assertCurrentAdmin(actor.id);
  }

  private read(actor: DesignActor, templateId: string, expectedLockVersion: number) {
    this.assertAdmin(actor);
    const template = this.templates.getTemplateById(templateId);
    if (template.lockVersion !== expectedLockVersion)
      throw new ConflictException({
        code: 'TEMPLATE_VERSION_CONFLICT',
        message: '模板已更新，请重新读取后比较；当前修改未写入',
        currentLockVersion: template.lockVersion,
      });
    return { template, definition: definitionFromDraft(template) };
  }

  private definition(raw: unknown): TemplateDefinition {
    assertDesignJson(raw);
    return parseTemplateDefinition(raw);
  }

  private confirmation(
    actor: DesignActor,
    action: string,
    templateId: string,
    lockVersion: number,
    definition: TemplateDefinition,
    extra: object = {},
  ) {
    return designDigest({
      actorId: actor.id,
      action,
      templateId,
      lockVersion,
      definitionDigest: designDigest(definition),
      ...extra,
    });
  }

  private audit(
    actor: DesignActor,
    action: string,
    templateId: string,
    before: object,
    after: object,
    confirmationDigest?: string,
  ) {
    this.dbCtx.db
      .insert(permissionAuditLogs)
      .values({
        id: confirmationDigest ? 'confirm:' + confirmationDigest : randomUUID(),
        actorId: actor.id,
        targetType: 'template',
        targetId: templateId,
        action,
        beforeJson: JSON.stringify(before),
        afterJson: JSON.stringify({ ...after, channel: 'gateway' }),
        createdAt: new Date().toISOString(),
      })
      .run();
  }

  private requireValid(report: TemplateValidationReport, allowInvalidDraft: boolean) {
    // Check response budget before any mutation is committed, including validation errors.
    assertActionReadBudget(report, '校验报告超出预算，请缩小单次设计变更', 96 * 1024);
    if (!report.valid && !allowInvalidDraft)
      throw new BadRequestException({
        code: 'TEMPLATE_DESIGN_INVALID',
        message: '设计校验未通过；如需保存未完成草稿，须显式允许无效草稿',
        ...report,
      });
  }

  async save(actor: DesignActor, raw: unknown) {
    this.assertAdmin(actor);
    const input = saveDraftSchema.parse(raw);
    const definition = this.definition((raw as { definition: unknown }).definition);
    if (input.templateId !== undefined)
      this.read(actor, input.templateId, input.expectedLockVersion!);
    return this.saveDefinition(
      actor,
      definition,
      input.templateId,
      input.expectedLockVersion,
      input.allowInvalidDraft,
    );
  }

  private async saveDefinition(
    actor: DesignActor,
    definition: TemplateDefinition,
    templateId?: string,
    expectedLockVersion?: number,
    allowInvalidDraft = false,
    source?: { id: string; lockVersion: number },
  ) {
    const validation = await this.validation.validate(definition);
    this.requireValid(validation, allowInvalidDraft);
    // 异步校验后仍由领域服务在写入处执行CAS，不能用先读后写替代原子版本保护。
    const saved = this.dbCtx.sqlite.transaction(() => {
      this.assertAdmin(actor);
      if (source) this.read(actor, source.id, source.lockVersion);
      const result = this.templates.saveDraft(actor.role, {
        ...definition,
        templateId,
        expectedLockVersion,
      });
      this.audit(
        actor,
        'design_save',
        result.id,
        { lockVersion: expectedLockVersion ?? null },
        { lockVersion: result.lockVersion, definitionDigest: designDigest(definition) },
      );
      return result;
    }).immediate();
    return {
      templateId: saved.id,
      lockVersion: saved.lockVersion,
      definitionDigest: designDigest(definition),
      validation,
    };
  }

  async patch(actor: DesignActor, raw: unknown) {
    this.assertAdmin(actor);
    const input = patchDraftSchema.parse(raw);
    const current = this.read(actor, input.templateId, input.expectedLockVersion);
    const next = applyDesignPatch(current.definition, input.operations as Operation[]);
    return this.saveDefinition(
      actor,
      next,
      input.templateId,
      input.expectedLockVersion,
      input.allowInvalidDraft,
    );
  }

  async validate(actor: DesignActor, raw: unknown) {
    this.assertAdmin(actor);
    const input = validateDraftSchema.parse(raw);
    const stored =
      input.templateId !== undefined && input.expectedLockVersion !== undefined
        ? this.read(actor, input.templateId, input.expectedLockVersion)
        : undefined;
    const definition =
      stored?.definition ?? this.definition((raw as { definition: unknown }).definition);
    return {
      ...(await this.validation.validate(definition)),
      definitionDigest: designDigest(definition),
      ...(stored
        ? {
            templateId: stored.template.id,
            lockVersion: stored.template.lockVersion,
            publishConfirmationDigest: this.confirmation(
              actor,
              'publish',
              stored.template.id,
              stored.template.lockVersion,
              definition,
            ),
          }
        : {}),
    };
  }

  async simulate(actor: DesignActor, raw: unknown) {
    this.assertAdmin(actor);
    const input = simulateDraftSchema.parse(raw);
    const definition =
      input.templateId !== undefined
        ? this.read(actor, input.templateId, input.expectedLockVersion!).definition
        : this.definition((raw as { definition: unknown }).definition);
    return {
      definitionDigest: designDigest(definition),
      ...(await this.simulation.simulate({
        ...definition,
        scenarios: input.scenarios.map((item) => ({
          ...item,
          requesterId: item.requesterId ?? actor.id,
        })),
        maxSteps: input.maxSteps,
      })),
    };
  }

  private historical(
    current: TemplateDefinition,
    templateId: string,
    versionId: string,
    mode: 'full' | 'form-only',
  ) {
    const version = this.templates.getVersionById(versionId);
    if (version.templateId !== templateId)
      throw new BadRequestException('版本不属于当前模板');
    if (mode === 'form-only')
      return this.definition({
        ...current,
        formSchema: JSON.parse(version.formSchemaJson),
        uiSchema: JSON.parse(version.uiSchemaJson),
      });
    if (!version.designSnapshotJson)
      throw new BadRequestException({
        code: 'LEGACY_DESIGN_SNAPSHOT_UNAVAILABLE',
        message: '历史版本没有完整设计快照；仅可显式比较及恢复表单，不可推断历史流程',
      });
    const snapshot = JSON.parse(version.designSnapshotJson) as Record<string, unknown>;
    if (snapshot.snapshotVersion !== 1)
      throw new BadRequestException('不支持的设计快照版本');
    const {
      snapshotVersion: _snapshotVersion,
      launchPolicy: _launchPolicy,
      ...definition
    } = snapshot;
    return this.definition(definition);
  }

  async diff(actor: DesignActor, raw: unknown) {
    this.assertAdmin(actor);
    const input = diffDraftSchema.parse(raw);
    const { definition: before } = this.read(
      actor,
      input.templateId,
      input.expectedLockVersion,
    );
    const after = input.operations
      ? applyDesignPatch(before, input.operations as Operation[])
      : input.versionId
        ? this.historical(before, input.templateId, input.versionId, input.restoreMode)
        : this.definition((raw as { definition: unknown }).definition);
    if (after.code !== before.code) throw new BadRequestException('不能修改模板code');
    const validation = await this.validation.validate(after);
    return {
      templateId: input.templateId,
      lockVersion: input.expectedLockVersion,
      beforeDigest: designDigest(before),
      afterDigest: designDigest(after),
      operations: compareDesigns(before, after),
      validation,
      ...(input.versionId
        ? {
            restoreConfirmationDigest: this.confirmation(
              actor,
              'restore',
              input.templateId,
              input.expectedLockVersion,
              after,
              { versionId: input.versionId, restoreMode: input.restoreMode },
            ),
            restoreMode: input.restoreMode,
            launchPolicyRestored: false,
          }
        : {}),
    };
  }

  async publish(actor: DesignActor, raw: unknown) {
    this.assertAdmin(actor);
    const input = publishDraftSchema.parse(raw);
    const { definition } = this.read(actor, input.templateId, input.expectedLockVersion);
    if (
      input.definitionDigest !== designDigest(definition) ||
      input.confirmedChangeDigest !==
        this.confirmation(
          actor,
          'publish',
          input.templateId,
          input.expectedLockVersion,
          definition,
        )
    )
      throw new ConflictException('发布确认与当前草稿不一致，请重新校验并确认');
    const report = await this.validation.validate(definition);
    this.requireValid(report, false);
    const published = await this.templates.publishTemplate(
      actor.role,
      input.templateId,
      input.expectedLockVersion,
      { actorId: actor.id, channel: 'gateway', confirmationDigest: input.confirmedChangeDigest },
    );
    return {
      templateId: input.templateId,
      versionId: published.id,
      versionNo: published.versionNo,
      lockVersion: published.templateLockVersion,
      definitionDigest: input.definitionDigest,
    };
  }

  async restore(actor: DesignActor, raw: unknown) {
    this.assertAdmin(actor);
    const input = restoreDraftSchema.parse(raw);
    const { definition: before } = this.read(
      actor,
      input.templateId,
      input.expectedLockVersion,
    );
    const after = this.historical(
      before,
      input.templateId,
      input.versionId,
      input.restoreMode,
    );
    if (
      input.confirmedChangeDigest !==
      this.confirmation(
        actor,
        'restore',
        input.templateId,
        input.expectedLockVersion,
        after,
        { versionId: input.versionId, restoreMode: input.restoreMode },
      )
    )
      throw new ConflictException('恢复确认与当前版本或目标快照不一致');
    const validation = await this.validation.validate(after);
    this.requireValid(validation, input.allowInvalidDraft);
    const saved = this.dbCtx.sqlite.transaction(() => {
      this.assertAdmin(actor);
      const result = this.templates.restoreVersionToDraft(
        actor.role,
        input.templateId,
        input.versionId,
        input.expectedLockVersion,
        input.restoreMode,
      );
      this.audit(
        actor,
        'design_restore',
        result.id,
        { lockVersion: input.expectedLockVersion },
        {
          lockVersion: result.lockVersion,
          definitionDigest: designDigest(after),
          versionId: input.versionId,
          restoreMode: input.restoreMode,
        },
        input.confirmedChangeDigest,
      );
      return result;
    }).immediate();
    return {
      templateId: saved.id,
      lockVersion: saved.lockVersion,
      definitionDigest: designDigest(after),
      validation,
      restoreMode: input.restoreMode,
      launchPolicyRestored: false,
    };
  }

  async duplicate(actor: DesignActor, raw: unknown) {
    this.assertAdmin(actor);
    const input = duplicateDraftSchema.parse(raw);
    const { definition } = this.read(
      actor,
      input.sourceTemplateId,
      input.expectedSourceLockVersion,
    );
    return this.saveDefinition(actor, {
      ...definition,
      code: input.code,
      name: input.name,
    }, undefined, undefined, false, { id: input.sourceTemplateId, lockVersion: input.expectedSourceLockVersion });
  }

  configure(actor: DesignActor, raw: unknown) {
    this.assertAdmin(actor);
    const input = configureTemplateSchema.parse(raw);
    const { template } = this.read(actor, input.templateId, input.expectedLockVersion);
    const changes = {
      ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
      ...(input.launchPolicy ? { launchPolicy: input.launchPolicy } : {}),
    };
    const before = { enabled: template.enabled, launchPolicy: template.launchPolicy };
    const after = { ...before, ...changes };
    const confirmedChangeDigest = designDigest({
      actorId: actor.id,
      action: 'configure',
      templateId: input.templateId,
      lockVersion: input.expectedLockVersion,
      before,
      after,
    });
    if (input.confirmedChangeDigest === undefined)
      return {
        applied: false,
        templateId: template.id,
        lockVersion: template.lockVersion,
        before,
        after,
        confirmedChangeDigest,
      };
    if (input.confirmedChangeDigest !== confirmedChangeDigest)
      throw new ConflictException('生效设置确认与当前内容不一致');
    const saved = this.templates.configureTemplate(
      actor.role,
      input.templateId,
      input.expectedLockVersion,
      changes,
      { actorId: actor.id, channel: 'gateway', confirmationDigest: input.confirmedChangeDigest },
    );
    return {
      applied: true,
      templateId: saved.id,
      lockVersion: saved.lockVersion,
      before,
      after,
      confirmedChangeDigest,
    };
  }

  deleteDraft(actor: DesignActor, raw: unknown) {
    this.assertAdmin(actor);
    const input = deleteDraftSchema.parse(raw);
    const now = new Date().toISOString();
    return this.dbCtx.sqlite.transaction(() => {
      const existing = this.templates.getTemplateById(input.templateId);
      if (existing.lockVersion !== input.expectedLockVersion) {
        throw new ConflictException({
          code: 'LOCK_VERSION_CONFLICT',
          message: `模板锁版本冲突：期望 ${input.expectedLockVersion}，当前为 ${existing.lockVersion}`,
          latestLockVersion: existing.lockVersion,
        });
      }
      const versionCount = this.dbCtx.db
        .select({ count: sql<number>`count(*)` })
        .from(approvalTemplateVersions)
        .where(eq(approvalTemplateVersions.templateId, input.templateId))
        .get()!.count;
      const instanceCount = this.dbCtx.db
        .select({ count: sql<number>`count(*)` })
        .from(approvalInstances)
        .where(eq(approvalInstances.templateId, input.templateId))
        .get()!.count;
      if (existing.status !== 'draft' || versionCount > 0 || instanceCount > 0) {
        throw new ConflictException({
          code: 'TEMPLATE_NOT_DELETABLE',
          message:
            '仅允许删除从未发布且无审批实例引用的草稿；已发布或有历史版本的模板请改用 oa.template.configure 停用',
        });
      }
      const deleted = this.dbCtx.db
        .delete(approvalTemplates)
        .where(
          sql`${approvalTemplates.id} = ${input.templateId} AND ${approvalTemplates.lockVersion} = ${input.expectedLockVersion}`,
        )
        .run();
      if (deleted.changes !== 1) {
        throw new ConflictException('模板状态已变更，请重新读取后重试');
      }
      this.dbCtx.db
        .insert(permissionAuditLogs)
        .values({
          id: randomUUID(),
          actorId: actor.id,
          action: 'template.draft.deleted',
          targetType: 'template',
          targetId: input.templateId,
          beforeJson: JSON.stringify({
            templateId: input.templateId,
            code: existing.code,
            name: existing.name,
            status: existing.status,
            lockVersion: existing.lockVersion,
          }),
          afterJson: JSON.stringify({ deleted: true, channel: 'gateway' }),
          createdAt: now,
        })
        .run();
      return {
        deleted: true as const,
        templateId: existing.id,
        code: existing.code,
        name: existing.name,
        deletedLockVersion: existing.lockVersion,
      };
    })();
  }

  versions(actor: DesignActor, raw: unknown) {
    this.assertAdmin(actor);
    const input = templateVersionsSchema.parse(raw);
    this.templates.getTemplateById(input.templateId);
    const where = eq(approvalTemplateVersions.templateId, input.templateId);
    const items = this.dbCtx.db
      .select({
        id: approvalTemplateVersions.id,
        versionNo: approvalTemplateVersions.versionNo,
        publishedAt: approvalTemplateVersions.publishedAt,
        hasDesignSnapshot:
          sql<boolean>`case when ${approvalTemplateVersions.designSnapshotJson} is null then 0 else 1 end`.mapWith(
            Boolean,
          ),
      })
      .from(approvalTemplateVersions)
      .where(where)
      .orderBy(desc(approvalTemplateVersions.versionNo))
      .limit(input.limit)
      .offset(input.offset)
      .all();
    const total = this.dbCtx.db
      .select({ count: sql<number>`count(*)` })
      .from(approvalTemplateVersions)
      .where(where)
      .get()!.count;
    return {
      templateId: input.templateId,
      items,
      total,
      limit: input.limit,
      offset: input.offset,
      nextOffset:
        input.offset + items.length < total ? input.offset + items.length : null,
    };
  }
}
