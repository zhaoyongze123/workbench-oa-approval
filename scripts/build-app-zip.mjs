import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import yaml from 'yaml';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGE_DIR = path.join(ROOT, 'plugin', 'OA_Approval_app_v1.0.0');

const EXPECTED_ACTIONS = new Map([
  ['oa.template.list', { method: 'GET', scope: 'oa:read', path: '/api/actions/approvals/templates' }],
  ['oa.approval.list', { method: 'GET', scope: 'oa:read', path: '/api/actions/approvals' }],
  ['oa.approval.get', { method: 'GET', scope: 'oa:read', path: '/api/actions/approvals/{{input.id}}' }],
  ['oa.approval.create', { method: 'POST', scope: 'oa:write', path: '/api/actions/approvals' }],
  ['oa.approval.decide', { method: 'POST', scope: 'oa:write', path: '/api/actions/approvals/{{input.id}}/decide' }],
  ['oa.approval.transfer', { method: 'POST', scope: 'oa:write', path: '/api/actions/approvals/{{input.id}}/transfer' }],
  ['oa.approval.withdraw', { method: 'POST', scope: 'oa:write', path: '/api/actions/approvals/{{input.id}}/withdraw' }],
  ['oa.approval.comment', { method: 'POST', scope: 'oa:write', path: '/api/actions/approvals/{{input.id}}/comments' }],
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
      throw new Error(`Action URL mismatch for ${action.key}: ${action.url} !== ${expectedUrl}`);
    }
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
