import { BadRequestException, ConflictException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { ApprovalService } from '../src/approval/approval.service.js';
import { TemplateService } from '../src/approval/template.service.js';
import { createDatabase } from '../src/db/database.js';
import { UserAdminService } from '../src/users/user-admin.service.js';
import { UserService } from '../src/workbench/user.service.js';

describe('Org Alignment: Departments, Direct Manager & ApproverResolver', () => {
  it('supports department CRUD, rename sync, delete guards, manager cycle check, and dept_head / manager resolution', async () => {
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

    const users = moduleRef.get(UserService);
    const userAdmin = moduleRef.get(UserAdminService);
    const templates = moduleRef.get(TemplateService);
    const approvals = moduleRef.get(ApprovalService);

    const admin = users.upsertLocalUser({
      id: 'u_admin',
      workbenchUserId: '1000',
      displayName: '系统管理员',
      role: 'admin',
    });
    const director = users.upsertLocalUser({
      id: 'u_dir',
      workbenchUserId: '1001',
      displayName: '总监',
      role: 'member',
    });
    const lead = users.upsertLocalUser({
      id: 'u_lead',
      workbenchUserId: '1002',
      displayName: '部门主管',
      role: 'member',
    });
    const emp = users.upsertLocalUser({
      id: 'u_emp',
      workbenchUserId: '1003',
      displayName: '普通员工',
      role: 'member',
    });

    // 1. Create parent & child departments
    const rootDept = userAdmin.createDepartment(admin.id, {
      name: '技术中心',
      headUserId: director.id,
    });
    const planned = { kind: 'department.create' as const, patch: { name: '计划测试部门' } };
    const plan = userAdmin.planOrganizationChange(admin.id, planned);
    expect(userAdmin.listDepartments().some(d => d.name === '计划测试部门')).toBe(false);
    expect(() => userAdmin.confirmOrganizationChange(admin.id, planned, plan.expectedDigest, '0'.repeat(64))).toThrow(ConflictException);
    const confirmed = userAdmin.confirmOrganizationChange(admin.id, planned, plan.expectedDigest, plan.changeDigest);
    expect(userAdmin.listDepartments().some(d => d.id === confirmed.id)).toBe(true);
    expect(() => userAdmin.confirmOrganizationChange(admin.id, planned, plan.expectedDigest, plan.changeDigest)).toThrow(ConflictException);
    const childDept = userAdmin.createDepartment(admin.id, {
      name: '平台研发部',
      parentId: rootDept.id,
      headUserId: lead.id,
    });

    expect(() =>
      userAdmin.createDepartment(admin.id, { name: '平台研发部' }),
    ).toThrow(ConflictException);

    // Parent cycle guard
    expect(() =>
      userAdmin.updateDepartment(admin.id, rootDept.id, {
        parentId: childDept.id,
      }),
    ).toThrow(BadRequestException);

    // Delete guard when child exists
    expect(() => userAdmin.deleteDepartment(admin.id, rootDept.id)).toThrow(
      BadRequestException,
    );

    // 2. Assign user org (departmentId + managerId) and verify cycle protection
    userAdmin.updateUserOrg(admin.id, lead.id, {
      departmentId: childDept.id,
      managerId: director.id,
    });
    userAdmin.updateUserOrg(admin.id, emp.id, {
      departmentId: childDept.id,
      managerId: lead.id,
    });

    // Cycle check: director -> emp creates director -> emp -> lead -> director
    expect(() =>
      userAdmin.updateUserOrg(admin.id, director.id, {
        managerId: emp.id,
      }),
    ).toThrow(BadRequestException);

    // Delete guard when members exist
    expect(() => userAdmin.deleteDepartment(admin.id, childDept.id)).toThrow(
      BadRequestException,
    );

    // Rename department syncs users.department
    userAdmin.updateDepartment(admin.id, childDept.id, { name: '核心平台部' });
    const empDetail = userAdmin.getUserDetail(emp.id);
    expect(empDetail.user.department).toBe('核心平台部');
    expect(empDetail.user.managerName).toBe('部门主管');

    // 3. ApproverResolver resolves dept_head via departments.headUserId & multi_manager via managerId chain
    const tpl = templates.saveDraft(admin.role, {
      code: 'org_align_flow',
      name: '部门与多级主管测试',
      formSchema: {
        type: 'object',
        required: ['title'],
        properties: { title: { type: 'string', title: '标题' } },
      },
      flowDefinition: {
        schemaVersion: 2,
        nodes: [
          { id: 'start_1', kind: 'start', data: { title: '发起' } },
          {
            id: 'stage_head',
            kind: 'approval',
            data: {
              title: '部门负责人审批',
              assigneeType: 'dept_head',
              mode: 'any',
            },
          },
          {
            id: 'stage_mgr2',
            kind: 'approval',
            data: {
              title: '两级主管审批',
              assigneeType: 'multi_manager',
              managerLevel: 2,
              mode: 'sequential',
            },
          },
          { id: 'end_1', kind: 'end', data: { title: '结束' } },
        ],
      },
    });
    await templates.publishTemplate(admin.role, tpl.id, tpl.lockVersion);

    const created = await approvals.createInstance(emp.id, {
      templateId: tpl.id,
      formData: { title: '测试部门负责人与二级主管' },
    });
    expect(created.tasks).toHaveLength(1);
    expect(created.tasks[0].assigneeId).toBe(lead.id);

    const afterHead = await approvals.decideTask(lead.id, {
      instanceId: created.instance.id,
      taskId: created.tasks[0].id,
      decision: 'approved',
      comment: '部门负责人同意',
    });
    const nextPending = afterHead.tasks.find((t) => t.status === 'pending');
    expect(nextPending?.assigneeId).toBe(lead.id);

    const afterMgr1 = await approvals.decideTask(lead.id, {
      instanceId: created.instance.id,
      taskId: nextPending!.id,
      decision: 'approved',
      comment: '一级主管同意',
    });
    const mgr2Pending = afterMgr1.tasks.find((t) => t.status === 'pending');
    expect(mgr2Pending?.assigneeId).toBe(director.id);

    await moduleRef.close();
  });
});
