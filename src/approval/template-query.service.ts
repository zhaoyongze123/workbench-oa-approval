import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, eq, isNotNull, or, sql } from 'drizzle-orm';
import type { DatabaseContext } from '../db/database.js';
import { approvalTemplates, approvalTemplateVersions, users } from '../db/schema.js';
import { parseLaunchPolicyStrict, TemplateLaunchPolicySchema } from './launch-policy.js';
import { DB_CONTEXT } from './template.service.js';
import {
  TemplateGetSchema,
  TemplateSearchSchema,
  type TemplateGetInput,
  type TemplateSearchInput,
} from './template-query.schemas.js';

export interface TemplateQueryActor {
  id: string;
  role: string;
}

@Injectable()
export class TemplateQueryService {
  constructor(@Inject(DB_CONTEXT) private readonly dbCtx: DatabaseContext) {}

  search(actor: TemplateQueryActor, input: TemplateSearchInput) {
    const parsed = TemplateSearchSchema.parse(input);
    const currentActor = this.assertActor(actor);
    if (parsed.mode === 'admin' && currentActor.role !== 'admin') {
      throw new ForbiddenException('仅管理员可搜索草稿模板');
    }
    if (parsed.mode === 'available' && parsed.status && parsed.status !== 'published') {
      throw new ForbiddenException('成员只能搜索可发起的已发布模板');
    }

    const conditions = [];
    if (parsed.mode === 'available') {
      conditions.push(
        eq(approvalTemplates.status, 'published'),
        eq(approvalTemplates.enabled, 1),
        isNotNull(approvalTemplateVersions.id),
        this.launchablePolicySql(currentActor.id),
      );
    } else if (parsed.status) {
      conditions.push(eq(approvalTemplates.status, parsed.status));
    }
    if (parsed.query) {
      conditions.push(
        or(
          prefixMatch(approvalTemplates.name, parsed.query),
          prefixMatch(approvalTemplates.code, parsed.query),
          prefixMatch(approvalTemplates.description, parsed.query),
        ),
      );
    }
    if (parsed.category) conditions.push(eq(approvalTemplates.category, parsed.category));
    const where = and(...conditions);

    const totalRow = this.dbCtx.db
      .select({ count: sql<number>`count(*)` })
      .from(approvalTemplates)
      .leftJoin(
        approvalTemplateVersions,
        and(
          eq(approvalTemplateVersions.templateId, approvalTemplates.id),
          eq(approvalTemplateVersions.versionNo, approvalTemplates.latestVersionNo),
        ),
      )
      .where(where)
      .get();
    const rows = this.dbCtx.db
      .select({
        id: approvalTemplates.id,
        code: approvalTemplates.code,
        name: approvalTemplates.name,
        description: approvalTemplates.description,
        category: approvalTemplates.category,
        status: approvalTemplates.status,
        enabled: approvalTemplates.enabled,
        latestVersionNo: approvalTemplates.latestVersionNo,
        lockVersion: approvalTemplates.lockVersion,
        versionId: approvalTemplateVersions.id,
        versionNo: approvalTemplateVersions.versionNo,
        publishedAt: approvalTemplateVersions.publishedAt,
      })
      .from(approvalTemplates)
      .leftJoin(
        approvalTemplateVersions,
        and(
          eq(approvalTemplateVersions.templateId, approvalTemplates.id),
          eq(approvalTemplateVersions.versionNo, approvalTemplates.latestVersionNo),
        ),
      )
      .where(where)
      .orderBy(asc(approvalTemplates.name), asc(approvalTemplates.id))
      .limit(parsed.limit)
      .offset(parsed.offset)
      .all();

    const items = rows.map((row) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      description: row.description,
      category: row.category,
      status: row.status,
      enabled: row.enabled === 1,
      versionNo: row.versionNo,
      ...(parsed.mode === 'admin'
        ? { latestVersionNo: row.latestVersionNo, lockVersion: row.lockVersion }
        : {}),
    }));
    const total = Number(totalRow?.count ?? 0);
    return {
      items,
      total,
      limit: parsed.limit,
      offset: parsed.offset,
      nextOffset:
        parsed.offset + items.length < total ? parsed.offset + items.length : null,
    };
  }

  get(actor: TemplateQueryActor, input: TemplateGetInput) {
    const parsed = TemplateGetSchema.parse(input);
    const currentActor = this.assertActor(actor);
    const isAdmin = currentActor.role === 'admin';
    if (parsed.view !== 'published' && !isAdmin) {
      throw new ForbiddenException('仅管理员可读取草稿或历史模板');
    }
    if (
      !isAdmin &&
      parsed.sections.some((section) => !['metadata', 'form', 'ui'].includes(section))
    ) {
      throw new ForbiddenException('成员只能读取可发起模板的表单分区');
    }

    const template = this.dbCtx.db
      .select()
      .from(approvalTemplates)
      .where(eq(approvalTemplates.id, parsed.templateId))
      .get();
    if (!template) throw new NotFoundException('审批模板不存在');

    if (parsed.view === 'draft') {
      const flowConfig = parseObject(template.draftFlowConfigJson);
      const sections: Record<string, unknown> = {};
      for (const section of parsed.sections) {
        if (section === 'metadata') {
          sections.metadata = {
            id: template.id,
            code: template.code,
            name: stringValue(flowConfig.draftName, template.name),
            description: stringValue(flowConfig.draftDescription, template.description),
            category: stringValue(flowConfig.draftCategory, template.category),
            enabled: template.enabled === 1,
            status: template.status,
            latestVersionNo: template.latestVersionNo,
            lockVersion: template.lockVersion,
          };
        } else if (section === 'form') {
          sections.form = parseObject(template.draftFormSchemaJson);
        } else if (section === 'ui') {
          sections.ui = parseObject(template.draftUiSchemaJson);
        } else if (section === 'flow') {
          const { draftName, draftDescription, draftCategory, ...definition } =
            flowConfig;
          void draftName;
          void draftDescription;
          void draftCategory;
          sections.flow = definition;
        } else if (section === 'launchPolicy') {
          sections.launchPolicy = this.policySection(template.launchPolicyJson);
        }
      }
      return { templateId: template.id, view: parsed.view, sections };
    }

    if (parsed.view === 'published' && !isAdmin) {
      const visible = this.dbCtx.db
        .select({ id: approvalTemplates.id })
        .from(approvalTemplates)
        .leftJoin(
          approvalTemplateVersions,
          and(
            eq(approvalTemplateVersions.templateId, approvalTemplates.id),
            eq(approvalTemplateVersions.versionNo, approvalTemplates.latestVersionNo),
          ),
        )
        .where(
          and(
            eq(approvalTemplates.id, parsed.templateId),
            eq(approvalTemplates.status, 'published'),
            eq(approvalTemplates.enabled, 1),
            isNotNull(approvalTemplateVersions.id),
            this.launchablePolicySql(currentActor.id),
          ),
        )
        .get();
      if (!visible) throw new NotFoundException('可发起模板不存在');
    } else if (parsed.view === 'published' && template.status !== 'published') {
      throw new NotFoundException('已发布模板不存在');
    }

    const version =
      parsed.view === 'version'
        ? this.dbCtx.db
            .select()
            .from(approvalTemplateVersions)
            .where(
              and(
                eq(approvalTemplateVersions.id, parsed.versionId!),
                eq(approvalTemplateVersions.templateId, parsed.templateId),
              ),
            )
            .get()
        : this.dbCtx.db
            .select()
            .from(approvalTemplateVersions)
            .where(
              and(
                eq(approvalTemplateVersions.templateId, parsed.templateId),
                eq(approvalTemplateVersions.versionNo, template.latestVersionNo),
              ),
            )
            .get();
    if (!version) {
      throw new NotFoundException(
        parsed.view === 'version' ? '审批模板版本不存在' : '审批模板尚未发布任何版本',
      );
    }

    const sections: Record<string, unknown> = {};
    const snapshotResult = this.readDesignSnapshot(version);
    for (const section of parsed.sections) {
      if (section === 'metadata') {
        sections.metadata = snapshotResult.value
          ? {
              id: template.id,
              code: snapshotResult.value.code,
              name: snapshotResult.value.name,
              description: snapshotResult.value.description,
              category: snapshotResult.value.category,
              metadataSource: 'design_snapshot',
              status: template.status,
              enabled: template.enabled === 1,
              versionId: version.id,
              versionNo: version.versionNo,
              publishedAt: version.publishedAt,
            }
          : {
              id: template.id,
              code: template.code,
              name: template.name,
              description: template.description,
              category: template.category,
              metadataSource: 'current-template',
              status: template.status,
              enabled: template.enabled === 1,
              versionId: version.id,
              versionNo: version.versionNo,
              publishedAt: version.publishedAt,
            };
      } else if (section === 'form') {
        sections.form = snapshotResult.value
          ? snapshotResult.value.formSchema
          : parsed.view === 'version'
            ? {
                available: true,
                source: 'legacy-version',
                value: parseObject(version.formSchemaJson),
              }
            : parseObject(version.formSchemaJson);
      } else if (section === 'ui') {
        sections.ui = snapshotResult.value
          ? snapshotResult.value.uiSchema
          : parsed.view === 'version'
            ? {
                available: true,
                source: 'legacy-version',
                value: parseObject(version.uiSchemaJson),
              }
            : parseObject(version.uiSchemaJson);
      } else if (section === 'flow') {
        sections.flow = snapshotResult.value
          ? snapshotResult.value.flowDefinition
          : { available: false, reason: snapshotResult.reason };
      } else if (section === 'launchPolicy') {
        sections.launchPolicy = snapshotResult.value
          ? {
              available: true,
              value: snapshotResult.value.launchPolicy,
              source: 'design_snapshot',
            }
          : parsed.view === 'version'
            ? { available: false, reason: snapshotResult.reason }
            : this.policySection(template.launchPolicyJson);
      }
    }
    return {
      templateId: template.id,
      view: parsed.view,
      version: { id: version.id, versionNo: version.versionNo },
      sections,
    };
  }

  private assertActor(actor: TemplateQueryActor) {
    const row = this.dbCtx.db
      .select({
        id: users.id,
        role: users.role,
        isActive: users.isActive,
        platformActive: users.platformActive,
      })
      .from(users)
      .where(eq(users.id, actor.id))
      .get();
    if (
      !row ||
      row.role !== actor.role ||
      row.isActive !== 1 ||
      row.platformActive !== 1
    ) {
      throw new ForbiddenException('当前账号无权读取模板');
    }
    return row;
  }

  private launchablePolicySql(actorId: string) {
    const policyJson = approvalTemplates.launchPolicyJson;
    const safeJson = sql`CASE WHEN json_valid(${policyJson}) THEN ${policyJson} ELSE '{}' END`;
    const mode = sql`json_extract(${safeJson}, '$.mode')`;
    const userArrayType = sql`json_type(${safeJson}, '$.allowedUserIds')`;
    const groupArrayType = sql`json_type(${safeJson}, '$.allowedGroupIds')`;
    const arraysAreValid = sql`(
      (${userArrayType} IS NULL OR ${userArrayType} = 'array') AND
      (${groupArrayType} IS NULL OR ${groupArrayType} = 'array') AND
      NOT EXISTS (
        SELECT 1 FROM json_each(${safeJson}, '$.allowedUserIds') AS policy_user
        WHERE policy_user.type <> 'text' OR length(trim(policy_user.value)) = 0
      ) AND
      NOT EXISTS (
        SELECT 1 FROM json_each(${safeJson}, '$.allowedGroupIds') AS policy_group
        WHERE policy_group.type <> 'text' OR length(trim(policy_group.value)) = 0
      )
    )`;
    const allowedDirectly = sql`EXISTS (
      SELECT 1 FROM json_each(${safeJson}, '$.allowedUserIds') AS policy_user
      WHERE policy_user.type = 'text' AND policy_user.value = ${actorId}
    )`;
    const allowedByGroup = sql`EXISTS (
      SELECT 1
      FROM json_each(${safeJson}, '$.allowedGroupIds') AS policy_group
      INNER JOIN user_group_members AS policy_members
        ON policy_members.group_id = policy_group.value
      WHERE policy_group.type = 'text' AND policy_members.user_id = ${actorId}
    )`;
    return sql`(
      json_valid(${policyJson}) = 1 AND
      json_type(${safeJson}, '$') = 'object' AND
      ${arraysAreValid} AND
      (
        ${mode} = 'all' OR
        (${mode} = 'restricted' AND (${allowedDirectly} OR ${allowedByGroup}))
      )
    )`;
  }

  private policySection(raw: string) {
    const parsed = parseLaunchPolicyStrict(raw);
    return parsed
      ? { available: true, value: parsed }
      : { available: false, reason: 'invalid_policy' };
  }

  private readDesignSnapshot(version: { id: string }) {
    // 基线分支尚未包含版本快照字段；主干接入 schema 后读取其固定字段，不能从编译规则反推设计图。
    const snapshot = (version as { designSnapshotJson?: string | null })
      .designSnapshotJson;
    if (!snapshot) return { value: null, reason: 'legacy_snapshot_unavailable' };
    try {
      const raw: unknown = JSON.parse(snapshot);
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return { value: null, reason: 'invalid_snapshot' };
      }
      const value = raw as Record<string, unknown>;
      const stringFields = ['code', 'name', 'description', 'category'];
      const objectFields = ['formSchema', 'uiSchema', 'flowDefinition', 'launchPolicy'];
      if (
        value.snapshotVersion !== 1 ||
        stringFields.some((field) => typeof value[field] !== 'string') ||
        objectFields.some(
          (field) =>
            !value[field] ||
            typeof value[field] !== 'object' ||
            Array.isArray(value[field]),
        )
      ) {
        return { value: null, reason: 'invalid_snapshot' };
      }
      const launchPolicy = TemplateLaunchPolicySchema.parse(value.launchPolicy);
      return {
        value: { ...value, launchPolicy } as {
          snapshotVersion: 1;
          code: string;
          name: string;
          description: string;
          category: string;
          formSchema: Record<string, unknown>;
          uiSchema: Record<string, unknown>;
          flowDefinition: Record<string, unknown>;
          launchPolicy: ReturnType<typeof TemplateLaunchPolicySchema.parse>;
        },
        reason: 'invalid_snapshot',
      };
    } catch {
      return { available: false, reason: 'invalid_snapshot' };
    }
  }
}

function parseObject(raw: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new BadRequestException('模板配置分区数据无效');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new BadRequestException('模板配置分区数据无效');
  }
  return value as Record<string, unknown>;
}

function stringValue(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`);
}

function prefixMatch(column: unknown, value: string) {
  return sql`${column} LIKE ${`${escapeLike(value)}%`} ESCAPE '\\'`;
}
