import { describe, expect, it } from 'vitest';
import feedbackAppsScriptSource from '../../../deploy/feedback-apps-script.gs?raw';
import { MAX_PHOTO_IMPORT_BYTES, validatePhotoImportFile } from '../../ui/utilityModals';

interface FakePostEvent {
  postData?: { contents?: string };
}

function createAppsScriptHarness() {
  const cacheStore = new Map<string, string>();
  const rows: unknown[][] = [];

  const LockService = {
    getScriptLock: () => ({
      tryLock: () => true,
      releaseLock: () => {},
    }),
  };

  const CacheService = {
    getScriptCache: () => ({
      get: (key: string) => cacheStore.get(key) ?? null,
      put: (key: string, value: string, _ttlSeconds: number) => {
        cacheStore.set(key, value);
      },
    }),
  };

  const fakeSheet = {
    getLastRow: () => rows.length,
    appendRow: (row: unknown[]) => {
      rows.push(row);
    },
  };

  const SpreadsheetApp = {
    getActiveSpreadsheet: () => ({
      getSheetByName: () => fakeSheet,
      insertSheet: () => fakeSheet,
    }),
  };

  const ContentService = {
    MimeType: { JSON: 'application/json' },
    createTextOutput: (text: string) => ({
      getContent: () => text,
      setMimeType: function () {
        return this;
      },
    }),
  };

  const factory = new Function(
    'LockService',
    'CacheService',
    'SpreadsheetApp',
    'ContentService',
    `${feedbackAppsScriptSource}\nreturn { doPost };`
  ) as (
    lock: typeof LockService,
    cache: typeof CacheService,
    sheets: typeof SpreadsheetApp,
    content: typeof ContentService
  ) => { doPost: (e: FakePostEvent) => { getContent: () => string } };

  const { doPost } = factory(LockService, CacheService, SpreadsheetApp, ContentService);

  return {
    cacheStore,
    rows,
    post: (payload: Record<string, unknown>) =>
      JSON.parse(doPost({ postData: { contents: JSON.stringify(payload) } }).getContent()) as {
        ok: boolean;
        error?: string;
      },
  };
}

describe('Photo Mode upload pre-validation', () => {
  it('rejects SVG MIME types regardless of filename extension', () => {
    const basic = validatePhotoImportFile({
      name: 'photo.png',
      type: 'image/svg+xml',
      size: 1024,
    });
    expect(basic.ok).toBe(false);
    if (!basic.ok) {
      expect(basic.reason).toBe('svg');
      expect(basic.message.toLowerCase()).toContain('svg');
    }

    const withCharset = validatePhotoImportFile({
      name: 'photo.jpg',
      type: 'IMAGE/SVG+XML; charset=utf-8',
      size: 2048,
    });
    expect(withCharset.ok).toBe(false);
    if (!withCharset.ok) {
      expect(withCharset.reason).toBe('svg');
    }
  });

  it('rejects .svg and .svgz extensions even with empty or spoofed MIME types', () => {
    for (const name of ['vector.svg', 'VECTOR.SVG', 'compressed.svgz', '  sneaky.svg  ']) {
      for (const type of ['', 'image/png', 'application/octet-stream']) {
        const res = validatePhotoImportFile({ name, type, size: 512 });
        expect(res.ok).toBe(false);
        if (!res.ok) {
          expect(res.reason).toBe('svg');
          expect(res.message.toLowerCase()).toContain('svg');
        }
      }
    }
  });

  it('rejects files exceeding 20 MB and non-finite or negative sizes', () => {
    expect(MAX_PHOTO_IMPORT_BYTES).toBe(20 * 1024 * 1024);

    const oversized = validatePhotoImportFile({
      name: 'huge.png',
      type: 'image/png',
      size: MAX_PHOTO_IMPORT_BYTES + 1,
    });
    expect(oversized.ok).toBe(false);
    if (!oversized.ok) {
      expect(oversized.reason).toBe('too_large');
      expect(oversized.message).toContain('20 MB');
    }

    const negative = validatePhotoImportFile({
      name: 'weird.png',
      type: 'image/png',
      size: -1,
    });
    expect(negative.ok).toBe(false);

    const nonFinite = validatePhotoImportFile({
      name: 'nan.png',
      type: 'image/png',
      size: Number.NaN,
    });
    expect(nonFinite.ok).toBe(false);
  });

  it('rejects non-image MIME types', () => {
    const html = validatePhotoImportFile({
      name: 'page.html',
      type: 'text/html',
      size: 256,
    });
    expect(html.ok).toBe(false);
    if (!html.ok) {
      expect(html.reason).toBe('unsupported_type');
    }
  });

  it('accepts valid PNG, JPEG, and WebP images up to 20 MB', () => {
    expect(
      validatePhotoImportFile({
        name: 'sunset.png',
        type: 'image/png',
        size: 512_000,
      })
    ).toEqual({ ok: true });

    expect(
      validatePhotoImportFile({
        name: 'portrait.jpg',
        type: 'image/jpeg',
        size: 4 * 1024 * 1024,
      })
    ).toEqual({ ok: true });

    expect(
      validatePhotoImportFile({
        name: 'mosaic.webp',
        type: 'image/webp',
        size: MAX_PHOTO_IMPORT_BYTES,
      })
    ).toEqual({ ok: true });

    expect(
      validatePhotoImportFile({
        name: 'camera.jpeg',
        type: '',
        size: 128_000,
      })
    ).toEqual({ ok: true });
  });
});

describe('Feedback Apps Script dedupe-before-rate-limit hardening', () => {
  it('checks dedupeKey before incrementing the minuteBucket global quota in source', () => {
    const dedupeCheckIdx = feedbackAppsScriptSource.indexOf('cache.get(dedupeKey)');
    const rateLimitPutIdx = feedbackAppsScriptSource.indexOf('cache.put(minuteBucket');
    expect(dedupeCheckIdx).toBeGreaterThan(-1);
    expect(rateLimitPutIdx).toBeGreaterThan(-1);
    expect(dedupeCheckIdx).toBeLessThan(rateLimitPutIdx);
  });

  it('prevents duplicate retries from starving the 30/min global rate-limit bucket', () => {
    const harness = createAppsScriptHarness();

    const first = harness.post({ category: 'bug', message: 'Same retryable feedback message' });
    expect(first).toEqual({ ok: true });

    // Header row + 1 feedback row
    expect(harness.rows.length).toBe(2);

    // 40 immediate retries of the same payload must be rejected as duplicate without consuming quota
    for (let i = 0; i < 40; i++) {
      const retry = harness.post({ category: 'bug', message: 'Same retryable feedback message' });
      expect(retry).toEqual({ ok: false, error: 'duplicate' });
    }
    expect(harness.rows.length).toBe(2);

    const minuteKeys = Array.from(harness.cacheStore.keys()).filter((k) => k.startsWith('fb_'));
    expect(minuteKeys.length).toBe(1);
    expect(harness.cacheStore.get(minuteKeys[0]!)).toBe('1');

    // A legitimate distinct message must still be accepted
    const distinct = harness.post({ category: 'idea', message: 'Legitimate distinct player idea' });
    expect(distinct).toEqual({ ok: true });
    expect(harness.rows.length).toBe(3);
    expect(harness.cacheStore.get(minuteKeys[0]!)).toBe('2');

    // Fill the remaining 28 slots of the 30/min bucket
    for (let i = 0; i < 28; i++) {
      const res = harness.post({ category: 'idea', message: `Unique feedback #${i}` });
      expect(res).toEqual({ ok: true });
    }
    expect(harness.cacheStore.get(minuteKeys[0]!)).toBe('30');

    // 31st unique message is rate-limited and does not poison dedupeKey
    const limited = harness.post({ category: 'idea', message: 'Over quota unique message' });
    expect(limited).toEqual({ ok: false, error: 'rate_limited' });
    expect(harness.cacheStore.has('dup_idea_Over quota unique message')).toBe(false);
  });
});
