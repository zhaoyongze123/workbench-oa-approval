const ACTION_LABELS: Record<string, string> = {
  enable_user: '启用用户',
  disable_user: '停用用户',
  grant_admin: '授予管理员',
  revoke_admin: '撤销管理员',
  bulk_enable: '批量启用用户',
  bulk_disable: '批量停用用户',
  bulk_grant_admin: '批量授予管理员',
  bulk_revoke_admin: '批量撤销管理员',
  sync_users: '同步通讯录用户',
  create_group: '创建用户组',
  update_group: '更新用户组',
  delete_group: '删除用户组',
  create_user_group: '创建用户组',
  update_user_group: '更新用户组',
  delete_user_group: '删除用户组',
  update_launch_policy: '配置模板发起权限',
  set_launch_policy: '配置模板发起权限',
  update_template_launch_policy: '配置模板发起权限',
  update_settings_general: '更新通用设置',
  update_settings_approval: '更新审批规则设置',
  update_settings_notification: '更新通知催办设置',
  update_settings_file: '更新附件策略设置',
  update_settings_data: '更新数据备份设置',
  backup_database: '执行数据库备份',
};

const TARGET_TYPE_LABELS: Record<string, string> = {
  user: '用户',
  user_group: '用户组',
  template: '审批模板',
  settings: '系统设置',
  database: '数据库',
};

const SETTINGS_CATEGORY_LABELS: Record<string, string> = {
  general: '通用配置',
  approval: '审批规则',
  notification: '通知催办',
  file: '附件策略',
  data: '数据备份',
};

const TASK_STATUS_LABELS: Record<string, string> = {
  pending: '待处理',
  approved: '已同意',
  rejected: '已驳回',
  cancelled: '已取消',
  transferred: '已转交',
};

const TASK_TYPE_LABELS: Record<string, string> = {
  approval: '审批',
  handling: '办理',
  cc: '抄送',
};

export interface AuditLookupMaps {
  users?: Map<string, string>;
  groups?: Map<string, string>;
  templates?: Map<string, string>;
}

export function formatAuditAction(action: string): string {
  return ACTION_LABELS[action] ?? action;
}

export function formatAuditTarget(
  targetType: string,
  targetId: string,
  lookup?: AuditLookupMaps,
): string {
  const typeLabel = TARGET_TYPE_LABELS[targetType] ?? '对象';
  if (targetType === 'user') {
    const name = lookup?.users?.get(targetId);
    return name ? `${typeLabel} · ${name}` : typeLabel;
  }
  if (targetType === 'user_group') {
    const name = lookup?.groups?.get(targetId);
    return name ? `${typeLabel} · ${name}` : typeLabel;
  }
  if (targetType === 'template') {
    const name = lookup?.templates?.get(targetId);
    return name ? `${typeLabel} · ${name}` : typeLabel;
  }
  if (targetType === 'settings') {
    const cat = SETTINGS_CATEGORY_LABELS[targetId] ?? targetId;
    return `${typeLabel} · ${cat}`;
  }
  return typeLabel;
}

function safeParseRecord(raw?: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

export function formatAuditDetail(
  action: string,
  afterJson?: string | null,
): string {
  const after = safeParseRecord(afterJson);
  if (!after) return '已完成操作';

  if (action === 'enable_user' || action === 'disable_user') {
    const active = after.isActive === true ? '正常' : '已停用';
    const policy =
      after.pendingTaskPolicy === 'reassign'
        ? '，待办已转交'
        : after.pendingTaskPolicy === 'cancel'
          ? '，待办已取消'
          : '';
    return `账号状态变更为「${active}」${policy}`;
  }

  if (action === 'grant_admin' || action === 'revoke_admin') {
    return `系统身份变更为「${after.role === 'admin' ? '管理员' : '普通用户'}」`;
  }

  if (action.includes('launch_policy')) {
    if (after.mode === 'all') return '可见范围调整为「全员可发起」';
    const uCount = Array.isArray(after.allowedUserIds)
      ? after.allowedUserIds.length
      : 0;
    const gCount = Array.isArray(after.allowedGroupIds)
      ? after.allowedGroupIds.length
      : 0;
    return `可见范围调整为指定范围（${uCount} 名成员 / ${gCount} 个用户组）`;
  }

  if (action.includes('user_group')) {
    const name = typeof after.name === 'string' ? `「${after.name}」` : '';
    const count = Array.isArray(after.memberIds)
      ? `，成员 ${after.memberIds.length} 人`
      : '';
    return `用户组${name}${count}`.trim() || '更新用户组配置';
  }

  if (action === 'backup_database') {
    return typeof after.filename === 'string'
      ? `已生成备份文件（${after.filename}）`
      : '已完成数据库一致性备份';
  }

  if (action.startsWith('update_settings_')) {
    const parts: string[] = [];
    if (typeof after.appName === 'string') {
      parts.push(`应用名称：${after.appName}`);
    }
    if (typeof after.locale === 'string') {
      parts.push(`语言：${after.locale === 'zh-CN' ? '简体中文' : 'English'}`);
    }
    if (typeof after.allowWithdraw === 'boolean') {
      parts.push(`允许撤回：${after.allowWithdraw ? '是' : '否'}`);
    }
    if (typeof after.reminderEnabled === 'boolean') {
      parts.push(`自动催办：${after.reminderEnabled ? '开启' : '关闭'}`);
    }
    if (typeof after.maxSizeMb === 'number') {
      parts.push(`单文件上限：${after.maxSizeMb} MB`);
    }
    return parts.length > 0 ? parts.join('；') : '已更新系统配置';
  }

  return '已记录配置变更';
}

export function formatTaskStatus(status: string): string {
  return TASK_STATUS_LABELS[status] ?? status;
}

export function formatTaskType(taskType: string): string {
  return TASK_TYPE_LABELS[taskType] ?? taskType;
}
