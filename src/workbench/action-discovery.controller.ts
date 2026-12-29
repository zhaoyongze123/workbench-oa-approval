import { assertActionReadBudget } from '../common/action-response-budget.js';
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  Optional,
  Post,
  Query,
} from '@nestjs/common';
import type { Actor } from '@basilos-ai/workbench-sdk';
import { ExposeApi, WorkbenchActor, WorkbenchRegistry } from '@basilos-ai/workbench-sdk/nestjs';
import {
  TemplateGetSchema,
  TemplateSearchSchema,
} from '../approval/template-query.schemas.js';
import { TemplateQueryService } from '../approval/template-query.service.js';
import { DirectorySearchSchema } from '../users/directory.schemas.js';
import { DirectoryService } from '../users/directory.service.js';
import { capabilitiesOverviewQuerySchema } from './discovery-action-definitions.js';
import { UserService } from './user.service.js';

const DOMAIN_META: Array<{
  domain: string;
  skillKey: string;
  summary: string;
  adminOnly?: boolean;
  match: (id: string) => boolean;
}> = [
  {
    domain: 'approval-operations',
    skillKey: 'oa-approval-operations',
    summary: '审批发起、查询、详情按需读取、审批决定、转交、退回、撤回、催办、评论、通知与附件',
    match: (id) =>
      id.startsWith('oa.approval.') ||
      id.startsWith('oa.task.') ||
      id.startsWith('oa.notification.') ||
      id.startsWith('oa.attachment.') ||
      id === 'oa.workbench.summary' ||
      id === 'oa.context.get' ||
      id === 'oa.preferences.update' ||
      id === 'oa.capabilities',
  },
  {
    domain: 'template-design',
    skillKey: 'oa-template-design',
    summary: '审批模板能力查询、草稿新建/局部patch/校验/模拟/差异对比/发布/恢复/复制/启停/删除草稿',
    adminOnly: true,
    match: (id) => id.startsWith('oa.template.'),
  },
  {
    domain: 'business-analysis',
    skillKey: 'oa-business-analysis',
    summary: '审批统计口径查询、多维聚合统计与有界报表导出',
    adminOnly: true,
    match: (id) => id.startsWith('oa.analytics.'),
  },
  {
    domain: 'account-administration',
    skillKey: 'oa-account-administration',
    summary: '组织通讯录搜索、账号详情、角色变更、停启用与部门/用户组管理',
    adminOnly: true,
    match: (id) => id.startsWith('oa.admin.') || id === 'oa.directory.search',
  },
  {
    domain: 'system-administration',
    skillKey: 'oa-system-administration',
    summary: '系统设置读取/更新、审计日志检索与运行状态检查',
    adminOnly: true,
    match: (id) =>
      id.startsWith('oa.settings.') ||
      id.startsWith('oa.audit.') ||
      id.startsWith('oa.system.'),
  },
];

@Controller('api/actions')
export class DiscoveryActionsController {
  constructor(
    private readonly directory: DirectoryService,
    private readonly templates: TemplateQueryService,
    private readonly users: UserService,
    @Optional() private readonly registry?: WorkbenchRegistry,
  ) {}

  private resolveActorUser(actor: Actor) {
    const workbenchUserId = actor.userId();
    if (!workbenchUserId) {
      throw new ForbiddenException('需要当前成员的用户委托身份');
    }
    return this.users.assertActive(
      this.users.ensureByWorkbenchId(
        workbenchUserId,
        actor.getUserDisplayName() ?? undefined,
      ),
    );
  }

  @Get('capabilities')
  @Header('Cache-Control', 'no-store, private')
  @ExposeApi({
    id: 'oa.capabilities',
    scope: 'oa:read',
    identities: ['user_delegated'],
  })
  getCapabilities(@WorkbenchActor() actor: Actor, @Query() query: unknown) {
    const user = this.resolveActorUser(actor);
    const input = capabilitiesOverviewQuerySchema.parse(query ?? {});
    const grantedScopes = actor.getScopes();
    const apis = (this.registry?.getManifest().apis ?? []).filter(
      (api) => api.id !== 'users.sync',
    );
    const domains = DOMAIN_META.filter((d) => !input.domain || d.domain === input.domain).map(
      (meta) => {
        const domainApis = apis.filter((api) => meta.match(api.id));
        return {
          domain: meta.domain,
          skillKey: meta.skillKey,
          summary: meta.summary,
          actions: domainApis.map((api) => {
            const requiredScopes = api.scopes ?? [];
            const scopeAllowed =
              requiredScopes.length === 0 || requiredScopes.some((s) => actor.hasScope(s));
            const roleAllowed =
              !meta.adminOnly ||
              api.id === 'oa.template.search' ||
              api.id === 'oa.template.get' ||
              api.id === 'oa.template.list' ||
              api.id === 'oa.template.versions' ||
              api.id === 'oa.directory.search' ||
              user.role === 'admin';
            return {
              id: api.id,
              method: api.method,
              scope: requiredScopes[0] ?? null,
              allowed: scopeAllowed && roleAllowed,
            };
          }),
        };
      },
    );
    return assertActionReadBudget(
      {
        actor: {
          userId: user.id,
          displayName: user.displayName,
          role: user.role,
          grantedScopes,
        },
        totalActions: domains.reduce((sum, d) => sum + d.actions.length, 0),
        domains,
        workflows: [
          {
            goal: '从零创建并发布审批模板',
            steps: [
              'oa.template.capabilities (includeModels="true")',
              'oa.directory.search (按需查找审批人/部门/用户组)',
              'oa.template.save-draft (新建草稿不传 templateId)',
              'oa.template.validate -> oa.template.simulate -> oa.template.publish',
            ],
          },
          {
            goal: '清理未发布的错误草稿',
            steps: ['oa.template.get (拿 lockVersion)', 'oa.template.delete-draft'],
          },
          {
            goal: '发起并追踪审批',
            steps: [
              'oa.template.search -> oa.approval.preview',
              'oa.approval.create (body 传 idempotencyKey) -> oa.approval.recover (未知结果核验)',
            ],
          },
        ],
      },
      '能力总览超出预算，请通过 domain 参数按域过滤读取',
    );
  }

  @Post('directory/search')
  @HttpCode(200)
  @ExposeApi({
    id: 'oa.directory.search',
    scope: 'oa:org:read',
    identities: ['user_delegated'],
  })
  searchDirectory(@WorkbenchActor() actor: Actor, @Body() body: unknown) {
    this.resolveActorUser(actor);
    const input = DirectorySearchSchema.parse(body);
    return assertActionReadBudget(this.directory.search(input), '响应超出上下文预算，请缩小分页或选择更小分区后重新读取');
  }

  @Get('templates')
  @ExposeApi({
    id: 'oa.template.search',
    scope: 'oa:template:read',
    identities: ['user_delegated'],
  })
  searchTemplates(@WorkbenchActor() actor: Actor, @Query() query: unknown) {
    const user = this.resolveActorUser(actor);
    const input = TemplateSearchSchema.parse(query);
    return assertActionReadBudget(this.templates.search({ id: user.id, role: user.role }, input), '响应超出上下文预算，请缩小分页或选择更小分区后重新读取');
  }

  @Post('templates/read')
  @HttpCode(200)
  @ExposeApi({
    id: 'oa.template.get',
    scope: 'oa:template:read',
    identities: ['user_delegated'],
  })
  getTemplate(@WorkbenchActor() actor: Actor, @Body() body: unknown) {
    const user = this.resolveActorUser(actor);
    const input = TemplateGetSchema.parse(body);
    return assertActionReadBudget(this.templates.get({ id: user.id, role: user.role }, input), '模板分区超出预算，请分别读取 metadata、form、ui、flow 或 launchPolicy');
  }
}
