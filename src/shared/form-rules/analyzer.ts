import {
  collectConditionFields,
  extractFormFormulas,
  extractFormRules,
  isDataActionType,
} from './normalize.js';
import type {
  DataEvalNode,
  FormRuleAnalysis,
  MissingRuleReference,
  RuleConflictWarning,
} from './types.js';

const FEEL_IDENT_RE = /\b([a-zA-Z_][a-zA-Z0-9_]*)(?:\.([a-zA-Z_][a-zA-Z0-9_]*))?\b/g;
const FEEL_KEYWORDS = new Set([
  'if',
  'then',
  'else',
  'and',
  'or',
  'not',
  'true',
  'false',
  'null',
  'for',
  'in',
  'return',
  'some',
  'every',
  'satisfies',
  'sum',
  'count',
  'min',
  'max',
  'avg',
  'round',
  'abs',
  'floor',
  'ceiling',
  'form',
]);

export function extractFormulaReads(
  feel: string,
  knownFieldKeys: Set<string>,
): string[] {
  const reads = new Set<string>();
  let match: RegExpExecArray | null;
  FEEL_IDENT_RE.lastIndex = 0;
  while ((match = FEEL_IDENT_RE.exec(feel)) !== null) {
    const first = match[1];
    const second = match[2];
    if (first === 'form' && second && knownFieldKeys.has(second)) {
      reads.add(second);
    } else if (!FEEL_KEYWORDS.has(first) && knownFieldKeys.has(first)) {
      reads.add(first);
    }
  }
  return Array.from(reads);
}

function detectCycles(adj: Map<string, Set<string>>): string[][] {
  const state = new Map<string, 0 | 1 | 2>(); // 0=unvisited, 1=visiting, 2=done
  const stack: string[] = [];
  const cycles: string[][] = [];
  const seenSig = new Set<string>();

  const dfs = (u: string) => {
    state.set(u, 1);
    stack.push(u);

    const neighbors = adj.get(u);
    if (neighbors) {
      for (const v of neighbors) {
        const vState = state.get(v) ?? 0;
        if (vState === 1) {
          const idx = stack.indexOf(v);
          if (idx >= 0) {
            const cycle = [...stack.slice(idx), v];
            const sig = cycle.join('->');
            if (!seenSig.has(sig)) {
              seenSig.add(sig);
              cycles.push(cycle);
            }
          }
        } else if (vState === 0) {
          dfs(v);
        }
      }
    }

    stack.pop();
    state.set(u, 2);
  };

  for (const node of adj.keys()) {
    if ((state.get(node) ?? 0) === 0) {
      dfs(node);
    }
  }
  return cycles;
}

export function analyzeFormRules(
  formSchema: Record<string, unknown>,
): FormRuleAnalysis {
  const props = (formSchema.properties ?? {}) as Record<string, unknown>;
  const knownFields = new Set(Object.keys(props));
  const rules = extractFormRules(formSchema);
  const formulas = extractFormFormulas(formSchema);

  const missingRefs: MissingRuleReference[] = [];
  const depGraph = new Map<string, Set<string>>();

  const addEdge = (from: string, to: string) => {
    if (!depGraph.has(from)) depGraph.set(from, new Set());
    depGraph.get(from)!.add(to);
  };

  // Track writers per field for conflict detection and topological sorting
  const visibilityWriters = new Map<
    string,
    Array<{ ruleId: string; type: 'show' | 'hide' }>
  >();
  const requiredWriters = new Map<
    string,
    Array<{ ruleId: string; type: 'require' | 'optional' }>
  >();
  const readonlyWriters = new Map<
    string,
    Array<{ ruleId: string; type: 'readonly' | 'editable' }>
  >();
  const dataWriters = new Map<string, string[]>();

  const dataNodes: DataEvalNode[] = [];
  const writerNodesByField = new Map<string, number[]>();

  for (const formula of formulas) {
    const reads = extractFormulaReads(formula.feel, knownFields);
    const idx = dataNodes.length;
    dataNodes.push({
      kind: 'formula',
      targetKey: formula.targetKey,
      feel: formula.feel,
      reads,
    });
    if (!writerNodesByField.has(formula.targetKey)) {
      writerNodesByField.set(formula.targetKey, []);
    }
    writerNodesByField.get(formula.targetKey)!.push(idx);
    for (const r of reads) {
      addEdge(r, formula.targetKey);
    }
  }

  for (const rule of rules) {
    if (!rule.enabled) continue;

    const condFields = collectConditionFields(rule.condition);
    for (const cf of condFields) {
      if (!knownFields.has(cf)) {
        missingRefs.push({
          ruleId: rule.id,
          ruleName: rule.name,
          fieldKey: cf,
          role: 'condition',
        });
      }
    }

    const dataWrites: string[] = [];
    for (const action of rule.actions) {
      for (const tf of action.targetFields) {
        if (!knownFields.has(tf)) {
          missingRefs.push({
            ruleId: rule.id,
            ruleName: rule.name,
            fieldKey: tf,
            role: 'action-target',
          });
        }
        for (const cf of condFields) {
          addEdge(cf, tf);
        }

        if (action.type === 'show' || action.type === 'hide') {
          const list = visibilityWriters.get(tf) ?? [];
          list.push({ ruleId: rule.id, type: action.type });
          visibilityWriters.set(tf, list);
        } else if (action.type === 'require' || action.type === 'optional') {
          const list = requiredWriters.get(tf) ?? [];
          list.push({ ruleId: rule.id, type: action.type });
          requiredWriters.set(tf, list);
        } else if (action.type === 'readonly' || action.type === 'editable') {
          const list = readonlyWriters.get(tf) ?? [];
          list.push({ ruleId: rule.id, type: action.type });
          readonlyWriters.set(tf, list);
        } else if (isDataActionType(action.type)) {
          dataWrites.push(tf);
          const list = dataWriters.get(tf) ?? [];
          if (!list.includes(rule.id)) list.push(rule.id);
          dataWriters.set(tf, list);
        }
      }
    }

    if (dataWrites.length > 0) {
      const idx = dataNodes.length;
      dataNodes.push({
        kind: 'data-rule',
        rule,
        reads: condFields,
        writes: Array.from(new Set(dataWrites)),
      });
      for (const w of dataWrites) {
        if (!writerNodesByField.has(w)) writerNodesByField.set(w, []);
        writerNodesByField.get(w)!.push(idx);
      }
    }
  }

  const cycles = detectCycles(depGraph);

  // Detect static conflicts
  const conflicts: RuleConflictWarning[] = [];
  for (const [tf, entries] of visibilityWriters.entries()) {
    const hasShow = entries.some((e) => e.type === 'show');
    const hasHide = entries.some((e) => e.type === 'hide');
    if (hasShow && hasHide) {
      conflicts.push({
        targetField: tf,
        kind: 'visibility-conflict',
        ruleIds: Array.from(new Set(entries.map((e) => e.ruleId))),
        message: `字段「${tf}」同时存在显示（show）与隐藏（hide）规则，命中时隐藏优先`,
      });
    }
  }
  for (const [tf, entries] of requiredWriters.entries()) {
    const hasReq = entries.some((e) => e.type === 'require');
    const hasOpt = entries.some((e) => e.type === 'optional');
    if (hasReq && hasOpt) {
      conflicts.push({
        targetField: tf,
        kind: 'required-conflict',
        ruleIds: Array.from(new Set(entries.map((e) => e.ruleId))),
        message: `字段「${tf}」同时存在设为必填与设为非必填规则，命中时必填优先`,
      });
    }
  }
  for (const [tf, entries] of readonlyWriters.entries()) {
    const hasRo = entries.some((e) => e.type === 'readonly');
    const hasEd = entries.some((e) => e.type === 'editable');
    if (hasRo && hasEd) {
      conflicts.push({
        targetField: tf,
        kind: 'readonly-conflict',
        ruleIds: Array.from(new Set(entries.map((e) => e.ruleId))),
        message: `字段「${tf}」同时存在设为只读与设为可编辑规则，命中时只读优先`,
      });
    }
  }
  for (const [tf, ruleIds] of dataWriters.entries()) {
    if (ruleIds.length > 1) {
      conflicts.push({
        targetField: tf,
        kind: 'multi-data-writer',
        ruleIds,
        message: `字段「${tf}」被多条赋值/清空规则写入，请确认规则条件互斥`,
      });
    }
  }

  // Topological sort over dataNodes (formulas + data-action rules)
  const inDegree = new Array<number>(dataNodes.length).fill(0);
  const outEdges = Array.from({ length: dataNodes.length }, () => new Set<number>());

  for (let i = 0; i < dataNodes.length; i += 1) {
    const node = dataNodes[i];
    for (const readField of node.reads) {
      const writers = writerNodesByField.get(readField) ?? [];
      for (const wIdx of writers) {
        if (wIdx !== i && !outEdges[wIdx].has(i)) {
          outEdges[wIdx].add(i);
          inDegree[i] += 1;
        }
      }
    }
  }

  const queue: number[] = [];
  for (let i = 0; i < inDegree.length; i += 1) {
    if (inDegree[i] === 0) queue.push(i);
  }
  const orderedIndices: number[] = [];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    orderedIndices.push(cur);
    for (const nxt of outEdges[cur]) {
      inDegree[nxt] -= 1;
      if (inDegree[nxt] === 0) queue.push(nxt);
    }
  }
  // Append any remaining nodes if a cycle exists so evaluation stays total
  if (orderedIndices.length < dataNodes.length) {
    const visited = new Set(orderedIndices);
    for (let i = 0; i < dataNodes.length; i += 1) {
      if (!visited.has(i)) orderedIndices.push(i);
    }
  }

  const dataEvalOrder = orderedIndices.map((idx) => dataNodes[idx]);

  return {
    rules,
    formulas,
    missingRefs,
    cycles,
    conflicts,
    dataEvalOrder,
  };
}
