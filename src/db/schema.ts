import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

export const users = sqliteTable(
  'users',
  {
    id: text('id').primaryKey(),
    workbenchUserId: text('workbench_user_id').notNull().unique(),
    displayName: text('display_name').notNull(),
    email: text('email').notNull().default(''),
    department: text('department').notNull().default(''),
    departmentId: text('department_id'),
    role: text('role').notNull().default('member'),
    roleSource: text('role_source').notNull().default('bootstrap'),
    isActive: integer('is_active').notNull().default(1),
    platformActive: integer('platform_active').notNull().default(1),
    managerId: text('manager_id'),
    syncVersion: integer('sync_version').notNull().default(0),
    workbenchSyncVersion: text('workbench_sync_version').notNull().default('0'),
    lastSyncedAt: text('last_synced_at'),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('idx_users_active_display_id').on(
      table.isActive,
      table.platformActive,
      table.displayName,
      table.id,
    ),
    index('idx_users_department_active_display_id').on(
      table.departmentId,
      table.isActive,
      table.platformActive,
      table.displayName,
      table.id,
    ),
    index('idx_users_manager_active_display_id').on(
      table.managerId,
      table.isActive,
      table.platformActive,
      table.displayName,
      table.id,
    ),
  ],
);

export const departments = sqliteTable(
  'departments',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull().unique(),
    parentId: text('parent_id'),
    headUserId: text('head_user_id'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [index('idx_departments_parent').on(table.parentId)],
);

export const userGroups = sqliteTable('user_groups', {
  id: text('id').primaryKey(),
  name: text('name').notNull().unique(),
  description: text('description').notNull().default(''),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const userGroupMembers = sqliteTable(
  'user_group_members',
  {
    id: text('id').primaryKey(),
    groupId: text('group_id')
      .notNull()
      .references(() => userGroups.id),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    addedAt: text('added_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_group_member').on(table.groupId, table.userId),
    index('idx_group_member_user').on(table.userId),
  ],
);

export const approvalTemplates = sqliteTable(
  'approval_templates',
  {
    id: text('id').primaryKey(),
    code: text('code').notNull().unique(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    category: text('category').notNull().default('通用'),
    enabled: integer('enabled').notNull().default(1),
    launchPolicyJson: text('launch_policy_json').notNull().default('{"mode":"all"}'),
    status: text('status').notNull().default('draft'),
    draftFormSchemaJson: text('draft_form_schema_json').notNull(),
    draftUiSchemaJson: text('draft_ui_schema_json').notNull().default('{}'),
    draftFlowConfigJson: text('draft_flow_config_json').notNull(),
    latestVersionNo: integer('latest_version_no').notNull().default(0),
    lockVersion: integer('lock_version').notNull().default(0),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('idx_templates_status_enabled_name_id').on(
      table.status,
      table.enabled,
      table.name,
      table.id,
    ),
  ],
);

export const approvalTemplateVersions = sqliteTable(
  'approval_template_versions',
  {
    id: text('id').primaryKey(),
    templateId: text('template_id')
      .notNull()
      .references(() => approvalTemplates.id),
    versionNo: integer('version_no').notNull(),
    formSchemaJson: text('form_schema_json').notNull(),
    uiSchemaJson: text('ui_schema_json').notNull().default('{}'),
    flowSchemaVersion: integer('flow_schema_version').notNull().default(1),
    flowRulesJson: text('flow_rules_json').notNull(),
    bpmnXml: text('bpmn_xml').notNull(),
    designSnapshotJson: text('design_snapshot_json'),
    publishedAt: text('published_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_template_version').on(table.templateId, table.versionNo),
  ],
);

export const approvalInstances = sqliteTable(
  'approval_instances',
  {
    id: text('id').primaryKey(),
    templateId: text('template_id')
      .notNull()
      .references(() => approvalTemplates.id),
    templateVersionId: text('template_version_id')
      .notNull()
      .references(() => approvalTemplateVersions.id),
    requesterId: text('requester_id')
      .notNull()
      .references(() => users.id),
    idempotencyKey: text('idempotency_key'),
    idempotencyPayloadHash: text('idempotency_payload_hash'),
    status: text('status').notNull(), // pending | approved | rejected | withdrawn
    currentStageId: text('current_stage_id'),
    currentActivationId: text('current_activation_id'),
    formDataJson: text('form_data_json').notNull(),
    bpmnStateJson: text('bpmn_state_json').notNull(),
    lockVersion: integer('lock_version').notNull().default(0),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('idx_instances_requester_status_created').on(
      table.requesterId,
      table.status,
      table.createdAt,
    ),
    uniqueIndex('uq_instances_requester_idempotency').on(
      table.requesterId,
      table.idempotencyKey,
    ),
  ],
);

export const approvalTasks = sqliteTable(
  'approval_tasks',
  {
    id: text('id').primaryKey(),
    instanceId: text('instance_id')
      .notNull()
      .references(() => approvalInstances.id),
    stageId: text('stage_id').notNull(),
    assigneeId: text('assignee_id')
      .notNull()
      .references(() => users.id),
    taskType: text('task_type').notNull().default('approval'), // approval | handling
    activationId: text('activation_id'),
    stepOrder: integer('step_order').notNull().default(0),
    dueAt: text('due_at'),
    remindedAt: text('reminded_at'),
    remindCount: integer('remind_count').notNull().default(0),
    status: text('status').notNull(), // pending | approved | rejected | canceled | transferred
    decision: text('decision'),
    comment: text('comment'),
    transferredFrom: text('transferred_from'),
    createdAt: text('created_at').notNull(),
    handledAt: text('handled_at'),
  },
  (table) => [
    index('idx_tasks_assignee_status').on(table.assigneeId, table.status),
    index('idx_tasks_instance_stage').on(table.instanceId, table.stageId),
  ],
);

export const approvalWorkflowCheckpoints = sqliteTable(
  'approval_workflow_checkpoints',
  {
    id: text('id').primaryKey(),
    instanceId: text('instance_id')
      .notNull()
      .references(() => approvalInstances.id),
    parentActivationId: text('parent_activation_id'),
    stateJson: text('state_json').notNull(),
    waitingStageIdsJson: text('waiting_stage_ids_json').notNull(),
    selectedApproversJson: text('selected_approvers_json').notNull().default('{}'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('idx_workflow_checkpoints_instance_created').on(
      table.instanceId,
      table.createdAt,
    ),
  ],
);

export const approvalComments = sqliteTable(
  'approval_comments',
  {
    id: text('id').primaryKey(),
    instanceId: text('instance_id')
      .notNull()
      .references(() => approvalInstances.id),
    authorId: text('author_id')
      .notNull()
      .references(() => users.id),
    content: text('content').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [index('idx_comments_instance').on(table.instanceId, table.createdAt)],
);

export const notifications = sqliteTable(
  'notifications',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    instanceId: text('instance_id')
      .notNull()
      .references(() => approvalInstances.id),
    type: text('type').notNull(),
    title: text('title').notNull(),
    content: text('content').notNull(),
    isRead: integer('is_read').notNull().default(0),
    deliveryVisible: integer('delivery_visible').notNull().default(1),
    dedupeKey: text('dedupe_key'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('idx_notifications_user_read_created').on(
      table.userId,
      table.isRead,
      table.createdAt,
    ),
    uniqueIndex('uq_notifications_dedupe').on(table.userId, table.dedupeKey),
  ],
);

export const auditLogs = sqliteTable(
  'audit_logs',
  {
    id: text('id').primaryKey(),
    instanceId: text('instance_id')
      .notNull()
      .references(() => approvalInstances.id),
    actorId: text('actor_id')
      .notNull()
      .references(() => users.id),
    channel: text('channel').notNull(), // web | gateway
    action: text('action').notNull(),
    payloadJson: text('payload_json').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [index('idx_audit_instance_created').on(table.instanceId, table.createdAt)],
);

export const permissionAuditLogs = sqliteTable(
  'permission_audit_logs',
  {
    id: text('id').primaryKey(),
    actorId: text('actor_id')
      .notNull()
      .references(() => users.id),
    targetType: text('target_type').notNull(),
    targetId: text('target_id').notNull(),
    action: text('action').notNull(),
    beforeJson: text('before_json').notNull().default('{}'),
    afterJson: text('after_json').notNull().default('{}'),
    createdAt: text('created_at').notNull(),
  },
  (table) => [index('idx_perm_audit_created').on(table.createdAt)],
);

export const attachments = sqliteTable(
  'attachments',
  {
    id: text('id').primaryKey(),
    instanceId: text('instance_id').references(() => approvalInstances.id),
    uploaderId: text('uploader_id')
      .notNull()
      .references(() => users.id),
    originalName: text('original_name').notNull(),
    storageKey: text('storage_key').notNull().unique(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [index('idx_attachments_instance').on(table.instanceId)],
);

export const systemSettings = sqliteTable('system_settings', {
  key: text('key').primaryKey(),
  category: text('category').notNull(),
  valueJson: text('value_json').notNull(),
  updatedBy: text('updated_by'),
  updatedAt: text('updated_at').notNull(),
});

// 个人偏好按本地用户 ID 隔离；JSON 字段仅承载用户可编辑的业务选择。
export const userPreferences = sqliteTable('user_preferences', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id),
  notificationPreferencesJson: text('notification_preferences_json').notNull(),
  commonCommentsJson: text('common_comments_json').notNull(),
  defaultWorkbench: text('default_workbench').notNull(),
  favoriteTemplateIdsJson: text('favorite_template_ids_json').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const workbenchEventOutbox = sqliteTable(
  'workbench_event_outbox',
  {
    id: text('id').primaryKey(),
    eventKey: text('event_key').notNull(),
    version: integer('version').notNull().default(1),
    idempotencyKey: text('idempotency_key').notNull().unique(),
    occurredAt: text('occurred_at').notNull(),
    payloadJson: text('payload_json').notNull(),
    status: text('status').notNull().default('pending'), // pending | published | failed
    attempts: integer('attempts').notNull().default(0),
    nextRetryAt: text('next_retry_at'),
    platformEventId: text('platform_event_id'),
    acceptedAt: text('accepted_at'),
    lastError: text('last_error'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('idx_workbench_event_outbox_status_retry').on(
      table.status,
      table.nextRetryAt,
    ),
  ],
);
