import type { Page } from '@playwright/test';

export const FIXED_NOW = new Date('2026-06-15T12:00:00Z');

export async function setupDeterministicPage(page: Page): Promise<void> {
  await page.route('https://fonts.googleapis.com/**', (route) =>
    route.fulfill({ status: 200, contentType: 'text/css', body: '' })
  );
  await page.route('https://fonts.gstatic.com/**', (route) => route.abort());
  await page.clock.install({ time: FIXED_NOW });
  await page.clock.pauseAt(FIXED_NOW);
  await page.addInitScript(() => {
    try {
      localStorage.removeItem('vspvg-save-v1');
      localStorage.removeItem('vspvg-run-v1');
    } catch {
      // Ignore storage restrictions
    }
    try {
      if (typeof indexedDB !== 'undefined') {
        indexedDB.deleteDatabase('vspvg-store-v1');
      }
    } catch {
      // Ignore IndexedDB restrictions
    }
  });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => document.fonts.ready);
  await page.clock.runFor(100);
}
