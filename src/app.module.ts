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
import { OA_SCOPE_NAMES } from './workbench/scope-names.js';
import { AccountAdminActionsController } from './workbench/action-account-admin.controller.js';
import { SystemActionsController } from './workbench/action-system.controller.js';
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
  WORKBENCH_EVENT_OPTIONS,
  WorkbenchEventPublisherService,
} from './workbench/workbench-event-publisher.service.js';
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
          scopeNames: OA_SCOPE_NAMES,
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
        SystemActionsController,
        AccountAdminActionsController,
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
        { provide: WORKBENCH_EVENT_OPTIONS, useValue: config.workbench },
        WorkbenchEventPublisherService,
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
        WorkbenchEventPublisherService,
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
