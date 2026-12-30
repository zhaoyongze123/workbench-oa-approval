import type { WorkbenchRegistry } from '@basilos-ai/workbench-sdk/nestjs';
import type { ZodTypeAny } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';

/** 仅补充SDK实际路由的参数/响应声明；身份、Scope、方法和路径仍以SDK Registry为准。 */
interface ActionDefinition {
  summary: string;
  input?: ZodTypeAny;
  inputLocation?: 'body' | 'query';
  output: ZodTypeAny;
  responseCode?: number;
}

export type ActionDefinitions = Record<string, ActionDefinition>;

function resolveJsonPointer(
  root: Record<string, unknown>,
  pointer: string,
): Record<string, unknown> | undefined {
  if (!pointer.startsWith('#/')) return undefined;
  const parts = pointer.slice(2).split('/').map((p) => p.replace(/~1/g, '/').replace(/~0/g, '~'));
  let cur: unknown = root;
  for (const part of parts) {
    if (!cur || typeof cur !== 'object') return undefined;
    if (Array.isArray(cur)) {
      if (!/^\d+$/.test(part)) return undefined;
      cur = cur[Number(part)];
    } else {
      cur = (cur as Record<string, unknown>)[part];
    }
  }
  return cur && typeof cur === 'object' && !Array.isArray(cur)
    ? (cur as Record<string, unknown>)
    : undefined;
}

/**
 * 将 zodToJsonSchema 生成的 OpenAPI 3.0 输入 Schema 扁平化：
 * - 内联所有非循环 JSON Pointer $ref，避免 Workbench 平台解析器因深层 $ref 退化为空 body。
 * - 循环引用（如 FlowNode.branches）在二次命中时降级为自由对象并附带说明。
 * - 展开单元素 allOf 包装，保留 description/enum/default 等约束。
 */
function flattenSchemaNode(
  node: unknown,
  docRoot: Record<string, unknown>,
  visiting: Set<string>,
): unknown {
  if (Array.isArray(node)) {
    return node.map((item) => flattenSchemaNode(item, docRoot, visiting));
  }
  if (!node || typeof node !== 'object') return node;

  const obj = node as Record<string, unknown>;
  if (typeof obj.$ref === 'string') {
    const ref = obj.$ref;
    if (visiting.has(ref)) {
      return {
        type: 'object',
        additionalProperties: true,
        description:
          typeof obj.description === 'string'
            ? obj.description
            : '递归结构节点，完整模型请先调用 oa.template.capabilities?includeModels=true 获取',
      };
    }
    const target = resolveJsonPointer(docRoot, ref);
    if (target) {
      const nextVisiting = new Set(visiting);
      nextVisiting.add(ref);
      const resolved = flattenSchemaNode(target, docRoot, nextVisiting);
      if (resolved && typeof resolved === 'object' && !Array.isArray(resolved)) {
        const merged: Record<string, unknown> = { ...(resolved as Record<string, unknown>) };
        for (const [k, v] of Object.entries(obj)) {
          if (k !== '$ref' && merged[k] === undefined) merged[k] = v;
        }
        return merged;
      }
      return resolved;
    }
  }

  if (Array.isArray(obj.allOf) && obj.allOf.length === 1) {
    const inner = flattenSchemaNode(obj.allOf[0], docRoot, visiting);
    if (inner && typeof inner === 'object' && !Array.isArray(inner)) {
      const merged: Record<string, unknown> = { ...(inner as Record<string, unknown>) };
      for (const [k, v] of Object.entries(obj)) {
        if (k !== 'allOf' && merged[k] === undefined) merged[k] = v;
      }
      return merged;
    }
  }

  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(obj)) {
    out[key] = flattenSchemaNode(val, docRoot, visiting);
  }
  return out;
}

function normalizeOpenApiInputSchema(
  schema: Record<string, unknown>,
  allSchemas: Record<string, object>,
): Record<string, unknown> {
  const docRoot = { components: { schemas: allSchemas } };
  const flattened = flattenSchemaNode(schema, docRoot, new Set());
  return flattened && typeof flattened === 'object' && !Array.isArray(flattened)
    ? (flattened as Record<string, unknown>)
    : schema;
}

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
          [400, 401, 403, 404, 409, 413, 422, 429, 503].map((status) => [status, error]),
        ),
      },
    };
    if (definition.input) {
      const input = convert(definition.input, `${name}_input`);
      const flatInput = normalizeOpenApiInputSchema(
        input.schema as Record<string, unknown>,
        schemas,
      );
      if (definition.inputLocation === 'query') {
        const props = flatInput.properties as Record<string, object> | undefined;
        const requiredFields = Array.isArray(flatInput.required)
          ? (flatInput.required as string[])
          : [];
        if (!props) throw new Error(`查询参数必须是对象：${id}`);
        operation.parameters = Object.entries(props).map(([key, schema]) => ({
          name: key,
          in: 'query',
          required: requiredFields.includes(key),
          schema,
        }));
      } else {
        schemas[`${name}_input`] = flatInput;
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
