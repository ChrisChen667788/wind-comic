import { expect, type Page } from '@playwright/test';

/** Exercise the real project toolbar, including the menu that opens to the left. */
export async function checkWorkspaceNavigation(page: Page) {
  const original = page.viewportSize();
  const groups = page.getByRole('tablist', { name: '工作流分组' });
  const stages = page.getByRole('tablist', { name: / 环节$/ });
  await expect(groups).toBeVisible();
  try {
    for (const width of [360, 768, 1280]) {
      await page.setViewportSize({ width, height: 920 });
      const trigger = page.getByRole('button', { name: '平台导出', exact: true });
      await trigger.click();
      const menu = page.getByRole('button', { name: '抖音竖屏 9:16', exact: true });
      await expect(menu).toBeVisible();
      const box = await menu.locator('..').boundingBox();
      if (!box) throw new Error('平台导出菜单不可见');
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      await trigger.click();
      for (const tabs of [groups, stages]) {
        const current = tabs.getByRole('tab', { selected: true });
        const initial = await current.textContent();
        if (!initial) throw new Error('工作流标签缺少名称');
        await current.press('ArrowRight');
        await expect(current).not.toHaveText(initial);
        await expect(current).toBeFocused();
        await current.press('ArrowLeft');
        await expect(current).toHaveText(initial);
        await expect(current).toBeFocused();
        expect(await tabs.getByRole('tab').evaluateAll(nodes => nodes.every(node => {
          const box = node.getBoundingClientRect();
          return box.left >= 0 && box.right <= window.innerWidth;
        }))).toBe(true);
      }
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }
  } finally {
    if (original) await page.setViewportSize(original);
  }
}

/** Narrow layouts must expose every shot action without scrolling sideways. */
export async function checkWorkshopActions(page: Page) {
  const original = page.viewportSize();
  await page.getByRole('tab', { name: /精修/ }).click();
  await page.getByRole('tab', { name: /镜头工坊/ }).click();
  const first = page.getByRole('group', { name: /^SHOT \d+$/ }).first();
  const actions = first.getByRole('button');
  await expect(actions).toHaveCount(4);
  try {
    for (const width of [320, 360, 640, 768, 1024, 1280]) {
      await page.setViewportSize({ width, height: 920 });
      await expect.poll(() => actions.evaluateAll(nodes => nodes.every(node => {
        const box = node.getBoundingClientRect();
        return box.left >= 0 && box.right <= innerWidth && box.height >= 40 &&
          node.scrollWidth === node.clientWidth && node.scrollHeight === node.clientHeight;
      }))).toBe(true);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }
  } finally {
    if (original) await page.setViewportSize(original);
  }
}
