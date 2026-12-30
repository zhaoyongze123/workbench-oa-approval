import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import yaml from 'yaml';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGE_DIR = path.join(ROOT, 'plugin', 'OA_Approval_app_v1.0.0');
const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete']);
const RESERVED_ACTIONS = new Set(['users.sync']);
const SKILL_REFERENCE_EXTENSIONS = new Set(['.md', '.json', '.txt', '.yaml', '.yml', '.svg']);

// 这 8 个已发布 Action 是兼容基线；新增业务 Action 由 SDK Registry 导出的契约校验。
const LEGACY_ACTIONS = new Map([
  ['oa.template.list', { method: 'GET', scope: 'oa:read', path: '/api/actions/approvals/templates' }],
  ['oa.approval.list', { method: 'GET', scope: 'oa:read', path: '/api/actions/approvals' }],
  ['oa.approval.get', { method: 'GET', scope: 'oa:read', path: '/api/actions/approvals/{{input.id}}' }],
  ['oa.approval.create', { method: 'POST', scope: 'oa:write', path: '/api/actions/approvals' }],
  ['oa.approval.decide', { method: 'POST', scope: 'oa:write', path: '/api/actions/approvals/{{input.id}}/decide' }],
  ['oa.approval.transfer', { method: 'POST', scope: 'oa:write', path: '/api/actions/approvals/{{input.id}}/transfer' }],
  ['oa.approval.withdraw', { method: 'POST', scope: 'oa:write', path: '/api/actions/approvals/{{input.id}}/withdraw' }],
  ['oa.approval.comment', { method: 'POST', scope: 'oa:write', path: '/api/actions/approvals/{{input.id}}/comments' }],
]);

function isWithin(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

function safeRelativePath(value, label) {
  if (typeof value !== 'string' || value.length === 0 || path.isAbsolute(value) || value.includes('\\'))
    throw new Error(`${label} 必须是包目录内的相对路径`);
  const normalized = path.posix.normalize(value);
  if (normalized === '.' || normalized === '..' || normalized.startsWith('../') || normalized !== value)
    throw new Error(`${label} 不允许路径穿越或非规范路径：${value}`);
  return normalized;
}

function assertNoSecretFileOrContent(file, rel) {
  const name = path.posix.basename(rel).toLowerCase();
  if (
    name.startsWith('.') ||
    /^\.env(?:\.|$)/i.test(name) ||
    /(secret|credential|token|password|private[-_]?key)/i.test(name) ||
    /\.(?:pem|key|p12|pfx|sqlite(?:3)?|db|zip|tgz)$/i.test(name) ||
    /^(?:id_rsa|id_ed25519)$/i.test(name)
  ) throw new Error(`拒绝将疑似秘密或非文档文件装入应用包：${rel}`);

  if (/\.(?:md|ya?ml|json|txt|svg)$/i.test(name)) {
    const content = fs.readFileSync(file, 'utf8');
    if (
      /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(content) ||
      /\bAKIA[0-9A-Z]{16}\b/.test(content) ||
      /\bgh[pousr]_[A-Za-z0-9_]{30,}\b/.test(content) ||
      /(?:client[_-]?secret|api[_-]?key|password)\s*[:=]\s*["'][^"'\n]{8,}["']/i.test(content)
    ) throw new Error(`拒绝将包含疑似凭据的文件装入应用包：${rel}`);
  }
}

function assertPackageFile(packageDir, rel) {
  const safeRel = safeRelativePath(rel, 'Skill 文件路径');
  const fullPath = path.resolve(packageDir, safeRel);
  if (!isWithin(packageDir, fullPath)) throw new Error(`文件路径超出应用包目录：${rel}`);
  const stat = fs.lstatSync(fullPath);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`应用包文件必须是普通文件：${rel}`);
  const realRoot = fs.realpathSync(packageDir);
  if (!isWithin(realRoot, fs.realpathSync(fullPath))) throw new Error(`文件真实路径超出应用包目录：${rel}`);
  assertNoSecretFileOrContent(fullPath, safeRel);
  return { rel: safeRel, fullPath };
}

function collectReferenceFiles(packageDir, referencesDir, relativeToPackage) {
  if (!fs.existsSync(referencesDir)) return [];
  const stat = fs.lstatSync(referencesDir);
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error(`references 必须是普通目录：${relativeToPackage}`);
  const files = [];
  for (const entry of fs.readdirSync(referencesDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const childPath = path.join(referencesDir, entry.name);
    const rel = path.posix.join(relativeToPackage, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`不允许通过符号链接装包：${rel}`);
    if (entry.isDirectory()) files.push(...collectReferenceFiles(packageDir, childPath, rel));
    else if (entry.isFile()) {
      const file = assertPackageFile(packageDir, rel);
      if (!SKILL_REFERENCE_EXTENSIONS.has(path.extname(entry.name).toLowerCase()))
        throw new Error(`不支持的 Skill 引用文件扩展名：${rel}`);
      files.push(file);
    }
    else throw new Error(`不支持的 Skill 引用文件类型：${rel}`);
  }
  return files;
}

function collectSkillFiles(packageConfig, packageDir) {
  if (!Array.isArray(packageConfig.skills) || packageConfig.skills.length === 0)
    throw new Error('package.build.yaml 必须声明至少一个 Skill');
  const keys = new Set();
  const packageFiles = new Map();
  for (const skill of packageConfig.skills) {
    if (!skill || typeof skill.key !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(skill.key))
      throw new Error('Skill 必须声明有效 key');
    if (keys.has(skill.key)) throw new Error(`重复 Skill key：${skill.key}`);
    keys.add(skill.key);
    const entryRel = safeRelativePath(skill.entry, `Skill ${skill.key} entry`);
    if (path.posix.basename(entryRel) !== 'SKILL.md') throw new Error(`Skill ${skill.key} entry 必须指向 SKILL.md`);
    const entry = assertPackageFile(packageDir, entryRel);
    const skillDirRel = path.posix.dirname(entryRel);
    const referencesRel = path.posix.join(skillDirRel, 'references');
    const referencesPath = path.resolve(packageDir, referencesRel);
    const files = [entry, ...collectReferenceFiles(packageDir, referencesPath, referencesRel)];
    for (const item of files) {
      if (packageFiles.has(item.rel)) throw new Error(`Skill 文件被重复声明：${item.rel}`);
      packageFiles.set(item.rel, item);
    }
  }
  return { packageFiles };
}

function validateLocalMarkdownReferences(packageDir, packageFiles) {
  for (const { rel, fullPath } of packageFiles.values()) {
    if (!rel.toLowerCase().endsWith('.md')) continue;
    const source = fs.readFileSync(fullPath, 'utf8');
    const links = source.matchAll(/!?\[[^\]]*\]\(([^)]+)\)/g);
    for (const match of links) {
      const target = match[1].trim().split(/\s+/, 1)[0].replace(/^<|>$/g, '');
      if (!target || target.startsWith('#') || /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('//')) continue;
      let decoded;
      try { decoded = decodeURIComponent(target.split(/[?#]/, 1)[0]); }
      catch { throw new Error(`Skill 引用 URL 编码无效：${rel} -> ${target}`); }
      const destination = path.resolve(path.dirname(fullPath), decoded);
      if (!isWithin(path.resolve(packageDir), destination))
        throw new Error(`Skill 引用超出应用包目录：${rel} -> ${target}`);
      const targetRel = path.relative(packageDir, destination).split(path.sep).join('/');
      if (!packageFiles.has(targetRel)) throw new Error(`Skill 引用文件未装包或不存在：${rel} -> ${target}`);
    }
  }
}

function readPackageManifest(packageDir) {
  const manifestFile = assertPackageFile(packageDir, 'manifest.yaml').fullPath;
  const manifest = yaml.parse(fs.readFileSync(manifestFile, 'utf8'));
  return manifest;
}

function readPackageConfig(packageDir) {
  const file = assertPackageFile(packageDir, 'package.build.yaml').fullPath;
  const config = yaml.parse(fs.readFileSync(file, 'utf8'));
  if (!config || !Array.isArray(config.skills)) throw new Error('package.build.yaml 必须声明 skills');
  return config;
}

export function validateManifest(baseUrl, packageDir = PACKAGE_DIR) {
  const manifest = readPackageManifest(packageDir);
  if (baseUrl) {
    if (!manifest.variables || typeof manifest.variables !== 'object') manifest.variables = {};
    manifest.variables.base = baseUrl.replace(/\/+$/, '');
  }
  if (!manifest.variables || typeof manifest.variables.base !== 'string')
    throw new Error('Manifest 必须声明 variables.base');
  let parsedBase;
  try { parsedBase = new URL(manifest.variables.base); }
  catch { throw new Error('Manifest base URL 无效'); }
  if (parsedBase.protocol !== 'https:') throw new Error('OA Approval base URL must use HTTPS');
  if (manifest.schemaVersion !== 2 || manifest.kind !== 'app')
    throw new Error('Manifest must use schemaVersion: 2 and kind: app');

  if (!Array.isArray(manifest.actions)) throw new Error('Manifest actions 必须是数组');
  const actionIds = new Set();
  for (const action of manifest.actions) {
    if (!action || typeof action.key !== 'string' || !action.key.trim()) throw new Error('Action 必须声明 key');
    if (actionIds.has(action.key)) throw new Error(`重复 Action key：${action.key}`);
    actionIds.add(action.key);
    if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(action.method))
      throw new Error(`Action HTTP 方法无效：${action.key}`);
    if (!['user_delegated', 'application'].includes(action.identityMode))
      throw new Error(`Action identityMode 无效：${action.key}`);
    if (!Array.isArray(action.requiredScopes) || action.requiredScopes.length === 0 ||
      action.requiredScopes.some((scope) => typeof scope !== 'string' || !scope.trim()) ||
      new Set(action.requiredScopes).size !== action.requiredScopes.length)
      throw new Error(`Action requiredScopes 必须是非空且无重复 scope 集合：${action.key}`);
    if (typeof action.url !== 'string' || !action.url.startsWith('{{base}}/'))
      throw new Error(`Action URL 必须以 {{base}}/ 开头：${action.key}`);
    const legacy = LEGACY_ACTIONS.get(action.key);
    if (legacy && (
      action.method !== legacy.method ||
      action.identityMode !== 'user_delegated' ||
      JSON.stringify([...action.requiredScopes].sort()) !== JSON.stringify([legacy.scope]) ||
      action.url !== `{{base}}${legacy.path}`
    )) throw new Error(`兼容 Action 声明不匹配：${action.key}`);
    for (const [location, mappings] of [['query', action.query], ['body', action.body]]) {
      if (mappings !== undefined && (!mappings || typeof mappings !== 'object' || Array.isArray(mappings)))
        throw new Error(`Action ${location} 必须是对象：${action.key}`);
    }
    if (action.input !== undefined && (!action.input || typeof action.input !== 'object' || Array.isArray(action.input)))
      throw new Error(`Action input 必须是对象：${action.key}`);
  }
  for (const legacyId of LEGACY_ACTIONS.keys()) {
    if (!actionIds.has(legacyId)) throw new Error(`Manifest 缺少兼容 Action：${legacyId}`);
  }
  const { packageFiles } = collectSkillFiles(readPackageConfig(packageDir), packageDir);
  validateLocalMarkdownReferences(packageDir, packageFiles);
  return manifest;
}

function operationsFromContract(contract) {
  if (!contract || contract.openapi !== '3.0.3' || !contract.paths || typeof contract.paths !== 'object')
    throw new Error('必须提供 SDK Registry 导出的 OpenAPI 3.0.3 契约');
  const operations = [];
  const ids = new Set();
  for (const [route, methods] of Object.entries(contract.paths)) {
    if (!methods || typeof methods !== 'object') throw new Error(`OpenAPI path 无效：${route}`);
    for (const [method, operation] of Object.entries(methods)) {
      if (!HTTP_METHODS.has(method)) continue;
      if (!operation || typeof operation !== 'object') throw new Error(`OpenAPI operation 无效：${method.toUpperCase()} ${route}`);
      const id = operation['x-workbench-action'];
      if (typeof id !== 'string' || !id) throw new Error(`OpenAPI Action 缺少稳定 ID：${method.toUpperCase()} ${route}`);
      if (operation.operationId && operation.operationId !== id)
        throw new Error(`OpenAPI operationId 与 Registry Action ID 不一致：${id}`);
      if (ids.has(id)) throw new Error(`OpenAPI Action ID 重复：${id}`);
      ids.add(id);
      operations.push({ route, method: method.toUpperCase(), ...operation, actionId: id });
    }
  }
  return operations;
}

function templateReferences(value, action, location) {
  if (typeof value !== 'string') return;
  const refs = [...value.matchAll(/\{\{input\.([A-Za-z_][A-Za-z0-9_]*)\}\}/g)].map((match) => match[1]);
  if ((value.includes('{{') || value.includes('}}')) && refs.length === 0)
    throw new Error(`Action 模板语法无效：${action.key}.${location}`);
  for (const name of refs) {
    if (!action.input?.[name]) throw new Error(`Action 模板引用未声明输入：${action.key}.${location} -> ${name}`);
  }
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function resolveSchemaReference(schema, contract, chain = []) {
  if (!isRecord(schema)) throw new Error('OpenAPI Schema 必须是对象');
  if (schema.$ref === undefined) return schema;
  if (typeof schema.$ref !== 'string' || !schema.$ref.startsWith('#/components/schemas/'))
    throw new Error(`仅支持 components/schemas 下的本地 Schema 引用：${String(schema.$ref)}`);
  const ref = schema.$ref;
  if (chain.includes(ref)) throw new Error(`OpenAPI Schema 引用形成直接循环：${[...chain, ref].join(' -> ')}`);
  const segments = ref.slice(2).split('/').map((part) => part.replace(/~1/g, '/').replace(/~0/g, '~'));
  let target = contract;
  for (const segment of segments) {
    if (!isRecord(target) || !Object.hasOwn(target, segment))
      throw new Error(`OpenAPI Schema 引用目标不存在：${ref}`);
    target = target[segment];
  }
  if (!isRecord(target)) throw new Error(`OpenAPI Schema 引用目标无效：${ref}`);
  const siblings = Object.fromEntries(Object.entries(schema).filter(([key]) => key !== '$ref'));
  return resolveSchemaReference({ ...target, ...siblings }, contract, [...chain, ref]);
}

function schemaAlternatives(schema, contract, referenceStack = []) {
  if (!isRecord(schema)) throw new Error('OpenAPI Schema 必须是对象');
  if (typeof schema.$ref === 'string') {
    if (referenceStack.includes(schema.$ref)) return [];
    return schemaAlternatives(resolveSchemaReference(schema, contract), contract, [
      ...referenceStack,
      schema.$ref,
    ]);
  }
  const resolved = schema;
  if (resolved.anyOf !== undefined && resolved.oneOf !== undefined)
    throw new Error('OpenAPI Schema 不得同时声明 anyOf 与 oneOf');
  if (resolved.allOf !== undefined) throw new Error('当前 Action 参数校验不支持 allOf Schema');
  const composition = resolved.anyOf ?? resolved.oneOf;
  if (composition === undefined) return [resolved];
  if (!Array.isArray(composition) || composition.length === 0)
    throw new Error('OpenAPI anyOf/oneOf 必须是非空 Schema 数组');
  return composition.flatMap((item) => schemaAlternatives(item, contract, referenceStack));
}

function schemaProperties(operation, contract) {
  const rawSchema = operation.requestBody?.content?.['application/json']?.schema;
  if (rawSchema === undefined) return { properties: {}, required: new Set() };
  const root = resolveSchemaReference(rawSchema, contract);
  if (root.anyOf !== undefined && root.oneOf !== undefined)
    throw new Error('OpenAPI 请求 Schema 不得同时声明 anyOf 与 oneOf');
  if (root.allOf !== undefined) throw new Error('当前 Action 请求校验不支持 allOf Schema');
  const composition = root.anyOf ?? root.oneOf;
  const branches = composition === undefined ? [root] : composition;
  if (!Array.isArray(branches) || branches.length === 0)
    throw new Error('OpenAPI 请求 anyOf/oneOf 必须是非空 Schema 数组');
  const resolvedBranches = branches.flatMap((branch) => schemaAlternatives(branch, contract));
  const rootProperties = isRecord(root.properties) ? root.properties : {};
  const branchProperties = resolvedBranches.map((branch) => isRecord(branch.properties) ? branch.properties : {});
  const requiredByBranch = resolvedBranches.map((branch) => new Set([
    ...(Array.isArray(root.required) ? root.required : []),
    ...(Array.isArray(branch.required) ? branch.required : []),
  ]));
  const required = new Set([...(requiredByBranch[0] ?? [])].filter((name) =>
    requiredByBranch.every((items) => items.has(name))));
  const names = new Set([
    ...Object.keys(rootProperties),
    ...branchProperties.flatMap((properties) => Object.keys(properties)),
  ]);
  const properties = {};
  for (const name of names) {
    const schemas = [];
    if (Object.hasOwn(rootProperties, name)) schemas.push(rootProperties[name]);
    for (const branch of branchProperties) if (Object.hasOwn(branch, name)) schemas.push(branch[name]);
    properties[name] = schemas;
  }
  return { properties, required };
}

function assertInputSchemaMatch(input, schemas, contract, actionKey, field) {
  const constraints = (Array.isArray(schemas) ? schemas : [schemas]).flatMap((schema) => schemaAlternatives(schema, contract));
  const actualTypes = constraints.flatMap((schema) => {
    if (typeof schema.type === 'string') return [schema.type];
    if (Array.isArray(schema.type)) return schema.type.filter((type) => typeof type === 'string');
    return [];
  });
  if (input?.type && actualTypes.some((type) => type !== input.type))
    throw new Error(`manifest 参数类型不一致：${actionKey}.${field}`);
  const actualEnums = constraints.filter((schema) => Array.isArray(schema.enum)).map((schema) => schema.enum);
  if ((actualEnums.length > 0 || input?.enum) &&
    (!Array.isArray(input?.enum) || actualEnums.length === 0 || actualEnums.some((actual) =>
      JSON.stringify([...actual].sort()) !== JSON.stringify([...input.enum].sort()))))
    throw new Error(`manifest 参数 enum 不一致：${actionKey}.${field}`);
}

function addInputReferences(value, target) {
  if (typeof value !== 'string') return;
  for (const match of value.matchAll(/\{\{input\.([A-Za-z_][A-Za-z0-9_]*)\}\}/g)) target.add(match[1]);
}

function compareMappedFields(action, operation, contract) {
  const expectedUrl = `{{base}}${operation.route.replace(/\{([^}]+)\}/g, '{{input.$1}}')}`;
  if (action.url !== expectedUrl) throw new Error(`契约与 manifest 路由不一致：${action.key}`);
  if (action.method !== operation.method) throw new Error(`契约与 manifest 方法不一致：${action.key}`);
  const scopes = operation['x-workbench-required-scopes'];
  if (!Array.isArray(scopes) || scopes.length === 0 ||
    JSON.stringify([...scopes].sort()) !== JSON.stringify([...action.requiredScopes].sort()))
    throw new Error(`契约与 manifest Scope 集合不一致：${action.key}`);
  const identities = operation['x-workbench-identity-modes'];
  if (!Array.isArray(identities) || !identities.includes(action.identityMode))
    throw new Error(`契约与 manifest identityMode 不一致：${action.key}`);
  if (operation['x-workbench-action'] && operation['x-workbench-action'] !== action.key)
    throw new Error(`契约 Action ID 不一致：${action.key}`);

  const urlRefNames = [...action.url.matchAll(/\{\{input\.([A-Za-z_][A-Za-z0-9_]*)\}\}/g)].map((match) => match[1]);
  const usedInputs = new Set(urlRefNames);
  const routeNames = [...operation.route.matchAll(/\{([^}]+)\}/g)].map((match) => match[1]);
  if (JSON.stringify(urlRefNames) !== JSON.stringify(routeNames)) throw new Error(`Action URL 输入引用与契约路径参数不一致：${action.key}`);
  for (const name of routeNames) {
    if (!action.input?.[name]) throw new Error(`Action 缺少路径输入：${action.key}.${name}`);
    if (action.input[name].required !== true) throw new Error(`Action 路径输入必须 required：${action.key}.${name}`);
  }

  const queryParameters = (operation.parameters ?? []).filter((parameter) => parameter.in === 'query');
  const queryNames = queryParameters.map((parameter) => parameter.name);
  const queryMappings = action.query ?? {};
  for (const parameter of queryParameters) {
    const field = parameter.name;
    if (!action.input?.[field] || !Object.hasOwn(queryMappings, field))
      throw new Error(`manifest 缺少查询参数映射：${action.key}.${field}`);
    if (Boolean(parameter.required) !== (action.input[field].required === true))
      throw new Error(`manifest 查询参数 required 不一致：${action.key}.${field}`);
    if (queryMappings[field] !== `{{input.${field}}}`)
      throw new Error(`manifest 查询参数必须映射到同名输入：${action.key}.${field}`);
    templateReferences(queryMappings[field], action, `query.${field}`);
    addInputReferences(queryMappings[field], usedInputs);
    assertInputSchemaMatch(action.input[field], parameter.schema, contract, action.key, field);
  }
  for (const name of Object.keys(queryMappings)) {
    if (!queryNames.includes(name)) throw new Error(`manifest 声明了契约外查询参数：${action.key}.${name}`);
  }

  const { properties: bodyProperties, required: requiredBodyProperties } = schemaProperties(operation, contract);
  const bodyMappings = action.body ?? {};
  for (const [name, propertySchemas] of Object.entries(bodyProperties)) {
    if (!action.input?.[name] || !Object.hasOwn(bodyMappings, name))
      throw new Error(`manifest 缺少正文参数映射：${action.key}.${name}`);
    const required = requiredBodyProperties.has(name);
    if (required !== (action.input[name].required === true))
      throw new Error(`manifest 正文参数 required 不一致：${action.key}.${name}`);
    if (bodyMappings[name] !== `{{input.${name}}}`)
      throw new Error(`manifest 正文参数必须映射到同名输入：${action.key}.${name}`);
    templateReferences(bodyMappings[name], action, `body.${name}`);
    addInputReferences(bodyMappings[name], usedInputs);
    assertInputSchemaMatch(action.input[name], propertySchemas, contract, action.key, name);
  }
  for (const name of Object.keys(bodyMappings)) {
    if (!Object.hasOwn(bodyProperties, name)) throw new Error(`manifest 声明了契约外正文参数：${action.key}.${name}`);
  }
  for (const [name, definition] of Object.entries(action.input ?? {})) {
    templateReferences(definition?.default, action, `input.${name}.default`);
    if (!usedInputs.has(name)) throw new Error(`manifest 声明了未映射输入：${action.key}.${name}`);
  }
  for (const [name, reference] of Object.entries({ ...queryMappings, ...bodyMappings })) {
    templateReferences(reference, action, `${name}`);
  }
}

function assertNoDeepRefs(node, actionId, where) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) assertNoDeepRefs(item, actionId, where);
    return;
  }
  if (typeof node.$ref === 'string') {
    const segs = node.$ref.split('/');
    if (segs.length > 4 || node.$ref.startsWith('#/components/schemas/')) {
      throw new Error(`AX契约门禁失败（${actionId} ${where}）：禁止未内联的 $ref：${node.$ref}`);
    }
  }
  for (const val of Object.values(node)) assertNoDeepRefs(val, actionId, where);
}

function assertAxContractQuality(contract, actionId) {
  const schemas = contract.components?.schemas ?? {};
  for (const methods of Object.values(contract.paths ?? {})) {
    for (const op of Object.values(methods ?? {})) {
      if (!op || typeof op !== 'object' || op.operationId !== actionId) continue;
      for (const param of op.parameters ?? []) {
        if (param.in === 'header' || param.in === 'cookie') {
          throw new Error(`AX契约门禁失败（${actionId}）：禁止声明 ${param.in} 参数 ${param.name}`);
        }
        if (param.in === 'query' && param.schema && typeof param.schema === 'object') {
          for (const kw of ['anyOf', 'oneOf', 'allOf', 'not', '$ref']) {
            if (kw in param.schema) {
              throw new Error(`AX契约门禁失败（${actionId}）：query 参数 ${param.name} 不得包含 ${kw}`);
            }
          }
        }
      }
      const rbSchema = op.requestBody?.content?.['application/json']?.schema;
      if (rbSchema) {
        const resolved = rbSchema.$ref ? schemas[rbSchema.$ref.split('/').pop()] : rbSchema;
        if (!resolved || typeof resolved !== 'object') {
          throw new Error(`AX契约门禁失败（${actionId}）：requestBody schema 无法解析`);
        }
        if ('anyOf' in resolved || 'oneOf' in resolved) {
          throw new Error(`AX契约门禁失败（${actionId}）：requestBody 顶层不得使用 anyOf/oneOf`);
        }
        if (
          resolved.type === 'object' &&
          (!resolved.properties || Object.keys(resolved.properties).length === 0) &&
          !resolved.additionalProperties
        ) {
          throw new Error(`AX契约门禁失败（${actionId}）：禁止空 object 请求体契约`);
        }
        assertNoDeepRefs(resolved, actionId, 'requestBody');
      }
    }
  }
}

/** SDK Registry 导出的 OpenAPI 操作与安装 manifest 必须双向逐项一致。 */
export function validateContractManifest(contract, packageDir = PACKAGE_DIR, baseUrl) {
  const manifest = validateManifest(baseUrl, packageDir);
  const packageConfig = readPackageConfig(packageDir);
  const operations = operationsFromContract(contract);
  const business = operations.filter((operation) => !RESERVED_ACTIONS.has(operation.actionId));
  const byId = new Map(business.map((operation) => [operation.actionId, operation]));
  for (const action of manifest.actions) {
    const operation = byId.get(action.key);
    if (!operation) throw new Error(`manifest Action 未在 SDK/OpenAPI Registry 注册：${action.key}`);
    compareMappedFields(action, operation, contract);
    assertAxContractQuality(contract, action.key);
    byId.delete(action.key);
  }
  if (byId.size > 0) throw new Error(`SDK/OpenAPI Registry Action 未装入 manifest：${[...byId.keys()].join(', ')}`);

  const referencedBySkills = new Set();
  for (const skill of packageConfig.skills) {
    if (!Array.isArray(skill.actionIds) || skill.actionIds.some((id) => typeof id !== 'string'))
      throw new Error(`Skill 必须声明 actionIds：${skill.key}`);
    if (new Set(skill.actionIds).size !== skill.actionIds.length) throw new Error(`Skill Action ID 重复：${skill.key}`);
    const files = skillFilesForEntry(packageConfig, skill.key, packageDir);
    for (const id of skill.actionIds) {
      if (!byManifestAction(manifest.actions, id)) throw new Error(`Skill 引用了未知 manifest Action：${skill.key}.${id}`);
      if (!files.some((file) => fs.readFileSync(path.join(packageDir, file), 'utf8').includes(`\`${id}\``)))
        throw new Error(`Skill 文档缺少 Action：${skill.key}.${id}`);
      referencedBySkills.add(id);
    }
  }
  for (const action of manifest.actions) {
    if (!referencedBySkills.has(action.key)) throw new Error(`Action 未被任何 Skill 声明：${action.key}`);
  }
  return manifest;
}

function byManifestAction(actions, id) { return actions.find((action) => action.key === id); }

function skillFilesForEntry(packageConfig, skillKey, packageDir) {
  const skill = packageConfig.skills.find((item) => item.key === skillKey);
  const skillDir = path.posix.dirname(skill.entry);
  const refsDir = path.resolve(packageDir, path.posix.join(skillDir, 'references'));
  return [skill.entry, ...collectReferenceFiles(packageDir, refsDir, path.posix.join(skillDir, 'references')).map((file) => file.rel)];
}

/** Builds a Skill publish payload from the selected package.build.yaml entry. */
export function buildSkillPublishDocument(packageDir = PACKAGE_DIR, skillKey) {
  const packageConfig = readPackageConfig(packageDir);
  if (!skillKey && packageConfig.skills.length === 1) skillKey = packageConfig.skills[0].key;
  if (!skillKey && packageConfig.skills.length > 1)
    throw new Error('package.build.yaml 声明了多个 Skill，必须指定 --skill-key');
  const skill = packageConfig.skills.find((item) => item.key === skillKey);
  if (!skill) throw new Error(`package.build.yaml 未声明 Skill：${skillKey}`);
  if (!Array.isArray(skill.actionIds) || skill.actionIds.some((id) => typeof id !== 'string'))
    throw new Error(`Skill 必须声明 actionIds：${skill.key}`);
  const { packageFiles } = collectSkillFiles(packageConfig, packageDir);
  const skillDir = path.posix.dirname(skill.entry);
  const files = skillFilesForEntry(packageConfig, skill.key, packageDir).map((rel) => {
    const file = packageFiles.get(rel) ?? assertPackageFile(packageDir, rel);
    return { path: path.posix.relative(skillDir, rel), content: fs.readFileSync(file.fullPath, 'utf8') };
  });
  return { key: skill.key, actionIds: [...skill.actionIds], files };
}

async function loadRegistryContract() {
  const { NestFactory } = await import('@nestjs/core');
  const { WorkbenchRegistry } = await import('@basilos-ai/workbench-sdk/nestjs');
  const { AppModule } = await import('../dist/app.module.js');
  const { createDatabase } = await import('../dist/db/database.js');
  const { buildOaOpenApiContract } = await import('../dist/workbench/contract.js');
  const dbCtx = createDatabase(':memory:');
  const app = await NestFactory.createApplicationContext(
    AppModule.register({
      workbench: { url: 'https://example.invalid', audience: 'oa-package-preview' },
      applicationId: '1',
      dbContext: dbCtx,
    }),
    { logger: false },
  );
  try { return buildOaOpenApiContract(app.get(WorkbenchRegistry)); }
  finally { await app.close(); dbCtx.sqlite.close(); }
}

export async function buildAppZip(outputPath, baseUrl, contract, packageDir = PACKAGE_DIR) {
  if (!contract) throw new Error('打包必须使用 SDK Registry OpenAPI 契约校验；请通过 CLI 或传入真实契约');
  const manifest = validateContractManifest(contract, packageDir, baseUrl);
  const { packageFiles } = collectSkillFiles(readPackageConfig(packageDir), packageDir);
  const zip = new JSZip();
  for (const rel of ['manifest.yaml', 'icon.svg', ...packageFiles.keys()]) {
    const file = assertPackageFile(packageDir, rel);
    const content = rel === 'manifest.yaml' ? yaml.stringify(manifest) : fs.readFileSync(file.fullPath);
    zip.file(rel, content, { date: new Date('2026-01-01T00:00:00Z') });
  }
  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, buf);
  return outputPath;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const outIdx = process.argv.indexOf('--output');
  const baseIdx = process.argv.indexOf('--base-url');
  const out = outIdx >= 0 ? process.argv[outIdx + 1] : '/tmp/OA_Approval_app_v1.0.0.zip';
  const base = baseIdx >= 0 ? process.argv[baseIdx + 1] : undefined;
  loadRegistryContract()
    .then((contract) => buildAppZip(out, base, contract))
    .then((file) => console.log(file))
    .catch((error) => { console.error(error); process.exit(1); });
}
