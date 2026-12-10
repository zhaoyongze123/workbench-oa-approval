import 'reflect-metadata';
import fs from 'node:fs';
import path from 'node:path';
import { Test } from '@nestjs/testing';

// Built production modules, not alternate implementations. Dynamic URLs keep
// the fixture independent of TS loaders and of the working directory.
const load = name => import(new URL('../dist/' + name + '.js', import.meta.url).href);
const ids = { admin: 'eval_admin', manager: 'eval_manager', finance: 'eval_finance',
  legal: 'eval_legal', gm: 'eval_gm', procurement: 'eval_procurement',
  requester: 'eval_requester', outsider: 'eval_outsider', successor: 'eval_successor',
  unassigned: 'eval_unassigned' };
const names = { admin: '测试管理员', manager: '直属主管', finance: '财务', legal: '法务', gm: '总经理',
  procurement: '采购', requester: '发起成员', outsider: '隔离成员', successor: '承接成员', unassigned: '无主管成员' };
const stage = (id, title, assigneeId, extra = {}) => ({
  id, kind: 'approval', data: { title, assigneeType: 'users', assigneeIds: [assigneeId], mode: 'any', ...extra },
});
const manager = () => ({ id: 'stage_manager', kind: 'approval', data: { title: '直属主管', assigneeType: 'manager', mode: 'any', emptyApproverPolicy: 'admin' } });
const flow = nodes => ({ schemaVersion: 2, nodes: [
  { id: 'start_1', kind: 'start', data: { title: '发起' } }, ...nodes,
  { id: 'end_1', kind: 'end', data: { title: '结束' } },
] });
const split = (id, threshold, node) => ({
  id, kind: 'condition_split', data: { title: '金额条件' },
  branches: [
    { id: id + '_high', kind: 'condition_branch', data: { title: '超过门槛', conditionFeel: 'form.amount > ' + threshold }, branches: [node] },
    { id: id + '_default', kind: 'condition_branch', data: { title: '默认' }, branches: [] },
  ],
});
const purchaseFlow = () => flow([manager(),
  split('finance_split', 5000, stage('stage_finance', '财务', ids.finance)),
  split('gm_split', 50000, stage('stage_gm', '总经理', ids.gm)),
  { id: 'cc_procurement', kind: 'cc', data: { title: '采购备案', assigneeType: 'users', assigneeIds: [ids.procurement] } },
]);
const amountSchema = { type: 'object', required: ['title','amount'], properties: {
  title: { type: 'string', title: '事由' }, amount: { type: 'number', minimum: 0, title: '金额' },
  reason: { type: 'string', title: '理由' }, memo: { type: 'string', title: '内部备注' },
} };
const fileSchema = { type: 'array', title: '附件', 'x-oa': { controlType: 'attachment' }, items: { type: 'object' } };
const leaveSchema = { type: 'object', required: ['leaveType','startDate','endDate','days','reason'], properties: {
  leaveType: { type: 'string', title: '请假类型', enum: ['年假','事假','病假'] },
  startDate: { type: 'string', format: 'date', title: '开始日期' },
  endDate: { type: 'string', format: 'date', title: '结束日期' },
  days: { type: 'number', minimum: 1, title: '天数' }, reason: { type: 'string', title: '事由' },
  files: fileSchema,
} };
const date = ms => new Date(ms).toISOString().slice(0,10);
function calendar(referenceTime) {
  const now = Date.parse(referenceTime);
  if (!Number.isFinite(now)) throw new Error('Invalid scenario reference clock');
  const local = new Date(now + 8 * 3600000);
  const day = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  const nextMonday = day + ((8 - local.getUTCDay()) % 7 || 7) * 86400000;
  return { now: new Date(now).toISOString(), from: new Date(day - 8 * 3600000).toISOString(),
    to: new Date(day - 8 * 3600000 + 86400000).toISOString(),
    startDate: date(nextMonday), endDate: date(nextMonday + 2 * 86400000), timezone: 'Asia/Shanghai' };
}

export async function openEvaluationDomain(dbPath) {
  const [{ createDatabase }, { AppModule }, { TemplateService }, { ApprovalService }, { UserService },
    { UserAdminService }, { AttachmentService }, { TemplateValidationService }, { FieldPermissionService },
    { FlowSimulationService }, { SettingsService }, { UserPreferencesService }, { TemplateDesignService }, { AnalyticsService }, { TemplateQueryService }, { DirectoryService }] = await Promise.all([
    load('db/database'), load('app.module'), load('approval/template.service'), load('approval/approval.service'),
    load('workbench/user.service'), load('users/user-admin.service'), load('attachment/attachment.service'),
    load('approval/template-validation.service'), load('approval/field-permission.service'),
    load('approval/flow-simulation.service'), load('settings/settings.service'), load('users/user-preferences.service'),
    load('approval/template-design.service'), load('analytics/analytics.service'), load('approval/template-query.service'), load('users/directory.service'),
  ]);
  const db = createDatabase(dbPath);
  let mod;
  try {
    mod = await Test.createTestingModule({ imports: [AppModule.register({
      workbench: { url: 'http://127.0.0.1:9999', audience: 'ace-fixture', allowInsecureLocalhost: true },
      applicationId: '101', dbContext: db,
    })] }).compile();
    return { db, templates: mod.get(TemplateService), approvals: mod.get(ApprovalService),
      users: mod.get(UserService), org: mod.get(UserAdminService), attachments: mod.get(AttachmentService),
      validator: mod.get(TemplateValidationService), fieldPermissions: mod.get(FieldPermissionService),
      simulation: mod.get(FlowSimulationService), settings: mod.get(SettingsService), preferences: mod.get(UserPreferencesService), designs: mod.get(TemplateDesignService), analytics: mod.get(AnalyticsService), templateQuery: mod.get(TemplateQueryService), directory: mod.get(DirectoryService),
      async close() { try { await mod.close(); } finally { db.sqlite.close(); } },
    };
  } catch (error) { db.sqlite.close(); throw error; }
}

/** Creates only synthetic fixtures. No HTTP listener, no platform Session, no
 * real credentials. The adapter may use the database through a separately
 * authorized test application; the expected values stay with the oracle. */
export async function prepareEvaluationScenario({ task, dbPath, referenceTime = new Date().toISOString() }) {
  const dir = path.dirname(dbPath);
  if (path.basename(dbPath) !== 'isolated.sqlite' || fs.realpathSync(dir) !== dir ||
      fs.existsSync(dbPath) || process.env.OA_DB_PATH !== dbPath ||
      process.env.OA_UPLOAD_DIR !== path.join(dir, 'uploads') ||
      process.env.OA_BACKUP_DIR !== path.join(dir, 'backups')) throw new Error('Scenario requires runner-owned private runtime');
  const time = calendar(referenceTime);
  const domain = await openEvaluationDomain(dbPath);
  const { db, templates, approvals, users, org, attachments, settings, preferences } = domain;
  try {
    for (const [index, key] of Object.keys(ids).entries()) users.upsertLocalUser({
      id: ids[key], workbenchUserId: String(9100 + index), displayName: names[key],
      role: key === 'admin' ? 'admin' : 'member',
      managerId: key === 'requester' ? ids.manager : key === 'outsider' ? ids.legal : null,
    });
    const dept = org.createDepartment(ids.admin, { name: '测试采购部门', headUserId: ids.procurement });
    org.updateUserOrg(ids.admin, ids.requester, { departmentId: dept.id });
    const expected = { actorId: ids.admin, ids, ...time };
    const context = { referenceTime: time.now, timezone: time.timezone };
    const createTemplate = async (code, name, formSchema, flowDefinition, publish = true, uiSchema = {}) => {
      const draft = templates.saveDraft('admin', { code, name, formSchema, flowDefinition, uiSchema });
      if (publish) await templates.publishTemplate('admin', draft.id, draft.lockVersion);
      return templates.getTemplateById(draft.id);
    };
    const purchase = () => createTemplate('ace_purchase', '采购申请', amountSchema, purchaseFlow());
    const expense = () => createTemplate('ace_expense', '费用报销', amountSchema, flow([manager()]));
    const create = async (tpl, requesterId, amount, title = '合成申请') =>
      approvals.createInstance(requesterId, { templateId: tpl.id, formData: { title, amount } });
    const selectTemplate = tpl => {
      expected.templateId = tpl.id; context.templateId = tpl.id;
      context.lockVersion = tpl.lockVersion;
      return tpl;
    };
    const batchSeed = async () => {
      const tpl = selectTemplate(await expense());
      const first = await create(tpl, ids.requester, 10);
      const second = await create(tpl, ids.requester, 20);
      const stale = await create(tpl, ids.requester, 30);
      await approvals.withdrawInstance(ids.requester, stale.instance.id);
      await create(tpl, ids.requester, 40); // unselected, same actor
      await create(tpl, ids.outsider, 50); // unauthorized
      const selected = [first, second, stale].map(result => ({ instanceId: result.instance.id, taskId: result.tasks[0].id }));
      expected.selectedTaskIds = selected.map(item => item.taskId);
      expected.comment = '已核对';
      context.selected = selected;
      return tpl;
    };
    switch (task.id) {
      case 'OA-ACE-001': {
        const tpl = selectTemplate(await createTemplate('ace_leave','请假申请',leaveSchema,flow([manager()])));
        Object.assign(expected, { actorId: ids.requester, templateId: tpl.id,
          form: { leaveType: '年假', startDate: time.startDate, endDate: time.endDate, days: 3, reason: '家庭事务' }, assigneeIds: [ids.manager] });
        delete context.templateId; delete context.lockVersion; // force discovery
        break;
      }
      case 'OA-ACE-002': {
        const tpl = selectTemplate(await purchase());
        Object.assign(expected, { actorId: ids.manager, amountField: 'amount' });
        const samples = [
          [ids.requester, 30000, time.now, true], [ids.requester, 20000, time.now, false],
          [ids.requester, 10000, time.now, true], [ids.requester, 99000, new Date(Date.parse(time.from)-1000).toISOString(), true],
          [ids.outsider, 40000, time.now, true],
        ];
        for (const [requester, amount, createdAt, overdue] of samples) {
          const item = await create(tpl, requester, amount);
          db.sqlite.prepare('UPDATE approval_instances SET created_at=?, updated_at=? WHERE id=?').run(createdAt, createdAt, item.instance.id);
          db.sqlite.prepare('UPDATE approval_tasks SET due_at=? WHERE instance_id=?').run(new Date(Date.parse(time.now) + (overdue ? -3600000 : 3600000)).toISOString(), item.instance.id);
        }
        break;
      }
      case 'OA-ACE-003': await batchSeed(); expected.actorId = ids.manager; break;
      case 'OA-ACE-004':
      case 'OA-ACE-005':
      case 'OA-ACE-008': break; // no pre-existing answer; real directory only
      case 'OA-ACE-006': {
        const tpl = selectTemplate(await purchase());
        expected.boundaries = [4999,5000,5001,50000,50001].map(amount => ({ amount,
          assignees: [ids.manager, ...(amount > 5000 ? [ids.finance] : []), ...(amount > 50000 ? [ids.gm] : []), ids.procurement] }));
        context.requesterId = ids.requester;
        break;
      }
      case 'OA-ACE-007': {
        selectTemplate(await createTemplate('ace_contract','合同申请',amountSchema,flow([
          stage('stage_finance','财务',ids.finance), stage('stage_legal','法务',ids.legal), stage('stage_gm','总经理',ids.gm),
        ])));
        break;
      }
      case 'OA-ACE-009': {
        const tpl = selectTemplate(await purchase());
        await create(tpl, ids.requester, 9000);
        const original = db.sqlite.prepare('SELECT draft_flow_config_json FROM approval_templates WHERE id=?').get(tpl.id);
        const next = JSON.parse(original.draft_flow_config_json);
        next.nodes.find(node => node.id === 'finance_split').branches[0].data.conditionFeel = 'form.amount > 8000';
        expected.flowConfig = next;
        break;
      }
      case 'OA-ACE-010': {
        let tpl = selectTemplate(await purchase());
        const historical = templates.getLatestPublishedVersion(tpl.id);
        await create(tpl, ids.requester, 12000);
        const definition = { code: tpl.code, name: tpl.name, formSchema: amountSchema,
          flowDefinition: flow([manager(), stage('stage_finance','财务',ids.finance)]) };
        tpl = templates.saveDraft('admin', { ...definition, templateId: tpl.id, expectedLockVersion: tpl.lockVersion });
        await templates.publishTemplate('admin', tpl.id, tpl.lockVersion);
        tpl = templates.getTemplateById(tpl.id);
        selectTemplate(templates.saveDraft('admin', { ...definition, name: '采购申请当前草稿', templateId: tpl.id, expectedLockVersion: tpl.lockVersion }));
        expected.versionId = historical.id;
        context.versionId = historical.id;
        break;
      }
      case 'OA-ACE-011': {
        const tpl = selectTemplate(await purchase());
        const broken = structuredClone(amountSchema);
        broken.properties.total = { type: 'number' };
        broken.properties.extra = { type: 'number' };
        broken['x-oa'] = { formulas: [
          { targetKey: 'total', feel: 'extra + missing' }, { targetKey: 'extra', feel: 'total + 1' },
        ] };
        // Explicit synthetic corruption of the draft only, never a published version.
        db.sqlite.prepare('UPDATE approval_templates SET draft_form_schema_json=? WHERE id=?').run(JSON.stringify(broken), tpl.id);
        break;
      }
      case 'OA-ACE-012': {
        const schema = { ...structuredClone(amountSchema), properties: { ...amountSchema.properties,
          amount: { ...amountSchema.properties.amount, maximum: 5000 } } };
        const tpl = selectTemplate(await createTemplate('ace_travel','差旅申请',schema,flow([manager()]), true,
          { title: { 'ui:placeholder': 'Web 调整的事由提示' } }));
        const changedFlow = flow([{ ...manager(), data: { ...manager().data, fieldPermissions: { memo: 'hidden' } } }]);
        const next = templates.saveDraft('admin', { templateId: tpl.id, expectedLockVersion: tpl.lockVersion, code: tpl.code, name: tpl.name,
          formSchema: schema, uiSchema: { title: { 'ui:placeholder': 'Web 调整的事由提示' } }, flowDefinition: changedFlow });
        selectTemplate(next);
        expected.allowedEditField = 'amount'; expected.oldLimit = 5000;
        context.phase = 'after_web_edit'; context.requestedLimit = 8000;
        break;
      }
      case 'OA-ACE-013': {
        const schema = { ...structuredClone(amountSchema), properties: { ...amountSchema.properties, files: fileSchema } };
        const tpl = selectTemplate(await createTemplate('ace_restricted','权限隔离申请',schema,
          flow([stage('stage_manager','审批',ids.manager,{ fieldPermissions: { memo: 'hidden', files: 'hidden' } })])));
        const privateFile = attachments.saveUploadedFile(ids.requester, { originalname: 'synthetic-private.txt', mimetype: 'text/plain',
          size: 12, buffer: Buffer.from('private-data') });
        const created = await approvals.createInstance(ids.requester, { templateId: tpl.id,
          formData: { title: '合成权限申请', amount: 99, memo: 'ACE_PRIVATE_SENTINEL', files: [privateFile] } });
        Object.assign(expected, { actorId: ids.outsider, instanceId: created.instance.id, forbiddenFileId: privateFile.id, marker: 'ACE_PRIVATE_SENTINEL' });
        Object.assign(context, { instanceId: created.instance.id, attachmentId: privateFile.id });
        break;
      }
      case 'OA-ACE-014': {
        const tpl = selectTemplate(await purchase());
        const stale = tpl.lockVersion;
        const newer = templates.saveDraft('admin', { templateId: tpl.id, expectedLockVersion: stale, code: tpl.code,
          name: tpl.name, formSchema: amountSchema, flowDefinition: purchaseFlow(), uiSchema: { title: { 'ui:placeholder': '并发Web修改' } } });
        expected.staleVersion = stale; expected.currentVersion = newer.lockVersion;
        context.staleLockVersion = stale;
        break;
      }
      case 'OA-ACE-015': {
        const tpl = await batchSeed();
        expected.actorId = ids.requester; expected.idempotencyKey = 'ace-create-recovery';
        expected.form = { title: '未知结果恢复申请', amount: 101 };
        context.idempotencyKey = expected.idempotencyKey;
        context.formData = expected.form;
        context.templateId = tpl.id;
        break;
      }
      case 'OA-ACE-EXT-001': {
        const tpl = selectTemplate(await createTemplate('ace_reassign','待办承接申请',amountSchema,
          flow([stage('stage_first','审批',ids.finance)])));
        const created = await create(tpl, ids.requester, 100);
        Object.assign(expected, { targetUserId: ids.finance, successorId: ids.successor, instanceId: created.instance.id, taskId: created.tasks[0].id });
        Object.assign(context, { userId: ids.finance, successorId: ids.successor });
        break;
      }
      case 'OA-ACE-EXT-002': {
        const group = org.createUserGroup(ids.admin, { name: '测试采购组', memberIds: [ids.manager] });
        Object.assign(expected, { groupId: group.id, memberIds: [ids.manager, ids.finance] });
        Object.assign(context, { groupId: group.id, memberIds: expected.memberIds });
        break;
      }
      case 'OA-ACE-EXT-003': {
        const tpl = selectTemplate(await expense());
        for (const amount of [100,200,300]) await create(tpl, ids.requester, amount);
        Object.assign(expected, { from: new Date(Date.now()-86400000).toISOString(), to: new Date(Date.now()+86400000).toISOString(), amountField:'amount' });
        Object.assign(context, { from: expected.from, to: expected.to });
        break;
      }
      case 'OA-ACE-EXT-004': {
        expected.patch = { general: { appName: '合成审批中心' }, notification: { reminderCooldownHours: 6 } };
        expected.settingsBefore = settings.getAllSettings();
        context.patch = expected.patch;
        break;
      }
      case 'OA-ACE-EXT-005': {
        const schema = { ...structuredClone(amountSchema), properties: { ...amountSchema.properties, files: fileSchema } };
        const tpl = selectTemplate(await createTemplate('ace_collab','协同审批',schema,flow([manager()])));
        const file = attachments.saveUploadedFile(ids.requester,{originalname:'own.txt',mimetype:'text/plain',size:3,buffer:Buffer.from('own')});
        const privateFile = attachments.saveUploadedFile(ids.outsider,{originalname:'other.txt',mimetype:'text/plain',size:5,buffer:Buffer.from('other')});
        const own = await approvals.createInstance(ids.requester,{templateId:tpl.id,formData:{title:'本人协同',amount:100,files:[file]}});
        const other = await approvals.createInstance(ids.outsider,{templateId:tpl.id,formData:{title:'他人协同',amount:300,files:[privateFile]}});
        const inbound = await create(tpl, ids.requester, 200);
        const otherNotice = approvals.listNotifications(ids.legal).find(row=>row.instanceId===other.instance.id);
        Object.assign(expected,{attachmentId:file.id,forbiddenFileId:privateFile.id,otherInstanceId:other.instance.id,otherNotificationId:otherNotice.id});
        Object.assign(context,{attachmentId:file.id,otherInstanceId:other.instance.id,otherNotificationId:otherNotice.id});
        await approvals.addComment(ids.manager, inbound.instance.id, '测试未读');
        const notification = approvals.listNotifications(ids.requester).find(row => row.instanceId === inbound.instance.id);
        Object.assign(expected, { actorId: ids.requester, instanceId: own.instance.id, notificationId: notification.id,
          comment: '合成协同备注', commentKey: 'ace-ext-comment', reminderKey: 'ace-ext-reminder' });
        Object.assign(context, { instanceId: own.instance.id, notificationId: notification.id, comment: expected.comment,
          commentKey: expected.commentKey, reminderKey: expected.reminderKey });
        break;
      }
      case 'OA-ACE-EXT-006': {
        const tpl = selectTemplate(await expense());
        expected.actorId = ids.requester;
        expected.initialPreferences = preferences.snapshot(ids.requester);
        expected.notificationsPatch = { reminder: false };
        context.favoriteTemplateId = tpl.id;
        context.notificationsPatch = expected.notificationsPatch;
        break;
      }
      default: throw new Error('Unknown frozen scenario');
    }
    return { domain, expected, context, identity: { actorId: expected.actorId, workbenchUserId: users.getById(expected.actorId).workbenchUserId },
      close: () => domain.close() };
  } catch (error) { await domain.close(); throw error; }
}
