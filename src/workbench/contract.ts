import { WorkbenchRegistry } from '@basilos-ai/workbench-sdk/nestjs';

const CONTRACT_VERSION = 'oa.approval.v1';

export function buildOaOpenApiContract(registry: WorkbenchRegistry) {
  const jsonResponse = (description: string) => ({
    description,
    content: { 'application/json': { schema: { type: 'object' } } },
  });

  return registry.openApi({
    openapi: '3.0.3',
    info: { title: 'OA Approval Agent API', version: CONTRACT_VERSION },
    paths: {
      '/api/actions/approvals/templates': {
        get: {
          operationId: 'oa.template.list',
          summary: '列出可用审批模板',
          responses: { '200': jsonResponse('审批模板列表') },
        },
      },
      '/api/actions/approvals': {
        get: {
          operationId: 'oa.approval.list',
          summary: '查询审批单列表与待办任务',
          parameters: [
            { name: 'scope', in: 'query', schema: { type: 'string' } },
            { name: 'status', in: 'query', schema: { type: 'string' } },
            { name: 'limit', in: 'query', schema: { type: 'integer' } },
            { name: 'offset', in: 'query', schema: { type: 'integer' } },
          ],
          responses: { '200': jsonResponse('分页审批单列表') },
        },
        post: {
          operationId: 'oa.approval.create',
          summary: '发起审批单',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['templateId', 'formData'],
                  properties: {
                    templateId: { type: 'string' },
                    formData: { type: 'object' },
                    idempotencyKey: { type: 'string' },
                  },
                },
              },
            },
          },
          responses: { '201': jsonResponse('新建审批单详情') },
        },
      },
      '/api/actions/approvals/{id}': {
        get: {
          operationId: 'oa.approval.get',
          summary: '查看审批单详情',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          ],
          responses: { '200': jsonResponse('审批单详情') },
        },
      },
      '/api/actions/approvals/{id}/decide': {
        post: {
          operationId: 'oa.approval.decide',
          summary: '审批同意或驳回',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['taskId', 'decision'],
                  properties: {
                    taskId: { type: 'string' },
                    decision: { type: 'string', enum: ['approved', 'rejected'] },
                    comment: { type: 'string' },
                  },
                },
              },
            },
          },
          responses: { '201': jsonResponse('审批后详情') },
        },
      },
      '/api/actions/approvals/{id}/transfer': {
        post: {
          operationId: 'oa.approval.transfer',
          summary: '转交审批任务',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['taskId', 'targetUserId'],
                  properties: {
                    taskId: { type: 'string' },
                    targetUserId: { type: 'string' },
                    comment: { type: 'string' },
                  },
                },
              },
            },
          },
          responses: { '201': jsonResponse('转交后详情') },
        },
      },
      '/api/actions/approvals/{id}/withdraw': {
        post: {
          operationId: 'oa.approval.withdraw',
          summary: '发起人撤回审批单',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          ],
          responses: { '201': jsonResponse('撤回后详情') },
        },
      },
      '/api/actions/approvals/{id}/comments': {
        post: {
          operationId: 'oa.approval.comment',
          summary: '添加审批评论',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['content'],
                  properties: { content: { type: 'string' } },
                },
              },
            },
          },
          responses: { '201': jsonResponse('评论后详情') },
        },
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
    },
  });
}
