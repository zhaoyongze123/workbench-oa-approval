// Protocol fixture only: real service results, never a model or live Session.
import { prepareEvaluationScenario } from '../../../scripts/agent-evaluation-scenarios.mjs';
let fixture;
const cases = new Set(['OA-ACE-006','OA-ACE-009','OA-ACE-010','OA-ACE-EXT-001','OA-ACE-EXT-002','OA-ACE-EXT-003','OA-ACE-EXT-004','OA-ACE-EXT-006']);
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
      const {designs,org,analytics,settings,preferences}=domain;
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
      if(caseId==='OA-ACE-006'){
        const input={...selector,scenarios:expected.boundaries.map(b=>({key:String(b.amount),requesterId:expected.ids.requester,formData:{title:'边界',amount:b.amount}}))};
        await invoke('oa.template.simulate',input,()=>designs.simulate(actor,input));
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
