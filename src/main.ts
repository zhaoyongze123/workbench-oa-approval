import 'reflect-metadata';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NestFactory } from '@nestjs/core';
import express, { type NextFunction, type Request, type Response } from 'express';
import { AppModule } from './app.module.js';
import { TemplateService } from './approval/template.service.js';
import { applyBodyParsers } from './common/payload-limits.js';
import { createDatabase } from './db/database.js';
import { seedDefaultTemplates } from './seed/seed-templates.js';
import { ensureDemoUser } from './seed/demo-users.js';
import { UserAdminService } from './users/user-admin.service.js';
import { getBootstrapAdminWorkbenchIds, UserService } from './workbench/user.service.js';
import { loadWorkbenchConfig } from './workbench/config.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function seedDemoIfEmpty(
  users: UserService,
  templates: TemplateService,
): Promise<void> {
  const admin = ensureDemoUser(users, {
    id: 'u_admin',
    workbenchUserId: '1000',
    displayName: '系统管理员',
    email: 'admin@oa.local',
    department: '信息部',
    role: 'admin',
  });
  const mgr = ensureDemoUser(users, {
    id: 'u_mgr',
    workbenchUserId: '1002',
    displayName: '张伟（主管）',
    email: 'zhangwei@oa.local',
    department: '产品研发部',
    role: 'member',
  });
  const fin = ensureDemoUser(users, {
    id: 'u_fin',
    workbenchUserId: '1003',
    displayName: '王芳（财务）',
    email: 'wangfang@oa.local',
    department: '财务部',
    role: 'member',
  });
  const req = ensureDemoUser(users, {
    id: 'u_req',
    workbenchUserId: '1001',
    displayName: '李四（员工）',
    email: 'lisi@oa.local',
    department: '产品研发部',
    role: 'member',
    managerId: mgr.id,
  });
  void req;

  if (
    admin.role === 'admin' &&
    templates.listAllTemplatesForAdmin(admin.role).length === 0
  ) {
    await seedDefaultTemplates(templates, admin.role, mgr.id, fin.id);
  }
}

async function bootstrap() {
  const workbenchConfig = loadWorkbenchConfig();
  if (process.env.NODE_ENV === 'production') {
    if (process.env.OA_DEV_AUTH === 'true' || process.env.OA_SEED_DEMO === 'true') {
      throw new Error(
        '生产模式 (NODE_ENV=production) 严禁开启 OA_DEV_AUTH 或 OA_SEED_DEMO',
      );
    }
  }

  const dbPath =
    process.env.OA_DB_PATH || path.join(ROOT_DIR, 'data', 'oa-approval.sqlite');
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const dbCtx = createDatabase(dbPath);

  const app = await NestFactory.create(
    AppModule.register({
      workbench: workbenchConfig.workbench,
      applicationId: workbenchConfig.applicationId,
      dbContext: dbCtx,
    }),
    { bodyParser: false },
  );
  applyBodyParsers(app);

  app.enableShutdownHooks();

  if (process.env.OA_SEED_DEMO === 'true' && process.env.NODE_ENV !== 'production') {
    await seedDemoIfEmpty(app.get(UserService), app.get(TemplateService));
    app.get(UserAdminService).seedDefaultDepartments();
  }

  const bootstrapAdmins = getBootstrapAdminWorkbenchIds();
  if (bootstrapAdmins.size > 0) {
    const userSvc = app.get(UserService);
    for (const wbId of bootstrapAdmins) {
      userSvc.ensureByWorkbenchId(wbId, `Admin-${wbId}`);
    }
  }

  const expressApp = app.getHttpAdapter().getInstance();
  expressApp.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (req.path.startsWith('/api/actions/') || req.path.startsWith('/integration/')) {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Frame-Options', 'DENY');
    } else if (!req.path.startsWith('/api/')) {
      const frameOrigin =
        process.env.WORKBENCH_ORIGIN || 'https://app.workbench.aos.work';
      res.setHeader('Content-Security-Policy', `frame-ancestors 'self' ${frameOrigin}`);
    }
    next();
  });

  const frontendDist = path.join(ROOT_DIR, 'frontend', 'dist');
  if (fs.existsSync(frontendDist)) {
    expressApp.use(express.static(frontendDist));
    expressApp.get(/^(?!\/api\/|\/integration\/).*/, (_req: Request, res: Response) => {
      res.sendFile(path.join(frontendDist, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3108);
  const host = process.env.HOST || '0.0.0.0';
  await app.listen(port, host);
  console.log(`OA Approval server listening on http://${host}:${port}`);
}

bootstrap().catch((err) => {
  console.error('Failed to start OA Approval server:', err);
  process.exit(1);
});
