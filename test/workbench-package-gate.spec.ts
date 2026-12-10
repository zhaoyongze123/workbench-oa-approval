import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import yaml from 'yaml';
import JSZip from 'jszip';
import { buildAppZip, buildSkillPublishDocument, validateContractManifest } from '../scripts/build-app-zip.mjs';

const sourcePackage = path.resolve('plugin/OA_Approval_app_v1.0.0');
const tempDirs: string[] = [];

function fixture() {
  const packageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oa-package-gate-'));
  tempDirs.push(packageDir);
  fs.cpSync(sourcePackage, packageDir, { recursive: true });
  const manifestPath = path.join(packageDir, 'manifest.yaml');
  const manifest = yaml.parse(fs.readFileSync(manifestPath, 'utf8'));
  const configPath = path.join(packageDir, 'package.build.yaml');
  const config = yaml.parse(fs.readFileSync(configPath, 'utf8'));
  const paths: Record<string, Record<string, Record<string, unknown>>> = {};
  for (const action of manifest.actions) {
    const route = action.url.replace('{{base}}', '').replace(/\{\{input\.([^}]+)\}\}/g, '{$1}');
    const method = action.method.toLowerCase();
    const operation: Record<string, unknown> = {
      'x-workbench-action': action.key,
      'x-workbench-required-scopes': action.requiredScopes,
      'x-workbench-identity-modes': [action.identityMode],
    };
    const parameters = [
      ...[...route.matchAll(/\{([^}]+)\}/g)].map((match) => ({ name: match[1], in: 'path', required: true })),
      ...Object.keys(action.query ?? {}).map((name) => ({
        name,
        in: 'query',
        required: action.input[name].required === true,
        schema: { type: action.input[name].type, enum: action.input[name].enum },
      })),
    ];
    if (parameters.length) operation.parameters = parameters;
    const bodyNames = Object.keys(action.body ?? {});
    if (bodyNames.length) {
      operation.requestBody = {
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: Object.fromEntries(bodyNames.map((name) => [name, {
                type: action.input[name].type,
                enum: action.input[name].enum,
              }])),
              required: bodyNames.filter((name) => action.input[name].required),
            },
          },
        },
      };
    }
    paths[route] = { ...(paths[route] ?? {}), [method]: operation };
  }
  fs.writeFileSync(manifestPath, yaml.stringify(manifest));
  return { packageDir, manifest, manifestPath, config, configPath, contract: { openapi: '3.0.3', paths } };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('Workbench app package consistency gate', () => {
  it('accepts an added OpenAPI Action and packages every declared Skill reference', async () => {
    const f = fixture();
    const skillDir = path.join(f.packageDir, 'oa-workbench-summary');
    fs.mkdirSync(path.join(skillDir, 'references'), { recursive: true });
    fs.writeFileSync(path.join(skillDir, 'SKILL.md'), '# Summary\n\nRead [guide](references/guide.md).\n\nAction: `oa.domain.summary`.\n');
    fs.writeFileSync(path.join(skillDir, 'references', 'guide.md'), '# Guide\n\nAction: `oa.domain.summary`.\n');
    f.manifest.actions.push({
      key: 'oa.domain.summary',
      name: '查询领域摘要',
      method: 'GET',
      url: '{{base}}/api/actions/domain/summary',
      identityMode: 'user_delegated',
      requiredScopes: ['oa:read', 'reports:read'],
      input: {},
    });
    f.config.skills.push({
      key: 'oa-workbench-summary',
      entry: 'oa-workbench-summary/SKILL.md',
      actionIds: ['oa.domain.summary'],
    });
    fs.writeFileSync(f.manifestPath, yaml.stringify(f.manifest));
    fs.writeFileSync(f.configPath, yaml.stringify(f.config));
    f.contract.paths['/api/actions/domain/summary'] = {
      get: {
        'x-workbench-action': 'oa.domain.summary',
        'x-workbench-required-scopes': ['oa:read', 'reports:read'],
        'x-workbench-identity-modes': ['user_delegated'],
      },
    };

    expect(validateContractManifest(f.contract, f.packageDir).schemaVersion).toBe(2);
    const output = path.join(f.packageDir, 'out.zip');
    await buildAppZip(output, undefined, f.contract, f.packageDir);
    const zip = await JSZip.loadAsync(fs.readFileSync(output));
    const expectedFiles = ['icon.svg', 'manifest.yaml'];
    for (const skill of f.config.skills) {
      expectedFiles.push(skill.entry);
      const references = path.join(path.dirname(skill.entry), 'references');
      if (fs.existsSync(path.join(f.packageDir, references))) {
        for (const name of fs.readdirSync(path.join(f.packageDir, references), {
          recursive: true,
        })) {
          const relative = path.posix.join(references, String(name));
          if (fs.statSync(path.join(f.packageDir, relative)).isFile())
            expectedFiles.push(relative);
        }
      }
    }
    expect(
      Object.entries(zip.files)
        .filter(([, entry]) => !entry.dir)
        .map(([name]) => name)
        .sort(),
    ).toEqual(expectedFiles.sort());
    expect(zip.file('package.build.yaml')).toBeNull();
  });

  it('rejects a Skill reference to a missing file', () => {
    const f = fixture();
    const skill = f.config.skills[0];
    fs.appendFileSync(path.join(f.packageDir, skill.entry), '\nSee [missing](references/missing.md).\n');
    expect(() => validateContractManifest(f.contract, f.packageDir)).toThrow('未装包或不存在');
  });

  it('rejects a scope set that differs from the registered contract', () => {
    const f = fixture();
    f.contract.paths['/api/actions/approvals'].get['x-workbench-required-scopes'] = ['oa:read', 'other:scope'];
    expect(() => validateContractManifest(f.contract, f.packageDir)).toThrow('Scope 集合不一致');
  });

  it('rejects an OpenAPI operationId or identity that differs from the registry declaration', () => {
    const operationId = fixture();
    operationId.contract.paths['/api/actions/approvals'].get.operationId = 'oa.wrong.action';
    expect(() => validateContractManifest(operationId.contract, operationId.packageDir)).toThrow('operationId 与 Registry Action ID 不一致');

    const identity = fixture();
    identity.contract.paths['/api/actions/approvals'].get['x-workbench-identity-modes'] = ['application'];
    expect(() => validateContractManifest(identity.contract, identity.packageDir)).toThrow('identityMode 不一致');
  });

  it('rejects a template reference to an undeclared input', () => {
    const f = fixture();
    f.manifest.actions.find((action: { key: string }) => action.key === 'oa.approval.list').input.scope.default = '{{input.missing}}';
    fs.writeFileSync(f.manifestPath, yaml.stringify(f.manifest));
    expect(() => validateContractManifest(f.contract, f.packageDir)).toThrow('模板引用未声明输入');
  });

  it('rejects an input field that is not mapped to the registered operation', () => {
    const f = fixture();
    f.manifest.actions.find((action: { key: string }) => action.key === 'oa.approval.list').input.unused = { type: 'string' };
    fs.writeFileSync(f.manifestPath, yaml.stringify(f.manifest));
    expect(() => validateContractManifest(f.contract, f.packageDir)).toThrow('未映射输入');
  });

  it('resolves local schema refs and unions anyOf/oneOf request fields with required intersection', () => {
    const f = fixture();
    f.contract.components = { schemas: {
      CreateRequest: { oneOf: [
        { $ref: '#/components/schemas/CreateVariantA' },
        { $ref: '#/components/schemas/CreateVariantB' },
      ] },
      CreateVariantA: {
        type: 'object',
        properties: {
          templateId: { type: 'string' },
          formData: { $ref: '#/components/schemas/RecursiveFormData' },
          idempotencyKey: { type: 'string' },
        },
        required: ['templateId', 'formData', 'idempotencyKey'],
      },
      CreateVariantB: {
        type: 'object',
        properties: {
          templateId: { type: 'string' },
          formData: { $ref: '#/components/schemas/RecursiveFormData' },
          selectedApprovers: { type: 'object' },
        },
        required: ['templateId', 'formData', 'selectedApprovers'],
      },
      RecursiveFormData: {
        type: 'object',
        properties: { child: { $ref: '#/components/schemas/RecursiveNode' } },
      },
      RecursiveNode: {
        type: 'object',
        properties: { child: { $ref: '#/components/schemas/RecursiveNode' } },
      },
    } };
    f.contract.paths['/api/actions/approvals'].post.requestBody.content['application/json'].schema = {
      $ref: '#/components/schemas/CreateRequest',
    };
    expect(validateContractManifest(f.contract, f.packageDir).schemaVersion).toBe(2);

    const anyOf = fixture();
    anyOf.contract.components = structuredClone(f.contract.components);
    delete anyOf.contract.components.schemas.CreateRequest.oneOf;
    anyOf.contract.components.schemas.CreateRequest.anyOf = [
      { $ref: '#/components/schemas/CreateVariantA' },
      { $ref: '#/components/schemas/CreateVariantB' },
    ];
    anyOf.contract.paths['/api/actions/approvals'].post.requestBody.content['application/json'].schema = {
      $ref: '#/components/schemas/CreateRequest',
    };
    expect(validateContractManifest(anyOf.contract, anyOf.packageDir).schemaVersion).toBe(2);
  });

  it('rejects external, missing, cyclic and mismatched local schema references', () => {
    const external = fixture();
    external.contract.paths['/api/actions/approvals'].post.requestBody.content['application/json'].schema = {
      $ref: 'https://example.com/schema.json',
    };
    expect(() => validateContractManifest(external.contract, external.packageDir)).toThrow('仅支持 components/schemas');

    const missing = fixture();
    missing.contract.paths['/api/actions/approvals'].post.requestBody.content['application/json'].schema = {
      $ref: '#/components/schemas/Missing',
    };
    expect(() => validateContractManifest(missing.contract, missing.packageDir)).toThrow('引用目标不存在');

    const cyclic = fixture();
    cyclic.contract.components = { schemas: {
      LoopA: { $ref: '#/components/schemas/LoopB' },
      LoopB: { $ref: '#/components/schemas/LoopA' },
    } };
    cyclic.contract.paths['/api/actions/approvals'].post.requestBody.content['application/json'].schema = {
      $ref: '#/components/schemas/LoopA',
    };
    expect(() => validateContractManifest(cyclic.contract, cyclic.packageDir)).toThrow('直接循环');

    const mismatch = fixture();
    mismatch.contract.paths['/api/actions/approvals'].post.requestBody.content['application/json'].schema.anyOf = [
      { type: 'object', properties: { templateId: { type: 'string' }, formData: { type: 'string' } }, required: ['templateId', 'formData'] },
      { type: 'object', properties: { templateId: { type: 'string' }, formData: { type: 'object' } }, required: ['templateId', 'formData'] },
    ];
    expect(() => validateContractManifest(mismatch.contract, mismatch.packageDir)).toThrow('参数类型不一致');
  });

  it('builds the selected Skill publish payload from package.build.yaml', () => {
    const f = fixture();
    fs.mkdirSync(path.join(f.packageDir, 'oa-workbench-summary', 'references'), { recursive: true });
    fs.writeFileSync(path.join(f.packageDir, 'oa-workbench-summary', 'SKILL.md'), '# Summary\nAction: `oa.approval.list`.\n');
    fs.writeFileSync(path.join(f.packageDir, 'oa-workbench-summary', 'references', 'guide.md'), '# Guide\n');
    f.config.skills.push({
      key: 'oa-workbench-summary',
      entry: 'oa-workbench-summary/SKILL.md',
      actionIds: ['oa.approval.list'],
    });
    fs.writeFileSync(f.configPath, yaml.stringify(f.config));
    expect(buildSkillPublishDocument(f.packageDir, 'oa-workbench-summary')).toEqual({
      key: 'oa-workbench-summary',
      actionIds: ['oa.approval.list'],
      files: [
        { path: 'SKILL.md', content: '# Summary\nAction: `oa.approval.list`.\n' },
        { path: 'references/guide.md', content: '# Guide\n' },
      ],
    });
    expect(() => buildSkillPublishDocument(f.packageDir)).toThrow('必须指定 --skill-key');
  });

  it('rejects unknown and duplicate Action IDs', () => {
    const unknown = fixture();
    unknown.manifest.actions.push({
      key: 'oa.unknown.action',
      name: '未知 Action',
      method: 'GET',
      url: '{{base}}/api/actions/unknown',
      identityMode: 'user_delegated',
      requiredScopes: ['oa:read'],
      input: {},
    });
    unknown.config.skills[0].actionIds.push('oa.unknown.action');
    fs.appendFileSync(
      path.join(unknown.packageDir, unknown.config.skills[0].entry),
      '\nUnknown: `oa.unknown.action`.\n',
    );
    fs.writeFileSync(unknown.manifestPath, yaml.stringify(unknown.manifest));
    fs.writeFileSync(unknown.configPath, yaml.stringify(unknown.config));
    expect(() => validateContractManifest(unknown.contract, unknown.packageDir)).toThrow('未在 SDK/OpenAPI Registry 注册');

    const duplicate = fixture();
    duplicate.manifest.actions.push({ ...duplicate.manifest.actions[0] });
    fs.writeFileSync(duplicate.manifestPath, yaml.stringify(duplicate.manifest));
    expect(() => validateContractManifest(duplicate.contract, duplicate.packageDir)).toThrow('重复 Action key');
  });

  it('rejects path traversal and secret files from Skill references', () => {
    const pathEscape = fixture();
    pathEscape.config.skills[0].entry = '../outside/SKILL.md';
    fs.writeFileSync(pathEscape.configPath, yaml.stringify(pathEscape.config));
    expect(() => validateContractManifest(pathEscape.contract, pathEscape.packageDir)).toThrow('不允许路径穿越');

    const secret = fixture();
    fs.writeFileSync(path.join(secret.packageDir, 'oa-approval-operations', 'references', '.env'), 'TOKEN=sample');
    expect(() => validateContractManifest(secret.contract, secret.packageDir)).toThrow('拒绝将疑似秘密');

    const unsupported = fixture();
    fs.writeFileSync(path.join(unsupported.packageDir, 'oa-approval-operations', 'references', 'customer-export.csv'), 'customer,data');
    expect(() => validateContractManifest(unsupported.contract, unsupported.packageDir)).toThrow('不支持的 Skill 引用文件扩展名');
  });

  it('rejects an icon symlink that points outside the package directory', async () => {
    const f = fixture();
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'oa-package-outside-'));
    tempDirs.push(outside);
    const secretIcon = path.join(outside, 'private.svg');
    fs.writeFileSync(secretIcon, '<svg>private</svg>');
    fs.rmSync(path.join(f.packageDir, 'icon.svg'));
    fs.symlinkSync(secretIcon, path.join(f.packageDir, 'icon.svg'));
    await expect(buildAppZip(path.join(f.packageDir, 'out.zip'), undefined, f.contract, f.packageDir))
      .rejects.toThrow('普通文件');
  });
});
