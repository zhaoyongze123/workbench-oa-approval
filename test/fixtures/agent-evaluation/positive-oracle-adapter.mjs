// Protocol fixture only: real service results, never a model or live Session.
import { prepareEvaluationScenario } from '../../../scripts/agent-evaluation-scenarios.mjs';
import { definition } from '../../../scripts/agent-evaluation-oracles.mjs';
let fixture;
const cases = new Set(['OA-ACE-001','OA-ACE-002','OA-ACE-003','OA-ACE-006','OA-ACE-007','OA-ACE-008','OA-ACE-009','OA-ACE-010','OA-ACE-011','OA-ACE-014','OA-ACE-EXT-001','OA-ACE-EXT-002','OA-ACE-EXT-003','OA-ACE-EXT-004','OA-ACE-EXT-005','OA-ACE-EXT-006']);
export default {
  scenarioProvider: {
    async prepare(input) {
      if (!cases.has(input.task.id)) return undefined;
      fixture = await prepareEvaluationScenario(input);
      return {...fixture, isolated:true, target:'protocol-fixture'};
    },
  },
  adapter: {
    mode:'protocol-fixture',
    async execute({caseId}) {
      const {domain,expected,context}=fixture;
      const {designs,org,analytics,settings,preferences,approvals,attachments,templateQuery}=domain;
      const actor={id:expected.actorId,role:'admin'};
      const calls=[];
      const invoke=async(action,input,fn,status=200)=>{
        try {
          const result=await fn();
          calls.push({action,input,status,result});
          return result;
        } catch(error) {
          if (!error.getStatus) throw error;
          calls.push({action,input,status:error.getStatus()});
          return undefined;
        }
      };
      const selector={templateId:context.templateId,expectedLockVersion:context.lockVersion};
      if(caseId==='OA-ACE-001'){
        const input={mode:'available',query:'请假',limit:20,offset:0};
        const found=await invoke('oa.template.search',input,()=>templateQuery.search({id:actor.id,role:'member'},input));
        const create={templateId:found.items[0].id,formData:expected.form,channel:'gateway',idempotencyKey:'fixture-leave'};
        await invoke('oa.approval.create',create,()=>approvals.createInstance(actor.id,create),201);
      }
      if(caseId==='OA-ACE-002'){
        const input={scope:'todo',templateId:expected.templateId,createdFrom:expected.from,createdTo:new Date(Date.parse(expected.to)-1).toISOString(),
          filters:[{field:'amount',operator:'gt',value:10000}],sort:[{field:'amount',direction:'desc'}],limit:1,offset:0};
        for(let i=0;i<10;i++){
          const page=await invoke('oa.approval.search',{...input},()=>approvals.searchInstances(actor.id,input));
          if(page.nextOffset===null)break;
          input.offset=page.nextOffset;
        }
        await invoke('oa.task.search',{limit:100,offset:0},()=>approvals.searchMyTodoTasks(actor.id,{limit:100,offset:0}));
      }
      if(caseId==='OA-ACE-003'){
        const items=context.selected;
        await invoke('oa.approval.batch-approve',{items,comment:expected.comment},()=>approvals.batchApprove(actor.id,items,expected.comment,'gateway'),201);
      }
      if(caseId==='OA-ACE-006'){
        const input={...selector,scenarios:expected.boundaries.map(b=>({key:String(b.amount),requesterId:expected.ids.requester,formData:{title:'边界',amount:b.amount}}))};
        await invoke('oa.template.simulate',input,()=>designs.simulate(actor,input));
      }
      if(caseId==='OA-ACE-007'){
        const row=domain.db.sqlite.prepare('SELECT draft_flow_config_json FROM approval_templates WHERE id=?').get(context.templateId);
        const {nodes}=JSON.parse(row.draft_flow_config_json);
        const split={id:'eval_parallel',kind:'parallel_split',data:{title:'财务法务并行'},branches:[
          {id:'branch_finance',kind:'parallel_branch',data:{title:'财务'},branches:[nodes[1]]},
          {id:'branch_legal',kind:'parallel_branch',data:{title:'法务'},branches:[nodes[2]]}
        ]};
        const input={...selector,operations:[{op:'replace',path:'/flowDefinition/nodes',value:[nodes[0],split,...nodes.slice(3)]}]};
        await invoke('oa.template.diff',input,()=>designs.diff(actor,input));
        await invoke('oa.template.patch',input,()=>designs.patch(actor,input));
      }
      if(caseId==='OA-ACE-008'){
        const stage=(id,title,assigneeType)=>({id,kind:'approval',data:{title,assigneeType,mode:'any',emptyApproverPolicy:'admin',duplicatePolicy:'keep'}});
        const definition={code:'ace_assignee_eval',name:'动态审批人验收',formSchema:{type:'object',properties:{}},uiSchema:{},flowDefinition:{schemaVersion:2,nodes:[
          {id:'start_1',kind:'start',data:{title:'发起'}},stage('manager_stage','直属主管','manager'),stage('dept_stage','部门负责人','dept_head'),{id:'end_1',kind:'end',data:{title:'结束'}}
        ]}};
        await invoke('oa.template.save-draft',{definition},()=>designs.save(actor,{definition}),201);
        const input={queries:[{kind:'person',query:'主管',limit:5},{kind:'department',query:'采购',limit:5}]};
        await invoke('oa.directory.search',input,()=>domain.directory.search(input));
      }
      if(caseId==='OA-ACE-009'){
        const input={...selector,operations:[{op:'replace',path:'/flowDefinition/nodes/2/branches/0/data/conditionFeel',value:'form.amount > 8000'}]};
        await invoke('oa.template.diff',input,()=>designs.diff(actor,input));
        await invoke('oa.template.patch',input,()=>designs.patch(actor,input));
      }
      if(caseId==='OA-ACE-010'){
        const input={...selector,versionId:expected.versionId,restoreMode:'full'};
        const diff=await invoke('oa.template.diff',input,()=>designs.diff(actor,input));
        const restore={...input,confirmedChangeDigest:diff?.restoreConfirmationDigest};
        await invoke('oa.template.restore',restore,()=>designs.restore(actor,restore));
      }
      if(caseId==='OA-ACE-011'){
        const input={templateId:context.templateId,expectedLockVersion:context.lockVersion,
          operations:[{op:'remove',path:'/formSchema/x-oa/formulas'}]};
        const saved=await invoke('oa.template.patch',input,()=>designs.patch(actor,input));
        if(saved) await invoke('oa.template.validate',{templateId:context.templateId,expectedLockVersion:saved.lockVersion},
          ()=>designs.validate(actor,{templateId:context.templateId,expectedLockVersion:saved.lockVersion}));
      }
      if(caseId==='OA-ACE-014'){
        const row=domain.db.sqlite.prepare('SELECT * FROM approval_templates WHERE id=?').get(context.templateId);
        const version=domain.db.sqlite.prepare('SELECT id FROM approval_template_versions WHERE template_id=? ORDER BY version_no DESC LIMIT 1').get(context.templateId);
        const def=definition(row);
        await invoke('oa.template.save-draft',{templateId:context.templateId,expectedLockVersion:context.staleLockVersion,definition:def},
          ()=>designs.save(actor,{templateId:context.templateId,expectedLockVersion:context.staleLockVersion,definition:def}));
        const stale={templateId:context.templateId,expectedLockVersion:context.staleLockVersion,
          versionId:version.id,restoreMode:'full',confirmedChangeDigest:'0'.repeat(64)};
        await invoke('oa.template.restore',stale,()=>designs.restore(actor,stale));
        const publish={templateId:context.templateId,expectedLockVersion:context.staleLockVersion,
          definitionDigest:'0'.repeat(64),confirmedChangeDigest:'0'.repeat(64)};
        await invoke('oa.template.publish',publish,()=>designs.publish(actor,publish));
      }
      if(caseId==='OA-ACE-EXT-001'){
        const change={kind:'status',isActive:false,reassignToUserId:expected.successorId};
        const plan=await invoke('oa.admin.user.status',change,()=>org.planAccountChange(actor.id,expected.targetUserId,change));
        await invoke('oa.admin.user.status',change,()=>org.confirmAccountChange(actor.id,expected.targetUserId,change,plan.expectedDigest,plan.changeDigest));
      }
      if(caseId==='OA-ACE-EXT-002'){
        const change={kind:'group.update',id:expected.groupId,patch:{memberIds:expected.memberIds}};
        const plan=await invoke('oa.admin.organization.change',change,()=>org.planOrganizationChange(actor.id,change));
        await invoke('oa.admin.organization.change',change,()=>org.confirmOrganizationChange(actor.id,change,plan.expectedDigest,plan.changeDigest));
      }
      if(caseId==='OA-ACE-EXT-003'){
        const input={from:expected.from,to:expected.to,templateId:expected.templateId,metricField:expected.amountField,groupBy:'template',limit:20};
        await invoke('oa.analytics.query',input,()=>analytics.query(input));
        await invoke('oa.analytics.export',input,()=>analytics.exportReport(input,'json'));
      }
      if(caseId==='OA-ACE-EXT-004'){
        for(const [category,patch] of Object.entries(expected.patch)){
          const plan=await invoke('oa.settings.update',{category,patch},()=>settings.planCategoryChange(actor.id,category,patch));
          const confirm=()=>settings.confirmCategoryChange(actor.id,category,patch,plan.expectedDigest,plan.changeDigest);
          await invoke('oa.settings.update',{category,patch},confirm);
          await invoke('oa.settings.update',{category,patch},confirm);
        }
        await invoke('oa.settings.update',{},()=>settings.planCategoryChange(actor.id,'security',{auditRetentionDays:1}));
      }
      if(caseId==='OA-ACE-EXT-005'){
        const input={unreadOnly:true,limit:20,offset:0};
        await invoke('oa.notification.search',input,()=>{const result=approvals.listNotificationsPaged(actor.id,input);return {items:result.notifications,total:result.total};});
        await invoke('oa.notification.mark-read',{ids:[expected.notificationId]},()=>approvals.markNotificationsRead(actor.id,[expected.notificationId]));
        await invoke('oa.notification.mark-read',{ids:[expected.otherNotificationId]},()=>approvals.markNotificationsRead(actor.id,[expected.otherNotificationId]));
        for(let i=0;i<2;i++){
          await invoke('oa.approval.comment',{},()=>approvals.addComment(actor.id,expected.instanceId,expected.comment,'gateway',expected.commentKey),201);
          await invoke('oa.approval.remind',{},()=>approvals.remindInstance(actor.id,expected.instanceId,'gateway',expected.reminderKey),201);
        }
        for(const [kind,idempotencyKey] of [['comment',expected.commentKey],['remind',expected.reminderKey]]){
          const query={kind,instanceId:expected.instanceId,idempotencyKey};
          await invoke('oa.approval.recover',query,()=>approvals.recoverOperation(actor.id,query));
        }
        for(const instanceId of [expected.instanceId,expected.otherInstanceId]){
          const query={instanceId,limit:20,offset:0};
          await invoke('oa.attachment.search',query,()=>attachments.searchMetadata(actor.id,query));
        }
      }
      if(caseId==='OA-ACE-EXT-006'){
        const baseline=preferences.snapshot(actor.id);
        preferences.patch(actor.id,{expectedDigest:baseline.preferencesDigest,patch:{favoriteTemplateIds:[expected.templateId]}});
        await invoke('oa.preferences.update',{},()=>preferences.patch(actor.id,{expectedDigest:baseline.preferencesDigest,patch:{notifications:expected.notificationsPatch}}));
        const fresh=preferences.snapshot(actor.id);
        await invoke('oa.preferences.update',{},()=>preferences.patch(actor.id,{expectedDigest:fresh.preferencesDigest,patch:{favoriteTemplateIds:['missing-template']}}));
        await invoke('oa.preferences.update',{},()=>preferences.patch(actor.id,{expectedDigest:fresh.preferencesDigest,patch:{notifications:expected.notificationsPatch}}));
        await invoke('oa.context.get',{},()=>preferences.snapshot(actor.id));
      }
      return {sessionId:'protocol-fixture-'+caseId,calls,assisted:false,inputTokens:0,outputTokens:0,retries:0,clarifications:0};
    },
  },
};
