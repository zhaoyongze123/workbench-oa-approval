import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_ROOT = path.resolve(__dirname, '..');
const customRootIdx = process.argv.indexOf('--root');
const SCAN_ROOT =
  customRootIdx !== -1 && process.argv[customRootIdx + 1]
    ? path.resolve(process.argv[customRootIdx + 1])
    : FRONTEND_ROOT;
const SCAN_TARGETS = [
  path.join(SCAN_ROOT, 'src', 'pages'),
  path.join(SCAN_ROOT, 'src', 'components'),
  path.join(SCAN_ROOT, 'src', 'studio'),
];
const EXCLUDED_DIRS = new Set([path.join(SCAN_ROOT, 'src', 'components', 'ui')]);

/**
 * Per-file, per-rule allowlist. Every entry MUST document a specific reason.
 * Never add whole-directory exclusions here.
 */
const ALLOWLIST = [
  // Example: { file: 'src/pages/Example.tsx', rule: 'hardcoded-color', reason: '...' }
];

const RULES = [
  {
    id: 'raw-table',
    regex: /<table\b/,
    hint: 'Use shadcn/ui <Table> + TanStack Table instead of raw <table>.',
  },
  {
    id: 'raw-select',
    regex: /<select\b/,
    hint: 'Use shadcn/ui <Select> instead of raw <select>.',
  },
  {
    id: 'raw-checkbox',
    regex: /<input\b[^>]*type=["']checkbox["']/,
    hint: 'Use shadcn/ui <Checkbox> instead of raw <input type="checkbox">.',
  },
  {
    id: 'raw-range',
    regex: /<input\b[^>]*type=["']range["']/,
    hint: 'Use a Radix/shadcn Slider primitive instead of raw <input type="range">.',
  },
  {
    id: 'hardcoded-color',
    regex: /#[0-9a-fA-F]{3,8}\b|\brgba?\(/,
    hint: 'Use semantic CSS/Tailwind design tokens (e.g. bg-card, text-muted-foreground, border-border).',
  },
  {
    id: 'harsh-border',
    regex: /\bborder-black\b/,
    hint: 'Use semantic border-border token instead of border-black.',
  },
  {
    id: 'layout-calc-vh',
    regex: /\bh-\[calc\(100vh-/,
    hint: 'Use AppShell Workspace Layout (h-dvh + min-h-0 flex-1) instead of h-[calc(100vh-...)].',
  },
  {
    id: 'layout-min-h-640',
    regex: /\bmin-h-\[640px\]/,
    hint: 'Do not hardcode min-h-[640px]; use min-h-0 flex-1 so panels fit the viewport.',
  },
];

function collectFiles(dir) {
  if (!fs.existsSync(dir) || EXCLUDED_DIRS.has(dir)) {
    return [];
  }
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(full));
    } else if (/\.(tsx?|jsx?)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

function isAllowlisted(relPath, ruleId) {
  return ALLOWLIST.some((item) => item.file === relPath && item.rule === ruleId);
}

const files = SCAN_TARGETS.flatMap((dir) => collectFiles(dir)).sort();
const violations = [];

for (const file of files) {
  const relPath = path.relative(SCAN_ROOT, file).replace(/\\/g, '/');
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);

  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*')) {
      return;
    }
    for (const rule of RULES) {
      if (rule.regex.test(line) && !isAllowlisted(relPath, rule.id)) {
        violations.push({
          file: relPath,
          line: index + 1,
          rule: rule.id,
          hint: rule.hint,
          snippet: trimmed.slice(0, 100),
        });
      }
    }
  });
}

if (violations.length > 0) {
  console.error(`\n[lint:design] Found ${violations.length} design system violation(s):\n`);
  for (const v of violations) {
    console.error(`  ${v.file}:${v.line} [${v.rule}] ${v.hint}`);
    console.error(`    > ${v.snippet}`);
  }
  console.error('');
  process.exit(1);
}

console.log(`[lint:design] Passed (${files.length} files scanned, 0 violations).`);
