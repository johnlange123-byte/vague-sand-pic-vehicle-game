import { expect, test } from '@playwright/test';
import { setupDeterministicPage } from './helpers';

test.describe('Sand Game stage-info & deterministic isolation regressions', () => {
  test('SG-3: getStageInfo returns null firstUnblockedBusPos while menu or modal is open', async ({
    page,
  }) => {
    await setupDeterministicPage(page);

    await expect(page.locator('#screen-menu')).toBeVisible();
    const menuBusPos = await page.evaluate(
      () => window.__sandTest?.getStageInfo().firstUnblockedBusPos ?? null
    );
    expect(menuBusPos).toBeNull();

    await page.locator('#btn-menu-play').click();
    await expect(page.locator('#screen-menu')).toBeHidden();
    await page.clock.runFor(200);

    const activeBusPos = await page.evaluate(
      () => window.__sandTest?.getStageInfo().firstUnblockedBusPos ?? null
    );
    expect(activeBusPos).not.toBeNull();

    await page.locator('#btn-levels').click();
    await expect(page.locator('#modal-levels')).toBeVisible();
    const modalBusPos = await page.evaluate(
      () => window.__sandTest?.getStageInfo().firstUnblockedBusPos ?? null
    );
    expect(modalBusPos).toBeNull();

    await page.locator('#btn-close-levels').click();
    await expect(page.locator('#modal-levels')).toBeHidden();
    const resumedBusPos = await page.evaluate(
      () => window.__sandTest?.getStageInfo().firstUnblockedBusPos ?? null
    );
    expect(resumedBusPos).toEqual(activeBusPos);
  });

  test('SG-3: getStageInfo reflects new stage layout immediately before next rAF frame', async ({
    page,
  }) => {
    await setupDeterministicPage(page);

    await page.locator('#btn-menu-play').click();
    await expect(page.locator('#screen-menu')).toBeHidden();
    await page.clock.runFor(200);

    const stage1Pos = await page.evaluate(
      () => window.__sandTest?.getStageInfo().firstUnblockedBusPos ?? null
    );
    expect(stage1Pos).not.toBeNull();

    await page.locator('#btn-menu').click();
    await expect(page.locator('#screen-menu')).toBeVisible();
    await page.locator('#btn-menu-daily').click();
    await expect(page.locator('#screen-menu')).toBeHidden();

    // Clock is paused: no rAF has run for Daily yet. getStageInfo must already use Daily's layout.
    const beforeFramePos = await page.evaluate(
      () => window.__sandTest?.getStageInfo().firstUnblockedBusPos ?? null
    );
    expect(beforeFramePos).not.toBeNull();

    await page.clock.runFor(100);
    const afterFramePos = await page.evaluate(
      () => window.__sandTest?.getStageInfo().firstUnblockedBusPos ?? null
    );
    expect(afterFramePos).not.toBeNull();
    expect(beforeFramePos).toEqual(afterFramePos);
  });

  test('SG-5: setupDeterministicPage clears vspvg-store-v1 IndexedDB across pages in same context', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
    });
    try {
      const seedPage = await context.newPage();
      await seedPage.goto('/', { waitUntil: 'domcontentloaded' });
      await seedPage.evaluate(async () => {
        await new Promise<void>((resolve, reject) => {
          const req = indexedDB.open('vspvg-store-v1', 1);
          req.onupgradeneeded = () => {
            if (!req.result.objectStoreNames.contains('kv')) {
              req.result.createObjectStore('kv');
            }
          };
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction('kv', 'readwrite');
            tx.objectStore('kv').put(
              JSON.stringify({
                schemaVersion: 2,
                highestUnlocked: 5,
                currentLevelId: 5,
                completedLevels: [1, 2, 3, 4],
                perfectLevels: [],
                hapticsEnabled: true,
                iosHapticsEnabled: true,
                reducedMotion: false,
                bestMovesByLevel: {},
                bestTimeByLevel: {},
                bestScoreByLevel: {},
                totalLevelsCleared: 4,
                highestEndlessCleared: 0,
                updatedAt: Date.now(),
              }),
              'vspvg-save-v1'
            );
            tx.oncomplete = () => {
              db.close();
              resolve();
            };
            tx.onerror = () => reject(tx.error);
          };
          req.onerror = () => reject(req.error);
        });
      });
      await seedPage.close();

      const freshPage = await context.newPage();
      await setupDeterministicPage(freshPage);
      // Give async hydrateSaveFromIdb microtasks/IDB open a chance to complete
      await freshPage.clock.runFor(200);
      await expect(freshPage.locator('#menu-stage-name')).toContainText('Level 1');
      await expect(freshPage.locator('#menu-progress-chip')).toHaveText('0 / 81');
    } finally {
      await context.close();
    }
  });
});
