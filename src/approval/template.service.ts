import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import AjvModule from 'ajv';
import addFormatsModule from 'ajv-formats';
import { desc, eq, inArray } from 'drizzle-orm';
import type { DatabaseContext } from '../db/database.js';
import {
  approvalTemplates,
  approvalTemplateVersions,
  users,
} from '../db/schema.js';
import { assertSafeBpmnXml } from '../workflow/bpmn-workflow.adapter.js';
import {
  compileFlowToBpmn,
  FlowDefinitionSchema,
  type FlowDefinition,
} from '../workflow/flow-compiler.js';
import { ApprovalAccessPolicy } from './approval.policy.js';
import { toTemplateDto } from './dto.js';

export const DB_CONTEXT = Symbol('DB_CONTEXT');

export interface StageRule {
  mode: 'all' | 'any';
  assigneeIds: string[];
}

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
    const draftFlowConfig = JSON.stringify(parsedFlow);

    if (existing) {
      this.dbCtx.db
        .update(approvalTemplates)
        .set({
          name: input.name,
          description: input.description ?? existing.description,
          draftFormSchemaJson: draftFormSchema,
          draftFlowConfigJson: draftFlowConfig,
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

  async publishTemplate(actorRole: string, templateId: string) {
    this.policy.assertCanManageTemplate(actorRole);

    const tpl = this.dbCtx.db
      .select()
      .from(approvalTemplates)
      .where(eq(approvalTemplates.id, templateId))
      .get();
    if (!tpl) {
      throw new NotFoundException('审批模板不存在');
    }

    const formSchema = JSON.parse(tpl.draftFormSchemaJson) as Record<
      string,
      unknown
    >;
    this.validateFormSchema(formSchema);

    const parsedFlow = FlowDefinitionSchema.parse(
      JSON.parse(tpl.draftFlowConfigJson),
    );

    // 校验所有引用的审批人必须存在于 users 表
    const allAssigneeIds = Array.from(
      new Set(parsedFlow.stages.flatMap((s) => s.assigneeIds)),
    );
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

      this.dbCtx.db
        .update(approvalTemplates)
        .set({
          status: 'published',
          latestVersionNo: nextVersionNo,
          updatedAt: now,
        })
        .where(eq(approvalTemplates.id, latest.id))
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
    return this.dbCtx.db
      .select()
      .from(approvalTemplates)
      .all()
      .map(toTemplateDto);
  }
}
