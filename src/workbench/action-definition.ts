import type { WorkbenchRegistry } from '@basilos-ai/workbench-sdk/nestjs';
import type { ZodTypeAny } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';

/** 仅补充SDK实际路由的参数/响应声明；身份、Scope、方法和路径仍以SDK Registry为准。 */
export interface ActionDefinition {
  summary: string;
  input?: ZodTypeAny;
  inputLocation?: 'body' | 'query';
  output: ZodTypeAny;
  responseCode?: number;
}

export type ActionDefinitions = Record<string, ActionDefinition>;

export function buildActionPaths(
  registry: WorkbenchRegistry,
  definitions: ActionDefinitions,
) {
  const schemas: Record<string, object> = {};
  const paths: Record<string, Record<string, object>> = {};
  const apis = registry.getManifest().apis;
  const convert = (schema: ZodTypeAny, name: string) => {
    // 递归流程不能用refStrategy:none降级为any；引用指向OpenAPI的真实components路径。
    const converted = zodToJsonSchema(schema, {
      target: 'openApi3',
      name,
      basePath: ['#', 'components'],
      definitionPath: 'schemas',
      $refStrategy: 'root',
    }) as { $ref: string; schemas: Record<string, object> };
    Object.assign(schemas, converted.schemas);
    return {
      reference: { $ref: converted.$ref },
      schema: converted.schemas[name] as {
        properties?: Record<string, object>;
        required?: string[];
      },
    };
  };
  const error = {
    description: '参数、身份、权限、业务状态、版本冲突或执行预算错误',
    content: {
      'application/json': {
        schema: {
          type: 'object',
          properties: {
            statusCode: { type: 'integer' },
            code: { type: 'string' },
            message: { type: 'string' },
            errors: { type: 'array', items: { type: 'object' } },
          },
        },
      },
    },
  };
  for (const [id, definition] of Object.entries(definitions)) {
    const matches = apis.filter((api) => api.id === id);
    if (matches.length !== 1) throw new Error(`Action必须在SDK中唯一注册：${id}`);
    const api = matches[0];
    const name = id.replace(/[^a-zA-Z0-9_]/g, '_');
    const output = convert(definition.output, `${name}_output`);
    const method = api.method.toLowerCase();
    const operation: Record<string, unknown> = {
      operationId: id,
      summary: definition.summary,
      responses: {
        [definition.responseCode ?? (method === 'get' ? 200 : 201)]: {
          description: '成功',
          content: { 'application/json': { schema: output.reference } },
        },
        ...Object.fromEntries(
          [400, 401, 403, 404, 409, 422, 429, 503].map((status) => [status, error]),
        ),
      },
    };
    if (definition.input) {
      const input = convert(definition.input, `${name}_input`);
      if (definition.inputLocation === 'query') {
        if (!input.schema.properties) throw new Error(`查询参数必须是对象：${id}`);
        operation.parameters = Object.entries(input.schema.properties).map(
          ([key, schema]) => ({
            name: key,
            in: 'query',
            required: input.schema.required?.includes(key) ?? false,
            schema,
          }),
        );
      } else {
        operation.requestBody = {
          required: true,
          content: { 'application/json': { schema: input.reference } },
        };
      }
    }
    paths[api.path] ??= {};
    if (paths[api.path][method])
      throw new Error(`重复的SDK路由声明：${api.method} ${api.path}`);
    paths[api.path][method] = operation;
  }
  return { paths, components: { schemas } };
}
