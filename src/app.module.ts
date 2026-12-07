import { Module, type DynamicModule } from '@nestjs/common';
import type { WorkbenchOptions } from '@basilos-ai/workbench-sdk';
import { WorkbenchModule } from '@basilos-ai/workbench-sdk/nestjs';
import { ApprovalAccessPolicy } from './approval/approval.policy.js';
import { ApprovalService } from './approval/approval.service.js';
import { DB_CONTEXT, TemplateService } from './approval/template.service.js';
import { createDatabase, type DatabaseContext } from './db/database.js';
import { BpmnWorkflowAdapter } from './workflow/bpmn-workflow.adapter.js';
import { ApprovalActionsController } from './workbench/action-approval.controller.js';
import {
  APPLICATION_ID,
  BrowserIdentityGuard,
} from './workbench/browser-identity.guard.js';
import { UserService } from './workbench/user.service.js';
import { UserSyncController } from './workbench/user-sync.controller.js';
import { WebApprovalController } from './workbench/web-approval.controller.js';

export interface AppConfig {
  workbench: WorkbenchOptions;
  applicationId: string;
  dbPath?: string;
  dbContext?: DatabaseContext;
}

@Module({})
export class AppModule {
  static register(config: AppConfig): DynamicModule {
    const dbCtx = config.dbContext ?? createDatabase(config.dbPath ?? ':memory:');
    return {
      module: AppModule,
      imports: [
        WorkbenchModule.forRoot({ ...config.workbench, contractOnly: true }),
      ],
      controllers: [
        WebApprovalController,
        ApprovalActionsController,
        UserSyncController,
      ],
      providers: [
        { provide: DB_CONTEXT, useValue: dbCtx },
        { provide: APPLICATION_ID, useValue: config.applicationId },
        BpmnWorkflowAdapter,
        ApprovalAccessPolicy,
        TemplateService,
        ApprovalService,
        UserService,
        BrowserIdentityGuard,
      ],
      exports: [
        DB_CONTEXT,
        BpmnWorkflowAdapter,
        ApprovalAccessPolicy,
        TemplateService,
        ApprovalService,
        UserService,
      ],
    };
  }
}
