import type { FlowDefinitionV2, FlowNodeV2, LegacyFlowConfig } from './api';

const DEFAULT_STAGE_TITLES: Record<string, string> = {
  stage_manager: '直属主管审批',
  stage_hr: '人事复核',
  stage_finance: '财务审核',
  stage_legal: '法务审核',
  stage_it: 'IT 办理',
  stage_admin: '行政办理',
  stage_gm: '管理层终审',
  stage_dept: '部门审批',
  stage_ceo: '总经理审批',
  stage_1: '一级审批',
  stage_2: '二级审批',
};

function collectV2Titles(nodes: FlowNodeV2[], map: Map<string, string>) {
  for (const node of nodes) {
    if (node.id && node.data?.title) {
      map.set(node.id, node.data.title);
    }
    if (Array.isArray(node.branches)) {
      collectV2Titles(node.branches, map);
    }
  }
}

export interface TemplateWithFlowLike {
  flowConfig?: FlowDefinitionV2 | LegacyFlowConfig | null;
  flowRules?: Record<string, unknown> | null;
}

export function buildStageTitleMap(
  templates: TemplateWithFlowLike[],
): Map<string, string> {
  const map = new Map<string, string>();
  for (const tpl of templates) {
    const fc = tpl.flowConfig;
    if (fc) {
      if ('nodes' in fc && Array.isArray(fc.nodes)) {
        collectV2Titles(fc.nodes, map);
      } else if ('stages' in fc && Array.isArray(fc.stages)) {
        for (const s of fc.stages) {
          if (s.id && s.name) map.set(s.id, s.name);
        }
      }
    }
    const rules = tpl.flowRules;
    if (rules && typeof rules === 'object') {
      for (const [stageId, rawRule] of Object.entries(rules)) {
        if (rawRule && typeof rawRule === 'object') {
          const r = rawRule as { title?: unknown; name?: unknown };
          const label =
            typeof r.title === 'string' && r.title.trim()
              ? r.title
              : typeof r.name === 'string' && r.name.trim()
                ? r.name
                : null;
          if (label && !map.has(stageId)) {
            map.set(stageId, label);
          }
        }
      }
    }
  }
  return map;
}

export function formatStageTitle(
  stageId?: string | null,
  stageMap?: Map<string, string>,
): string {
  if (!stageId) return '—';
  const fromMap = stageMap?.get(stageId);
  if (fromMap) return fromMap;
  const fromDefault = DEFAULT_STAGE_TITLES[stageId];
  if (fromDefault) return fromDefault;
  if (/^stage_/i.test(stageId)) return '审批环节';
  return stageId;
}
