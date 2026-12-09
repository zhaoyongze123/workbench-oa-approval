import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import yaml from 'yaml';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGE_DIR = path.join(ROOT, 'plugin', 'OA_Approval_app_v1.0.0');

const EXPECTED_ACTIONS = new Map([
  [
    'oa.template.list',
    { method: 'GET', scope: 'oa:read', path: '/api/actions/approvals/templates' },
  ],
  [
    'oa.approval.list',
    { method: 'GET', scope: 'oa:read', path: '/api/actions/approvals' },
  ],
  [
    'oa.approval.get',
    { method: 'GET', scope: 'oa:read', path: '/api/actions/approvals/{{input.id}}' },
  ],
  [
    'oa.approval.create',
    { method: 'POST', scope: 'oa:write', path: '/api/actions/approvals' },
  ],
  [
    'oa.approval.decide',
    {
      method: 'POST',
      scope: 'oa:write',
      path: '/api/actions/approvals/{{input.id}}/decide',
    },
  ],
  [
    'oa.approval.transfer',
    {
      method: 'POST',
      scope: 'oa:write',
      path: '/api/actions/approvals/{{input.id}}/transfer',
    },
  ],
  [
    'oa.approval.withdraw',
    {
      method: 'POST',
      scope: 'oa:write',
      path: '/api/actions/approvals/{{input.id}}/withdraw',
    },
  ],
  [
    'oa.approval.comment',
    {
      method: 'POST',
      scope: 'oa:write',
      path: '/api/actions/approvals/{{input.id}}/comments',
    },
  ],
]);

const FILES = [
  'manifest.yaml',
  'icon.svg',
  'oa-approval-operations/SKILL.md',
  'oa-approval-operations/references/operations.md',
];

export function validateManifest(baseUrl) {
  const raw = fs.readFileSync(path.join(PACKAGE_DIR, 'manifest.yaml'), 'utf8');
  const manifest = yaml.parse(raw);

  if (baseUrl) {
    manifest.variables.base = baseUrl.replace(/\/+$/, '');
  }

  const parsedBase = new URL(manifest.variables.base);
  if (parsedBase.protocol !== 'https:') {
    throw new Error('OA Approval base URL must use HTTPS');
  }
  if (manifest.schemaVersion !== 2 || manifest.kind !== 'app') {
    throw new Error('Manifest must use schemaVersion: 2 and kind: app');
  }

  const actions = manifest.actions ?? [];
  if (actions.length !== EXPECTED_ACTIONS.size) {
    throw new Error(`Expected ${EXPECTED_ACTIONS.size} actions, got ${actions.length}`);
  }

  for (const action of actions) {
    const expected = EXPECTED_ACTIONS.get(action.key);
    if (!expected) {
      throw new Error(`Unexpected action key: ${action.key}`);
    }
    if (
      action.method !== expected.method ||
      action.identityMode !== 'user_delegated' ||
      !Array.isArray(action.requiredScopes) ||
      action.requiredScopes[0] !== expected.scope
    ) {
      throw new Error(`Action auth declaration mismatch: ${action.key}`);
    }
    const expectedUrl = `{{base}}${expected.path}`;
    if (action.url !== expectedUrl) {
      throw new Error(
        `Action URL mismatch for ${action.key}: ${action.url} !== ${expectedUrl}`,
      );
    }
  }

  return manifest;
}

/** SDK 扫描出的实际操作与可安装 manifest 必须逐项对应，不接受额外伪 Action。 */
export function validateContractManifest(contract) {
  const manifest = validateManifest();
  const operations = Object.entries(contract.paths).flatMap(([route, methods]) =>
    Object.entries(methods)
      .filter(([method]) => ['get', 'post', 'put', 'patch', 'delete'].includes(method))
      .map(([method, operation]) => ({
        route,
        method: method.toUpperCase(),
        ...operation,
      })),
  );
  const business = operations.filter(
    (operation) => operation.operationId !== 'users.sync',
  );
  if (business.length !== manifest.actions.length)
    throw new Error('契约与 manifest Action 数量不一致');
  for (const action of manifest.actions) {
    const operation = business.find((item) => item.operationId === action.key);
    const route = action.url
      .replace('{{base}}', '')
      .replace(/\{\{input\.(\w+)\}\}/g, '{$1}');
    if (
      !operation ||
      operation.route !== route ||
      operation.method !== action.method ||
      JSON.stringify(operation['x-workbench-required-scopes']) !==
        JSON.stringify(action.requiredScopes)
    )
      throw new Error(`契约与 manifest 不一致：${action.key}`);
    const properties =
      operation.requestBody?.content?.['application/json']?.schema?.properties ?? {};
    for (const name of Object.keys(properties)) {
      if (!action.input?.[name] || !action.body?.[name])
        throw new Error(`manifest 缺少正文参数：${action.key}.${name}`);
    }
    for (const parameter of operation.parameters ?? []) {
      if (
        parameter.in === 'query' &&
        (!action.input?.[parameter.name] || !action.query?.[parameter.name])
      )
        throw new Error(`manifest 缺少查询参数：${action.key}.${parameter.name}`);
    }
    const docs = fs.readFileSync(
      path.join(PACKAGE_DIR, 'oa-approval-operations/references/operations.md'),
      'utf8',
    );
    if (!docs.includes('`' + action.key + '`'))
      throw new Error(`Skill 缺少 Action：${action.key}`);
  }
  return manifest;
}

export async function buildAppZip(outputPath, baseUrl) {
  const manifest = validateManifest(baseUrl);
  const zip = new JSZip();

  for (const rel of FILES) {
    const content =
      rel === 'manifest.yaml'
        ? yaml.stringify(manifest)
        : fs.readFileSync(path.join(PACKAGE_DIR, rel));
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
  buildAppZip(out, base)
    .then((p) => console.log(p))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
