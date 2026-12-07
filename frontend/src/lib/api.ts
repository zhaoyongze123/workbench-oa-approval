const DEV_USER_STORAGE_KEY = 'oa_dev_user_id';

export function getDevUserId(): string {
  return window.localStorage.getItem(DEV_USER_STORAGE_KEY) || 'u_req';
}

export function setDevUserId(userId: string): void {
  window.localStorage.setItem(DEV_USER_STORAGE_KEY, userId);
}

export interface UserProfile {
  localUserId: string;
  workbenchUserId: string;
  role: string;
  displayName: string;
  devAuthEnabled: boolean;
}

export interface DirectoryUser {
  id: string;
  workbenchUserId: string;
  displayName: string;
  email: string;
  department: string;
  role: string;
}

export type FieldPermissionLevel = 'editable' | 'readonly' | 'hidden';

export type ApproverAssigneeTypeV2 =
  | 'users'
  | 'manager'
  | 'multi_manager'
  | 'role'
  | 'dept_head'
  | 'form_user'
  | 'self_select';

export interface FlowConditionRuleV2 {
  field: string;
  op: 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'contains';
  value: unknown;
}

export interface FlowConditionGroupV2 {
  logic: 'and' | 'or';
  rules: FlowConditionRuleV2[];
}

export interface FlowBranchV2 {
  id: string;
  name: string;
  isDefault?: boolean;
  priority?: number;
  conditionGroup?: FlowConditionGroupV2;
  conditionFeel?: string;
  nodes: FlowNodeV2[];
}

export interface FlowNodeV2 {
  id: string;
  type: 'approval' | 'handling' | 'cc' | 'condition_split' | 'parallel_split';
  name: string;
  mode?: 'all' | 'any' | 'sequential';
  assigneeType?: ApproverAssigneeTypeV2;
  assigneeIds?: string[];
  assigneeRole?: string;
  formFieldKey?: string;
  managerLevel?: number;
  emptyApproverPolicy?: 'admin' | 'fallback_user' | 'auto_pass';
  fallbackUserId?: string;
  duplicatePolicy?: 'keep' | 'auto_pass';
  actionPermissions?: {
    allowTransfer?: boolean;
    allowComment?: boolean;
    allowWithdraw?: boolean;
  };
  fieldPermissions?: Record<string, FieldPermissionLevel>;
  timeoutHours?: number;
  branches?: FlowBranchV2[];
}

export interface FlowDefinitionV2 {
  schemaVersion: 2;
  nodes: FlowNodeV2[];
}

export interface LegacyFlowConfig {
  stages: Array<{
    id: string;
    name: string;
    mode: 'all' | 'any';
    assigneeType?: 'users' | 'manager' | 'role';
    assigneeIds: string[];
    assigneeRole?: string;
    conditionFeel?: string;
  }>;
}

export interface PublishedTemplate {
  id: string;
  versionId: string;
  code: string;
  name: string;
  description: string;
  category: string;
  enabled: boolean;
  status: string;
  versionNo: number;
  latestVersionNo: number;
  formSchema: Record<string, unknown>;
  uiSchema: Record<string, unknown>;
  flowSchemaVersion: number;
  flowRules: Record<
    string,
    {
      mode: 'all' | 'any' | 'sequential';
      assigneeType?: ApproverAssigneeTypeV2;
      assigneeIds: string[];
      nodeType?: 'approval' | 'handling';
    }
  >;
  publishedAt: string;
}

export interface AdminTemplate {
  id: string;
  code: string;
  name: string;
  description: string;
  category: string;
  enabled: boolean;
  status: string;
  formSchema: Record<string, unknown>;
  uiSchema: Record<string, unknown>;
  flowConfig: LegacyFlowConfig | FlowDefinitionV2;
  latestVersionNo: number;
  lockVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface InstanceSummary {
  id: string;
  templateId: string;
  templateVersionId: string;
  requesterId: string;
  status: 'pending' | 'approved' | 'rejected' | 'withdrawn';
  currentStageId: string | null;
  formData: Record<string, unknown>;
  lockVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface ApprovalTask {
  id: string;
  instanceId: string;
  stageId: string;
  assigneeId: string;
  taskType?: 'approval' | 'handling';
  stepOrder?: number | null;
  dueAt?: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'canceled' | 'transferred';
  decision: string | null;
  comment: string | null;
  transferredFrom: string | null;
  createdAt: string;
  handledAt: string | null;
}

export interface ApprovalComment {
  id: string;
  instanceId: string;
  authorId: string;
  content: string;
  createdAt: string;
}

export interface AuditLog {
  id: string;
  instanceId: string;
  actorId: string;
  channel: 'web' | 'gateway';
  action: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface InstanceDetail {
  instance: InstanceSummary;
  tasks: ApprovalTask[];
  comments: ApprovalComment[];
  auditLogs: AuditLog[];
  fieldPermissions?: Record<string, FieldPermissionLevel>;
  actionPermissions?: {
    allowTransfer?: boolean;
    allowComment?: boolean;
    allowWithdraw?: boolean;
    allowEditForm?: boolean;
  };
}

export interface NotificationItem {
  id: string;
  userId: string;
  instanceId: string;
  type: string;
  title: string;
  content: string;
  isRead: number;
  createdAt: string;
}

export interface TemplateVersionSummary {
  id: string;
  templateId: string;
  versionNo: number;
  publishedAt: string;
  fieldCount: number;
  stageCount: number;
  formSchema: Record<string, unknown>;
  flowRules: Record<string, unknown>;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('x-dev-user-id', getDevUserId());

  const res = await fetch(path, { ...init, headers });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as {
      message?: string;
    };
    throw new Error(body.message || `请求失败 (${res.status})`);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export const api = {
  me: () => request<{ user: UserProfile }>('/api/me'),
  listUsers: () => request<{ users: DirectoryUser[] }>('/api/users'),
  listTemplates: () =>
    request<{ templates: PublishedTemplate[] }>('/api/templates'),
  listAdminTemplates: () =>
    request<{ templates: AdminTemplate[] }>('/api/admin/templates'),
  listTemplateVersions: (templateId: string) =>
    request<{ versions: TemplateVersionSummary[] }>(
      `/api/admin/templates/${templateId}/versions`,
    ),
  saveTemplate: (payload: {
    code: string;
    name: string;
    description?: string;
    category?: string;
    formSchema: Record<string, unknown>;
    uiSchema?: Record<string, unknown>;
    flowDefinition: AdminTemplate['flowConfig'];
  }) =>
    request<AdminTemplate>('/api/templates', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  duplicateTemplate: (templateId: string) =>
    request<AdminTemplate>(`/api/admin/templates/${templateId}/duplicate`, {
      method: 'POST',
    }),
  setTemplateStatus: (templateId: string, enabled: boolean) =>
    request<AdminTemplate>(`/api/admin/templates/${templateId}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled }),
    }),
  publishTemplate: (templateId: string) =>
    request<{ id: string; versionNo: number }>(
      `/api/templates/${templateId}/publish`,
      { method: 'POST' },
    ),
  listInstances: (params: {
    scope?: string;
    status?: string;
    search?: string;
    limit?: number;
    offset?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params.scope) qs.set('scope', params.scope);
    if (params.status) qs.set('status', params.status);
    if (params.search?.trim()) qs.set('search', params.search.trim());
    if (params.limit !== undefined) qs.set('limit', String(params.limit));
    if (params.offset !== undefined) qs.set('offset', String(params.offset));
    return request<{
      items: InstanceSummary[];
      total: number;
      limit: number;
      offset: number;
    }>(`/api/approvals?${qs.toString()}`);
  },
  getInstance: (id: string) => request<InstanceDetail>(`/api/approvals/${id}`),
  createInstance: (payload: {
    templateId: string;
    formData: Record<string, unknown>;
    selectedApprovers?: Record<string, string[]>;
    idempotencyKey: string;
  }) =>
    request<InstanceDetail>('/api/approvals', {
      method: 'POST',
      headers: { 'Idempotency-Key': payload.idempotencyKey },
      body: JSON.stringify(payload),
    }),
  decideTask: (
    instanceId: string,
    payload: {
      taskId: string;
      decision: 'approved' | 'rejected';
      comment?: string;
      formDataPatch?: Record<string, unknown>;
    },
  ) =>
    request<InstanceDetail>(`/api/approvals/${instanceId}/decide`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  transferTask: (
    instanceId: string,
    payload: { taskId: string; targetUserId: string; comment?: string },
  ) =>
    request<InstanceDetail>(`/api/approvals/${instanceId}/transfer`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  withdrawInstance: (instanceId: string) =>
    request<InstanceDetail>(`/api/approvals/${instanceId}/withdraw`, {
      method: 'POST',
    }),
  addComment: (instanceId: string, content: string) =>
    request<InstanceDetail>(`/api/approvals/${instanceId}/comments`, {
      method: 'POST',
      body: JSON.stringify({ content }),
    }),
  listNotifications: (unreadOnly = false) =>
    request<{ notifications: NotificationItem[] }>(
      `/api/notifications?unreadOnly=${unreadOnly ? 'true' : 'false'}`,
    ),
  markNotificationRead: (id: string) =>
    request<{ ok: boolean }>(`/api/notifications/${id}/read`, {
      method: 'PATCH',
    }),
  markAllNotificationsRead: () =>
    request<{ ok: boolean }>('/api/notifications/read-all', { method: 'POST' }),
};
