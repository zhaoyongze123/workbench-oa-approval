import { expect, test, type Locator, type Page } from '@playwright/test';

async function switchDevUser(page: Page, optionPattern: RegExp) {
  await page.getByTestId('dev-user-switch').click();
  await page.getByRole('option', { name: optionPattern }).click();
}

async function openGeneralTemplateStudio(page: Page) {
  await page.goto('/');
  await switchDevUser(page, /系统管理员/);
  await page.getByRole('link', { name: '模板管理' }).click();
  const row = page.locator('tr', { hasText: '通用审批' });
  await row.getByRole('button', { name: '进入设计' }).click();
  await expect(page.getByText('控件库')).toBeVisible();
}

async function assertNoCardOverlap(cards: Locator) {
  const count = await cards.count();
  const boxes = [];
  for (let i = 0; i < count; i += 1) {
    const box = await cards.nth(i).boundingBox();
    expect(box).not.toBeNull();
    if (box) boxes.push(box);
  }
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i];
      const b = boxes[j];
      const overlapX = Math.max(
        0,
        Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x),
      );
      const overlapY = Math.max(
        0,
        Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y),
      );
      expect(overlapX * overlapY).toBeLessThanOrEqual(1);
    }
  }
}

test.describe('Form Studio Layout & Mixed-Size DnD Regression', () => {
  test('mixed full/half grid, long title truncation, cross-row DnD, narrow degradation, and undo/redo', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openGeneralTemplateStudio(page);

    // Add 3 controls so we have mixed full-width + half-width cards
    await page.getByRole('button', { name: '金额', exact: true }).click();
    await page.getByRole('button', { name: '数字', exact: true }).click();

    const cards = page.locator('[data-testid^="canvas-field-"]');
    await expect(cards).toHaveCount(4);

    // 1. Toggle 3rd and 4th cards to 半行 (50%) via floating toolbar & inspector, repeatedly
    await cards.nth(2).click();
    await cards.nth(2).getByRole('button', { name: '切换为半行' }).click();
    await expect(cards.nth(2)).toHaveAttribute('data-col-span', '6');
    // Toggle back to full and back to half to verify smooth stability
    await cards.nth(2).getByRole('button', { name: '切换为整行' }).click();
    await expect(cards.nth(2)).toHaveAttribute('data-col-span', '12');
    await cards.nth(2).getByRole('button', { name: '切换为半行' }).click();
    await expect(cards.nth(2)).toHaveAttribute('data-col-span', '6');

    await cards.nth(3).click();
    await cards.nth(3).getByRole('button', { name: '切换为半行' }).click();
    await expect(cards.nth(3)).toHaveAttribute('data-col-span', '6');

    // Verify 3rd and 4th cards sit side-by-side on the same row without overlap
    const boxLeft = await cards.nth(2).boundingBox();
    const boxRight = await cards.nth(3).boundingBox();
    expect(boxLeft).not.toBeNull();
    expect(boxRight).not.toBeNull();
    if (boxLeft && boxRight) {
      expect(Math.abs(boxLeft.y - boxRight.y)).toBeLessThan(6);
      expect(boxRight.x).toBeGreaterThan(boxLeft.x + boxLeft.width - 4);
    }
    await assertNoCardOverlap(cards);

    // 2. Long title on half-width card must truncate on a single line (no vertical character wrap)
    await cards.nth(2).click();
    const longTitle =
      '超长审批申请字段标题测试用于验证半行卡片不挤压不纵向换行';
    await page.locator('aside').last().locator('input').first().fill(longTitle);
    const titleSpan = cards.nth(2).locator('span[title]').first();
    const titleBox = await titleSpan.boundingBox();
    expect(titleBox).not.toBeNull();
    if (titleBox) {
      expect(titleBox.height).toBeLessThanOrEqual(28);
    }

    // 3. Mixed-size cross-row drag-and-drop: drag half-width card (index 3) onto full-width card (index 0)
    const sourceHandle = cards.nth(3).getByRole('button', { name: /拖拽排序/ });
    const targetCard = cards.nth(0);
    const srcBox = await sourceHandle.boundingBox();
    const dstBox = await targetCard.boundingBox();
    expect(srcBox).not.toBeNull();
    expect(dstBox).not.toBeNull();

    const sourceTestIdBefore = await cards.nth(3).getAttribute('data-testid');

    if (srcBox && dstBox) {
      await page.mouse.move(
        srcBox.x + srcBox.width / 2,
        srcBox.y + srcBox.height / 2,
      );
      await page.mouse.down();
      await page.mouse.move(
        dstBox.x + dstBox.width / 2,
        dstBox.y + dstBox.height / 2,
        { steps: 14 },
      );

      // DragOverlay must be visible and cards must never have scale() distortion
      await expect(page.getByTestId('dnd-drag-overlay')).toBeVisible();
      const transforms = await cards.evaluateAll((els) =>
        els.map((el) => (el as HTMLElement).style.transform || ''),
      );
      for (const tf of transforms) {
        expect(tf).not.toContain('scale(');
        expect(tf).not.toContain('scaleX(');
        expect(tf).not.toContain('scaleY(');
      }

      await page.mouse.up();
    }

    // Post-drop: the dragged card is now at index 0 and no cards overlap
    await expect(cards.nth(0)).toHaveAttribute(
      'data-testid',
      sourceTestIdBefore ?? '',
    );
    await assertNoCardOverlap(cards);

    // 4. Drag a control from ControlPalette onto the canvas
    const paletteBtn = page.getByRole('button', { name: '日期', exact: true });
    const pBox = await paletteBtn.boundingBox();
    const dzBox = await page.getByTestId('form-canvas-dropzone').boundingBox();
    if (pBox && dzBox) {
      await page.mouse.move(pBox.x + pBox.width / 2, pBox.y + pBox.height / 2);
      await page.mouse.down();
      await page.mouse.move(
        dzBox.x + dzBox.width / 2,
        dzBox.y + dzBox.height - 24,
        { steps: 12 },
      );
      await page.mouse.up();
    }
    await expect(cards).toHaveCount(5);
    await assertNoCardOverlap(cards);

    // 5. Undo restores previous count and order
    await page.getByRole('button', { name: '撤销' }).click();
    await expect(cards).toHaveCount(4);
    await page.getByRole('button', { name: '重做' }).click();
    await expect(cards).toHaveCount(5);

    // 6. Real preview: Desktop (2 cols) vs Mobile (< 512px container -> 1 col)
    await page.getByRole('button', { name: '真实预览' }).click();
    const previewContainer = page.getByTestId('form-preview-container');
    await expect(previewContainer).toBeVisible();

    await page.getByRole('button', { name: '移动端' }).click();
    const mobileBox = await previewContainer.boundingBox();
    expect(mobileBox).not.toBeNull();
    if (mobileBox) {
      expect(mobileBox.width).toBeLessThan(512);
    }

    // 7. Narrow browser viewport on Design Canvas: half-width cards stack cleanly into 1 column
    await page.getByRole('button', { name: '设计画布' }).click();
    await page.setViewportSize({ width: 960, height: 800 });
    await assertNoCardOverlap(cards);
  });
});
