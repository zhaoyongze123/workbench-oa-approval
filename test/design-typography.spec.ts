import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

function runDesignGate({
  css = '',
  packageJson,
  source = '<article className="prose">text</article>',
} = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oa-typography-'));
  try {
    fs.mkdirSync(path.join(root, 'src', 'components'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src', 'components', 'Content.tsx'), source);
    fs.writeFileSync(path.join(root, 'src', 'index.css'), css);
    if (packageJson)
      fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify(packageJson));

    try {
      const stdout = execFileSync(
        process.execPath,
        [
          path.join(REPO_ROOT, 'frontend', 'scripts', 'check-design-system.mjs'),
          '--root',
          root,
        ],
        { encoding: 'utf8', stdio: 'pipe' },
      );
      return { passed: true, output: stdout };
    } catch (err: unknown) {
      const error = err as { stdout?: string; stderr?: string };
      return { passed: false, output: `${error.stdout ?? ''}\n${error.stderr ?? ''}` };
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

describe('Tailwind prose style guard', () => {
  it('blocks prose utility usage with no CSS definition or registered plugin', () => {
    const result = runDesignGate();

    expect(result.passed).toBe(false);
    expect(result.output).toContain('prose-style-missing');
  });

  it('allows an explicit custom .prose CSS definition', () => {
    const result = runDesignGate({ css: '.prose { max-width: 65ch; }\n' });

    expect(result.passed).toBe(true);
  });

  it('does not count an installed typography package as plugin registration', () => {
    const result = runDesignGate({
      packageJson: { devDependencies: { '@tailwindcss/typography': '^0.5.16' } },
    });

    expect(result.passed).toBe(false);
    expect(result.output).toContain('prose-style-missing');
  });

  it('allows the typography plugin when src CSS actually registers it', () => {
    const result = runDesignGate({
      css: '@import "tailwindcss";\n@plugin "@tailwindcss/typography";\n',
    });

    expect(result.passed).toBe(true);
  });
});
