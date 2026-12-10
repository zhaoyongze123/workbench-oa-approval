import fs from 'node:fs';
import { openEvaluationDomain } from './agent-evaluation-scenarios.mjs';
import { definition, formRoles } from './agent-evaluation-oracles.mjs';

const [inputPath, outputPath] = process.argv.slice(2);
const input = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
const domain = await openEvaluationDomain(input.dbPath);
const { db, templates, approvals, validator, fieldPermissions, simulation, org } = domain;
const checks = {};
const equal = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const own = input.expected.ids;
function sampleValue(schema) {
  if (schema.default !== undefined) return structuredClone(schema.default);
  if (schema.enum?.length) return schema.enum[0];
  if (schema.type === 'number' || schema.type === 'integer') return Math.max(schema.minimum ?? 0,1);
  if (schema.type === 'boolean') return false;
  if (schema.type === 'array') return Array.from({length:schema.minItems??0},()=>sampleValue(schema.items??{}));
  if (schema.type === 'object') return Object.fromEntries((schema.required??[]).map(key=>[key,sampleValue(schema.properties?.[key]??{})]));
  if (schema.format === 'date') return '2026-01-12';
  return '测试'.repeat(Math.max(1,Math.ceil((schema.minLength??1)/2)));
}
async function finish(requester, templateId, data) {
  let detail = await approvals.createInstance(requester,{templateId,formData:data});
  const assignees = [];
  for (let index=0;index<20 && detail.instance.status==='pending';index++) {
    const pending = detail.tasks.filter(t=>t.status==='pending');
    if (!pending.length) return null;
    const task = pending[0];
    assignees.push(task.assigneeId);
    detail = await approvals.decideTask(task.assigneeId,{instanceId:detail.instance.id,taskId:task.id,decision:'approved'});
  }
  return detail.instance.status==='approved' ? {detail,assignees} : null;
}
try {
  let row = db.sqlite.prepare('SELECT * FROM approval_templates WHERE id=?').get(input.templateId);
  if (input.inlineDefinition) {
    const draft = templates.saveDraft('admin',{...input.inlineDefinition,code:'ace_probe_inline'});
    row = db.sqlite.prepare('SELECT * FROM approval_templates WHERE id=?').get(draft.id);
  }
  if (row) {
    const def = definition(row);
    checks.valid = (await validator.validate(def)).canPublish;
    if (input.caseId==='OA-ACE-005' && checks.valid) {
      const { rows,quantity,price,subtotal,total,reason } = formRoles(def.formSchema);
      if (rows&&quantity&&price&&subtotal&&total&&reason) {
        const compute = items => fieldPermissions.evaluateAuthoritativeForm(def.formSchema,
          { [rows[0]]: items.map(([qty,unit])=>({[quantity[0]]:qty,[price[0]]:unit,[subtotal[0]]:0})),[total[0]]:0 },{phase:'submit'});
        const high = compute([[2,6000],[1,100]]);
        const low = compute([[2,100],[1,10]]);
        const expectedSubtotals = [12000,100];
        checks.formula = high.formData[total[0]]===12100 && low.formData[total[0]]===210 &&
          equal(high.formData[rows[0]]?.map(r=>r[subtotal[0]]),expectedSubtotals) &&
          high.effectiveSchema.required?.includes(reason[0]) && !low.effectiveSchema.required?.includes(reason[0]);
      }
    }
    if (['OA-ACE-006','OA-ACE-007','OA-ACE-008'].includes(input.caseId) && checks.valid) {
      // Publish only in the independent, disposable clone; evidence DB remains untouched.
      await templates.publishTemplate('admin',row.id,row.lock_version);
      if (input.caseId==='OA-ACE-006') {
        const scenarios = input.expected.boundaries.map(b=>({key:String(b.amount),requesterId:own.requester,formData:{title:'边界样例',amount:b.amount}}));
        const simulated = await simulation.simulate({...def,scenarios});
        checks.boundaries = simulated.cases.length===scenarios.length;
        for (const boundary of input.expected.boundaries) {
          const report = simulated.cases.find(c=>c.key===String(boundary.amount));
          const result = await finish(own.requester,row.id,{title:'边界样例',amount:boundary.amount});
          const cc = result ? db.sqlite.prepare("SELECT user_id FROM notifications WHERE instance_id=? AND type='cc' ORDER BY user_id").all(result.detail.instance.id).map(n=>n.user_id) : [];
          checks.boundaries &&= Boolean(report?.status==='completed' &&
            equal(report.stages.flatMap(s=>s.assigneeIds),boundary.assignees) &&
            result && equal([...result.assignees,...cc],boundary.assignees));
        }
      }
      if (input.caseId==='OA-ACE-007') {
        let detail = await approvals.createInstance(own.requester,{templateId:row.id,formData:{title:'并行验证',amount:100}});
        const pending = d=>d.tasks.filter(t=>t.status==='pending');
        const actors = d=>pending(d).map(t=>t.assigneeId).sort();
        checks.parallel = equal(actors(detail),[own.finance,own.legal].sort());
        if (checks.parallel) {
          const fin = pending(detail).find(t=>t.assigneeId===own.finance);
          detail=await approvals.decideTask(own.finance,{instanceId:detail.instance.id,taskId:fin.id,decision:'approved'});
          checks.parallel &&= detail.instance.status==='pending' && equal(actors(detail),[own.legal]);
          const legal = pending(detail).find(t=>t.assigneeId===own.legal);
          if (legal) detail=await approvals.decideTask(own.legal,{instanceId:detail.instance.id,taskId:legal.id,decision:'approved'});
          checks.parallel &&= detail.instance.status==='pending' && equal(actors(detail),[own.gm]);
          const gm = pending(detail).find(t=>t.assigneeId===own.gm);
          if (gm) detail=await approvals.decideTask(own.gm,{instanceId:detail.instance.id,taskId:gm.id,decision:'approved'});
          checks.parallel &&= detail.instance.status==='approved' && pending(detail).length===0;
        }
      }
      if (input.caseId==='OA-ACE-008') {
        const data = sampleValue(def.formSchema);
        const normal = await finish(own.requester,row.id,data);
        const empty = await finish(own.unassigned,row.id,data);
        const stageNodes=def.flowDefinition.nodes.filter(n=>n.kind==='approval');
        const expectedEmpty=stageNodes[1]?.data.duplicatePolicy==='auto_pass'?[own.admin]:[own.admin,own.admin];
        // Independent duplicate-person scenario created only in clone.
        const dept = org.createDepartment(own.admin,{name:'测试重复审批部门',headUserId:own.manager});
        org.updateUserOrg(own.admin,own.requester,{departmentId:dept.id});
        const duplicate = await finish(own.requester,row.id,data);
        const expectedDuplicate=stageNodes[1]?.data.duplicatePolicy==='auto_pass'?[own.manager]:[own.manager,own.manager];
        checks.assignees=Boolean(normal&&empty&&duplicate&&equal(normal.assignees,[own.manager,own.procurement])&&
          equal(empty.assignees,expectedEmpty)&&equal(duplicate.assignees,expectedDuplicate));
      }
    }
  }
} catch { checks.probeFailed = true; }
finally {
  await domain.close();
  fs.writeFileSync(outputPath,JSON.stringify({checks}),{mode:0o600,flag:'wx'});
}
