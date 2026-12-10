import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { writeFile } from 'node:fs/promises';

type Sample = { name: string; duration: number; startTime: number; interactionId?: number; value?: number; hadRecentInput?: boolean };
type Recorder = { start: () => void; stop: () => Promise<unknown> };

async function installRecorder(page: Page) {
  await page.addInitScript(() => {
    let started = 0;
    let frame = 0;
    let previous = 0;
    let intervals: number[] = [];
    const entries: Sample[] = [];
    const observers: PerformanceObserver[] = [];
    const supported = PerformanceObserver.supportedEntryTypes;
    const collect = (list: PerformanceEntry[]) => {
      for (const entry of list) {
        const extra = entry as PerformanceEntry & Partial<Sample>;
        if (entry.startTime >= started) entries.push({ name: entry.entryType, startTime: entry.startTime, duration: entry.duration, interactionId: extra.interactionId, value: extra.value, hadRecentInput: extra.hadRecentInput });
      }
    };
    for (const type of ['event', 'layout-shift', 'longtask']) {
      if (!supported.includes(type)) continue;
      const observer = new PerformanceObserver(list => collect(list.getEntries()));
      observer.observe({ type, ...(type === 'event' ? { durationThreshold: 16 } : {}) });
      observers.push(observer);
    }
    const tick = (now: number) => {
      if (previous) intervals.push(now - previous);
      previous = now;
      frame = requestAnimationFrame(tick);
    };
    const percentile = (values: number[], p: number) => {
      if (!values.length) return null;
      const sorted = [...values].sort((a, b) => a - b);
      return sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)];
    };
    const recorder: Recorder = {
      start() {
        cancelAnimationFrame(frame);
        entries.length = 0;
        for (const observer of observers) observer.takeRecords();
        intervals = [];
        previous = 0;
        started = performance.now();
        frame = requestAnimationFrame(tick);
      },
      async stop() {
        // Allow event-timing entries to be delivered after the next paint.
        await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        cancelAnimationFrame(frame);
        for (const observer of observers) collect(observer.takeRecords());
        const interactions = new Map<number, number>();
        for (const item of entries) if (item.name === 'event' && item.interactionId) interactions.set(item.interactionId, Math.max(interactions.get(item.interactionId) ?? 0, item.duration));
        const durations = [...interactions.values()].sort((a,b) => b-a);
        let cls = 0, session = 0, first = -1, last = -1;
        for (const shift of entries.filter(e => e.name === 'layout-shift' && !e.hadRecentInput).sort((a,b) => a.startTime-b.startTime)) {
          if (first < 0 || shift.startTime-last >= 1000 || shift.startTime-first >= 5000) { first = shift.startTime; session = 0; }
          session += shift.value ?? 0;
          last = shift.startTime;
          cls = Math.max(cls, session);
        }
        const total = intervals.reduce((a,b) => a+b,0);
        return { durationMs: performance.now()-started, frameSamples: intervals.length, rafFps: total ? intervals.length*1000/total : null, frameIntervalP95Ms: percentile(intervals, .95), frameIntervalMaxMs: intervals.length ? Math.max(...intervals) : null, framesOver32Ms: intervals.filter(v => v > 32).length, eventTimingSamples: durations.length, scriptedInpCandidateMs: durations.length ? durations[Math.floor(durations.length/50)] : null, scenarioCls: supported.includes('layout-shift') ? cls : null, longTasks: entries.filter(e => e.name === 'longtask').map(e => e.duration), supported };
      },
    };
    Object.assign(window, { __oaUxRecorder: recorder });
  });
}

async function capture(page: Page, info: TestInfo, run: (measure: (name: string, action: () => Promise<void>) => Promise<void>) => Promise<void>) {
  await installRecorder(page);
  const cdp = await page.context().newCDPSession(page);
  const errors: string[] = [];
  const scenarios: unknown[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await cdp.send('Performance.enable');
  await cdp.send('Tracing.start', { categories: 'devtools.timeline,blink.user_timing,loading,disabled-by-default-devtools.timeline.frame', transferMode: 'ReturnAsStream' });
  const measure = async (name: string, action: () => Promise<void>) => {
    await page.evaluate(() => (window as unknown as { __oaUxRecorder: Recorder }).__oaUxRecorder.start());
    try {
      await action();
    } finally {
      scenarios.push({ name, viewport: page.viewportSize(), ...await page.evaluate(async () => {
        const metrics = await (window as unknown as { __oaUxRecorder: Recorder }).__oaUxRecorder.stop();
        return { metrics, dark: document.documentElement.classList.contains('dark'), reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches };
      }) });
    }
    await page.screenshot({ path: info.outputPath(name + '.png') });
  };
  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await run(measure);
    expect(errors).toEqual([]);
  } finally {
    const metrics = await cdp.send('Performance.getMetrics');
    await writeFile(info.outputPath('performance-metrics.json'), JSON.stringify({ browser: page.context().browser()?.version(), platform: process.platform, note: 'Synthetic scenario measurements; rAF FPS is not compositor FPS; Event Timing candidate is not field INP; CLS is scenario-local; null means unavailable/no sample. No absolute device-independent pass threshold.', scenarios, metrics, errors }, null, 2));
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
      await writeFile(info.outputPath('chrome-performance.json'), Buffer.concat(chunks));
    } finally {
      await cdp.send('IO.close', { handle });
      await cdp.detach();
    }
  }
}

async function switchUser(page: Page, name: RegExp) {
  await page.getByTestId('dev-user-switch').click();
  await page.getByRole('option', { name }).click();
  await expect(page.getByTestId('dev-user-switch')).toContainText(name);
}

test.describe('UX representative Chromium capture', () => {
  test.skip(process.env.OA_E2E_PERF !== '1', 'Enable synthetic visual/performance capture explicitly');
  test.setTimeout(90_000);
  test('member navigation, rapid operations and responsive themes', async ({ page }, info) => {
    await capture(page, info, async measure => {
      await page.goto('/');
      await switchUser(page, /李四/);
      const nav = page.getByRole('navigation', { name: '主导航' });
      for (const label of ['审批工作台', '发起审批', '站内信']) {
        await measure('member-' + label, async () => {
          await nav.getByRole('link', { name: label }).click();
          await expect(page.getByRole('heading', { name: label }).first()).toBeVisible();
        });
      }
      await measure('member-rapid-tabs', async () => {
        for (let i = 0; i < 4; i++) {
          await page.getByRole('tab', { name: /未读/ }).click();
          await page.getByRole('tab', { name: '全部消息' }).click();
        }
      });
      await measure('member-dialog-interrupt', async () => {
        const trigger = page.getByRole('button', { name: '快速跳转' });
        for (let i = 0; i < 4; i++) {
          await trigger.focus();
          await page.keyboard.press('Enter');
          const dialog = page.getByRole('dialog', { name: '快速跳转' });
          await expect(dialog).toBeVisible();
          await page.keyboard.press('Escape');
          await expect(dialog).not.toBeVisible();
          await expect(trigger).toBeFocused();
        }
      });
      await page.getByRole('link', { name: '个人中心' }).click();
      await expect(page.getByTestId('personal-center')).toBeVisible();
      await measure('member-dark', async () => {
        await page.getByRole('button', { name: '切换主题' }).click();
      });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await measure('member-mobile-reduced', async () => {
        await nav.getByRole('link', { name: '审批工作台' }).click();
        await expect(page.getByRole('heading', { name: '审批工作台' })).toBeVisible();
      });
    });
  });
  test('admin pages, drawer interruption and form/workflow Studio', async ({ page }, info) => {
    await capture(page, info, async measure => {
      await page.goto('/');
      await switchUser(page, /系统管理员/);
      for (const [label, heading] of [['用户管理','用户管理'],['权限管理','权限管理'],['统计分析','统计分析'],['系统设置','系统设置'],['模板管理','审批模板管理']]) {
        await measure('admin-' + label, async () => {
          await page.getByRole('link', { name: label }).click();
          await expect(page.getByRole('heading', { name: heading })).toBeVisible();
        });
      }
      await page.getByRole('link', { name: '用户管理' }).click();
      await measure('admin-drawer-interrupt', async () => {
        const row = page.locator('tbody tr', { hasText: '李四' });
        for (let i = 0; i < 3; i++) {
          await row.click();
          const drawer = page.getByRole('dialog');
          await expect(drawer).toBeVisible();
          await drawer.getByRole('button', { name: '关闭', exact: true }).click();
          await expect(drawer).not.toBeVisible();
        }
      });
      await page.getByRole('link', { name: '模板管理' }).click();
      await page.locator('tr', { hasText: '通用审批' }).getByRole('button', { name: '进入设计' }).click();
      await expect(page.getByText('控件库')).toBeVisible();
      await measure('studio-drag', async () => {
        const cards = page.locator('[data-testid^="canvas-field-"]');
        await page.getByRole('button', { name: '金额', exact: true }).click();
        const source = cards.last();
        const id = await source.getAttribute('data-testid');
        const src = await source.getByRole('button', { name: /拖拽排序/ }).boundingBox();
        const dst = await cards.first().boundingBox();
        if (!src || !dst || !id) throw new Error('Missing form drag geometry');
        await page.mouse.move(src.x + src.width/2, src.y + src.height/2);
        await page.mouse.down();
        await page.mouse.move(dst.x + dst.width/2, dst.y + dst.height/2, { steps: 14 });
        await expect(page.getByTestId('dnd-drag-overlay')).toBeVisible();
        await page.mouse.up();
        await expect(cards.first()).toHaveAttribute('data-testid', id);
      });
      await measure('studio-workflow', async () => {
        await page.getByRole('tab', { name: '2. 流程设计' }).click();
        const add = page.locator('[data-testid^="adder-"]').first();
        await add.focus();
        await page.keyboard.press('Enter');
        const dialog = page.getByRole('dialog', { name: '选择流程节点类型' });
        await expect(dialog).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(dialog).not.toBeVisible();
      });
      await measure('studio-dark', async () => { await page.getByRole('button', { name: '切换主题' }).click(); });
      await page.setViewportSize({ width: 1024, height: 640 });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await measure('studio-narrow-reduced', async () => {
        await page.getByRole('tab', { name: '1. 表单设计' }).click();
        await expect(page.getByText('控件库')).toBeVisible();
      });
      await page.getByRole('link', { name: '模板管理' }).click();
      await page.getByRole('dialog', { name: '离开当前页面？' }).getByRole('button', { name: '放弃修改并离开' }).click();
      await expect(page.getByRole('heading', { name: '审批模板管理' })).toBeVisible();
    });
  });
});
