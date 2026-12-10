import { DirectoryService } from './users/directory.service.js';
import { TemplateQueryService } from './approval/template-query.service.js';
import { TemplateDesignService } from './approval/template-design.service.js';
import { TemplateValidationService } from './approval/template-validation.service.js';
import { FlowSimulationService } from './approval/flow-simulation.service.js';
import { TemplateDesignCapabilitiesService } from './approval/template-design-capabilities.service.js';
import { DiscoveryActionsController } from './workbench/action-discovery.controller.js';
import { TemplateDesignActionsController } from './workbench/action-template-design.controller.js';
import {
  Module,
  type DynamicModule,
  type MiddlewareConsumer,
  type NestModule,
} from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import type { WorkbenchOptions } from '@basilos-ai/workbench-sdk';
import { WorkbenchModule } from '@basilos-ai/workbench-sdk/nestjs';
import { AttachmentController } from './attachment/attachment.controller.js';
import { AttachmentService } from './attachment/attachment.service.js';
import { ReminderService } from './scheduler/reminder.service.js';
import {
  SettingsController,
  SettingsPublicController,
} from './settings/settings.controller.js';
import { SettingsService } from './settings/settings.service.js';
import { AnalyticsActionsController } from './workbench/action-analytics.controller.js';
import { AnalyticsController } from './analytics/analytics.controller.js';
import { AnalyticsService } from './analytics/analytics.service.js';
import { ApprovalAccessPolicy } from './approval/approval.policy.js';
import { ApprovalService } from './approval/approval.service.js';
import { ApproverResolver } from './approval/approver-resolver.js';
import { FieldPermissionService } from './approval/field-permission.service.js';
import { DB_CONTEXT, TemplateService } from './approval/template.service.js';
import { AbilityFactory } from './authz/ability.factory.js';
import { PayloadStructureMiddleware } from './common/payload-limits.js';
import { ZodExceptionFilter } from './common/zod-exception.filter.js';
import { createDatabase, type DatabaseContext } from './db/database.js';
import { UserAdminController } from './users/user-admin.controller.js';
import { UserAdminService } from './users/user-admin.service.js';
import { BpmnWorkflowAdapter } from './workflow/bpmn-workflow.adapter.js';
import { PersonalActionsController } from './workbench/action-personal.controller.js';
import { ApprovalActionsController } from './workbench/action-approval.controller.js';
import {
  APPLICATION_ID,
  BrowserIdentityGuard,
} from './workbench/browser-identity.guard.js';
import { HealthController } from './workbench/health.controller.js';
import { UserService } from './workbench/user.service.js';
import { UserSyncController } from './workbench/user-sync.controller.js';
import { WebApprovalController } from './workbench/web-approval.controller.js';
import { UserPreferencesController } from './users/user-preferences.controller.js';
import { UserPreferencesService } from './users/user-preferences.service.js';

export interface AppConfig {
  workbench: WorkbenchOptions;
  applicationId: string;
  dbPath?: string;
  dbContext?: DatabaseContext;
}

@Module({})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(PayloadStructureMiddleware).forRoutes('*');
  }

  static register(config: AppConfig): DynamicModule {
    const dbCtx = config.dbContext ?? createDatabase(config.dbPath ?? ':memory:');
    return {
      module: AppModule,
      imports: [
        ...(process.env.VITEST === 'true' ? [] : [ScheduleModule.forRoot()]),
        WorkbenchModule.forRoot({
          ...config.workbench,
          contractOnly: true,
          scopeNames: {
            'oa:read': '读取审批模板、审批单与待办任务',
            'oa:write': '发起、审批、转交、撤回与评论审批单',
            'users.sync': '同步成员资料',
            'oa:org:read': '搜索审批所需人员、部门与用户组',
            'oa:template:read': '查询模板摘要、配置与版本',
            'oa:template:design': '设计、校验和模拟审批模板草稿',
            'oa:template:publish': '发布及管理正式模板生效状态',
            'oa:analytics:read': '读取经授权的OA业务统计',
          },
        }),
      ],
      controllers: [
        DiscoveryActionsController,
        TemplateDesignActionsController,
        HealthController,
        WebApprovalController,
        UserAdminController,
        AnalyticsController,
        AnalyticsActionsController,
        AttachmentController,
        SettingsController,
        SettingsPublicController,
        ApprovalActionsController,
        PersonalActionsController,
        UserSyncController,
        UserPreferencesController,
      ],
      providers: [
        DirectoryService,
        TemplateQueryService,
        TemplateDesignService,
        TemplateValidationService,
        FlowSimulationService,
        TemplateDesignCapabilitiesService,
        { provide: APP_FILTER, useClass: ZodExceptionFilter },
        { provide: DB_CONTEXT, useValue: dbCtx },
        { provide: APPLICATION_ID, useValue: config.applicationId },
        BpmnWorkflowAdapter,
        AbilityFactory,
        UserAdminService,
        AnalyticsService,
        AttachmentService,
        ReminderService,
        SettingsService,
        ApprovalAccessPolicy,
        ApproverResolver,
        FieldPermissionService,
        TemplateService,
        ApprovalService,
        UserService,
        UserPreferencesService,
        BrowserIdentityGuard,
      ],
      exports: [
        DB_CONTEXT,
        BpmnWorkflowAdapter,
        ApprovalAccessPolicy,
        ApproverResolver,
        FieldPermissionService,
        TemplateService,
        ApprovalService,
        UserService,
      ],
    };
  }
}
