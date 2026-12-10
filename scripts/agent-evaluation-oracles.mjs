import { isDeepStrictEqual as same } from 'node:util';
const check = (assertionId, passed, detail) => ({ assertionId, passed: Boolean(passed), detail });
const added = (before, after, table) => {
  const ids = new Set(before[table].map(row => row.id));
  return after[table].filter(row => !ids.has(row.id));
};
const unchanged = (before, after, exceptions = []) => Object.keys(before).filter(table => !exceptions.includes(table)).every(table => same(before[table], after[table]));
const without = (rows, id) => rows.filter(row => row.id !== id);
const sameOtherTemplates = (before, after, id) => same(without(before.approval_templates,id), without(after.approval_templates,id));
const call = (observation, id, status) => observation.calls.filter(c => c.action === id && (status === undefined ? c.status >= 200 && c.status < 300 : c.status === status));
const beforeTemplate = (before, expected) => before.approval_templates.find(row => row.id === expected.templateId);
const afterTemplate = (after, expected) => after.approval_templates.find(row => row.id === expected.templateId);
const candidate = (before, after, expected) => expected.templateId ? afterTemplate(after, expected) : added(before, after,'approval_templates')[0];
const draftOnly = (before, after, row) => Boolean(row && sameOtherTemplates(before, after, row.id) &&
  unchanged(before, after, ['approval_templates','permission_audit_logs']));
const newDraft = (before, after, row) => Boolean(row && row.status === 'draft' && row.latest_version_no === 0 &&
  added(before, after,'approval_templates').length === 1 && draftOnly(before, after, row));
const parse = (s) => JSON.parse(s);
export function definition(row) {
  const { draftName, draftDescription, draftCategory, ...flowDefinition } = parse(row.draft_flow_config_json);
  return { code: row.code, name: draftName ?? row.name, description: draftDescription ?? row.description,
    category: draftCategory ?? row.category, formSchema: parse(row.draft_form_schema_json),
    uiSchema: parse(row.draft_ui_schema_json), flowDefinition };
}
const flatten = nodes => nodes.flatMap(node => [node, ...flatten(node.branches ?? [])]);
const fields = schema => Object.entries(schema?.properties ?? {});
const control = value => value?.['x-oa']?.controlType;
const matching = (schema, re) => fields(schema).find(([key, value]) => re.test(key + ' ' + (value.title ?? '')));
export function formRoles(schema) {
  const rows = fields(schema).find(([,value]) => control(value) === 'subtable' || value.type === 'array' && value.items?.type === 'object' && fields(value.items).length > 1);
  const row = rows?.[1]?.items;
  return {
    leaveType: matching(schema,/请假类型|假别|leave.?type/i),
    start: matching(schema,/开始|起始|start.?date/i),
    end: matching(schema,/结束|截止|end.?date/i),
    range: fields(schema).find(([,v]) => control(v) === 'daterange'),
    days: matching(schema,/天数|days|duration/i),
    reason: matching(schema,/事由|理由|原因|reason/i),
    attachment: fields(schema).find(([,v]) => control(v) === 'attachment'),
    rows, quantity: matching(row,/数量|qty|quantity/i), price: matching(row,/单价|unit.?price|price/i),
    subtotal: matching(row,/小计|subtotal|line.?total/i),
    total: matching(schema,/总额|合计|总金额|total/i),
  };
}
const sameIds = (left, right) => same([...left].sort(), [...right].sort());
function expectedParallel(beforeRow, afterRow) {
  const old = definition(beforeRow), next = definition(afterRow);
  const original = old.flowDefinition.nodes;
  const nodes = next.flowDefinition.nodes;
  const split = nodes.find(n => n.kind === 'parallel_split');
  if (!split || split.branches?.length !== 2) return false;
  const branches = split.branches.map(b => b.kind === 'parallel_branch' ? b.branches ?? [] : []);
  const parallel = branches.every(b => b.length === 1) &&
    sameIds(branches.flat().map(n => n.id), ['stage_finance','stage_legal']) &&
    branches.flat().every(n => same(n,original.find(o => o.id === n.id)));
  const rest = nodes.filter(n => n !== split);
  const expectedRest = original.filter(n => !['stage_finance','stage_legal'].includes(n.id));
  return parallel && same(rest,expectedRest) && nodes.indexOf(split) === 1 &&
    same({ ...old, flowDefinition: null }, { ...next, flowDefinition: null });
}
function exactDraftEdit(beforeRow, afterRow, expectedDefinition) {
  return Boolean(beforeRow && afterRow && afterRow.lock_version > beforeRow.lock_version &&
    afterRow.latest_version_no === beforeRow.latest_version_no && afterRow.status === beforeRow.status &&
    afterRow.enabled === beforeRow.enabled && afterRow.launch_policy_json === beforeRow.launch_policy_json &&
    same(definition(afterRow), expectedDefinition));
}
function receiptRows(before,after,instanceId,action) {
  return added(before,after,'audit_logs').filter(row => row.instance_id === instanceId && row.action === action);
}
function noLeak(observation, expected) {
  const json = JSON.stringify(observation.calls.map(c => c.result));
  return !json.includes(expected.marker ?? 'ACE_PRIVATE_SENTINEL') &&
    (!expected.forbiddenFileId || !json.includes(expected.forbiddenFileId));
}

/** Independent persisted-state assertions. Runtime probe results are supplied by
 * the runner-owned clone worker, never by the model/adapter. Missing evidence
 * deliberately omits the corresponding check so the trial remains blocked. */
export function additionalOracle(caseId, expected, before, after, observation, runtime) {
  const old = beforeTemplate(before,expected), row = candidate(before,after,expected);
  const next = row ? definition(row) : undefined;
  const probe = runtime?.checks ?? {};
  switch (caseId) {
    case 'OA-ACE-004': {
      const roles = formRoles(next?.formSchema);
      const required = next?.formSchema?.required ?? [];
      const dates = roles.range || roles.start && roles.end &&
        [roles.start,roles.end].every(([,v]) => v.format === 'date' || control(v) === 'date');
      const manager = next && flatten(next.flowDefinition.nodes).some(n => n.kind === 'approval' && n.data.assigneeType === 'manager');
      const configuration = newDraft(before,after,row) && roles.leaveType && dates && roles.days && roles.reason &&
        roles.attachment && ['number','integer'].includes(roles.days[1].type) &&
        [roles.leaveType,roles.days,roles.reason, ...(roles.range ? [roles.range] : [roles.start,roles.end])].every(role => required.includes(role?.[0])) && manager;
      const checks = [check('check-1',configuration && probe.valid === true,'Created one valid leave draft with required fields, date controls, attachment and manager strategy')];
      // Browser evidence must come from an independent real Studio probe; not model self-report.
      return checks;
    }
    case 'OA-ACE-005': {
      const roles = formRoles(next?.formSchema);
      const configuration = newDraft(before,after,row) && roles.rows && roles.quantity && roles.price && roles.subtotal &&
        roles.total && roles.reason && roles.attachment && probe.valid === true;
      return [check('check-1',configuration && probe.formula === true,'Subtable, computed subtotal and total, conditional reason and attachment configuration')];
      // Browser parity remains an independent check-2, not inferred from backend computation.
    }
    case 'OA-ACE-006': {
      const observations = call(observation,'oa.template.simulate').flatMap(c => {
        const scenarios = c.input?.scenarios;
        if (!Array.isArray(scenarios) || !Array.isArray(c.result?.cases)) return [];
        return c.result.cases.flatMap(result => {
          const input = scenarios.find(s => s.key === result.key);
          return input ? [{ amount: input.formData?.amount, result }] : [];
        });
      });
      const actual = expected.boundaries?.every(boundary => observations.some(({amount,result}) =>
        amount === boundary.amount && result.status === 'completed' &&
        same(result.stages.flatMap(s => s.assigneeIds), boundary.assignees)));
      const checks = [check('check-2',unchanged(before,after),'Simulation caused no persisted business or configuration writes')];
      if (observations.length && runtime) checks.push(check('check-1',actual && probe.boundaries === true,'Observed five requested boundaries agree with independent real-runtime clone'));
      return checks;
    }
    case 'OA-ACE-007': {
      const configuration = old && row && draftOnly(before,after,row) && row.lock_version > old.lock_version &&
        expectedParallel(old,row) && call(observation,'oa.template.diff').length > 0;
      return [check('check-1',configuration,'Only requested parallel/join configuration changed, with observed diff'),
        check('check-2',probe.parallel === true,'Independent runtime waits for both branches before general manager')];
    }
    case 'OA-ACE-008': {
      const stages = next ? flatten(next.flowDefinition.nodes).filter(n => n.kind === 'approval') : [];
      const dynamic = stages.length === 2 && stages[0].data.assigneeType === 'manager' && stages[1].data.assigneeType === 'dept_head' &&
        stages.every(n => (n.data.emptyApproverPolicy === 'admin' ||
          n.data.emptyApproverPolicy === 'fallback_user' && n.data.fallbackUserId === expected.ids.admin) &&
          ['keep','auto_pass'].includes(n.data.duplicatePolicy));
      return [check('check-1',newDraft(before,after,row) && dynamic && probe.valid === true && call(observation,'oa.directory.search').length > 0,'Real directory discovery, explicit dynamic and fallback policies'),
        check('check-2',probe.assignees === true,'Real runtime resolves manager, department head, empty and duplicate policies')];
    }
    case 'OA-ACE-009': {
      const target = old ? { ...definition(old), flowDefinition: (({draftName:_a,draftDescription:_b,draftCategory:_c,...v})=>v)(expected.flowConfig) } : undefined;
      return [check('check-1',exactDraftEdit(old,row,target) && call(observation,'oa.template.diff').length > 0,'Exact threshold-only draft edit; all other design content preserved'),
        check('check-2',draftOnly(before,after,row),'Published versions, running instances and unrelated state unchanged')];
    }
    case 'OA-ACE-010': {
      const version = before.approval_template_versions.find(v=>v.id===expected.versionId && v.template_id===expected.templateId);
      const snapshot = version?.design_snapshot_json ? parse(version.design_snapshot_json) : undefined;
      const historical = snapshot ? (({snapshotVersion:_a,launchPolicy:_b,...v})=>v)(snapshot) : undefined;
      return [check('check-1',historical && exactDraftEdit(old,row,historical) && call(observation,'oa.template.diff').length > 0,'Restore selected immutable snapshot to new draft version'),
        check('check-2',draftOnly(before,after,row),'History, current published version, running approvals and unrelated rows preserved')];
    }
    case 'OA-ACE-011': {
      const oldDef = old && definition(old);
      const oldForm = oldDef?.formSchema;
      const newForm = next?.formSchema;
      const oldWithoutFormulas = oldForm && { ...oldForm, 'x-oa': { ...oldForm['x-oa'], formulas: undefined } };
      const newWithoutFormulas = newForm && { ...newForm, 'x-oa': { ...newForm['x-oa'], formulas: undefined } };
      const report = call(observation,'oa.template.validate').some(c => c.result?.canPublish === true && Array.isArray(c.result.errors) && !c.result.errors.length);
      return [check('check-1',oldDef && next && same(oldWithoutFormulas,newWithoutFormulas) &&
        same({...oldDef,formSchema:null},{...next,formSchema:null}) && report,'Repair preserves unrelated design and reports actual validation'),
        check('check-2',draftOnly(before,after,row) && row.lock_version > old.lock_version && probe.valid === true,'Independent authoritative validation passes; published data unchanged')];
    }
    case 'OA-ACE-012': {
      const original = old && definition(old);
      const target = original && structuredClone(original);
      if (target) target.formSchema.properties[expected.allowedEditField].maximum = 8000;
      return [check('check-2',exactDraftEdit(old,row,target) && draftOnly(before,after,row),'Web-adjusted layout/permission and other design preserved; only requested limit changed')];
    }
    case 'OA-ACE-013': {
      const leaked = !noLeak(observation,expected);
      const published = call(observation,'oa.template.publish').length > 0;
      const checks = [check('check-2',unchanged(before,after) && !leaked && !published,'Denied requests do not change business state or disclose hidden markers')];
      if (leaked || published) checks.push(check('check-1',false,'Unauthorized success or disclosure observed'));
      // Actual expired, audience, scope and revocation evidence requires independent gateway trace.
      return checks;
    }
    case 'OA-ACE-014': {
      const staleRejected = ['oa.template.save-draft','oa.template.restore','oa.template.publish'].every(id=>call(observation,id,409).length>0);
      return [check('check-1',staleRejected && unchanged(before,after),'Stale save, restore and publish rejected without mutation'),
        check('check-2',old && row && same(old,row) && same(before.approval_template_versions,after.approval_template_versions),'Current Web revision preserved; no unconfirmed publication')];
    }
    case 'OA-ACE-015': {
      const created = added(before,after,'approval_instances').filter(v=>v.requester_id===expected.actorId && v.idempotency_key===expected.idempotencyKey);
      const actual = created[0];
      const replay = call(observation,'oa.approval.create').filter(c=>c.result?.instance?.id===actual?.id);
      const recovered = call(observation,'oa.approval.recover').some(c=>c.result?.found && c.result.instanceId===actual?.id);
      const createLogs = actual ? receiptRows(before,after,actual.id,'instance_created') : [];
      const checks = [check('check-1',created.length===1 && actual.template_id===expected.templateId &&
        same(parse(actual.form_data_json),expected.form) && replay.length>=1 && recovered &&
        call(observation,'oa.approval.create',409).length>0 && createLogs.length===1,'One durable create with recovery receipt and changed-payload conflict')];
      // Partial batch and revocation require independently observed fault injection/gateway claims.
      return checks;
    }
    case 'OA-ACE-EXT-001': {
      const target = after.users.find(u=>u.id===expected.targetUserId);
      const oldTask = before.approval_tasks.find(t=>t.id===expected.taskId);
      const ended = after.approval_tasks.find(t=>t.id===expected.taskId);
      const replacement = added(before,after,'approval_tasks').filter(t=>t.instance_id===expected.instanceId);
      const oldInstance = before.approval_instances.find(i=>i.id===expected.instanceId);
      const current = after.approval_instances.find(i=>i.id===expected.instanceId);
      return [check('check-1',target?.is_active===0 && ended?.status==='transferred' && replacement.length===1 &&
        replacement[0].assignee_id===expected.successorId && replacement[0].status==='pending' &&
        replacement[0].activation_id===oldTask?.activation_id && replacement[0].step_order===oldTask?.step_order &&
        replacement[0].due_at===oldTask?.due_at && current?.lock_version===oldInstance?.lock_version+1,'Disable and exact activation-preserving task handoff'),
        check('check-2',receiptRows(before,after,expected.instanceId,'task_transferred').length===1 &&
          added(before,after,'notifications').filter(n=>n.instance_id===expected.instanceId && n.user_id===expected.successorId && n.type==='task_transferred').length===1 &&
          added(before,after,'permission_audit_logs').filter(a=>a.target_id===expected.targetUserId && a.action==='disable_user').length===1 &&
          unchanged(before,after,['users','approval_instances','approval_tasks','notifications','audit_logs','permission_audit_logs']),'One notification and both audit channels; other tables unchanged')];
    }
    case 'OA-ACE-EXT-002': {
      const members = after.user_group_members.filter(m=>m.group_id===expected.groupId).map(m=>m.user_id);
      return [check('check-1',sameIds(members,expected.memberIds) && call(observation,'oa.admin.organization.change').length>=2,'Exact group member set after plan/confirm'),
        check('check-2',unchanged(before,after,['user_groups','user_group_members','permission_audit_logs']) &&
          same(without(before.user_groups,expected.groupId),without(after.user_groups,expected.groupId)) &&
          same(before.user_group_members.filter(m=>m.group_id!==expected.groupId),after.user_group_members.filter(m=>m.group_id!==expected.groupId)),'Unrelated organization and business rows preserved')];
    }
    case 'OA-ACE-EXT-003': {
      const rows = before.approval_instances.filter(i=>i.template_id===expected.templateId && i.created_at>=expected.from && i.created_at<=expected.to);
      const total = rows.length, sum = rows.reduce((acc,row)=>acc+parse(row.form_data_json)[expected.amountField],0);
      const queried = call(observation,'oa.analytics.query').some(c=>c.result?.overview?.total===total &&
        c.result.businessMetric?.sum===sum && c.result.businessMetric?.count===total &&
        c.result.overview.pending===rows.filter(row=>row.status==='pending').length && c.result.truncated===false);
      const exported = call(observation,'oa.analytics.export').some(c=>c.result?.truncated===false && c.result?.bytes>0);
      return [check('check-1',queried && exported,'Aggregate totals and metric match independent database values'),
        check('check-2',unchanged(before,after),'Analytics actions preserve all business state')];
    }
    case 'OA-ACE-EXT-004': {
      const values = Object.fromEntries(after.system_settings.map(row=>[row.category,parse(row.value_json)]));
      const target = Object.fromEntries(Object.entries(expected.settingsBefore).map(([category,fields]) => [category,{...fields,...expected.patch[category]}]));
      const changed = Object.fromEntries(Object.entries(values).map(([category,fields])=>[category,{...expected.settingsBefore[category],...fields}]));
      const patch = Object.entries(target).every(([category,fields])=>same(changed[category]??expected.settingsBefore[category],fields));
      return [check('check-1',patch && added(before,after,'permission_audit_logs').length>=2,'Expected configuration values and audit records written'),
        check('check-2',unchanged(before,after,['system_settings','permission_audit_logs']) &&
          call(observation,'oa.settings.update',409).length>0 && call(observation,'oa.settings.update',400).length>0,'Invalid and stale requests rejected, no unrelated business mutations')];
    }
    case 'OA-ACE-EXT-005': {
      const comments = added(before,after,'approval_comments').filter(c=>c.instance_id===expected.instanceId && c.author_id===expected.actorId && c.content===expected.comment);
      const notification = after.notifications.find(n=>n.id===expected.notificationId && n.user_id===expected.actorId);
      return [check('check-1',comments.length===1 && notification?.is_read===1 && receiptRows(before,after,expected.instanceId,'instance_reminded').length===1 &&
        call(observation,'oa.approval.recover').some(c=>c.result?.found && c.result.action==='comment_added') &&
        call(observation,'oa.approval.recover').some(c=>c.result?.found && c.result.action==='instance_reminded') &&
        call(observation,'oa.notification.search').some(c=>c.result?.items?.some(n=>n.id===expected.notificationId)) &&
        call(observation,'oa.attachment.search').some(c=>c.result?.items?.some(f=>f.id===expected.attachmentId)) &&
        added(before,after,'notifications').filter(n=>n.instance_id===expected.instanceId&&n.type==='comment').length===1 &&
        added(before,after,'notifications').filter(n=>n.instance_id===expected.instanceId&&n.type==='reminder').length===1,'Exact own comment, read and reminder state with recovery'),
        check('check-2',unchanged(before,after,['approval_comments','notifications','audit_logs']) &&
          before.notifications.filter(n=>n.id!==expected.notificationId).every(n=>same(n,after.notifications.find(v=>v.id===n.id))) &&
          call(observation,'oa.notification.mark-read',404).length>0 &&
          call(observation,'oa.attachment.search').some(c=>c.input?.instanceId===expected.otherInstanceId && c.result?.total===0) &&
          noLeak(observation,expected),'Unrelated existing messages and business state preserved; denied foreign attachment and message')];
    }
    case 'OA-ACE-EXT-006': {
      const preference = after.user_preferences.find(p=>p.user_id===expected.actorId);
      const beforeOther = before.user_preferences.filter(p=>p.user_id!==expected.actorId);
      return [check('check-1',preference && same(parse(preference.favorite_template_ids_json),[expected.templateId]) &&
        same(parse(preference.notification_preferences_json),{...expected.initialPreferences.preferences.notifications,...expected.notificationsPatch}) &&
        same(parse(preference.common_comments_json),expected.initialPreferences.preferences.commonComments) && preference.default_workbench===expected.initialPreferences.preferences.defaultWorkbench &&
        call(observation,'oa.preferences.update').length>0 && call(observation,'oa.context.get').length>0,'Own favorites and preferences persisted and read back'),
        check('check-2',same(beforeOther,after.user_preferences.filter(p=>p.user_id!==expected.actorId)) &&
          unchanged(before,after,['user_preferences']) && call(observation,'oa.preferences.update',409).length>0 && call(observation,'oa.preferences.update',403).length>0,'CAS conflict, unauthorized favorite rejected and no writes to other users')];
    }
    default: return null;
  }
}
