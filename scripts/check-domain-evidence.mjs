#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const uiFilePattern =
  /^(frontend\/(src|e2e|test|\.storybook)\/|frontend\/.*\.(tsx?|jsx?))/;
const placeholderPattern = /^(?:[-–—]|tbd|todo|待.*|填写|n\/a|none)$/i;
const issuePattern = /\b(?:closes?|fix(?:es|ed)?|resolves?|refs?)\s+#\d+\b/i;

function cleanCell(cell) {
  return cell.trim().replace(/^`|`$/g, '').trim();
}

function hasPlaceholder(value) {
  const normalized = cleanCell(value)
    .replace(/[。.!！]+$/g, '')
    .trim();
  return !normalized || placeholderPattern.test(normalized);
}

function markdownTableRows(section) {
  return section
    .split(/\r?\n/)
    .filter((line) => line.trim().startsWith('|'))
    .slice(2)
    .map((line) =>
      line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cleanCell),
    )
    .filter((cells) => cells.some(Boolean));
}

function localPathFromCell(value) {
  const mdLink = value.match(/\[[^\]]+\]\(([^)]+)\)/);
  const inlineCode = value.match(/`([^`]+)`/);
  const candidate = (mdLink?.[1] ?? inlineCode?.[1] ?? value).trim();
  if (/^https?:\/\//i.test(candidate)) return null;
  return candidate;
}

function samplePathFromCell(value) {
  const markdownPath = value.match(/\[[^\]]+\]\(([^)]+)\)/)?.[1];
  const codePath = value.match(/`([^`]+)`/)?.[1];
  const rawPath = value.trim();
  const candidate =
    markdownPath ??
    codePath ??
    (/^(?:[\w.-]+\/)+[\w.-]+$/.test(rawPath) ? rawPath : null);
  return candidate && !/^https?:\/\//i.test(candidate) ? candidate : null;
}

function pathExistsInRepo(relativePath) {
  if (!relativePath || path.isAbsolute(relativePath)) return false;
  const resolved = path.resolve(root, relativePath);
  return resolved.startsWith(`${root}${path.sep}`) && existsSync(resolved);
}

export function validateDomainEvidence({ body, changedFiles }) {
  const uiChanged = changedFiles.some((file) => uiFilePattern.test(file));
  if (!uiChanged) return { skipped: true, errors: [] };

  const errors = [];
  if (!issuePattern.test(body))
    errors.push('PR 正文必须关联 Issue（Closes/Refs #编号）。');

  const patternHeading =
    body.match(/^\s*-?\s*\*\*模式文件\*\*[:：]\s*`([^`]+)`/im) ??
    body.match(/^\s*-?\s*\*\*Pattern file\*\*:\s*`([^`]+)`/im) ??
    body.match(/^\s*-?\s*\*\*Domain Pattern\*\*:\s*`([^`]+)`/im);
  const patternPath = patternHeading?.[1];
  if (
    !patternPath ||
    !patternPath.startsWith('docs/design-system/domain-patterns/') ||
    !pathExistsInRepo(patternPath)
  ) {
    errors.push(
      'PR 必须链接到存在的仓库内 `docs/design-system/domain-patterns/` 模式文件。',
    );
  }

  const evidenceHeading = body.match(/^## (?:领域证据矩阵|Domain Evidence Matrix)\s*$/im);
  if (!evidenceHeading || evidenceHeading.index === undefined) {
    errors.push('PR 正文缺少 `## 领域证据矩阵`。');
    return { skipped: false, errors };
  }
  const afterHeading = body.slice(evidenceHeading.index + evidenceHeading[0].length);
  const nextHeading = afterHeading.search(/^##\s+/m);
  const section = nextHeading < 0 ? afterHeading : afterHeading.slice(0, nextHeading);
  const rows = markdownTableRows(section);
  if (rows.length === 0) {
    errors.push('领域证据矩阵至少需要一行能力/格式/边界记录。');
    return { skipped: false, errors };
  }

  rows.forEach((cells, index) => {
    const row = index + 1;
    if (cells.length !== 8) {
      errors.push(
        `证据矩阵第 ${row} 行必须有 8 列：模式、能力/边界、样本、测试文件、结果、截图/录屏、状态、限制。`,
      );
      return;
    }
    const [
      domainPathCell,
      capability,
      sample,
      testFile,
      testResult,
      browserEvidence,
      status,
      limitation,
    ] = cells;
    const domainPath = localPathFromCell(domainPathCell);
    if (
      !domainPath ||
      !domainPath.startsWith('docs/design-system/domain-patterns/') ||
      !pathExistsInRepo(domainPath)
    ) {
      errors.push(`证据矩阵第 ${row} 行的领域模式必须是存在的仓库内模式路径。`);
    }
    if (hasPlaceholder(capability))
      errors.push(`证据矩阵第 ${row} 行缺少具体能力/格式/边界。`);
    if (hasPlaceholder(sample))
      errors.push(`证据矩阵第 ${row} 行缺少样本或明确的未验证说明。`);
    if (hasPlaceholder(testFile))
      errors.push(`证据矩阵第 ${row} 行缺少测试文件或明确的未配置说明。`);
    if (hasPlaceholder(testResult))
      errors.push(`证据矩阵第 ${row} 行缺少实际测试结果或明确的未执行说明。`);
    if (hasPlaceholder(browserEvidence))
      errors.push(`证据矩阵第 ${row} 行缺少截图/录屏或明确的未提供说明。`);
    if (!['通过', '未验证', '部分验证', '未执行', '阻塞'].includes(status)) {
      errors.push(
        `证据矩阵第 ${row} 行状态必须是：通过、未验证、部分验证、未执行或阻塞。`,
      );
    }
    if (hasPlaceholder(limitation))
      errors.push(`证据矩阵第 ${row} 行必须写明限制；没有已知限制时说明验收范围。`);

    const testPath = localPathFromCell(testFile);
    if (
      testPath &&
      testPath.match(/\.(?:spec|test)\.[cm]?[jt]sx?$/) &&
      !pathExistsInRepo(testPath)
    ) {
      errors.push(`证据矩阵第 ${row} 行引用的测试文件不存在：${testPath}`);
    }
    const browserPath = localPathFromCell(browserEvidence);
    if (
      browserPath &&
      !/^https?:\/\//i.test(browserPath) &&
      /\.(?:png|jpe?g|webp|mp4|webm)$/i.test(browserPath) &&
      !pathExistsInRepo(browserPath)
    ) {
      errors.push(`证据矩阵第 ${row} 行引用的本地截图/录屏不存在：${browserPath}`);
    }
    if (status === '通过') {
      const samplePath = samplePathFromCell(sample);
      if (samplePath && !pathExistsInRepo(samplePath)) {
        errors.push(
          `证据矩阵第 ${row} 行标记“通过”时引用的样本路径不存在：${samplePath}`,
        );
      }
      if (
        !testPath ||
        !testPath.match(/\.(?:spec|test)\.[cm]?[jt]sx?$/) ||
        !pathExistsInRepo(testPath)
      ) {
        errors.push(`证据矩阵第 ${row} 行标记“通过”时必须引用存在的自动化测试文件。`);
      }
      if (/未执行|失败|未提供|未验证/i.test(testResult)) {
        errors.push(
          `证据矩阵第 ${row} 行标记“通过”时，测试结果不能是未执行、失败或未验证。`,
        );
      }
      const hasReviewableBrowserEvidence =
        /https?:\/\/\S+/i.test(browserEvidence) ||
        (/\.(?:png|jpe?g|webp|mp4|webm)$/i.test(browserPath ?? '') &&
          pathExistsInRepo(browserPath));
      if (!hasReviewableBrowserEvidence) {
        errors.push(
          `证据矩阵第 ${row} 行标记“通过”时必须提供可审阅的浏览器截图/录屏链接或仓库内产物。`,
        );
      }
    }
  });

  return { skipped: false, errors };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const inputArg = process.argv.indexOf('--input');
  if (inputArg < 0 || !process.argv[inputArg + 1]) {
    console.error('Usage: node scripts/check-domain-evidence.mjs --input <json-file>');
    process.exit(2);
  }
  const input = JSON.parse(readFileSync(process.argv[inputArg + 1], 'utf8'));
  const result = validateDomainEvidence(input);
  if (result.skipped) {
    console.log('Domain evidence gate skipped: no UI domain files changed.');
  } else if (result.errors.length) {
    console.error(result.errors.map((error) => `- ${error}`).join('\n'));
    process.exit(1);
  } else {
    console.log(
      'Domain evidence structure is complete. Rows marked 未验证 are not accepted; independent review is required for product acceptance.',
    );
  }
}
