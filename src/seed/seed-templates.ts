import { TemplateService } from '../approval/template.service.js';

export async function seedDefaultTemplates(
  templates: TemplateService,
  adminRole: string,
  defaultApproverId: string,
  financeApproverId: string,
) {
  const leave = templates.saveDraft(adminRole, {
    code: 'leave_request',
    name: '请假审批',
    description: '员工请假申请（直属主管审批，超过3天需二次审批）',
    formSchema: {
      type: 'object',
      required: ['leaveType', 'days', 'reason'],
      properties: {
        leaveType: {
          type: 'string',
          title: '请假类型',
          enum: ['年假', '病假', '事假', '调休'],
        },
        days: { type: 'number', title: '请假天数', minimum: 0.5 },
        startDate: { type: 'string', title: '开始日期', format: 'date' },
        reason: { type: 'string', title: '请假事由', minLength: 1 },
      },
    },
    flowDefinition: {
      stages: [
        {
          id: 'stage_manager',
          name: '直属主管审批',
          mode: 'any',
          assigneeType: 'manager',
          assigneeIds: [],
        },
        {
          id: 'stage_hr',
          name: '人事复核',
          mode: 'any',
          assigneeType: 'users',
          assigneeIds: [financeApproverId],
          conditionFeel: 'form.days > 3',
        },
      ],
    },
  });
  await templates.publishTemplate(adminRole, leave.id);

  const expense = templates.saveDraft(adminRole, {
    code: 'expense_reimbursement',
    name: '费用报销',
    description: '日常报销与差旅报销（金额 >= 5000 需财务审批）',
    formSchema: {
      type: 'object',
      required: ['title', 'amount', 'category'],
      properties: {
        title: { type: 'string', title: '报销事由', minLength: 1 },
        amount: { type: 'number', title: '报销金额（元）', minimum: 0 },
        category: {
          type: 'string',
          title: '费用类型',
          enum: ['差旅费', '办公用品', '招待费', '其他'],
        },
      },
    },
    flowDefinition: {
      stages: [
        {
          id: 'stage_manager',
          name: '主管审批',
          mode: 'any',
          assigneeType: 'users',
          assigneeIds: [defaultApproverId],
        },
        {
          id: 'stage_finance',
          name: '财务审批',
          mode: 'any',
          assigneeType: 'users',
          assigneeIds: [financeApproverId],
          conditionFeel: 'form.amount >= 5000',
        },
      ],
    },
  });
  await templates.publishTemplate(adminRole, expense.id);

  const general = templates.saveDraft(adminRole, {
    code: 'general_approval',
    name: '通用审批',
    description: '通用事项申请',
    formSchema: {
      type: 'object',
      required: ['subject', 'details'],
      properties: {
        subject: { type: 'string', title: '申请事项', minLength: 1 },
        details: { type: 'string', title: '详细说明', minLength: 1 },
      },
    },
    flowDefinition: {
      stages: [
        {
          id: 'stage_approver',
          name: '审批人确认',
          mode: 'any',
          assigneeType: 'users',
          assigneeIds: [defaultApproverId],
        },
      ],
    },
  });
  await templates.publishTemplate(adminRole, general.id);

  return { leave, expense, general };
}
