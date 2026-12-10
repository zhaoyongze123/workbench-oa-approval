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
    category: '人事行政',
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
  await templates.publishTemplate(adminRole, leave.id, leave.lockVersion);

  const expense = templates.saveDraft(adminRole, {
    code: 'expense_reimbursement',
    name: '费用报销',
    description: '日常报销与差旅报销（金额 >= 5000 需财务审批）',
    category: '财务管理',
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
          name: '部门主管审批',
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
  await templates.publishTemplate(adminRole, expense.id, expense.lockVersion);

  const purchase = templates.saveDraft(adminRole, {
    code: 'purchase_request',
    name: '采购申请',
    description: '物品与固定资产采购（金额 >= 10000 需部门与财务复核并抄送行政）',
    category: '采购管理',
    formSchema: {
      type: 'object',
      required: ['title', 'amount', 'vendor'],
      properties: {
        title: { type: 'string', title: '采购物品', minLength: 1 },
        vendor: { type: 'string', title: '供应商', minLength: 1 },
        amount: { type: 'number', title: '预估总金额（元）', minimum: 0 },
        expectedDate: { type: 'string', title: '期望交付日期', format: 'date' },
      },
    },
    flowDefinition: {
      schemaVersion: 2,
      nodes: [
        { id: 'start_purchase', kind: 'start', data: { title: '发起采购' } },
        {
          id: 'cond_purchase_amt',
          kind: 'condition_split',
          data: { title: '采购金额条件' },
          branches: [
            {
              id: 'b_purchase_high',
              kind: 'condition_branch',
              data: { title: '大额采购 >= 10000', conditionFeel: 'form.amount >= 10000' },
              branches: [
                {
                  id: 'stage_purchase_mgr',
                  kind: 'approval',
                  data: { title: '主管审批', assigneeType: 'manager', mode: 'any' },
                },
                {
                  id: 'stage_purchase_fin',
                  kind: 'approval',
                  data: {
                    title: '财务复核',
                    assigneeType: 'users',
                    assigneeIds: [financeApproverId],
                    mode: 'any',
                  },
                },
              ],
            },
            {
              id: 'b_purchase_low',
              kind: 'condition_branch',
              data: { title: '小额采购 < 10000' },
              branches: [
                {
                  id: 'stage_purchase_std',
                  kind: 'approval',
                  data: { title: '主管审批', assigneeType: 'manager', mode: 'any' },
                },
              ],
            },
          ],
        },
        {
          id: 'cc_purchase_admin',
          kind: 'cc',
          data: { title: '抄送行政备案', assigneeType: 'users', assigneeIds: [defaultApproverId] },
        },
        { id: 'end_purchase', kind: 'end', data: { title: '结束' } },
      ],
    },
  });
  await templates.publishTemplate(adminRole, purchase.id, purchase.lockVersion);

  const contract = templates.saveDraft(adminRole, {
    code: 'contract_review',
    name: '合同审批',
    description: '法务与财务并行审核后由管理层终审',
    category: '法务综合',
    formSchema: {
      type: 'object',
      required: ['title', 'counterparty', 'contractAmount'],
      properties: {
        title: { type: 'string', title: '合同名称', minLength: 1 },
        counterparty: { type: 'string', title: '签约对方', minLength: 1 },
        contractAmount: { type: 'number', title: '合同金额（元）', minimum: 0 },
      },
    },
    flowDefinition: {
      schemaVersion: 2,
      nodes: [
        { id: 'start_contract', kind: 'start', data: { title: '发起合同' } },
        {
          id: 'parallel_contract',
          kind: 'parallel_split',
          data: { title: '法务与财务并行审核' },
          branches: [
            {
              id: 'pb_legal',
              kind: 'parallel_branch',
              data: { title: '法务审核路径' },
              branches: [
                {
                  id: 'stage_legal',
                  kind: 'approval',
                  data: {
                    title: '法务审核',
                    assigneeType: 'users',
                    assigneeIds: [defaultApproverId],
                    mode: 'any',
                  },
                },
              ],
            },
            {
              id: 'pb_finance',
              kind: 'parallel_branch',
              data: { title: '财务审核路径' },
              branches: [
                {
                  id: 'stage_fin_review',
                  kind: 'approval',
                  data: {
                    title: '财务审核',
                    assigneeType: 'users',
                    assigneeIds: [financeApproverId],
                    mode: 'any',
                  },
                },
              ],
            },
          ],
        },
        { id: 'end_contract', kind: 'end', data: { title: '结束' } },
      ],
    },
  });
  await templates.publishTemplate(adminRole, contract.id, contract.lockVersion);

  const onboarding = templates.saveDraft(adminRole, {
    code: 'employee_onboarding',
    name: '入职办理',
    description: '新员工入职资源配置（IT 与行政并行办理，支持节点更新工位号）',
    category: '人事行政',
    formSchema: {
      type: 'object',
      required: ['title', 'department', 'joinDate'],
      properties: {
        title: { type: 'string', title: '新员工姓名', minLength: 1 },
        department: { type: 'string', title: '入职部门', minLength: 1 },
        joinDate: { type: 'string', title: '入职日期', format: 'date' },
        seatNo: { type: 'string', title: '分配工位号' },
      },
    },
    flowDefinition: {
      schemaVersion: 2,
      nodes: [
        { id: 'start_onboard', kind: 'start', data: { title: '发起入职' } },
        {
          id: 'handle_seat',
          kind: 'handling',
          data: {
            title: '行政分配工位',
            assigneeType: 'users',
            assigneeIds: [defaultApproverId],
            mode: 'any',
            fieldPermissions: {
              title: 'readonly',
              department: 'readonly',
              joinDate: 'readonly',
              seatNo: 'editable',
            },
          },
        },
        {
          id: 'cc_onboard_fin',
          kind: 'cc',
          data: { title: '抄送薪酬专员', assigneeType: 'users', assigneeIds: [financeApproverId] },
        },
        { id: 'end_onboard', kind: 'end', data: { title: '结束' } },
      ],
    },
  });
  await templates.publishTemplate(adminRole, onboarding.id, onboarding.lockVersion);

  const general = templates.saveDraft(adminRole, {
    code: 'general_approval',
    name: '通用审批',
    description: '通用事项申请',
    category: '通用',
    formSchema: {
      type: 'object',
      required: ['subject', 'details'],
      properties: {
        subject: { type: 'string', title: '申请主题', minLength: 1 },
        details: { type: 'string', title: '申请说明', minLength: 1 },
      },
    },
    flowDefinition: {
      stages: [
        {
          id: 'stage_default',
          name: '指定审批人',
          mode: 'any',
          assigneeType: 'users',
          assigneeIds: [defaultApproverId],
        },
      ],
    },
  });
  await templates.publishTemplate(adminRole, general.id, general.lockVersion);

  return { leave, expense, purchase, contract, onboarding, general };
}
