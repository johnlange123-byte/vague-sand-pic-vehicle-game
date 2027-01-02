import { expect, test, type Page } from '@playwright/test';

const FIXED_NOW = new Date('2026-06-15T12:00:00Z');

async function setupDeterministicPage(page: Page): Promise<void> {
  await page.clock.install({ time: FIXED_NOW });
  await page.clock.pauseAt(FIXED_NOW);
  await page.addInitScript(() => {
    localStorage.removeItem('vspvg-save-v1');
    localStorage.removeItem('vspvg-run-v1');
  });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => document.fonts.ready);
  await page.clock.runFor(100);
}

async function assertCanvasNonEmpty(page: Page, selector: string): Promise<void> {
  const stats = await page.evaluate((sel) => {
    const canvas = document.querySelector<HTMLCanvasElement>(sel);
    if (!canvas) return { found: false, width: 0, height: 0, nonZeroPixels: 0 };
    const ctx = canvas.getContext('2d');
    if (!ctx || canvas.width === 0 || canvas.height === 0) {
      return { found: true, width: canvas.width, height: canvas.height, nonZeroPixels: 0 };
    }
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let nonZero = 0;
    const step = 4 * 16;
    for (let i = 3; i < data.length; i += step) {
      if (data[i]! > 0) nonZero++;
    }
    return { found: true, width: canvas.width, height: canvas.height, nonZeroPixels: nonZero };
  }, selector);

  expect(stats.found).toBe(true);
  expect(stats.width).toBeGreaterThan(0);
  expect(stats.height).toBeGreaterThan(0);
  expect(stats.nonZeroPixels).toBeGreaterThan(50);
}

test.describe('Sand Game visual baselines @ 390x844', () => {
  test('start menu renders daily date and sand preview', async ({ page }) => {
    await setupDeterministicPage(page);

    await expect(page.locator('#screen-menu')).toBeVisible();
    await expect(page.locator('#menu-stage-name')).toContainText('Level 1');
    await expect(page.locator('#menu-daily-label')).toHaveText('Daily · 2026-06-15');
    await assertCanvasNonEmpty(page, '#menu-preview-canvas');

    if (process.platform === 'win32') {
      await expect(page).toHaveScreenshot('sand-game-start-menu.png', {
        animations: 'disabled',
      });
    }
  });

  test('stage 1 initial HUD and settled lot canvas', async ({ page }) => {
    await setupDeterministicPage(page);

    await page.locator('#btn-menu-play').click();
    await expect(page.locator('#screen-menu')).toBeHidden();
    await expect(page.locator('#hud-level-label')).toContainText('Level 1');
    await expect(page.locator('#hud-pct')).toHaveText('0%');

    await page.clock.runFor(800);
    await assertCanvasNonEmpty(page, '#stage-canvas');

    if (process.platform === 'win32') {
      await expect(page).toHaveScreenshot('sand-game-stage1-hud.png', {
        animations: 'disabled',
      });
    }
  });

  test('stage 1 active mid-pull drains sand and updates HUD', async ({ page }) => {
    await setupDeterministicPage(page);

    await page.locator('#btn-menu-play').click();
    await expect(page.locator('#screen-menu')).toBeHidden();
    await page.clock.runFor(800);

    const busPos = await page.evaluate(() => window.__sandTest?.getStageInfo().firstUnblockedBusPos ?? null);
    expect(busPos).not.toBeNull();

    await page.mouse.click(busPos!.x, busPos!.y);
    await page.clock.runFor(1600);

    await assertCanvasNonEmpty(page, '#stage-canvas');
    await expect(page.locator('#hud-pct')).not.toHaveText('0%');

    if (process.platform === 'win32') {
      await expect(page).toHaveScreenshot('sand-game-stage1-midpull.png', {
        animations: 'disabled',
      });
    }
  });
});
