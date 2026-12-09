import { describe, expect, it } from 'vitest';
import { validateDomainEvidence } from '../scripts/check-domain-evidence.mjs';

const baseBody = `Closes #86

**Pattern file**: \`docs/design-system/domain-patterns/README.md\`

## Domain Evidence Matrix

| Domain pattern | Capability / format / boundary | Representative sample | Test file | Result | Screenshot / video | Status | Limitations / unverified scope |
|---|---|---|---|---|---|---|---|
| \`docs/design-system/domain-patterns/README.md\` | 真实多页 DOCX 版式阅读 | \`samples/approved.docx\` | \`test/track4-attachments.spec.ts\` | 未执行 | 未提供 | 未验证 | 需要 PoC 与浏览器视觉审阅 |
`;

describe('domain evidence PR gate', () => {
  it('skips non-UI changes', () => {
    expect(
      validateDomainEvidence({
        body: '',
        changedFiles: ['src/approval/approval.service.ts'],
      }),
    ).toEqual({
      skipped: true,
      errors: [],
    });
  });

  it('blocks UI changes with missing issue and evidence rows', () => {
    const result = validateDomainEvidence({
      body: '## Summary\nUI update',
      changedFiles: ['frontend/src/pages/a.tsx'],
    });
    expect(result.skipped).toBe(false);
    expect(result.errors).toContain('PR 正文必须关联 Issue（Closes/Refs #编号）。');
    expect(result.errors).toContain('PR 正文缺少 `## 领域证据矩阵`。');
  });

  it('allows explicit unverified evidence without treating it as accepted', () => {
    const result = validateDomainEvidence({
      body: baseBody,
      changedFiles: ['frontend/src/components/Preview.tsx'],
    });
    expect(result.errors).toEqual([]);
    expect(baseBody).toContain('| 未验证 |');
  });

  it('accepts the Chinese PR template headings and mode-file label', () => {
    const chineseBody = baseBody
      .replace('**Pattern file**', '**模式文件**')
      .replace('## Domain Evidence Matrix', '## 领域证据矩阵')
      .replace(
        '| Domain pattern | Capability / format / boundary | Representative sample | Test file | Result | Screenshot / video | Status | Limitations / unverified scope |',
        '| 领域模式文件 | 能力 / 格式 / 边界 | 代表样本 | 测试文件 | 结果 | 截图 / 录屏 | 状态 | 限制 / 未验证范围 |',
      );
    const result = validateDomainEvidence({
      body: chineseBody,
      changedFiles: ['frontend/src/components/Preview.tsx'],
    });

    expect(result.errors).toEqual([]);
  });

  it('blocks placeholder cells even when the matrix is present', () => {
    const result = validateDomainEvidence({
      body: baseBody
        .replace('真实多页 DOCX 版式阅读', '待填写')
        .replace('| 未执行 |', '| 待填写 |'),
      changedFiles: ['frontend/src/components/Preview.tsx'],
    });
    expect(result.errors.some((error) => error.includes('缺少具体能力/格式/边界'))).toBe(
      true,
    );
    expect(result.errors.some((error) => error.includes('缺少实际测试结果'))).toBe(true);
  });

  it('does not treat filled fields as acceptance when passed evidence is not reviewable', () => {
    const result = validateDomainEvidence({
      body: baseBody
        .replace('| 未验证 |', '| 通过 |')
        .replace('| 未提供 |', '| screenshot.png |'),
      changedFiles: ['frontend/src/components/Preview.tsx'],
    });
    expect(
      result.errors.some((error) =>
        error.includes('标记“通过”时必须提供可审阅的浏览器截图/录屏'),
      ),
    ).toBe(true);
    expect(result.errors.some((error) => error.includes('引用的样本路径不存在'))).toBe(
      true,
    );
  });

  it('accepts an existing repository sample path when other passed evidence is reviewable', () => {
    const result = validateDomainEvidence({
      body: baseBody
        .replace('samples/approved.docx', 'e2e/fixtures/preview/preview-layout.docx')
        .replace('| 未执行 |', '| 通过 |')
        .replace('| 未提供 |', '| https://example.com/screenshot.png |')
        .replace('| 未验证 |', '| 通过 |'),
      changedFiles: ['frontend/src/components/Preview.tsx'],
    });

    expect(result.errors).toEqual([]);
  });
});
