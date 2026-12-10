// Shared configured SDK scope names; not a statement of the caller's platform grants.
export const OA_SCOPE_NAMES = {
            'oa:read': '读取审批模板、审批单与待办任务',
            'oa:write': '发起、审批、转交、撤回与评论审批单',
            'users.sync': '同步成员资料',
            'oa:org:admin:read': '查询授权账号管理摘要',
            'oa:org:admin:role': '确认后变更OA管理员角色',
            'oa:org:admin:write': '确认后修改OA组织、用户组及成员归属',
            'oa:org:admin:status': '确认后变更OA账号状态及承接待办',
            'oa:org:read': '搜索审批所需人员、部门与用户组',
            'oa:template:read': '查询模板摘要、配置与版本',
            'oa:template:design': '设计、校验和模拟审批模板草稿',
            'oa:template:publish': '发布及管理正式模板生效状态',
            'oa:analytics:read': '读取经授权的OA业务统计',
            'oa:settings:read': '读取系统业务配置',
            'oa:settings:write': '确认后修改系统业务配置',
            'oa:audit:read': '查询授权审计元信息',
            'oa:system:read': '读取脱敏系统运行状态',
} as const;
