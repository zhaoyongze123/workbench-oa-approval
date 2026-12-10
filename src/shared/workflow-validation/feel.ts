import { evaluate as evaluateFeel, parseExpression } from '@bpmn-io/feelin';

const FORBIDDEN_EXPR_PATTERNS = [
  /\bprocess\b/,
  /\bglobal(?:This)?\b/,
  /\brequire\s*\(/,
  /\bimport\s*\(/,
  /\beval\s*\(/,
  /\bFunction\s*\(/,
  /\b__proto__\b/,
  /\bconstructor\b/,
];

export interface FeelEvaluationTrace {
  expression: string;
  result: boolean;
}

const FEEL_BUILT_INS = new Set([
  'form',
  'true',
  'false',
  'null',
  'if',
  'then',
  'else',
  'and',
  'or',
  'not',
  'for',
  'in',
  'return',
  'some',
  'every',
  'satisfies',
  'list',
  'contains',
  'sum',
  'count',
  'min',
  'max',
  'avg',
  'mean',
  'median',
  'mode',
  'stddev',
  'round',
  'abs',
  'floor',
  'ceiling',
  'ceiling',
  'substring',
  'string',
  'number',
  'date',
  'time',
  'date and time',
  'duration',
  'years and months duration',
  'upper case',
  'lower case',
  'string length',
  'string join',
  'starts with',
  'ends with',
  'matches',
  'replace',
  'split',
  'get value',
  'get entries',
  'put',
  'remove',
  'flatten',
  'sort',
  'distinct values',
  'union',
  'append',
  'concatenate',
  'insert before',
  'remove',
  'reverse',
  'index of',
  'product',
  'all',
  'any',
  'sublist',
  'now',
  'today',
]);

function stripFeelPrefix(rawExpression: string): string {
  const trimmed = rawExpression.trim();
  return trimmed.startsWith('=') ? trimmed.slice(1).trim() : trimmed;
}

export function validateFeelSyntax(rawExpression: string): string {
  const expr = stripFeelPrefix(rawExpression);
  if (!expr) throw new Error('Empty FEEL expression is not allowed');
  for (const pattern of FORBIDDEN_EXPR_PATTERNS) {
    if (pattern.test(expr)) throw new Error(`Unsafe expression rejected: ${expr}`);
  }

  const tree = parseExpression(expr, {}, undefined);
  let hasError = false;
  tree.iterate({
    enter(node: { type: { isError: boolean } }) {
      if (node.type.isError) hasError = true;
    },
  });
  if (hasError) throw new Error(`Invalid FEEL syntax: ${expr}`);
  return expr;
}

export function collectFeelVariableReferences(rawExpression: string): string[] {
  const expr = validateFeelSyntax(rawExpression);
  const tree = parseExpression(expr, {}, undefined);
  const references = new Set<string>();
  tree.iterate({
    enter(node: { type: { name?: string }; from: number; to: number }) {
      if (node.type.name !== 'VariableName') return;
      const name = expr.slice(node.from, node.to);
      const following = expr.slice(node.to).trimStart()[0];
      if (following === '(' || FEEL_BUILT_INS.has(name.toLowerCase())) return;
      references.add(name);
    },
  });
  return [...references];
}

export function evaluateSafeFeel(
  rawExpression: string,
  context: Record<string, unknown>,
  trace?: (entry: FeelEvaluationTrace) => void,
): unknown {
  const expr = validateFeelSyntax(rawExpression);
  const result = evaluateFeel(expr, context);
  if (result.warnings?.length) {
    throw new Error(
      `Invalid FEEL expression "${expr}": ${result.warnings.map((w) => w.message).join('; ')}`,
    );
  }
  if (typeof result.value === 'boolean')
    trace?.({ expression: expr, result: result.value });
  return result.value;
}
