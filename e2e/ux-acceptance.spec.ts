import { expect, test } from '@playwright/test';
import { writeFile } from 'node:fs/promises';

test('capture Chromium page evidence and interaction trace', async ({ page }, testInfo) => {
  test.skip(process.env.OA_E2E_PERF !== '1', 'Local visual/performance evidence only');
  const cdp = await page.context().newCDPSession(page);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await cdp.send('Performance.enable');
  await cdp.send('Tracing.start', { categories: 'devtools.timeline,blink.user_timing,loading,disabled-by-default-devtools.timeline.frame', transferMode: 'ReturnAsStream' });
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: '审批工作台' })).toBeVisible();
    await page.getByTestId('dev-user-switch').click();
    await page.getByRole('option', { name: /李四/ }).click();
    const nav = page.getByRole('navigation', { name: '主导航' });
    for (const label of ['审批工作台', '发起审批', '站内信']) {
      await nav.getByRole('link', { name: label }).click();
      await expect(page.getByRole('heading', { name: label }).first()).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath(label + '-desktop.png') });
    }
    await page.getByRole('link', { name: '个人中心' }).click();
    await expect(page.getByTestId('personal-center')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath('personal-desktop.png') });
    await page.getByRole('button', { name: '切换主题' }).click();
    await page.screenshot({ path: testInfo.outputPath('personal-dark.png') });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.screenshot({ path: testInfo.outputPath('personal-mobile-reduced.png') });
    const metrics = await cdp.send('Performance.getMetrics');
    await writeFile(testInfo.outputPath('performance-metrics.json'), JSON.stringify({ browser: page.context().browser()?.version(), metrics, errors }, null, 2));
    expect(errors).toEqual([]);
  } finally {
    const complete = new Promise<string>((resolve, reject) => {
      cdp.once('Tracing.tracingComplete', event => event.stream ? resolve(event.stream) : reject(new Error('No trace stream')));
    });
    await cdp.send('Tracing.end');
    const handle = await complete;
    const chunks: Buffer[] = [];
    try {
      for (;;) {
        const chunk = await cdp.send('IO.read', { handle });
        chunks.push(Buffer.from(chunk.data, chunk.base64Encoded ? 'base64' : 'utf8'));
        if (chunk.eof) break;
      }
      await writeFile(testInfo.outputPath('chrome-performance.json'), Buffer.concat(chunks));
    } finally {
      await cdp.send('IO.close', { handle });
      await cdp.detach();
    }
  }
});
