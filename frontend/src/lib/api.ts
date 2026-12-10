const DEV_USER_STORAGE_KEY = 'oa_dev_user_id';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: 'session_expired' | 'request_failed',
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

let sessionExpired = false;
const sessionExpiredListeners = new Set<() => void>();

export function isSessionExpired(): boolean {
  return sessionExpired;
}

export function onSessionExpired(listener: () => void): () => void {
  sessionExpiredListeners.add(listener);
  if (sessionExpired) listener();
  return () => sessionExpiredListeners.delete(listener);
}

function markSessionExpired(path: string): void {
  if (sessionExpired) return;
  sessionExpired = true;
  window.dispatchEvent(
    new CustomEvent('oa:session-expired', { detail: { path } }),
  );
  for (const listener of sessionExpiredListeners) listener();
}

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

export interface CurrentSessionProfile {
  id: string;
  workbenchUserId: string;
  displayName: string;
  email: string;
  department: string;
  managerDisplayName: string | null;
  userGroupNames: string[];
  role: string;
  isActive: boolean;
  platformActive: boolean;
}

export interface PersonalPreferences {
  notifications: { task: boolean; result: boolean; cc: boolean; reminder: boolean };
  commonComments: string[];
  defaultWorkbench: 'todo' | 'all' | 'initiated';
  favoriteTemplateIds: string[];
}

export interface PersonalPreferencesSnapshot {
  preferences: PersonalPreferences;
  preferencesDigest: string;
  globalNotificationsEnabled: boolean;
}

export type PersonalPreferencesPatch = Partial<Omit<PersonalPreferences, 'notifications'>> & {
  notifications?: Partial<PersonalPreferences['notifications']>;
};

export interface PreferencesUpdate {
  expectedDigest: string;
  patch: PersonalPreferencesPatch;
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
  | 'user_group'
  | 'manager'
  | 'multi_manager'
  | 'role'
  | 'dept_head'
  | 'form_user'
  | 'self_select';

export type FlowNodeKindV2 =
  | 'start'
  | 'approval'
  | 'cc'
  | 'handling'
  | 'condition_split'
  | 'condition_branch'
  | 'parallel_split'
  | 'parallel_branch'
  | 'end';

export interface FlowActionPermissionsV2 {
  approve: boolean;
  reject: boolean;
  transfer: boolean;
  comment: boolean;
}

export interface FlowNodeDataV2 {
  title: string;
  assigneeType?: ApproverAssigneeTypeV2;
  assigneeIds?: string[];
  assigneeGroupIds?: string[];
  assigneeRole?: string;
  managerLevel?: number;
  formFieldKey?: string;
  mode?: 'all' | 'any' | 'sequential';
  emptyApproverPolicy?: 'admin' | 'fallback_user' | 'auto_pass';
  fallbackUserId?: string;
  duplicatePolicy?: 'keep' | 'auto_pass';
  timeoutHours?: number;
  conditionFeel?: string;
  conditionGroup?: Record<string, unknown>;
  returnPolicy?: 'reject_end' | 'return_to_previous' | 'return_to_stage';
  returnTargetStageId?: string;
  actionPermissions?: FlowActionPermissionsV2;
  fieldPermissions?: Record<string, FieldPermissionLevel>;
}

export interface FlowNodeV2 {
  id: string;
  kind: FlowNodeKindV2;
  data: FlowNodeDataV2;
  branches?: FlowNodeV2[];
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

export interface TemplateLaunchPolicy {
  mode: 'all' | 'restricted';
  allowedUserIds?: string[];
  allowedGroupIds?: string[];
}

export interface PublishedTemplate {
  id: string;
  versionId: string;
  code: string;
  name: string;
  description: string;
  category: string;
  enabled: boolean;
  launchPolicy?: TemplateLaunchPolicy;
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
  launchPolicy?: TemplateLaunchPolicy;
  status: string;
  formSchema: Record<string, unknown>;
  uiSchema: Record<string, unknown>;
  flowConfig: LegacyFlowConfig | FlowDefinitionV2;
  latestVersionNo: number;
  lockVersion: number;
  createdAt: string;
  updatedAt: string;
  myPendingTaskId?: string | null;
  myPendingDueAt?: string | null;
}

export interface PreviewFlowStage {
  id: string;
  name: string;
  kind: 'approval' | 'handling' | 'cc';
  mode?: 'all' | 'any' | 'sequential';
  assigneeIds: string[];
  autoPassedReason?: string;
  unresolved?: boolean;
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
  myPendingTaskId?: string | null;
  myPendingDueAt?: string | null;
}

export interface PreviewFlowStage {
  id: string;
  name: string;
  kind: 'approval' | 'handling' | 'cc';
  mode?: 'all' | 'any' | 'sequential';
  assigneeIds: string[];
  autoPassedReason?: string;
  unresolved?: boolean;
}

export interface ApprovalTask {
  id: string;
  instanceId: string;
  stageId: string;
  assigneeId: string;
  taskType?: 'approval' | 'handling';
  stepOrder?: number | null;
  dueAt?: string | null;
  status: 'pending' | 'approved' | 'rejected' | 'canceled' | 'transferred' | 'returned';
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
  definition: {
    formSchema: Record<string, unknown>;
    uiSchema: Record<string, unknown>;
    stageNames: Record<string, string>;
  };
  instance: InstanceSummary;
  tasks: ApprovalTask[];
  comments: ApprovalComment[];
  auditLogs: AuditLog[];
  fieldPermissions?: Record<string, FieldPermissionLevel>;
  actionPermissions?: FlowActionPermissionsV2;
  returnPolicy?: 'reject_end' | 'return_to_previous' | 'return_to_stage';
  returnTargetStageId?: string;
  returnCandidates?: Array<{
    targetStageId: string;
    targetStageName: string;
    reopenedStages: Array<{
      stageId: string;
      name: string;
      mode: 'all' | 'any' | 'sequential';
      assigneeCount: number;
      autoPassed: boolean;
      unresolved: boolean;
    }>;
  }>;
  upcomingStages?: PreviewFlowStage[];
  upcomingStatus?: {
    status: 'complete' | 'truncated' | 'failed' | 'unavailable';
    truncated: boolean;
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

export interface AdminUserItem {
  id: string;
  workbenchUserId: string;
  displayName: string;
  email: string;
  department: string;
  departmentId?: string | null;
  managerId?: string | null;
  managerName?: string | null;
  role: 'admin' | 'member';
  roleSource: string;
  isActive: boolean;
  platformActive: boolean;
  lastSyncedAt: string | null;
  updatedAt: string;
  pendingTaskCount: number;
}

export interface AdminUsersResponse {
  items: AdminUserItem[];
  total: number;
  limit: number;
  offset: number;
  summary: {
    total: number;
    admins: number;
    members: number;
    disabled: number;
  };
}

export interface AdminUserDetail {
  user: Omit<AdminUserItem, 'pendingTaskCount'>;
  stats: {
    initiatedCount: number;
    pendingTaskCount: number;
    handledCount: number;
  };
  recentTasks: Array<{
    id: string;
    instanceId: string;
    stageId: string;
    taskType: string;
    status: string;
    createdAt: string;
    handledAt: string | null;
  }>;
  auditLogs: Array<{
    id: string;
    actorId: string;
    targetType: string;
    targetId: string;
    action: string;
    beforeJson: string;
    afterJson: string;
    createdAt: string;
  }>;
}

export interface DepartmentItem {
  id: string;
  name: string;
  parentId: string | null;
  headUserId: string | null;
  headUserName: string | null;
  memberCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface UserGroupItem {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  members: Array<{
    userId: string;
    displayName: string;
    isActive: boolean;
  }>;
}
export interface AnalyticsDashboardResponse {
  overview: {
    total: number;
    completed: number;
    approved: number;
    rejected: number;
    pending: number;
    withdrawn: number;
    completionRate: number;
    approvalRate: number;
    avgDurationHours: number;
    medianDurationHours: number;
    p95DurationHours: number;
    overduePendingCount: number;
    totalReminders: number;
    webCount: number;
    gatewayCount: number;
  };
  trends: Array<{
    bucket: string;
    total: number;
    approved: number;
    rejected: number;
    pending: number;
  }>;
  templates: Array<{
    templateId: string;
    code: string;
    name: string;
    total: number;
    completed: number;
    approved: number;
    rejected: number;
    completionRate: number;
    rejectionRate: number;
  }>;
  users: Array<{
    userId: string;
    displayName: string;
    initiatedCount: number;
    handledCount: number;
    pendingCount: number;
  }>;
  stageBottlenecks: Array<{
    stageId: string;
    count: number;
    avgHours: number;
  }>;
  approverLeaderboard?: Array<{
    userId: string;
    displayName: string;
    handledCount: number;
    approvedCount: number;
    rejectedCount: number;
    avgHandleHours: number;
  }>;
  businessMetric: {
    templateId: string;
    fieldKey: string;
    count: number;
    sum: number;
    avg: number;
    max: number;
  } | null;
}

export interface SystemSettingsBundle {
  general: {
    appName: string;
  };
  approval: {
    defaultEmptyPolicy: 'admin' | 'auto_pass';
    allowWithdraw: boolean;
    requireRejectComment: boolean;
  };
  notification: {
    reminderEnabled: boolean;
    reminderCooldownHours: number;
    inAppEnabled: boolean;
  };
  file: {
    maxSizeMb: number;
    orphanRetentionHours: number;
  };
  data: {
    backupRetentionDays: number;
    lastBackupAt: string | null;
  };
  security: {
    auditRetentionDays: number;
  };
}

export interface GlobalAuditLogItem {
  id: string;
  actorId: string;
  actorName: string | null;
  targetType: string;
  targetId: string;
  action: string;
  beforeJson: string;
  afterJson: string;
  createdAt: string;
}

export interface SystemStatusResponse {
  status: string;
  version: string;
  nodeVersion: string;
  uptimeSeconds: number;
  workbench: {
    applicationId: string;
    devAuthEnabled: boolean;
    lastSyncedAt: string | null;
    registeredScopes: string[];
  };
  counts: {
    users: number;
    templates: number;
    instances: number;
    attachments: number;
  };
}

export interface TemplateVersionSummary {
  id: string;
  templateId: string;
  versionNo: number;
  publishedAt: string;
  fieldCount: number;
  stageCount: number;
  canRestoreFullDesign: boolean;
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
    if (res.status === 401) markSessionExpired(path);
    throw new ApiError(
      res.status === 401
        ? 'Workbench 会话已失效，请重新进入应用'
        : body.message || `请求失败 (${res.status})`,
      res.status,
      res.status === 401 ? 'session_expired' : 'request_failed',
    );
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export const api = {
  me: () => request<{ user: UserProfile }>('/api/me'),
  meSession: () => request<{ user: CurrentSessionProfile; devMode: boolean; logoutUrl: string }>('/api/me/session'),
  getPersonalPreferences: () => request<PersonalPreferencesSnapshot>('/api/me/preferences'),
  patchPersonalPreferences: (input: PreferencesUpdate) => request<Omit<PersonalPreferencesSnapshot, 'globalNotificationsEnabled'>>('/api/me/preferences', {
    method: 'PATCH',
    body: JSON.stringify(input),
  }),
  meAbilities: () =>
    request<{
      role: string;
      isActive: boolean;
      packedRules: Array<[string, string]>;
    }>('/api/me/abilities'),
  listUsers: () => request<{ users: DirectoryUser[] }>('/api/users'),
  listAdminUsers: (params: {
    search?: string;
    role?: string;
    status?: string;
    limit?: number;
    offset?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params.search?.trim()) qs.set('search', params.search.trim());
    if (params.role && params.role !== 'all') qs.set('role', params.role);
    if (params.status && params.status !== 'all') qs.set('status', params.status);
    if (params.limit !== undefined) qs.set('limit', String(params.limit));
    if (params.offset !== undefined) qs.set('offset', String(params.offset));
    return request<AdminUsersResponse>(`/api/admin/users?${qs.toString()}`);
  },
  getAdminUserDetail: (id: string) =>
    request<AdminUserDetail>(`/api/admin/users/${id}`),
  updateUserRole: (id: string, role: 'admin' | 'member') =>
    request<AdminUserItem>(`/api/admin/users/${id}/role`, {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    }),
  updateUserOrg: (
    id: string,
    payload: { managerId?: string | null; departmentId?: string | null },
  ) =>
    request<AdminUserDetail>(`/api/admin/users/${id}/org`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  listDepartments: () =>
    request<{ departments: DepartmentItem[] }>('/api/departments'),
  listAdminDepartments: () =>
    request<{ departments: DepartmentItem[] }>('/api/admin/departments'),
  createDepartment: (payload: {
    name: string;
    parentId?: string | null;
    headUserId?: string | null;
  }) =>
    request<DepartmentItem>('/api/admin/departments', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateDepartment: (
    id: string,
    payload: {
      name?: string;
      parentId?: string | null;
      headUserId?: string | null;
    },
  ) =>
    request<DepartmentItem>(`/api/admin/departments/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteDepartment: (id: string) =>
    request<{ ok: boolean }>(`/api/admin/departments/${id}`, {
      method: 'DELETE',
    }),
  updateUserStatus: (
    id: string,
    payload: {
      isActive: boolean;
      pendingTaskPolicy?: 'reassign' | 'cancel';
      reassignToUserId?: string;
    },
  ) =>
    request<AdminUserItem>(`/api/admin/users/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  bulkUsers: (payload: {
    userIds: string[];
    action: 'enable' | 'disable' | 'grant_admin' | 'revoke_admin';
    pendingTaskPolicy?: 'reassign' | 'cancel';
    reassignToUserId?: string;
  }) =>
    request<{ updatedCount: number }>('/api/admin/users/bulk', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  syncUsers: () =>
    request<{ syncedAt: string; totalUsers: number }>('/api/admin/users/sync', {
      method: 'POST',
    }),
  listUserGroups: () =>
    request<{ groups: UserGroupItem[] }>('/api/user-groups'),
  createUserGroup: (payload: {
    name: string;
    description?: string;
    memberIds?: string[];
  }) =>
    request<UserGroupItem>('/api/admin/user-groups', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateUserGroup: (
    id: string,
    payload: { name?: string; description?: string; memberIds?: string[] },
  ) =>
    request<UserGroupItem>(`/api/admin/user-groups/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteUserGroup: (id: string) =>
    request<{ ok: boolean }>(`/api/admin/user-groups/${id}`, {
      method: 'DELETE',
    }),
  listTemplates: () =>
    request<{ templates: PublishedTemplate[] }>('/api/templates'),
  listAdminTemplates: () =>
    request<{ templates: AdminTemplate[] }>('/api/admin/templates'),
  listTemplateVersions: (templateId: string) =>
    request<{ versions: TemplateVersionSummary[] }>(
      `/api/admin/templates/${templateId}/versions`,
    ),
  restoreTemplateVersion: (
    templateId: string,
    versionId: string,
    expectedLockVersion: number,
    mode: 'full' | 'form-only' = 'full',
  ) =>
    request<AdminTemplate>(
      `/api/admin/templates/${templateId}/versions/${versionId}/restore`,
      {
        method: 'POST',
        body: JSON.stringify({ expectedLockVersion, mode }),
      },
    ),
  saveTemplate: (payload: {
    templateId?: string;
    expectedLockVersion?: number;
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
  setTemplateLaunchPolicy: (
    templateId: string,
    policy: TemplateLaunchPolicy,
  ) =>
    request<AdminTemplate>(`/api/admin/templates/${templateId}/launch-policy`, {
      method: 'PATCH',
      body: JSON.stringify(policy),
    }),
  getAttachmentUrl: (id: string, opts?: { inline?: boolean }) =>
    opts?.inline ? `/api/attachments/${id}?inline=true` : `/api/attachments/${id}`,
  getAttachmentConfig: () =>
    request<{
      maxSizeMb: number;
      orphanRetentionHours: number;
      allowedExtensions: string[];
    }>('/api/attachments/config'),
  listAttachments: (params?: {
    scope?: 'mine' | 'all';
    status?: 'all' | 'linked' | 'orphan';
    q?: string;
    page?: number;
    pageSize?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params?.scope) qs.set('scope', params.scope);
    if (params?.status && params.status !== 'all') qs.set('status', params.status);
    if (params?.q?.trim()) qs.set('q', params.q.trim());
    if (params?.page) qs.set('page', String(params.page));
    if (params?.pageSize) qs.set('pageSize', String(params.pageSize));
    const queryStr = qs.toString();
    return request<{
      items: Array<{
        id: string;
        name: string;
        size: number;
        type: string;
        instanceId: string | null;
        instanceStatus: string | null;
        instanceTitle: string | null;
        uploaderId: string;
        uploaderName: string;
        createdAt: string;
      }>;
      total: number;
      page: number;
      pageSize: number;
      stats: {
        totalCount: number;
        totalBytes: number;
        orphanCount: number;
        orphanBytes: number;
      };
    }>(`/api/attachments${queryStr ? `?${queryStr}` : ''}`);
  },
  cleanupOrphanAttachments: (maxAgeHours?: number) =>
    request<{ deletedCount: number; freedBytes: number }>(
      '/api/attachments/cleanup',
      {
        method: 'POST',
        body: JSON.stringify(
          typeof maxAgeHours === 'number' ? { maxAgeHours } : {},
        ),
      },
    ),
  uploadAttachment: async (file: File) => {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch('/api/attachments', {
      method: 'POST',
      headers: { 'x-dev-user-id': getDevUserId() },
      body: form,
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      throw new Error(body.message || `上传失败 (${res.status})`);
    }
    return res.json() as Promise<{
      id: string;
      name: string;
      size: number;
      type: string;
    }>;
  },
  deleteAttachment: (id: string) =>
    request<{ ok: boolean }>(`/api/attachments/${id}`, { method: 'DELETE' }),
  getAnalytics: (params: {
    from?: string;
    to?: string;
    granularity?: 'day' | 'week' | 'month';
    templateId?: string;
    metricField?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params.from) qs.set('from', params.from);
    if (params.to) qs.set('to', params.to);
    if (params.granularity) qs.set('granularity', params.granularity);
    if (params.templateId && params.templateId !== 'all') {
      qs.set('templateId', params.templateId);
    }
    if (params.metricField) qs.set('metricField', params.metricField);
    return request<AnalyticsDashboardResponse>(
      `/api/admin/analytics?${qs.toString()}`,
    );
  },
  exportAnalyticsCsv: async (params: {
    from?: string;
    to?: string;
    templateId?: string;
  }) => {
    const qs = new URLSearchParams({ format: 'csv' });
    if (params.from) qs.set('from', params.from);
    if (params.to) qs.set('to', params.to);
    if (params.templateId && params.templateId !== 'all') {
      qs.set('templateId', params.templateId);
    }
    const res = await fetch(`/api/admin/analytics/export?${qs.toString()}`, {
      headers: { 'x-dev-user-id': getDevUserId() },
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      throw new Error(body.message || `导出失败 (${res.status})`);
    }
    return res.blob();
  },
  getPublicSettings: () =>
    request<{ appName: string }>('/api/settings/public'),
  getSettings: () => request<SystemSettingsBundle>('/api/admin/settings'),
  updateSettingsCategory: (
    category: keyof SystemSettingsBundle,
    patch: Record<string, unknown>,
  ) =>
    request<SystemSettingsBundle>(`/api/admin/settings/${category}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  resetSettingsCategory: (category: keyof SystemSettingsBundle) =>
    request<SystemSettingsBundle>(`/api/admin/settings/${category}/reset`, {
      method: 'POST',
    }),
  backupDatabase: () =>
    request<{ filename: string; sizeBytes: number; createdAt: string }>(
      '/api/admin/settings/backup',
      { method: 'POST' },
    ),
  listBackups: () =>
    request<{
      items: Array<{
        filename: string;
        sizeBytes: number;
        createdAt: string;
      }>;
    }>('/api/admin/system/backups'),
  getBackupDownloadUrl: (filename: string) =>
    `/api/admin/system/backups/${encodeURIComponent(filename)}`,
  pruneAuditLogs: (retentionDays?: number) =>
    request<{ deletedCount: number }>('/api/admin/settings/audit/prune', {
      method: 'POST',
      body: JSON.stringify(
        typeof retentionDays === 'number' ? { retentionDays } : {},
      ),
    }),
  listAuditLogs: (params: {
    search?: string;
    targetType?: string;
    limit?: number;
    offset?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params.search?.trim()) qs.set('search', params.search.trim());
    if (params.targetType && params.targetType !== 'all') {
      qs.set('targetType', params.targetType);
    }
    if (params.limit !== undefined) qs.set('limit', String(params.limit));
    if (params.offset !== undefined) qs.set('offset', String(params.offset));
    return request<{
      items: GlobalAuditLogItem[];
      total: number;
      limit: number;
      offset: number;
    }>(`/api/admin/audit-logs?${qs.toString()}`);
  },
  getSystemStatus: () => request<SystemStatusResponse>('/api/admin/system/status'),
  publishTemplate: (templateId: string, expectedLockVersion: number) =>
    request<{ id: string; versionNo: number; templateLockVersion: number }>(
      `/api/templates/${templateId}/publish`,
      {
        method: 'POST',
        body: JSON.stringify({ expectedLockVersion }),
      },
    ),
  getWorkbenchSummary: () =>
    request<{ todo: number; done: number; initiated: number; cc: number }>(
      '/api/approvals/summary',
    ),
  listInstances: (params: {
    scope?: string;
    templateId?: string;
    status?: string;
    search?: string;
    limit?: number;
    offset?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params.scope) qs.set('scope', params.scope);
    if (params.templateId && params.templateId !== 'all') {
      qs.set('templateId', params.templateId);
    }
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
  previewTemplateFlow: (
    templateId: string,
    payload: {
      formData: Record<string, unknown>;
      selectedApprovers?: Record<string, string[]>;
    },
  ) =>
    request<{
      stages: PreviewFlowStage[];
      status?: 'complete' | 'truncated' | 'not_simulated';
    }>(`/api/templates/${templateId}/preview-flow`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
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
  returnTask: (
    instanceId: string,
    payload: {
      taskId: string;
      targetStageId?: string;
      expectedLockVersion: number;
      expectedReopenedStageIds: string[];
      comment: string;
    },
  ) =>
    request<InstanceDetail>(`/api/approvals/${instanceId}/return`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  withdrawInstance: (instanceId: string) =>
    request<InstanceDetail>(`/api/approvals/${instanceId}/withdraw`, {
      method: 'POST',
    }),
  remindInstance: (instanceId: string) =>
    request<{ ok: boolean; remindedUserIds: string[] }>(
      `/api/approvals/${instanceId}/remind`,
      { method: 'POST' },
    ),
  batchApprove: (payload: {
    items: Array<{ instanceId: string; taskId: string }>;
    comment?: string;
  }) =>
    request<{
      results: Array<{
        instanceId: string;
        taskId: string;
        ok: boolean;
        error?: string;
      }>;
      succeededCount: number;
      failedCount: number;
    }>('/api/approvals/batch-approve', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  addComment: (instanceId: string, content: string) =>
    request<InstanceDetail>(`/api/approvals/${instanceId}/comments`, {
      method: 'POST',
      body: JSON.stringify({ content }),
    }),
  listNotifications: (
    arg:
      | boolean
      | {
          unreadOnly?: boolean;
          category?: string;
          limit?: number;
          offset?: number;
        } = false,
  ) => {
    const opts = typeof arg === 'boolean' ? { unreadOnly: arg } : arg;
    const qs = new URLSearchParams();
    qs.set('unreadOnly', opts.unreadOnly ? 'true' : 'false');
    if (opts.category && opts.category !== 'all') {
      qs.set('category', opts.category);
    }
    if (opts.limit !== undefined) qs.set('limit', String(opts.limit));
    if (opts.offset !== undefined) qs.set('offset', String(opts.offset));
    return request<{
      notifications: NotificationItem[];
      total: number;
      unreadCount: number;
      limit: number;
      offset: number;
    }>(`/api/notifications?${qs.toString()}`);
  },
  markNotificationRead: (id: string) =>
    request<{ ok: boolean }>(`/api/notifications/${id}/read`, {
      method: 'PATCH',
    }),
  markAllNotificationsRead: () =>
    request<{ ok: boolean }>('/api/notifications/read-all', { method: 'POST' }),
};
