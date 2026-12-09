import 'reflect-metadata';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { NestFactory } from '@nestjs/core';
import { WorkbenchClient } from '@basilos-ai/workbench-sdk';
import { WorkbenchRegistry } from '@basilos-ai/workbench-sdk/nestjs';
import { AppModule } from '../dist/app.module.js';
import { createDatabase } from '../dist/db/database.js';
import { buildOaOpenApiContract } from '../dist/workbench/contract.js';
import { publishVersion } from './contract-release.mjs';
import { validateContractManifest } from './build-app-zip.mjs';

const { values } = parseArgs({
  options: {
    output: { type: 'string', default: '/tmp/oa-approval-openapi.json' },
    version: { type: 'string', default: 'oa.approval.v1' },
    publish: { type: 'boolean', default: false },
    skill: { type: 'boolean', default: false },
    state: { type: 'string' },
    document: { type: 'string' },
  },
});
async function main() {
  if (!values.version.trim() || values.version.length > 128)
    throw new Error('版本必须为 1–128 个字符');
  if (values.skill && values.document)
    throw new Error('--document 仅用于契约历史文档，不能用于 Skill');
  if (
    values.publish &&
    (!process.env.WORKBENCH_URL?.trim() ||
      !process.env.WORKBENCH_APPLICATION_ID?.trim() ||
      !process.env.WORKBENCH_API_AUDIENCE?.trim())
  )
    throw new Error(
      '发布需要显式配置 WORKBENCH_URL、WORKBENCH_APPLICATION_ID 与 WORKBENCH_API_AUDIENCE',
    );
  if (values.publish && !values.state)
    throw new Error('发布必须指定 --state 持久化记录路径');
  if (values.skill && !values.publish) throw new Error('--skill 仅用于显式 --publish');
  const dbCtx = createDatabase(':memory:');
  const app = await NestFactory.createApplicationContext(
    AppModule.register({
      workbench: { url: 'https://example.invalid', audience: 'oa-contract-preview' },
      applicationId: '1',
      dbContext: dbCtx,
    }),
    { logger: false },
  );
  try {
    let contract;
    if (values.document) {
      try {
        contract = JSON.parse(fs.readFileSync(values.document, 'utf8'));
      } catch {
        throw new Error('历史契约文档无法读取为有效 JSON');
      }
    } else {
      contract = buildOaOpenApiContract(app.get(WorkbenchRegistry), values.version);
    }
    if (contract.info?.version !== values.version || contract.openapi !== '3.0.3')
      throw new Error('契约版本与 --version 不一致或 OpenAPI 版本无效');
    const manifest = validateContractManifest(contract);
    fs.mkdirSync(path.dirname(values.output), { recursive: true });
    fs.writeFileSync(values.output, JSON.stringify(contract, null, 2) + '\n');
    console.log('契约预览已生成：%s', values.output);
    if (!values.publish) return;
    const { loadWorkbenchConfig } = await import('../dist/workbench/config.js');
    const config = loadWorkbenchConfig(process.env, { requireCredentials: true });
    const sdk = new WorkbenchClient(config.workbench);
    const kind = values.skill ? 'skill' : 'contract';
    const document = values.skill
      ? {
          key: 'oa-approval-operations',
          actionIds: manifest.actions.map((action) => action.key),
          files: ['SKILL.md', 'references/operations.md'].map((file) => ({
            path: file,
            content: fs.readFileSync(
              new URL(
                `../plugin/OA_Approval_app_v1.0.0/oa-approval-operations/${file}`,
                import.meta.url,
              ),
              'utf8',
            ),
          })),
        }
      : contract;
    const result = await publishVersion({
      statePath: values.state,
      binding: {
        kind,
        url: config.workbench.url,
        applicationId: config.applicationId,
        audience: config.workbench.audience,
        clientId: config.workbench.credentials.clientId,
        expectedIssuer: config.workbench.expectedIssuer ?? null,
      },
      version: values.version,
      document,
      publish: async (doc, version, revision) =>
        values.skill
          ? (await sdk.publishSkill({ ...doc, version, expectedRevision: revision }))
              .revision
          : sdk.publishContract(doc, version, revision),
    });
    console.log(
      '%s 发布%s，Revision=%s',
      kind,
      result.skipped ? '未变化，跳过' : '已确认',
      result.revision,
    );
  } finally {
    await app.close();
    dbCtx.sqlite.close();
  }
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
