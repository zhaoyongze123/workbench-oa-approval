import { randomUUID } from 'node:crypto';
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq } from 'drizzle-orm';
import type { DatabaseContext } from '../db/database.js';
import {
  approvalTemplates,
  approvalTemplateVersions,
} from '../db/schema.js';
import { assertSafeBpmnXml } from '../workflow/bpmn-workflow.adapter.js';
import { ApprovalAccessPolicy } from './approval.policy.js';

export const DB_CONTEXT = Symbol('DB_CONTEXT');

export interface StageRule {
  mode: 'all' | 'any'; // all = 会签, any = 或签
  assigneeIds: string[];
}

export type FlowRulesMap = Record<string, StageRule>;

export interface SaveDraftTemplateInput {
  code: string;
  name: string;
  formSchema: Record<string, unknown>;
  flowRules: FlowRulesMap;
  bpmnXml: string;
}

@Injectable()
export class TemplateService {
  constructor(
    @Inject(DB_CONTEXT) private readonly dbCtx: DatabaseContext,
    private readonly policy: ApprovalAccessPolicy,
  ) {}

  saveDraft(actorRole: string, input: SaveDraftTemplateInput) {
    this.policy.assertCanManageTemplate(actorRole);
    assertSafeBpmnXml(input.bpmnXml);

    const now = new Date().toISOString();
    const existing = this.dbCtx.db
      .select()
      .from(approvalTemplates)
      .where(eq(approvalTemplates.code, input.code))
      .get();

    const draftFlowConfig = JSON.stringify({
      flowRules: input.flowRules,
      bpmnXml: input.bpmnXml,
    });
    const draftFormSchema = JSON.stringify(input.formSchema);

    if (existing) {
      this.dbCtx.db
        .update(approvalTemplates)
        .set({
          name: input.name,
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

  publishTemplate(actorRole: string, templateId: string) {
    this.policy.assertCanManageTemplate(actorRole);

    const runTx = this.dbCtx.sqlite.transaction(() => {
      const tpl = this.dbCtx.db
        .select()
        .from(approvalTemplates)
        .where(eq(approvalTemplates.id, templateId))
        .get();
      if (!tpl) {
        throw new NotFoundException('审批模板不存在');
      }
      const draftFlow = JSON.parse(tpl.draftFlowConfigJson) as {
        flowRules: FlowRulesMap;
        bpmnXml: string;
      };
      assertSafeBpmnXml(draftFlow.bpmnXml);

      const nextVersionNo = tpl.latestVersionNo + 1;
      const versionId = randomUUID();
      const now = new Date().toISOString();

      this.dbCtx.db
        .insert(approvalTemplateVersions)
        .values({
          id: versionId,
          templateId: tpl.id,
          versionNo: nextVersionNo,
          formSchemaJson: tpl.draftFormSchemaJson,
          flowRulesJson: JSON.stringify(draftFlow.flowRules),
          bpmnXml: draftFlow.bpmnXml,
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
        .where(eq(approvalTemplates.id, tpl.id))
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
    return tpl;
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
    return this.dbCtx.db.select().from(approvalTemplates).all();
  }
}
