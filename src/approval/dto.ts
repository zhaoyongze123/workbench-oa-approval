export interface InstanceRow {
  id: string;
  templateId: string;
  templateVersionId: string;
  requesterId: string;
  idempotencyKey: string | null;
  idempotencyPayloadHash: string | null;
  status: string;
  currentStageId: string | null;
  formDataJson: string;
  lockVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface TaskRow {
  id: string;
  instanceId: string;
  stageId: string;
  assigneeId: string;
  taskType?: string;
  stepOrder?: number;
  dueAt?: string | null;
  status: string;
  decision: string | null;
  comment: string | null;
  transferredFrom: string | null;
  createdAt: string;
  handledAt: string | null;
}

export interface CommentRow {
  id: string;
  instanceId: string;
  authorId: string;
  content: string;
  createdAt: string;
}

export interface AuditLogRow {
  id: string;
  instanceId: string;
  actorId: string;
  channel: string;
  action: string;
  payloadJson: string;
  createdAt: string;
}

export interface TemplateRow {
  id: string;
  code: string;
  name: string;
  description: string;
  category: string;
  enabled: number;
  launchPolicyJson?: string | null;
  status: string;
  draftFormSchemaJson: string;
  draftUiSchemaJson: string;
  draftFlowConfigJson: string;
  latestVersionNo: number;
  lockVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface TemplateVersionRow {
  id: string;
  templateId: string;
  versionNo: number;
  formSchemaJson: string;
  uiSchemaJson: string;
  flowSchemaVersion: number;
  flowRulesJson: string;
  bpmnXml: string;
  publishedAt: string;
}

export function toInstanceSummaryDto(row: InstanceRow) {
  return {
    id: row.id,
    templateId: row.templateId,
    templateVersionId: row.templateVersionId,
    requesterId: row.requesterId,
    status: row.status,
    currentStageId: row.currentStageId,
    formData: JSON.parse(row.formDataJson) as Record<string, unknown>,
    lockVersion: row.lockVersion,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function toInstanceDetailDto(
  row: InstanceRow,
  tasks: TaskRow[],
  comments: CommentRow[],
  logs: AuditLogRow[],
) {
  return {
    instance: toInstanceSummaryDto(row),
    tasks,
    comments,
    auditLogs: logs.map((l) => ({
      id: l.id,
      instanceId: l.instanceId,
      actorId: l.actorId,
      channel: l.channel,
      action: l.action,
      payload: JSON.parse(l.payloadJson) as Record<string, unknown>,
      createdAt: l.createdAt,
    })),
  };
}

export interface TemplateLaunchPolicy {
  mode: 'all' | 'restricted';
  allowedUserIds?: string[];
  allowedGroupIds?: string[];
}

export function parseLaunchPolicy(raw: string | null | undefined): TemplateLaunchPolicy {
  if (!raw) return { mode: 'all' };
  try {
    const parsed = JSON.parse(raw) as Partial<TemplateLaunchPolicy>;
    return {
      mode: parsed.mode === 'restricted' ? 'restricted' : 'all',
      allowedUserIds: Array.isArray(parsed.allowedUserIds) ? parsed.allowedUserIds : [],
      allowedGroupIds: Array.isArray(parsed.allowedGroupIds) ? parsed.allowedGroupIds : [],
    };
  } catch {
    return { mode: 'all' };
  }
}

export function toTemplateDto(row: TemplateRow) {
  const flowConfig = JSON.parse(row.draftFlowConfigJson) as Record<string, unknown> & {
    draftName?: string;
    draftDescription?: string;
    draftCategory?: string;
  };
  return {
    id: row.id,
    code: row.code,
    name: flowConfig.draftName ?? row.name,
    description: flowConfig.draftDescription ?? row.description,
    category: flowConfig.draftCategory ?? row.category ?? '通用',
    enabled: row.enabled === 1,
    launchPolicy: parseLaunchPolicy(row.launchPolicyJson),
    status: row.status,
    formSchema: JSON.parse(row.draftFormSchemaJson) as Record<string, unknown>,
    uiSchema: JSON.parse(row.draftUiSchemaJson || '{}') as Record<string, unknown>,
    flowConfig,
    latestVersionNo: row.latestVersionNo,
    lockVersion: row.lockVersion,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function toPublishedTemplateDto(
  row: TemplateRow,
  version: TemplateVersionRow,
) {
  return {
    id: row.id,
    versionId: version.id,
    code: row.code,
    name: row.name,
    description: row.description,
    category: row.category ?? '通用',
    enabled: row.enabled === 1,
    launchPolicy: parseLaunchPolicy(row.launchPolicyJson),
    status: row.status,
    versionNo: version.versionNo,
    latestVersionNo: row.latestVersionNo,
    formSchema: JSON.parse(version.formSchemaJson) as Record<string, unknown>,
    uiSchema: JSON.parse(version.uiSchemaJson || '{}') as Record<string, unknown>,
    flowSchemaVersion: version.flowSchemaVersion ?? 1,
    flowRules: JSON.parse(version.flowRulesJson) as Record<string, unknown>,
    publishedAt: version.publishedAt,
  };
}
