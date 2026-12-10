import { TemplateValidationService } from './template-validation.service.js';
import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import AjvModule from 'ajv';
import addFormatsModule from 'ajv-formats';
import { and, desc, eq, inArray } from 'drizzle-orm';
import type { DatabaseContext } from '../db/database.js';
import { DB_CONTEXT } from '../db/context.js';
import {
  approvalTemplates,
  approvalTemplateVersions,
  permissionAuditLogs,
  userGroupMembers,
  userGroups,
  users,
} from '../db/schema.js';
import { analyzeFormRules } from '../shared/form-rules/index.js';
import { assertSafeBpmnXml } from '../workflow/bpmn-workflow.adapter.js';
import {
  type CompiledStageRule,
  compileFlowToBpmn,
  FlowDefinitionSchema,
  type FlowDefinition,
} from '../workflow/flow-compiler.js';
import { compileFlowV2ToBpmn } from '../workflow/flow-compiler-v2.js';
import {
  FlowDefinitionV2Schema,
  isFlowDefinitionV2,
  type FlowDefinitionV2,
  type FlowNodeV2,
} from '../workflow/flow-model.js';
import {
  canLaunchWithPolicy,
  parseLaunchPolicyStrict,
  TemplateLaunchPolicySchema,
} from './launch-policy.js';
import { ApprovalAccessPolicy } from './approval.policy.js';
import {
  parseLaunchPolicy,
  toPublishedTemplateDto,
  toTemplateDto,
  type TemplateLaunchPolicy,
} from './dto.js';

export { DB_CONTEXT } from '../db/context.js';

type StageRule = CompiledStageRule;

export type FlowRulesMap = Record<string, StageRule>;

export interface SaveDraftTemplateInput {
  templateId?: string;
  expectedLockVersion?: number;
  code: string;
  name: string;
  description?: string;
  category?: string;
  formSchema: Record<string, unknown>;
  uiSchema?: Record<string, unknown>;
  flowDefinition: FlowDefinition | FlowDefinitionV2;
}

interface PublishedDesignSnapshot {
  snapshotVersion: 1;
  code: string;
  name: string;
  description: string;
  category: string;
  formSchema: Record<string, unknown>;
  uiSchema: Record<string, unknown>;
  flowDefinition: FlowDefinition | FlowDefinitionV2;
  launchPolicy: TemplateLaunchPolicy;
}

export type RestoreMode = 'full' | 'form-only';

function collectV2UserAndRoleRefs(nodes: FlowNodeV2[]) {
  const userIds: string[] = [];
  const roles: string[] = [];
  const stack = [...nodes];
  while (stack.length > 0) {
    const n = stack.pop()!;
    if (n.data.assigneeType === 'users' && n.data.assigneeIds) {
      userIds.push(...n.data.assigneeIds);
    }
    if (n.data.assigneeType === 'role' && n.data.assigneeRole) {
      roles.push(n.data.assigneeRole);
    }
    if (n.branches) stack.push(...n.branches);
  }
  return { userIds: [...new Set(userIds)], roles: [...new Set(roles)] };
}

@Injectable()
export class TemplateService {
  private readonly ajv: InstanceType<typeof AjvModule.default>;

  constructor(
    @Inject(DB_CONTEXT) private readonly dbCtx: DatabaseContext,
    private readonly policy: ApprovalAccessPolicy,
    private readonly designValidation: TemplateValidationService,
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

  private validateFormSchema(formSchema: Record<string, unknown>): void {
    try {
      const valid = this.ajv.validateSchema(formSchema);
      if (!valid) {
        throw new BadRequestException({
          message: '表单 JSON Schema 无效',
          errors: this.ajv.errors,
        });
      }
      // 预编译验证 schema 可用性
      this.ajv.compile(formSchema);
    } catch (err) {
      if (err instanceof BadRequestException) throw err;
      throw new BadRequestException(
        `表单 JSON Schema 编译失败: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  saveDraft(actorRole: string, input: SaveDraftTemplateInput) {
    this.policy.assertCanManageTemplate(actorRole);
    const hasTemplateId = input.templateId !== undefined;
    const hasExpectedLockVersion = input.expectedLockVersion !== undefined;
    if (hasTemplateId !== hasExpectedLockVersion) {
      throw new BadRequestException('更新草稿时必须同时提供模板 ID 与读取版本');
    }
    if (
      hasTemplateId &&
      (!input.templateId?.trim() ||
        !Number.isInteger(input.expectedLockVersion) ||
        input.expectedLockVersion! < 0)
    ) {
      throw new BadRequestException('模板 ID 与读取版本格式无效');
    }
    this.validateFormSchema(input.formSchema);
    const parsedFlow = isFlowDefinitionV2(input.flowDefinition)
      ? FlowDefinitionV2Schema.parse(input.flowDefinition)
      : FlowDefinitionSchema.parse(input.flowDefinition);

    const now = new Date().toISOString();
    const existing = hasTemplateId
      ? this.dbCtx.db
          .select()
          .from(approvalTemplates)
          .where(eq(approvalTemplates.id, input.templateId!))
          .get()
      : undefined;

    if (hasTemplateId && !existing) {
      throw new NotFoundException('审批模板不存在');
    }
    if (existing && existing.code !== input.code) {
      throw new ConflictException('模板标识已变化，请刷新模板后重试');
    }
    if (existing && existing.lockVersion !== input.expectedLockVersion) {
      throw new ConflictException('模板已被其他人更新（版本冲突），请刷新后重试');
    }

    const draftFormSchema = JSON.stringify(input.formSchema);
    const draftUiSchema = JSON.stringify(input.uiSchema ?? {});
    const draftFlowConfig = JSON.stringify({
      ...parsedFlow,
      draftName: input.name,
      draftDescription: input.description ?? existing?.description ?? '',
      draftCategory: input.category ?? existing?.category ?? '通用',
    });

    if (existing) {
      // 读取快照仅用于构造草稿；真正写入以 id + 读取版本 CAS，避免并发覆盖。
      const result = this.dbCtx.db
        .update(approvalTemplates)
        .set({
          // 已发布模板保留原展示名称与描述，直到 publishTemplate 才正式生效（草稿隔离）
          ...(existing.status === 'draft'
            ? {
                name: input.name,
                description: input.description ?? existing.description,
                category: input.category ?? existing.category,
              }
            : {}),
          draftFormSchemaJson: draftFormSchema,
          draftUiSchemaJson: draftUiSchema,
          draftFlowConfigJson: draftFlowConfig,
          lockVersion: existing.lockVersion + 1,
          updatedAt: now,
        })
        .where(
          and(
            eq(approvalTemplates.id, existing.id),
            eq(approvalTemplates.lockVersion, input.expectedLockVersion!),
          ),
        )
        .run();
      if (result.changes !== 1) {
        throw new ConflictException('模板已被其他人更新（版本冲突），请刷新后重试');
      }
      return this.getTemplateById(existing.id);
    }

    // 旧客户端不带 ID/版本仍可创建新模板，但不能借 code 命中并覆盖已有模板。
    const codeCollision = this.dbCtx.db
      .select({ id: approvalTemplates.id })
      .from(approvalTemplates)
      .where(eq(approvalTemplates.code, input.code))
      .get();
    if (codeCollision) {
      throw new ConflictException('模板标识已存在，请刷新模板后重试');
    }

    const id = randomUUID();
    try {
      this.dbCtx.db
        .insert(approvalTemplates)
        .values({
          id,
          code: input.code,
          name: input.name,
          description: input.description ?? '',
          category: input.category ?? '通用',
          enabled: 1,
          status: 'draft',
          draftFormSchemaJson: draftFormSchema,
          draftUiSchemaJson: draftUiSchema,
          draftFlowConfigJson: draftFlowConfig,
          latestVersionNo: 0,
          createdAt: now,
          updatedAt: now,
        })
        .run();
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        typeof error.code === 'string' &&
        error.code === 'SQLITE_CONSTRAINT_UNIQUE'
      ) {
        throw new ConflictException('模板标识已存在，请刷新模板后重试');
      }
      throw error;
    }

    return this.getTemplateById(id);
  }

  assertCurrentAdmin(actorId: string) {
    const actor = this.dbCtx.db.select({ role: users.role, active: users.isActive, platform: users.platformActive })
      .from(users).where(eq(users.id, actorId)).get();
    if (!actor || actor.role !== 'admin' || actor.active !== 1 || actor.platform !== 1) {
      throw new ForbiddenException('管理员权限已变化');
    }
  }

  async publishTemplate(
    actorRole: string,
    templateId: string,
    expectedLockVersion: number,
    auditContext?: { actorId: string; channel: 'gateway' | 'web'; confirmationDigest?: string },
  ) {
    this.policy.assertCanManageTemplate(actorRole);
    // 发布必须绑定调用方读取到的版本，禁止服务端回填当前版本掩盖并发修改。
    if (!Number.isInteger(expectedLockVersion) || expectedLockVersion < 0)
      throw new BadRequestException('发布模板必须携带有效的读取版本');

    const tpl = this.dbCtx.db
      .select()
      .from(approvalTemplates)
      .where(eq(approvalTemplates.id, templateId))
      .get();
    if (!tpl) {
      throw new NotFoundException('审批模板不存在');
    }
    const targetLockVersion = expectedLockVersion;

    const formSchema = JSON.parse(tpl.draftFormSchemaJson) as Record<string, unknown>;
    this.validateFormSchema(formSchema);
    const ruleAnalysis = analyzeFormRules(formSchema);
    if (ruleAnalysis.missingRefs.length > 0) {
      const first = ruleAnalysis.missingRefs[0];
      throw new BadRequestException(
        `动态规则「${first.ruleName}」引用了不存在的字段「${first.fieldKey}」`,
      );
    }
    if (ruleAnalysis.cycles.length > 0) {
      throw new BadRequestException(
        `表单公式或联动规则存在循环依赖：${ruleAnalysis.cycles[0].join(' → ')}`,
      );
    }

    const rawDraftFlow = JSON.parse(tpl.draftFlowConfigJson) as Record<
      string,
      unknown
    > & {
      draftName?: string;
      draftDescription?: string;
      draftCategory?: string;
    };

    const isV2 = isFlowDefinitionV2(rawDraftFlow);
    const parsedV2 = isV2 ? FlowDefinitionV2Schema.parse(rawDraftFlow) : null;
    const parsedV1 = !isV2 ? FlowDefinitionSchema.parse(rawDraftFlow) : null;
    if (parsedV2) {
      const {
        draftName: _name,
        draftDescription: _description,
        draftCategory: _category,
        ...flowDefinition
      } = rawDraftFlow;
      const validation = await this.designValidation.validate({
        formSchema,
        uiSchema: JSON.parse(tpl.draftUiSchemaJson || '{}'),
        flowDefinition,
      });
      if (!validation.canPublish)
        throw new BadRequestException({
          code: 'TEMPLATE_DESIGN_INVALID',
          message: '模板设计未通过统一领域校验',
          ...validation,
        });
    }

    const refs = parsedV2
      ? collectV2UserAndRoleRefs(parsedV2.nodes)
      : {
          userIds: Array.from(
            new Set(
              parsedV1!.stages
                .filter((s) => s.assigneeType === 'users')
                .flatMap((s) => s.assigneeIds),
            ),
          ),
          roles: Array.from(
            new Set(
              parsedV1!.stages
                .filter((s) => s.assigneeType === 'role' && s.assigneeRole)
                .map((s) => s.assigneeRole!),
            ),
          ),
        };

    if (refs.userIds.length > 0) {
      const foundUsers = this.dbCtx.db
        .select({ id: users.id })
        .from(users)
        .where(inArray(users.id, refs.userIds))
        .all();
      const foundSet = new Set(foundUsers.map((u) => u.id));
      const missing = refs.userIds.filter((id) => !foundSet.has(id));
      if (missing.length > 0) {
        throw new BadRequestException(`流程中引用的审批人不存在: ${missing.join(', ')}`);
      }
    }

    for (const roleCode of refs.roles) {
      const roleMembers = this.dbCtx.db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.role, roleCode))
        .all();
      if (roleMembers.length === 0) {
        throw new BadRequestException(`角色 "${roleCode}" 下暂无任何成员`);
      }
    }

    let bpmnXml: string;
    let flowRulesPayload: Record<string, unknown>;
    if (parsedV2) {
      const compiled = compileFlowV2ToBpmn(parsedV2);
      bpmnXml = compiled.bpmnXml;
      flowRulesPayload = {
        ...compiled.flowRules,
        __ccRules: compiled.ccRules,
      };
    } else {
      const compiled = compileFlowToBpmn(parsedV1!);
      bpmnXml = compiled.bpmnXml;
      flowRulesPayload = compiled.flowRules;
    }
    await assertSafeBpmnXml(bpmnXml);

    const runTx = this.dbCtx.sqlite.transaction(() => {
      if (auditContext) this.assertCurrentAdmin(auditContext.actorId);
      if (parsedV2) {
        const validation = this.designValidation.validateCurrentResources(parsedV2);
        if (!validation.canPublish)
          throw new BadRequestException({
            code: 'TEMPLATE_RESOURCE_CHANGED',
            message: '审批资源已变化，请重新校验草稿',
            ...validation,
          });
      }
      const latest = this.dbCtx.db
        .select()
        .from(approvalTemplates)
        .where(eq(approvalTemplates.id, templateId))
        .get()!;

      const nextVersionNo = latest.latestVersionNo + 1;
      const versionId = randomUUID();
      const now = new Date().toISOString();

      const casRes = this.dbCtx.db
        .update(approvalTemplates)
        .set({
          name: rawDraftFlow.draftName ?? latest.name,
          description: rawDraftFlow.draftDescription ?? latest.description,
          category: rawDraftFlow.draftCategory ?? latest.category,
          status: 'published',
          latestVersionNo: nextVersionNo,
          lockVersion: targetLockVersion + 1,
          updatedAt: now,
        })
        .where(
          and(
            eq(approvalTemplates.id, latest.id),
            eq(approvalTemplates.lockVersion, targetLockVersion),
          ),
        )
        .run();

      if (casRes.changes !== 1) {
        throw new ConflictException('模板已被其他管理员修改或并发发布，请刷新后重试');
      }

      this.dbCtx.db
        .insert(approvalTemplateVersions)
        .values({
          id: versionId,
          templateId: latest.id,
          versionNo: nextVersionNo,
          formSchemaJson: latest.draftFormSchemaJson,
          uiSchemaJson: latest.draftUiSchemaJson,
          flowSchemaVersion: isV2 ? 2 : 1,
          flowRulesJson: JSON.stringify(flowRulesPayload),
          bpmnXml,
          designSnapshotJson: JSON.stringify({
            snapshotVersion: 1,
            code: latest.code,
            name: rawDraftFlow.draftName ?? latest.name,
            description: rawDraftFlow.draftDescription ?? latest.description,
            category: rawDraftFlow.draftCategory ?? latest.category,
            formSchema,
            uiSchema: JSON.parse(latest.draftUiSchemaJson || '{}') as Record<
              string,
              unknown
            >,
            flowDefinition: parsedV2 ?? parsedV1!,
            // 发布版本记录当时的生效范围；恢复草稿不会修改当前生效策略。
            launchPolicy: parseLaunchPolicy(latest.launchPolicyJson),
          } satisfies PublishedDesignSnapshot),
          publishedAt: now,
        })
        .run();

      const publishedVersion = this.dbCtx.db
        .select()
        .from(approvalTemplateVersions)
        .where(eq(approvalTemplateVersions.id, versionId))
        .get()!;
      const publishedTemplate = this.dbCtx.db
        .select({ lockVersion: approvalTemplates.lockVersion })
        .from(approvalTemplates)
        .where(eq(approvalTemplates.id, latest.id))
        .get()!;
      if (auditContext)
        this.dbCtx.db
          .insert(permissionAuditLogs)
          .values({
            id: auditContext.confirmationDigest ? 'confirm:' + auditContext.confirmationDigest : randomUUID(),
            actorId: auditContext.actorId,
            targetType: 'template',
            targetId: latest.id,
            action: 'template_published',
            beforeJson: JSON.stringify({ lockVersion: targetLockVersion }),
            afterJson: JSON.stringify({
              versionId,
              versionNo: nextVersionNo,
              lockVersion: publishedTemplate.lockVersion,
              channel: auditContext.channel,
            }),
            createdAt: now,
          })
          .run();
      return {
        ...publishedVersion,
        templateLockVersion: publishedTemplate.lockVersion,
      };
    });

    return runTx.immediate();
  }

  getTemplateById(templateId: string) {
    const tpl = this.dbCtx.db
      .select()
      .from(approvalTemplates)
      .where(eq(approvalTemplates.id, templateId))
      .get();
    if (!tpl) {
      throw new NotFoundException('审批模板不存在');
    }
    return toTemplateDto(tpl);
  }

  getLatestPublishedVersion(templateId: string) {
    const version = this.dbCtx.db
      .select()
      .from(approvalTemplateVersions)
      .where(eq(approvalTemplateVersions.templateId, templateId))
      .orderBy(desc(approvalTemplateVersions.versionNo))
      .limit(1)
      .get();
    if (!version) {
      throw new NotFoundException('审批模板尚未发布任何版本');
    }
    return version;
  }

  getVersionById(versionId: string) {
    const version = this.dbCtx.db
      .select()
      .from(approvalTemplateVersions)
      .where(eq(approvalTemplateVersions.id, versionId))
      .get();
    if (!version) {
      throw new NotFoundException('审批模板版本不存在');
    }
    return version;
  }

  listTemplates() {
    return this.listPublishedTemplates();
  }

  /** 发起人与 Agent 仅能看到已启用、已发布且有发起权限的模板版本快照 */
  listPublishedTemplates(actorUserId?: string, actorRole?: string) {
    const publishedRows = this.dbCtx.db
      .select()
      .from(approvalTemplates)
      .where(
        and(eq(approvalTemplates.status, 'published'), eq(approvalTemplates.enabled, 1)),
      )
      .all();

    const userGroupIds =
      actorUserId && actorRole !== 'admin'
        ? new Set(
            this.dbCtx.db
              .select({ groupId: userGroupMembers.groupId })
              .from(userGroupMembers)
              .where(eq(userGroupMembers.userId, actorUserId))
              .all()
              .map((r) => r.groupId),
          )
        : new Set<string>();

    return publishedRows.flatMap((tpl) => {
      if (actorUserId && actorRole !== 'admin') {
        const policy = parseLaunchPolicyStrict(tpl.launchPolicyJson);
        if (!canLaunchWithPolicy(policy, actorUserId, userGroupIds)) {
          return [];
        }
      }
      const version = this.dbCtx.db
        .select()
        .from(approvalTemplateVersions)
        .where(
          and(
            eq(approvalTemplateVersions.templateId, tpl.id),
            eq(approvalTemplateVersions.versionNo, tpl.latestVersionNo),
          ),
        )
        .get();
      return version ? [toPublishedTemplateDto(tpl, version)] : [];
    });
  }

  assertCanLaunchTemplate(userId: string, templateId: string): void {
    const user = this.dbCtx.db
      .select({
        role: users.role,
        isActive: users.isActive,
        platformActive: users.platformActive,
      })
      .from(users)
      .where(eq(users.id, userId))
      .get();
    if (!user || user.isActive === 0 || user.platformActive === 0) {
      throw new ForbiddenException('当前账号无权发起审批');
    }
    const tpl = this.dbCtx.db
      .select({
        launchPolicyJson: approvalTemplates.launchPolicyJson,
        enabled: approvalTemplates.enabled,
        status: approvalTemplates.status,
      })
      .from(approvalTemplates)
      .where(eq(approvalTemplates.id, templateId))
      .get();
    if (!tpl || tpl.enabled === 0 || tpl.status !== 'published') {
      throw new ForbiddenException('该审批模板已停用或不存在');
    }
    if (user.role === 'admin') return;

    const policy = parseLaunchPolicyStrict(tpl.launchPolicyJson);

    const userGroupIds = new Set(
      this.dbCtx.db
        .select({ groupId: userGroupMembers.groupId })
        .from(userGroupMembers)
        .where(eq(userGroupMembers.userId, userId))
        .all()
        .map((r) => r.groupId),
    );
    if (!canLaunchWithPolicy(policy, userId, userGroupIds)) {
      throw new ForbiddenException('您不在该审批模板的允许发起范围内');
    }
  }

  /** 正式生效设置与草稿内容分离；CAS涵盖启停及发起范围，避免发布确认后策略被无声替换。 */
  configureTemplate(
    actorRole: string,
    templateId: string,
    expectedLockVersion: number,
    patch: { enabled?: boolean; launchPolicy?: TemplateLaunchPolicy },
    auditContext?: { actorId: string; channel: 'gateway' | 'web'; confirmationDigest?: string },
  ) {
    this.policy.assertCanManageTemplate(actorRole);
    const policy = patch.launchPolicy
      ? TemplateLaunchPolicySchema.parse(patch.launchPolicy)
      : undefined;
    return this.dbCtx.sqlite.transaction(() => {
      if (auditContext) this.assertCurrentAdmin(auditContext.actorId);
      const before = this.getTemplateById(templateId);
      if (before.lockVersion !== expectedLockVersion)
        throw new ConflictException('模板已变化，请重新读取并确认生效设置');
      if (policy) {
        const userIds = [...new Set(policy.allowedUserIds)];
        const groupIds = [...new Set(policy.allowedGroupIds)];
        if (
          userIds.length &&
          this.dbCtx.db
            .select({ id: users.id })
            .from(users)
            .where(
              and(
                inArray(users.id, userIds),
                eq(users.isActive, 1),
                eq(users.platformActive, 1),
              ),
            )
            .all().length !== userIds.length
        )
          throw new BadRequestException('发起范围包含不存在或停用的人员');
        if (
          groupIds.length &&
          this.dbCtx.db
            .select({ id: userGroups.id })
            .from(userGroups)
            .where(inArray(userGroups.id, groupIds))
            .all().length !== groupIds.length
        )
          throw new BadRequestException('发起范围包含不存在的用户组');
      }
      const result = this.dbCtx.db
        .update(approvalTemplates)
        .set({
          ...(patch.enabled !== undefined ? { enabled: patch.enabled ? 1 : 0 } : {}),
          ...(policy ? { launchPolicyJson: JSON.stringify(policy) } : {}),
          lockVersion: expectedLockVersion + 1,
          updatedAt: new Date().toISOString(),
        })
        .where(
          and(
            eq(approvalTemplates.id, templateId),
            eq(approvalTemplates.lockVersion, expectedLockVersion),
          ),
        )
        .run();
      if (result.changes !== 1) throw new ConflictException('模板生效设置版本冲突');
      const after = this.getTemplateById(templateId);
      if (auditContext)
        this.dbCtx.db
          .insert(permissionAuditLogs)
          .values({
            id: auditContext.confirmationDigest ? 'confirm:' + auditContext.confirmationDigest : randomUUID(),
            actorId: auditContext.actorId,
            targetType: 'template',
            targetId: templateId,
            action: 'template_configured',
            beforeJson: JSON.stringify({
              enabled: before.enabled,
              launchPolicy: before.launchPolicy,
              lockVersion: before.lockVersion,
            }),
            afterJson: JSON.stringify({
              enabled: after.enabled,
              launchPolicy: after.launchPolicy,
              lockVersion: after.lockVersion,
              channel: auditContext.channel,
            }),
            createdAt: new Date().toISOString(),
          })
          .run();
      return after;
    }).immediate();
  }

  setLaunchPolicy(actorRole: string, templateId: string, policy: TemplateLaunchPolicy, auditContext?: { actorId: string; channel: 'gateway' | 'web'; confirmationDigest?: string }) {
    const current = this.getTemplateById(templateId);
    return this.configureTemplate(actorRole, templateId, current.lockVersion, {
      launchPolicy: policy,
    }, auditContext);
  }

  listAllTemplatesForAdmin(actorRole: string) {
    this.policy.assertCanManageTemplate(actorRole);
    return this.dbCtx.db.select().from(approvalTemplates).all().map(toTemplateDto);
  }

  listTemplateVersions(actorRole: string, templateId: string) {
    this.policy.assertCanManageTemplate(actorRole);
    this.getTemplateById(templateId);
    return this.dbCtx.db
      .select()
      .from(approvalTemplateVersions)
      .where(eq(approvalTemplateVersions.templateId, templateId))
      .orderBy(desc(approvalTemplateVersions.versionNo))
      .all()
      .map((v) => {
        const schema = JSON.parse(v.formSchemaJson) as {
          properties?: Record<string, unknown>;
        };
        const rules = JSON.parse(v.flowRulesJson) as Record<string, unknown>;
        return {
          id: v.id,
          templateId: v.templateId,
          versionNo: v.versionNo,
          publishedAt: v.publishedAt,
          fieldCount: Object.keys(schema.properties ?? {}).length,
          stageCount: Object.keys(rules).filter((k) => !k.startsWith('__')).length,
          formSchema: schema,
          uiSchema: JSON.parse(v.uiSchemaJson || '{}') as Record<string, unknown>,
          flowSchemaVersion: v.flowSchemaVersion ?? 1,
          flowRules: rules,
          canRestoreFullDesign: Boolean(v.designSnapshotJson),
        };
      });
  }

  setTemplateEnabled(actorRole: string, templateId: string, enabled: boolean, auditContext?: { actorId: string; channel: 'gateway' | 'web'; confirmationDigest?: string }) {
    const current = this.getTemplateById(templateId);
    return this.configureTemplate(actorRole, templateId, current.lockVersion, {
      enabled,
    }, auditContext);
  }

  duplicateTemplate(actorRole: string, templateId: string) {
    this.policy.assertCanManageTemplate(actorRole);
    const tpl = this.getTemplateById(templateId);
    const suffix = randomUUID().slice(0, 6);
    const flowDef = tpl.flowConfig as unknown as FlowDefinition | FlowDefinitionV2;
    return this.saveDraft(actorRole, {
      code: `${tpl.code}_copy_${suffix}`,
      name: `${tpl.name}（副本）`,
      description: tpl.description,
      category: tpl.category,
      formSchema: tpl.formSchema,
      uiSchema: tpl.uiSchema,
      flowDefinition: flowDef,
    });
  }

  restoreVersionToDraft(
    actorRole: string,
    templateId: string,
    versionId: string,
    expectedLockVersion: number,
    mode: RestoreMode = 'full',
  ) {
    this.policy.assertCanManageTemplate(actorRole);
    if (!Number.isInteger(expectedLockVersion) || expectedLockVersion < 0) {
      throw new BadRequestException('模板 ID 与读取版本格式无效');
    }
    const tpl = this.getTemplateById(templateId);
    if (tpl.lockVersion !== expectedLockVersion) {
      throw new ConflictException('模板已被其他人更新（版本冲突），请刷新后重试');
    }
    const version = this.dbCtx.db
      .select()
      .from(approvalTemplateVersions)
      .where(
        and(
          eq(approvalTemplateVersions.id, versionId),
          eq(approvalTemplateVersions.templateId, templateId),
        ),
      )
      .get();
    if (!version) {
      throw new NotFoundException('目标历史版本不存在');
    }
    let restoredFlowConfig: string | undefined;
    let restoredMetadata:
      | Pick<PublishedDesignSnapshot, 'code' | 'name' | 'description' | 'category'>
      | undefined;
    if (mode === 'full') {
      if (!version.designSnapshotJson) {
        throw new BadRequestException(
          '该历史版本没有完整流程设计快照。请选择“仅恢复表单”，流程与模板信息将保持当前值。',
        );
      }
      const snapshot = JSON.parse(version.designSnapshotJson) as PublishedDesignSnapshot;
      if (snapshot.snapshotVersion !== 1) {
        throw new BadRequestException('该版本设计快照格式暂不支持恢复');
      }
      this.validateFormSchema(snapshot.formSchema);
      const flowDefinition = isFlowDefinitionV2(snapshot.flowDefinition)
        ? FlowDefinitionV2Schema.parse(snapshot.flowDefinition)
        : FlowDefinitionSchema.parse(snapshot.flowDefinition);
      restoredMetadata = {
        code: snapshot.code,
        name: snapshot.name,
        description: snapshot.description,
        category: snapshot.category,
      };
      restoredFlowConfig = JSON.stringify({
        ...flowDefinition,
        draftName: snapshot.name,
        draftDescription: snapshot.description,
        draftCategory: snapshot.category,
      });
    } else if (mode !== 'form-only') {
      throw new BadRequestException('不支持的版本恢复范围');
    }

    const draftFormSchema =
      mode === 'full'
        ? JSON.stringify(
            (JSON.parse(version.designSnapshotJson!) as PublishedDesignSnapshot)
              .formSchema,
          )
        : version.formSchemaJson;
    const draftUiSchema =
      mode === 'full'
        ? JSON.stringify(
            (JSON.parse(version.designSnapshotJson!) as PublishedDesignSnapshot).uiSchema,
          )
        : version.uiSchemaJson;
    const result = this.dbCtx.db
      .update(approvalTemplates)
      .set({
        ...(tpl.status === 'draft' && restoredMetadata
          ? {
              name: restoredMetadata.name,
              description: restoredMetadata.description,
              category: restoredMetadata.category,
            }
          : {}),
        draftFormSchemaJson: draftFormSchema,
        draftUiSchemaJson: draftUiSchema,
        ...(restoredFlowConfig ? { draftFlowConfigJson: restoredFlowConfig } : {}),
        lockVersion: tpl.lockVersion + 1,
        updatedAt: new Date().toISOString(),
      })
      .where(
        and(
          eq(approvalTemplates.id, templateId),
          eq(approvalTemplates.lockVersion, expectedLockVersion),
        ),
      )
      .run();
    if (result.changes !== 1) {
      throw new ConflictException('模板已被其他人更新（版本冲突），请刷新后重试');
    }
    return {
      ...this.getTemplateById(templateId),
      restoredMode: mode,
      effectiveLaunchPolicyPreserved: true,
    };
  }
}
