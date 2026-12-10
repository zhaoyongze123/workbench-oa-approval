import { ForbiddenException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { ApprovalService } from '../src/approval/approval.service.js';
import { TemplateService } from '../src/approval/template.service.js';
import { createDatabase } from '../src/db/database.js';
import { UserService } from '../src/workbench/user.service.js';

describe('Approval detail definition snapshot', () => {
  it('uses the published template version captured by the instance and enforces instance ACL', async () => {
    const dbCtx = createDatabase(':memory:');
    const moduleRef = await Test.createTestingModule({
      imports: [
        AppModule.register({
          workbench: {
            url: 'http://127.0.0.1:9999',
            audience: 'oa',
            allowInsecureLocalhost: true,
          },
          applicationId: '101',
          dbContext: dbCtx,
        }),
      ],
    }).compile();

    try {
      const users = moduleRef.get(UserService);
      const templates = moduleRef.get(TemplateService);
      const approvals = moduleRef.get(ApprovalService);
      const admin = users.upsertLocalUser({
        id: 'detail_admin',
        workbenchUserId: 'detail_admin',
        displayName: '管理员',
        role: 'admin',
      });
      const requester = users.upsertLocalUser({
        id: 'detail_requester',
        workbenchUserId: 'detail_requester',
        displayName: '申请人',
        role: 'member',
      });
      const approver = users.upsertLocalUser({
        id: 'detail_approver',
        workbenchUserId: 'detail_approver',
        displayName: '审批人',
        role: 'member',
      });
      const outsider = users.upsertLocalUser({
        id: 'detail_outsider',
        workbenchUserId: 'detail_outsider',
        displayName: '无关成员',
        role: 'member',
      });

      const v1 = templates.saveDraft(admin.role, {
        code: 'approval_detail_snapshot',
        name: '详情快照模板 v1',
        formSchema: {
          type: 'object',
          required: ['subject'],
          properties: {
            subject: { type: 'string', title: '申请主题 v1' },
          },
        },
        uiSchema: { subject: { 'ui:placeholder': 'v1 placeholder' } },
        flowDefinition: {
          schemaVersion: 2,
          nodes: [
            { id: 'start_detail', kind: 'start', data: { title: '提交申请' } },
            {
              id: 'stage_detail',
              kind: 'approval',
              data: {
                title: '部门经理审批 v1',
                assigneeType: 'users',
                assigneeIds: [approver.id],
                mode: 'any',
              },
            },
            { id: 'end_detail', kind: 'end', data: { title: '结束' } },
          ],
        },
      });
      await templates.publishTemplate(admin.role, v1.id, v1.lockVersion);

      const created = await approvals.createInstance(requester.id, {
        templateId: v1.id,
        formData: { subject: '版本快照验收' },
      });
      const publishedVersionId = created.instance.templateVersionId;

      const v2 = templates.saveDraft(admin.role, {
        templateId: v1.id,
        expectedLockVersion: templates.getTemplateById(v1.id).lockVersion,
        code: 'approval_detail_snapshot',
        name: '详情快照模板 v2',
        formSchema: {
          type: 'object',
          required: ['subject'],
          properties: {
            subject: { type: 'string', title: '申请主题 v2' },
            newField: { type: 'string', title: 'v2 新字段' },
          },
        },
        uiSchema: { subject: { 'ui:placeholder': 'v2 placeholder' } },
        flowDefinition: {
          schemaVersion: 2,
          nodes: [
            { id: 'start_detail', kind: 'start', data: { title: '提交申请' } },
            {
              id: 'stage_detail',
              kind: 'approval',
              data: {
                title: '财务负责人复核 v2',
                assigneeType: 'users',
                assigneeIds: [approver.id],
                mode: 'any',
              },
            },
            { id: 'end_detail', kind: 'end', data: { title: '结束' } },
          ],
        },
      });
      expect(v2.id).toBe(v1.id);
      await templates.publishTemplate(admin.role, v2.id, v2.lockVersion);

      const historicalDetail = approvals.getInstance(
        requester.id,
        created.instance.id,
      ) as {
        instance: { templateVersionId: string };
        definition: {
          formSchema: { properties: Record<string, { title?: string }> };
          uiSchema: Record<string, { 'ui:placeholder'?: string }>;
          stageNames: Record<string, string>;
        };
      };
      expect(historicalDetail.instance.templateVersionId).toBe(publishedVersionId);
      expect(historicalDetail.definition.formSchema.properties.subject.title).toBe(
        '申请主题 v1',
      );
      expect(historicalDetail.definition.formSchema.properties.newField).toBeUndefined();
      expect(historicalDetail.definition.uiSchema.subject['ui:placeholder']).toBe(
        'v1 placeholder',
      );
      expect(historicalDetail.definition.stageNames.stage_detail).toBe('部门经理审批 v1');

      const approverDetail = approvals.getInstance(approver.id, created.instance.id);
      expect(approverDetail.definition).toEqual(historicalDetail.definition);
      expect(() => approvals.getInstance(admin.id, created.instance.id)).toThrow(
        ForbiddenException,
      );
      expect(() => approvals.getInstance(outsider.id, created.instance.id)).toThrow(
        ForbiddenException,
      );
    } finally {
      await moduleRef.close();
      dbCtx.sqlite.close();
    }
  });
});
