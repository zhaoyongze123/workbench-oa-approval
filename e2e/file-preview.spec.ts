import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { PREVIEW_FORMATS } from '../frontend/src/components/files/preview-contract';

const FIXTURE_DIR = path.join(process.cwd(), 'e2e/fixtures/preview');
const SCREENSHOT_DIR = path.join(process.cwd(), 'test-results/screenshots/file-preview');
test.use({ actionTimeout: 10_000 });

const STAMP = `preview-${Date.now()}`;
const pageErrors = new WeakMap<Page, string[]>();
test.beforeEach(({ page }) => {
  const errors: string[] = [];
  pageErrors.set(page, errors);
  page.on('pageerror', (error) => errors.push(error.message));
});
test.afterEach(({ page }) => {
  expect(pageErrors.get(page), '阅读过程中没有未处理的浏览器运行时异常').toEqual([]);
});

const VALID_SAMPLES: Record<string, string> = {
  '.png': 'preview-image.png',
  '.jpg': 'preview-image.jpg',
  '.jpeg': 'preview-image.jpeg',
  '.webp': 'preview-image.webp',
  '.gif': 'preview-image.gif',
  '.pdf': 'preview-layout.pdf',
  '.docx': 'preview-layout.docx',
  '.xlsx': 'preview-workbook.xlsx',
  '.xls': 'preview-workbook.xls',
  '.csv': 'preview-data.csv',
  '.txt': 'preview-data.txt',
  '.md': 'preview-data.md',
  '.json': 'preview-data.json',
  '.log': 'preview-data.log',
};

type Uploaded = { id: string; name: string };

async function switchDevUser(page: Page, optionPattern: RegExp) {
  await page.getByTestId('dev-user-switch').click();
  await page.getByRole('option', { name: optionPattern }).click();
}

async function openAdminAttachments(page: Page) {
  await page.goto('/admin/settings');
  await page.getByRole('tab', { name: '附件与数据' }).click();
  await expect(page.getByText('附件存储与孤立文件管理')).toBeVisible();
}

async function upload(
  page: Page,
  name: string,
  bytes: Buffer,
  mimeType: string,
): Promise<Uploaded> {
  const response = await page.request.post('/api/attachments', {
    headers: { 'x-dev-user-id': 'u_admin' },
    multipart: { file: { name, mimeType, buffer: bytes } },
  });
  expect(
    response.ok(),
    `upload ${name}: ${response.status()} ${await response.text()}`,
  ).toBeTruthy();
  const payload = (await response.json()) as Uploaded;
  expect(payload.id).toBeTruthy();
  return { id: payload.id, name: payload.name ?? name };
}

async function findAndOpen(page: Page, filename: string) {
  await page.getByPlaceholder('搜索文件名...').fill(filename);
  await expect(page.getByRole('button', { name: `预览 ${filename}` })).toBeVisible();
  await page.getByRole('button', { name: `预览 ${filename}` }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('heading', { name: filename })).toBeVisible();
}

async function closePreview(page: Page) {
  await page.getByRole('button', { name: '关闭' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
}

test.describe('文件预览工作区：真实附件样本', () => {
  test('每个声明扩展名均有真实样本并通过管理员附件页完成预览', async ({ page }) => {
    test.setTimeout(180_000);
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

    // 新增的 PREVIEW_FORMATS 扩展名若缺少有效样本，测试在上传前直接失败。
    const extensions = PREVIEW_FORMATS.flatMap((format) => format.extensions);
    expect([...extensions].sort()).toEqual(Object.keys(VALID_SAMPLES).sort());

    const uploaded = new Map<string, Uploaded>();
    for (const [extension, sourceName] of Object.entries(VALID_SAMPLES)) {
      const filename = `${STAMP}-公开样本-${'字段预览'.repeat(8)}-${extension === '.png' ? '图片' : extension.slice(1)}${extension}`;
      const bytes = fs.readFileSync(path.join(FIXTURE_DIR, sourceName));
      const mimeType =
        extension === '.csv'
          ? 'text/csv'
          : ['.txt', '.md', '.json', '.log'].includes(extension)
            ? 'text/plain'
            : extension === '.pdf'
              ? 'application/pdf'
              : extension === '.docx'
                ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
                : extension === '.xlsx'
                  ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
                  : extension === '.xls'
                    ? 'application/vnd.ms-excel'
                    : `image/${extension === '.jpg' ? 'jpeg' : extension.slice(1)}`;
      uploaded.set(extension, await upload(page, filename, bytes, mimeType));
    }

    await page.goto('/');
    await switchDevUser(page, /系统管理员/);
    await openAdminAttachments(page);

    for (const [extension, sample] of uploaded) {
      await findAndOpen(page, sample.name);
      const workspace = page.getByTestId('file-preview-workspace');
      await expect(workspace).toBeVisible();
      if (extension === '.pdf') {
        const canvas = page.getByTestId('pdf-preview-canvas');
        await expect(canvas).toHaveAttribute('data-rendered-page', '1');
        const firstPagePixels = await canvas.evaluate((node: HTMLCanvasElement) =>
          node.toDataURL(),
        );
        await expect(workspace.getByLabel('PDF 页码')).toHaveValue('1');
        await expect(workspace.getByText(/\/\s*3\s*页/)).toBeVisible();
        await page.getByRole('button', { name: '下一页' }).click();
        await expect(workspace.getByLabel('PDF 页码')).toHaveValue('2');
        await workspace.getByLabel('PDF 页码').fill('3');
        await workspace.getByLabel('PDF 页码').press('Enter');
        await expect(workspace.getByLabel('PDF 页码')).toHaveValue('3');
        await expect(canvas).toHaveAttribute('data-rendered-page', '3');
        expect(
          await canvas.evaluate((node: HTMLCanvasElement) => node.toDataURL()),
        ).not.toBe(firstPagePixels);
        await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'pdf-page-3.png') });
      } else if (extension === '.docx') {
        const frame = page.frameLocator('[data-testid="word-preview-frame"]');
        await expect(frame.getByText('DOCX 版式阅读验收样本')).toBeVisible();
        await expect(frame.locator('img')).toHaveCount(1);
        await expect
          .poll(() =>
            frame
              .locator('img')
              .evaluateAll((nodes) =>
                nodes.every((node) => (node as HTMLImageElement).naturalWidth > 0),
              ),
          )
          .toBe(true);
        await expect(frame.locator('table')).toHaveCount(1);
        await expect(
          frame.locator('meta[http-equiv="Content-Security-Policy"]'),
        ).toHaveCount(1);
        expect(
          await frame.locator('html').evaluate((node) => getComputedStyle(node).overflow),
        ).toBe('hidden');
        expect(
          await frame.locator('body').evaluate((node) => getComputedStyle(node).margin),
        ).toBe('0px');
        await expect(frame.locator('body')).toContainText('PREVIEW_FIXTURE_END_第三页');
        const headingFontSize = await frame
          .getByText('一、标题层级与正文样式', { exact: true })
          .evaluate((node) => parseFloat(getComputedStyle(node).fontSize));
        const bodyFontSize = await frame
          .getByText(/一级标题使用 Word 原生 Heading 1 样式/)
          .evaluate((node) => parseFloat(getComputedStyle(node).fontSize));
        expect(headingFontSize).toBeGreaterThan(bodyFontSize);
        await expect(workspace.getByText('版式阅读', { exact: true })).toBeVisible();
        await expect(workspace.getByText('分段 1 / 3', { exact: true })).toBeVisible();
        await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'docx-top.png') });
        await page.getByRole('button', { name: '下一分段' }).click();
        await expect(frame.getByText(/显式分页标记之后的内容/)).toBeVisible();
        const secondSectionTop = await frame
          .locator('section.docx')
          .nth(1)
          .evaluate((node) => node.getBoundingClientRect().top);
        const frameBox = await page.getByTestId('word-preview-frame').boundingBox();
        const viewportBox = await page.getByTestId('preview-viewport').boundingBox();
        expect(frameBox!.y + secondSectionTop).toBeGreaterThanOrEqual(viewportBox!.y - 2);
        expect(frameBox!.y + secondSectionTop).toBeLessThan(viewportBox!.y + 32);
        await page
          .getByTestId('preview-viewport')
          .evaluate((node) => node.scrollTo({ top: node.scrollHeight }));
        const markerBox = await frame
          .getByText('PREVIEW_FIXTURE_END_第三页')
          .boundingBox();
        expect(markerBox!.y).toBeGreaterThanOrEqual(viewportBox!.y);
        expect(markerBox!.y + markerBox!.height).toBeLessThanOrEqual(
          viewportBox!.y + viewportBox!.height,
        );
        await expect(frame.locator('body')).toContainText('文档边界说明：字体可能被替代');
        await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'docx-bottom.png') });
        // 长 Unicode 文件名与完整阅读工具共同验收，不能用短名称文本替代窄屏文档。
        for (const size of [
          { width: 390, height: 844 },
          { width: 1280, height: 480 },
        ]) {
          await page.setViewportSize(size);
          await expect(
            workspace.getByRole('heading', { name: sample.name }),
          ).toBeVisible();
          await expect(workspace.getByRole('button', { name: '关闭' })).toBeInViewport();
          await expect(workspace.getByRole('link', { name: '下载' })).toBeInViewport();
          const canvasBox = await page.getByTestId('preview-viewport').boundingBox();
          expect(canvasBox!.height).toBeGreaterThan(80);
          await page.screenshot({
            path: path.join(
              SCREENSHOT_DIR,
              `docx-long-name-${size.width}x${size.height}.png`,
            ),
          });
        }
        await page.setViewportSize({ width: 1280, height: 800 });
      } else if (extension === '.xlsx' || extension === '.xls') {
        await workspace.getByLabel('工作表').click();
        await page.getByRole('option', { name: '大表201x51' }).click();
        await expect(workspace.getByText(/仅展示前 200 行、50 列/)).toBeVisible();
        await expect(
          workspace.getByRole('columnheader', { name: '字段_50' }),
        ).toBeVisible();
        await expect(
          workspace.getByRole('columnheader', { name: '字段_51' }),
        ).toHaveCount(0);
        await expect(
          workspace.getByRole('cell', { name: '行199_列01', exact: true }),
        ).toHaveCount(1);
        await expect(
          workspace.getByRole('cell', { name: '行200_列01', exact: true }),
        ).toHaveCount(0);
        await page.screenshot({
          path: path.join(SCREENSHOT_DIR, `${extension.slice(1)}-truncated.png`),
        });
        await workspace.getByLabel('工作表').click();
        await page.getByRole('option', { name: '空白Sheet' }).click();
        await expect(workspace.getByText(/表格无数据|空 Sheet/)).toBeVisible();
        await page.screenshot({
          path: path.join(SCREENSHOT_DIR, `${extension.slice(1)}-empty.png`),
        });
        await workspace.getByLabel('工作表').click();
        await page.getByRole('option', { name: '末页' }).click();
        await expect(workspace.getByText('PREVIEW_SHEET_LAST')).toBeVisible();
        await page.screenshot({
          path: path.join(SCREENSHOT_DIR, `${extension.slice(1)}-last-sheet.png`),
        });
      } else if (['.csv', '.txt', '.md', '.json', '.log'].includes(extension)) {
        const marker =
          extension === '.csv'
            ? '换行'
            : `PREVIEW_${extension === '.txt' ? 'TEXT' : extension.slice(1).toUpperCase()}_END`;
        await expect(workspace.getByText(new RegExp(marker))).toBeVisible();
        if (extension === '.csv') {
          await expect(workspace.getByRole('columnheader')).toHaveCount(3);
          await expect(
            workspace.getByRole('cell', { name: '中文，含逗号', exact: true }),
          ).toHaveCount(1);
          await expect(
            workspace.getByRole('cell', { name: /换行\s*仍在字段内/ }),
          ).toHaveCount(1);
        }
        if (extension === '.md') {
          await expect(workspace.locator('script')).toHaveCount(0);
          await expect(
            workspace.getByText('<script>must remain text</script>'),
          ).toBeVisible();
        }
      } else {
        const image = workspace.getByRole('img', { name: sample.name });
        await expect(image).toBeVisible();
        await expect
          .poll(() => image.evaluate((node: HTMLImageElement) => node.naturalWidth))
          .toBe(960);
        const bounds = await image.boundingBox();
        const viewport = await page.getByTestId('preview-viewport').boundingBox();
        expect(bounds && viewport && bounds.width).toBeLessThanOrEqual(
          (viewport?.width ?? 0) + 2,
        );
      }

      if (extension === '.png') {
        await page.getByRole('button', { name: '实际大小' }).click();
        await expect(workspace.getByLabel('当前缩放')).toHaveText('100%');
        await page.getByRole('button', { name: '放大' }).click();
        await expect(workspace.getByLabel('当前缩放')).toHaveText('125%');
        await page.getByRole('button', { name: '适合宽度' }).click();
        await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'image-fit-width.png') });
      }
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, `preview-${extension.slice(1)}.png`),
      });
      await closePreview(page);
    }
  });

  test('错误、重试、ACL、快速切换、短窗口和深色外壳几何', async ({ page }) => {
    test.setTimeout(90_000);
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    const corruptPdf = await upload(
      page,
      `${STAMP}-损坏样本.pdf`,
      Buffer.from('%PDF-1.7\ntruncated fixture'),
      'application/pdf',
    );
    const ownedText = await upload(
      page,
      `${STAMP}-受控访问样本.txt`,
      Buffer.from('ACL sample', 'utf8'),
      'text/plain',
    );
    const switchB = await upload(
      page,
      `${STAMP}-快速切换-B.txt`,
      Buffer.from('FAST_SWITCH_B'),
      'text/plain',
    );
    const switchA = await upload(
      page,
      `${STAMP}-快速切换-A.txt`,
      Buffer.from('FAST_SWITCH_A'),
      'text/plain',
    );

    // 下载接口本身使用真实身份与真实服务端数据做对象级权限断言。
    const denied = await page.request.get(`/api/attachments/${ownedText.id}`, {
      headers: { 'x-dev-user-id': 'u_mgr' },
    });
    expect(denied.status()).toBe(403);

    await page.goto('/');
    await switchDevUser(page, /系统管理员/);
    await openAdminAttachments(page);

    // 列表由管理员真实加载；只改本地开发身份模拟会话身份变化，随后仍由真实附件 API 判 ACL。
    await findAndOpen(page, ownedText.name);
    await expect(page.getByTestId('file-preview-workspace').locator('pre')).toContainText(
      'ACL sample',
    );
    await closePreview(page);
    await page.evaluate(() => localStorage.setItem('oa_dev_user_id', 'u_mgr'));
    await findAndOpen(page, ownedText.name);
    await expect(page.getByRole('alert')).toContainText('没有权限查看此附件');
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'error-forbidden.png') });
    await page.evaluate(() => localStorage.setItem('oa_dev_user_id', 'u_admin'));
    await page.getByRole('button', { name: '重新加载' }).click();
    await expect(page.getByTestId('file-preview-workspace').locator('pre')).toContainText(
      'ACL sample',
    );
    await closePreview(page);

    const deleted = await page.request.delete(`/api/attachments/${ownedText.id}`, {
      headers: { 'x-dev-user-id': 'u_admin' },
    });
    expect(deleted.ok()).toBeTruthy();
    await findAndOpen(page, ownedText.name);
    await expect(page.getByRole('alert')).toContainText('附件不存在或已被删除');
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'error-not-found.png') });
    await closePreview(page);

    await findAndOpen(page, corruptPdf.name);
    await expect(page.getByRole('alert')).toBeVisible();
    await page.getByRole('button', { name: '重新加载' }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'error-corrupt-pdf.png') });
    await closePreview(page);

    const corruptWord = await upload(
      page,
      `${STAMP}-损坏样本.docx`,
      Buffer.from('not an OOXML package', 'utf8'),
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    await findAndOpen(page, corruptWord.name);
    await expect(page.getByRole('alert')).toBeVisible();
    await page.getByRole('button', { name: '重新加载' }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'error-corrupt-docx.png') });
    await closePreview(page);

    const unsupportedDoc = await upload(
      page,
      `${STAMP}-不支持预览.doc`,
      Buffer.from('Legacy Word format is uploadable, but not declared previewable.'),
      'application/msword',
    );
    await findAndOpen(page, unsupportedDoc.name);
    await expect(page.getByText('当前文件格式暂不支持在线预览')).toBeVisible();
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'unsupported-doc.png') });
    await closePreview(page);

    await page.getByPlaceholder('搜索文件名...').fill('快速切换-');
    await expect(
      page.getByRole('button', { name: `预览 ${switchA.name}` }),
    ).toBeVisible();
    await page.getByRole('button', { name: `预览 ${switchA.name}` }).click();
    await expect(page.getByTestId('file-preview-workspace')).toBeVisible();
    await page.getByRole('button', { name: '下一个附件' }).click();
    await expect(page.getByRole('heading', { name: switchB.name })).toBeVisible();
    await expect(
      page.getByTestId('file-preview-workspace').getByText('FAST_SWITCH_B'),
    ).toBeVisible();
    await page.getByRole('button', { name: '全屏预览' }).click();
    await expect(page.getByRole('button', { name: '退出全屏' })).toBeVisible();
    await page.getByRole('button', { name: '退出全屏' }).click();
    await expect(page.getByRole('button', { name: '全屏预览' })).toBeVisible();

    await expect(
      page
        .getByTestId('file-preview-workspace')
        .getByText('FAST_SWITCH_A', { exact: true }),
    ).toHaveCount(0);
    const sizes = [
      { width: 390, height: 844 },
      { width: 1280, height: 720 },
      { width: 1440, height: 900 },
      { width: 1920, height: 1080 },
      { width: 1280, height: 480 },
    ];
    for (const size of sizes) {
      await page.setViewportSize(size);
      const dialog = page.getByRole('dialog');
      const box = await dialog.boundingBox();
      expect(box, `${size.width}x${size.height} dialog geometry`).toBeTruthy();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.y).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(size.width + 1);
      expect(box!.y + box!.height).toBeLessThanOrEqual(size.height + 1);
      if (size.width === 390 || size.height === 480) {
        await page.screenshot({
          path: path.join(SCREENSHOT_DIR, `viewport-${size.width}x${size.height}.png`),
        });
      }
    }

    await page.evaluate(() => document.documentElement.classList.add('dark'));
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'dark-short-window.png') });
    await expect(page.getByRole('button', { name: '关闭' })).toBeVisible();
    await closePreview(page);
  });
  test('20 MB 在线预览边界与上传限制独立，超限仍可下载原件', async ({ page }) => {
    const headers = { 'x-dev-user-id': 'u_admin' };
    const settingsResponse = await page.request.get('/api/admin/settings', { headers });
    expect(settingsResponse.ok()).toBeTruthy();
    const settings = await settingsResponse.json();
    const changed = await page.request.patch('/api/admin/settings/file', {
      headers,
      data: { maxSizeMb: 30 },
    });
    expect(changed.ok()).toBeTruthy();
    let file: Uploaded | undefined;
    try {
      file = await upload(
        page,
        `${STAMP}-超过预览范围.txt`,
        Buffer.alloc(20 * 1024 * 1024 + 1, 'a'),
        'text/plain',
      );
      await page.goto('/');
      await switchDevUser(page, /系统管理员/);
      await openAdminAttachments(page);
      await findAndOpen(page, file.name);
      const workspace = page.getByTestId('file-preview-workspace');
      await expect(workspace.getByRole('alert')).toContainText('超过 20 MB 在线预览范围');
      await expect(workspace.getByRole('link', { name: '下载' })).toBeVisible();
      await expect(workspace.locator('pre')).toHaveCount(0);
      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, 'preview-size-limit.png'),
      });
      const response = await page.request.get(`/api/attachments/${file.id}`, { headers });
      expect(response.ok()).toBeTruthy();
      expect(response.headers()['content-disposition']).toContain('attachment;');
      expect((await response.body()).byteLength).toBe(20 * 1024 * 1024 + 1);
    } finally {
      if (file) await page.request.delete(`/api/attachments/${file.id}`, { headers });
      const restored = await page.request.patch('/api/admin/settings/file', {
        headers,
        data: { maxSizeMb: settings.file.maxSizeMb },
      });
      expect(restored.ok()).toBeTruthy();
    }
  });
});
