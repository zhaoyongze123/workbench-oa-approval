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
import { and, desc, eq, inArray } from 'drizzle-orm';
import type { DatabaseContext } from '../db/database.js';
import {
  approvalTemplates,
  approvalTemplateVersions,
  users,
} from '../db/schema.js';
import { assertSafeBpmnXml } from '../workflow/bpmn-workflow.adapter.js';
import {
  type CompiledStageRule,
  compileFlowToBpmn,
  FlowDefinitionSchema,
  type FlowDefinition,
} from '../workflow/flow-compiler.js';
import { ApprovalAccessPolicy } from './approval.policy.js';
import { toPublishedTemplateDto, toTemplateDto } from './dto.js';

export const DB_CONTEXT = Symbol('DB_CONTEXT');

export type StageRule = CompiledStageRule;

export type FlowRulesMap = Record<string, StageRule>;

export interface SaveDraftTemplateInput {
  code: string;
  name: string;
  description?: string;
  formSchema: Record<string, unknown>;
  flowDefinition: FlowDefinition;
}

@Injectable()
export class TemplateService {
  private readonly ajv: InstanceType<typeof AjvModule.default>;

  constructor(
    @Inject(DB_CONTEXT) private readonly dbCtx: DatabaseContext,
    private readonly policy: ApprovalAccessPolicy,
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
    this.validateFormSchema(input.formSchema);
    const parsedFlow = FlowDefinitionSchema.parse(input.flowDefinition);

    const now = new Date().toISOString();
    const existing = this.dbCtx.db
      .select()
      .from(approvalTemplates)
      .where(eq(approvalTemplates.code, input.code))
      .get();

    const draftFormSchema = JSON.stringify(input.formSchema);
    const draftFlowConfig = JSON.stringify({
      ...parsedFlow,
      draftName: input.name,
      draftDescription: input.description ?? existing?.description ?? '',
    });

    if (existing) {
      this.dbCtx.db
        .update(approvalTemplates)
        .set({
          // 已发布模板保留原展示名称与描述，直到 publishTemplate 才正式生效（草稿隔离）
          ...(existing.status === 'draft'
            ? {
                name: input.name,
                description: input.description ?? existing.description,
              }
            : {}),
          draftFormSchemaJson: draftFormSchema,
          draftFlowConfigJson: draftFlowConfig,
          lockVersion: existing.lockVersion + 1,
          updatedAt: now,
        })
        .where(eq(approvalTemplates.id, existing.id))
        .run();
      return this.getTemplateById(existing.id);
    }

    const id = randomUUID();
    this.dbCtx.db
      .insert(approvalTemplates)
      .values({
        id,
        code: input.code,
        name: input.name,
        description: input.description ?? '',
        status: 'draft',
        draftFormSchemaJson: draftFormSchema,
        draftFlowConfigJson: draftFlowConfig,
        latestVersionNo: 0,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    return this.getTemplateById(id);
  }

  async publishTemplate(
    actorRole: string,
    templateId: string,
    expectedLockVersion?: number,
  ) {
    this.policy.assertCanManageTemplate(actorRole);

    const tpl = this.dbCtx.db
      .select()
      .from(approvalTemplates)
      .where(eq(approvalTemplates.id, templateId))
      .get();
    if (!tpl) {
      throw new NotFoundException('审批模板不存在');
    }
    const targetLockVersion = expectedLockVersion ?? tpl.lockVersion;

    const formSchema = JSON.parse(tpl.draftFormSchemaJson) as Record<
      string,
      unknown
    >;
    this.validateFormSchema(formSchema);

    const rawDraftFlow = JSON.parse(tpl.draftFlowConfigJson) as FlowDefinition & {
      draftName?: string;
      draftDescription?: string;
    };
    const parsedFlow = FlowDefinitionSchema.parse(rawDraftFlow);

    // 校验指定成员与角色审批人存在性
    const allAssigneeIds = Array.from(
      new Set(
        parsedFlow.stages
          .filter((s) => s.assigneeType === 'users')
          .flatMap((s) => s.assigneeIds),
      ),
    );
    if (allAssigneeIds.length > 0) {
      const foundUsers = this.dbCtx.db
        .select({ id: users.id })
        .from(users)
        .where(inArray(users.id, allAssigneeIds))
        .all();
      const foundSet = new Set(foundUsers.map((u) => u.id));
      const missing = allAssigneeIds.filter((id) => !foundSet.has(id));
      if (missing.length > 0) {
        throw new BadRequestException(
          `流程中引用的审批人不存在: ${missing.join(', ')}`,
        );
      }
    }

    const requiredRoles = Array.from(
      new Set(
        parsedFlow.stages
          .filter((s) => s.assigneeType === 'role' && s.assigneeRole)
          .map((s) => s.assigneeRole!),
      ),
    );
    for (const roleCode of requiredRoles) {
      const roleMembers = this.dbCtx.db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.role, roleCode))
        .all();
      if (roleMembers.length === 0) {
        throw new BadRequestException(`角色 "${roleCode}" 下暂无任何成员`);
      }
    }

    // 编译并经 bpmn-moddle 白名单校验
    const { bpmnXml, flowRules } = compileFlowToBpmn(parsedFlow);
    await assertSafeBpmnXml(bpmnXml);

    const runTx = this.dbCtx.sqlite.transaction(() => {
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
          flowRulesJson: JSON.stringify(flowRules),
          bpmnXml,
          publishedAt: now,
        })
        .run();

      return this.dbCtx.db
        .select()
        .from(approvalTemplateVersions)
        .where(eq(approvalTemplateVersions.id, versionId))
        .get()!;
    });

    return runTx();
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

  /** 发起人与 Agent 仅能看到已发布模板及其已发布版本快照，彻底隔离未发布草稿 */
  listPublishedTemplates() {
    const publishedRows = this.dbCtx.db
      .select()
      .from(approvalTemplates)
      .where(eq(approvalTemplates.status, 'published'))
      .all();

    return publishedRows.flatMap((tpl) => {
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

  listAllTemplatesForAdmin(actorRole: string) {
    this.policy.assertCanManageTemplate(actorRole);
    return this.dbCtx.db
      .select()
      .from(approvalTemplates)
      .all()
      .map(toTemplateDto);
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
          stageCount: Object.keys(rules).length,
          formSchema: schema,
          flowRules: rules,
        };
      });
  }
}
