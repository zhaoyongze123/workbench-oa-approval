import 'reflect-metadata';
import fs from 'node:fs';
import path from 'node:path';
import { NestFactory } from '@nestjs/core';
import { WorkbenchRegistry } from '@basilos-ai/workbench-sdk/nestjs';
import { AppModule } from '../dist/app.module.js';
import { createDatabase } from '../dist/db/database.js';
import { buildOaOpenApiContract } from '../dist/workbench/contract.js';

async function main() {
  const outIdx = process.argv.indexOf('--output');
  const outPath =
    outIdx >= 0 ? process.argv[outIdx + 1] : '/tmp/oa-approval-openapi.json';

  const dbCtx = createDatabase(':memory:');
  const app = await NestFactory.createApplicationContext(
    AppModule.register({
      workbench: {
        url: process.env.WORKBENCH_URL || 'http://127.0.0.1:3000',
        audience: process.env.WORKBENCH_API_AUDIENCE || 'oa-approval-api',
        allowInsecureLocalhost: true,
      },
      applicationId: process.env.WORKBENCH_APPLICATION_ID || '101',
      dbContext: dbCtx,
    }),
    { logger: false },
  );

  const registry = app.get(WorkbenchRegistry);
  const contract = buildOaOpenApiContract(registry);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(contract, null, 2) + '\n');
  console.log(outPath);

  await app.close();
  dbCtx.sqlite.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
