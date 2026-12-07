import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

describe('Guardrails Isolated Negative Verification', () => {
  it('dependency-cruiser blocks controller -> src/db direct import', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oa-depcruise-neg-'));
    try {
      fs.mkdirSync(path.join(tmpDir, 'src', 'workbench'), { recursive: true });
      fs.mkdirSync(path.join(tmpDir, 'src', 'db'), { recursive: true });
      fs.writeFileSync(
        path.join(tmpDir, 'tsconfig.json'),
        JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'NodeNext' } }),
      );
      fs.writeFileSync(path.join(tmpDir, 'src', 'db', 'database.ts'), 'export const db = {};\n');
      fs.writeFileSync(
        path.join(tmpDir, 'src', 'workbench', 'bad.controller.ts'),
        "import { db } from '../db/database.js';\nexport const bad = db;\n",
      );

      let failed = false;
      let combinedOutput = '';
      try {
        execFileSync(
          path.join(REPO_ROOT, 'node_modules', '.bin', 'depcruise'),
          ['src', '--config', path.join(REPO_ROOT, '.dependency-cruiser.cjs')],
          { cwd: tmpDir, encoding: 'utf8', stdio: 'pipe' },
        );
      } catch (err: unknown) {
        failed = true;
        const e = err as { stdout?: string; stderr?: string };
        combinedOutput = `${e.stdout ?? ''}\n${e.stderr ?? ''}`;
      }

      expect(failed).toBe(true);
      expect(combinedOutput).toContain('no-business-controller-to-db');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('check-design-system.mjs blocks raw <table>, <select>, hardcoded hex, and border-black', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oa-design-neg-'));
    try {
      fs.mkdirSync(path.join(tmpDir, 'src', 'pages'), { recursive: true });
      fs.writeFileSync(
        path.join(tmpDir, 'src', 'pages', 'BadPage.tsx'),
        [
          'export function BadPage() {',
          '  return (',
          '    <div className="border-black text-[#ff0000]">',
          '      <select><option>A</option></select>',
          '      <table><tbody><tr><td>1</td></tr></tbody></table>',
          '    </div>',
          '  );',
          '}',
        ].join('\n'),
      );

      let failed = false;
      let combinedOutput = '';
      try {
        execFileSync(
          process.execPath,
          [
            path.join(REPO_ROOT, 'frontend', 'scripts', 'check-design-system.mjs'),
            '--root',
            tmpDir,
          ],
          { encoding: 'utf8', stdio: 'pipe' },
        );
      } catch (err: unknown) {
        failed = true;
        const e = err as { stdout?: string; stderr?: string };
        combinedOutput = `${e.stdout ?? ''}\n${e.stderr ?? ''}`;
      }

      expect(failed).toBe(true);
      expect(combinedOutput).toContain('raw-table');
      expect(combinedOutput).toContain('raw-select');
      expect(combinedOutput).toContain('hardcoded-color');
      expect(combinedOutput).toContain('harsh-border');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
