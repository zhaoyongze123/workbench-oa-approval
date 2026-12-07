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

export interface PublishedTemplate {
  id: string;
  versionId: string;
  code: string;
  name: string;
  description: string;
  status: string;
  versionNo: number;
  latestVersionNo: number;
  formSchema: Record<string, unknown>;
  flowRules: Record<string, { mode: 'all' | 'any'; assigneeIds: string[] }>;
  publishedAt: string;
}

export interface AdminTemplate {
  id: string;
  code: string;
  name: string;
  description: string;
  status: string;
  formSchema: Record<string, unknown>;
  flowConfig: {
    stages: Array<{
      id: string;
      name: string;
      mode: 'all' | 'any';
      assigneeType?: 'users' | 'manager' | 'role';
      assigneeIds: string[];
      assigneeRole?: string;
      conditionFeel?: string;
    }>;
  };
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
    formSchema: Record<string, unknown>;
    flowDefinition: AdminTemplate['flowConfig'];
  }) =>
    request<AdminTemplate>('/api/templates', {
      method: 'POST',
      body: JSON.stringify(payload),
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
    idempotencyKey: string;
  }) =>
    request<InstanceDetail>('/api/approvals', {
      method: 'POST',
      headers: { 'Idempotency-Key': payload.idempotencyKey },
      body: JSON.stringify(payload),
    }),
  decideTask: (
    instanceId: string,
    payload: { taskId: string; decision: 'approved' | 'rejected'; comment?: string },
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
