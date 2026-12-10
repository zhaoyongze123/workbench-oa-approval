import { personalActionDefinitions } from './personal-action-definitions.js';
import { buildActionPaths } from './action-definition.js';
import { discoveryActionDefinitions } from './discovery-action-definitions.js';
import { templateDesignActionDefinitions } from './template-design-action-definitions.js';
import { WorkbenchRegistry } from '@basilos-ai/workbench-sdk/nestjs';
import { zodToJsonSchema } from 'zod-to-json-schema';
import {
  listActionSchema,
  createActionSchema,
  decideActionSchema,
  transferActionSchema,
  commentActionSchema,
  returnActionSchema,
  batchApproveActionSchema,
} from './action-schemas.js';

const object = { type: 'object', additionalProperties: true };
const text = { type: 'string' };
const nullableText = { type: 'string', nullable: true };
const instanceSchema = {
  ...object,
  required: ['id', 'templateId', 'requesterId', 'status', 'formData'],
  properties: {
    id: text,
    templateId: text,
    templateVersionId: text,
    requesterId: text,
    status: {
      type: 'string',
      enum: ['draft', 'pending', 'approved', 'rejected', 'withdrawn'],
    },
    currentStageId: nullableText,
    formData: object,
    lockVersion: { type: 'integer' },
    createdAt: text,
    updatedAt: text,
  },
};
const taskSchema = {
  ...object,
  required: ['id', 'instanceId', 'stageId', 'assigneeId', 'status'],
  properties: {
    id: text,
    instanceId: text,
    stageId: text,
    assigneeId: text,
    status: text,
    taskType: text,
    comment: nullableText,
    decision: nullableText,
    dueAt: nullableText,
    createdAt: text,
    handledAt: nullableText,
  },
};
const taskArray = { type: 'array', items: taskSchema };
const templateSchema = {
  ...object,
  required: ['id', 'versionId', 'name', 'versionNo', 'formSchema', 'uiSchema'],
  properties: {
    id: text,
    versionId: text,
    name: text,
    description: text,
    category: text,
    versionNo: { type: 'integer' },
    formSchema: object,
    uiSchema: object,
    flowSchemaVersion: { type: 'integer' },
    flowRules: object,
    launchPolicy: object,
  },
};
const detail = {
  type: 'object',
  required: ['instance', 'tasks', 'comments', 'auditLogs'],
  properties: {
    instance: instanceSchema,
    tasks: taskArray,
    comments: {
      type: 'array',
      items: {
        ...object,
        required: ['id', 'instanceId', 'authorId', 'content'],
        properties: {
          id: text,
          instanceId: text,
          authorId: text,
          content: text,
          createdAt: text,
        },
      },
    },
    auditLogs: {
      type: 'array',
      items: {
        ...object,
        required: ['id', 'actorId', 'action', 'channel', 'payload'],
        properties: {
          id: text,
          actorId: text,
          action: text,
          channel: text,
          payload: object,
          createdAt: text,
        },
      },
    },
  },
};
const errorResponse = {
  description: '身份、业务权限、参数或并发错误',
  content: {
    'application/json': {
      schema: {
        type: 'object',
        properties: {
          statusCode: { type: 'integer' },
          message: { type: 'string' },
          errors: { type: 'array', items: object },
        },
      },
    },
  },
};

/** 参数直接来自运行时 Zod；路由、Scope、身份仍由 SDK registry 的装饰器扫描确定。 */
export function buildOaOpenApiContract(
  registry: WorkbenchRegistry,
  version = 'oa.approval.v1',
) {
  const json = (schema: object) => ({
    description: '成功',
    content: { 'application/json': { schema } },
  });
  const id = {
    name: 'id',
    in: 'path',
    required: true,
    schema: { type: 'string', minLength: 1 },
  };
  const body = (schema: Parameters<typeof zodToJsonSchema>[0]) => ({
    required: true,
    content: {
      'application/json': {
        schema: zodToJsonSchema(schema, { target: 'openApi3', $refStrategy: 'none' }),
      },
    },
  });
  const operation = (
    operationId: string,
    summary: string,
    method: 'get' | 'post',
    extras: object = {},
  ) => ({
    operationId,
    summary,
    responses: {
      [method === 'get' ? '200' : '201']: json(detail),
      '400': errorResponse,
      '401': errorResponse,
      '403': errorResponse,
      '404': errorResponse,
      '409': errorResponse,
      '503': errorResponse,
    },
    ...extras,
  });
  const paths = {
    '/api/actions/personal/context': {
      get: operation(
        'oa.context.get',
        '读取当前委托成员的平台身份、OA组织与本人业务偏好',
        'get',
        {
          responses: {
            '200': json({
              type: 'object',
              required: ['user', 'preferences', 'globalNotificationsEnabled'],
              properties: {
                user: {
                  type: 'object',
                  required: [
                    'id',
                    'workbenchUserId',
                    'displayName',
                    'email',
                    'department',
                    'managerDisplayName',
                    'userGroupNames',
                    'role',
                    'isActive',
                    'platformActive',
                  ],
                  additionalProperties: false,
                  properties: {
                    id: text,
                    workbenchUserId: text,
                    displayName: text,
                    email: text,
                    department: text,
                    managerDisplayName: nullableText,
                    userGroupNames: { type: 'array', items: text },
                    role: { type: 'string', enum: ['admin', 'member'] },
                    isActive: { type: 'boolean' },
                    platformActive: { type: 'boolean' },
                  },
                },
                preferences: {
                  type: 'object',
                  required: [
                    'notifications',
                    'commonComments',
                    'defaultWorkbench',
                    'favoriteTemplateIds',
                  ],
                  additionalProperties: false,
                  properties: {
                    notifications: {
                      type: 'object',
                      required: ['task', 'result', 'cc', 'reminder'],
                      additionalProperties: false,
                      properties: {
                        task: { type: 'boolean' },
                        result: { type: 'boolean' },
                        cc: { type: 'boolean' },
                        reminder: { type: 'boolean' },
                      },
                    },
                    commonComments: {
                      type: 'array',
                      items: { type: 'string', minLength: 1, maxLength: 120 },
                      maxItems: 8,
                    },
                    defaultWorkbench: {
                      type: 'string',
                      enum: ['todo', 'all', 'initiated'],
                    },
                    favoriteTemplateIds: {
                      type: 'array',
                      items: { type: 'string', minLength: 1 },
                      maxItems: 100,
                    },
                  },
                },
                preferencesDigest: { type: 'string', pattern: '^[a-f0-9]{64}
              },
            }),
            '400': errorResponse,
            '401': errorResponse,
            '403': errorResponse,
            '503': errorResponse,
          },
        },
      ),
    },
    '/api/actions/approvals/templates': {
      get: operation('oa.template.list', '列出当前成员可用的审批模板', 'get', {
        responses: {
          '200': json({
            type: 'object',
            required: ['templates'],
            properties: { templates: { type: 'array', items: templateSchema } },
          }),
          '401': errorResponse,
          '403': errorResponse,
          '503': errorResponse,
        },
      }),
    },
    '/api/actions/approvals': {
      get: operation('oa.approval.list', '分页查询当前成员可见审批与待办', 'get', {
        parameters: Object.entries(listActionSchema.shape).map(([name, schema]) => ({
          name,
          in: 'query',
          schema: zodToJsonSchema(schema, { target: 'openApi3', $refStrategy: 'none' }),
        })),
        responses: {
          '200': json({
            type: 'object',
            required: ['items', 'total', 'limit', 'offset', 'todoTasks'],
            properties: {
              items: { type: 'array', items: instanceSchema },
              total: { type: 'integer' },
              limit: { type: 'integer' },
              offset: { type: 'integer' },
              todoTasks: taskArray,
            },
          }),
          '400': errorResponse,
          '401': errorResponse,
          '403': errorResponse,
          '503': errorResponse,
        },
      }),
      post: operation('oa.approval.create', '发起审批，建议携带稳定幂等键', 'post', {
        requestBody: body(createActionSchema),
        parameters: [
          {
            name: 'Idempotency-Key',
            in: 'header',
            schema: { type: 'string', minLength: 1, maxLength: 128 },
          },
        ],
      }),
    },
    '/api/actions/approvals/summary': {
      get: operation('oa.workbench.summary', '读取本人工作台摘要', 'get', {
        parameters: [],
        responses: {
          '200': json({
            type: 'object',
            required: ['todo', 'done', 'initiated', 'cc', 'unreadNotifications'],
            additionalProperties: false,
            properties: {
              todo: { type: 'integer', minimum: 0 },
              done: { type: 'integer', minimum: 0 },
              initiated: { type: 'integer', minimum: 0 },
              cc: { type: 'integer', minimum: 0 },
              unreadNotifications: { type: 'integer', minimum: 0 },
            },
          }),
          '400': errorResponse,
          '401': errorResponse,
          '403': errorResponse,
          '503': errorResponse,
        },
      }),
    },
    '/api/actions/approvals/{id}': {
      get: operation('oa.approval.get', '读取可见审批详情', 'get', { parameters: [id] }),
    },
    '/api/actions/approvals/{id}/decide': {
      post: operation('oa.approval.decide', '审批同意或驳回', 'post', {
        parameters: [id],
        requestBody: body(decideActionSchema),
      }),
    },
    '/api/actions/approvals/{id}/transfer': {
      post: operation('oa.approval.transfer', '转交当前成员待办', 'post', {
        parameters: [id],
        requestBody: body(transferActionSchema),
      }),
    },
    '/api/actions/approvals/{id}/withdraw': {
      post: operation('oa.approval.withdraw', '发起人撤回审批', 'post', {
        parameters: [id],
      }),
    },
    '/api/actions/approvals/batch-approve': {
      post: operation('oa.approval.batch-approve', '批量同意待办审批', 'post', {
        requestBody: body(batchApproveActionSchema),
      }),
    },
    '/api/actions/approvals/{id}/return': {
      post: operation('oa.approval.return', '退回到已处理节点并重新提交', 'post', {
        parameters: [id],
        requestBody: body(returnActionSchema),
      }),
    },
    '/api/actions/approvals/{id}/remind': {
      post: operation('oa.approval.remind', '发起人催办当前待办', 'post', {
        parameters: [id],
      }),
    },
    '/api/actions/approvals/{id}/comments': {
      post: operation('oa.approval.comment', '在可见审批单发表评论', 'post', {
        parameters: [id],
        requestBody: body(commentActionSchema),
      }),
    },
    '/integration/users/{workbenchUserId}': {
      put: {
        operationId: 'users.sync',
        summary: '同步 Workbench 成员资料与平台状态',
        parameters: [
          {
            name: 'workbenchUserId',
            in: 'path',
            required: true,
            schema: { type: 'string' },
          },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['active', 'version'],
                properties: {
                  active: { type: 'boolean' },
                  version: { type: 'string', pattern: '^[1-9][0-9]*$' },
                  profile: {
                    type: 'object',
                    properties: {
                      displayName: { type: 'string', nullable: true },
                      email: { type: 'string', nullable: true },
                    },
                    additionalProperties: true,
                  },
                },
              },
            },
          },
        },
        responses: {
          '204': { description: '成员资料已接收并持久化' },
          '400': { description: '请求格式无效' },
          '401': { description: '平台身份验证失败' },
          '403': { description: '平台身份或 users.sync 权限不匹配' },
          '503': { description: '暂时无法验证平台身份' },
        },
      },
    },
  };
  const extended = buildActionPaths(registry, {
    ...personalActionDefinitions,
    ...discoveryActionDefinitions,
    ...templateDesignActionDefinitions,
  });
  for (const [route, methods] of Object.entries(extended.paths)) {
    if (Object.hasOwn(paths, route))
      throw new Error(`扩展契约不得覆盖既有路由：${route}`);
    Object.assign(paths, { [route]: methods });
  }
  return registry.openApi({
    openapi: '3.0.3',
    info: { title: 'OA Approval Agent API', version },
    paths,
    components: extended.components,
  });
}
 },
                globalNotificationsEnabled: { type: 'boolean' },
              },
            }),
            '400': errorResponse,
            '401': errorResponse,
            '403': errorResponse,
            '503': errorResponse,
          },
        },
      ),
    },
    '/api/actions/approvals/templates': {
      get: operation('oa.template.list', '列出当前成员可用的审批模板', 'get', {
        responses: {
          '200': json({
            type: 'object',
            required: ['templates'],
            properties: { templates: { type: 'array', items: templateSchema } },
          }),
          '401': errorResponse,
          '403': errorResponse,
          '503': errorResponse,
        },
      }),
    },
    '/api/actions/approvals': {
      get: operation('oa.approval.list', '分页查询当前成员可见审批与待办', 'get', {
        parameters: Object.entries(listActionSchema.shape).map(([name, schema]) => ({
          name,
          in: 'query',
          schema: zodToJsonSchema(schema, { target: 'openApi3', $refStrategy: 'none' }),
        })),
        responses: {
          '200': json({
            type: 'object',
            required: ['items', 'total', 'limit', 'offset', 'todoTasks'],
            properties: {
              items: { type: 'array', items: instanceSchema },
              total: { type: 'integer' },
              limit: { type: 'integer' },
              offset: { type: 'integer' },
              todoTasks: taskArray,
            },
          }),
          '400': errorResponse,
          '401': errorResponse,
          '403': errorResponse,
          '503': errorResponse,
        },
      }),
      post: operation('oa.approval.create', '发起审批，建议携带稳定幂等键', 'post', {
        requestBody: body(createActionSchema),
        parameters: [
          {
            name: 'Idempotency-Key',
            in: 'header',
            schema: { type: 'string', minLength: 1, maxLength: 128 },
          },
        ],
      }),
    },
    '/api/actions/approvals/summary': {
      get: operation('oa.workbench.summary', '读取本人工作台摘要', 'get', {
        parameters: [],
        responses: {
          '200': json({
            type: 'object',
            required: ['todo', 'done', 'initiated', 'cc', 'unreadNotifications'],
            additionalProperties: false,
            properties: {
              todo: { type: 'integer', minimum: 0 },
              done: { type: 'integer', minimum: 0 },
              initiated: { type: 'integer', minimum: 0 },
              cc: { type: 'integer', minimum: 0 },
              unreadNotifications: { type: 'integer', minimum: 0 },
            },
          }),
          '400': errorResponse,
          '401': errorResponse,
          '403': errorResponse,
          '503': errorResponse,
        },
      }),
    },
    '/api/actions/approvals/{id}': {
      get: operation('oa.approval.get', '读取可见审批详情', 'get', { parameters: [id] }),
    },
    '/api/actions/approvals/{id}/decide': {
      post: operation('oa.approval.decide', '审批同意或驳回', 'post', {
        parameters: [id],
        requestBody: body(decideActionSchema),
      }),
    },
    '/api/actions/approvals/{id}/transfer': {
      post: operation('oa.approval.transfer', '转交当前成员待办', 'post', {
        parameters: [id],
        requestBody: body(transferActionSchema),
      }),
    },
    '/api/actions/approvals/{id}/withdraw': {
      post: operation('oa.approval.withdraw', '发起人撤回审批', 'post', {
        parameters: [id],
      }),
    },
    '/api/actions/approvals/batch-approve': {
      post: operation('oa.approval.batch-approve', '批量同意待办审批', 'post', {
        requestBody: body(batchApproveActionSchema),
      }),
    },
    '/api/actions/approvals/{id}/return': {
      post: operation('oa.approval.return', '退回到已处理节点并重新提交', 'post', {
        parameters: [id],
        requestBody: body(returnActionSchema),
      }),
    },
    '/api/actions/approvals/{id}/remind': {
      post: operation('oa.approval.remind', '发起人催办当前待办', 'post', {
        parameters: [id],
      }),
    },
    '/api/actions/approvals/{id}/comments': {
      post: operation('oa.approval.comment', '在可见审批单发表评论', 'post', {
        parameters: [id],
        requestBody: body(commentActionSchema),
      }),
    },
    '/integration/users/{workbenchUserId}': {
      put: {
        operationId: 'users.sync',
        summary: '同步 Workbench 成员资料与平台状态',
        parameters: [
          {
            name: 'workbenchUserId',
            in: 'path',
            required: true,
            schema: { type: 'string' },
          },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['active', 'version'],
                properties: {
                  active: { type: 'boolean' },
                  version: { type: 'string', pattern: '^[1-9][0-9]*$' },
                  profile: {
                    type: 'object',
                    properties: {
                      displayName: { type: 'string', nullable: true },
                      email: { type: 'string', nullable: true },
                    },
                    additionalProperties: true,
                  },
                },
              },
            },
          },
        },
        responses: {
          '204': { description: '成员资料已接收并持久化' },
          '400': { description: '请求格式无效' },
          '401': { description: '平台身份验证失败' },
          '403': { description: '平台身份或 users.sync 权限不匹配' },
          '503': { description: '暂时无法验证平台身份' },
        },
      },
    },
  };
  const extended = buildActionPaths(registry, {
    ...discoveryActionDefinitions,
    ...templateDesignActionDefinitions,
  });
  for (const [route, methods] of Object.entries(extended.paths)) {
    if (Object.hasOwn(paths, route))
      throw new Error(`扩展契约不得覆盖既有路由：${route}`);
    Object.assign(paths, { [route]: methods });
  }
  return registry.openApi({
    openapi: '3.0.3',
    info: { title: 'OA Approval Agent API', version },
    paths,
    components: extended.components,
  });
}
