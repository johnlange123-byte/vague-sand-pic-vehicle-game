import { describe, expect, it, vi } from 'vitest';
import { buildFeedbackPayload, buildGitHubIssueUrl, formatFeedbackText, submitFeedback } from '../../ui/feedback';
import {
  createDefaultSaveData,
  decodeSandRle,
  decodeSaveCode,
  detectInAppBrowser,
  encodeSandRle,
  encodeSaveCode,
  hasSaveChanged,
  loadRunState,
  medalRank,
  mergeSaveData,
  parseSaveData,
  RUN_STORAGE_KEY,
} from '../../ui/storage';
import { computeNextDailyStreak } from '../../ui/winController';
import { GameEngine } from '../engine';
import { HapticsEngine } from '../haptics';
import { getColorMarkShape } from '../palette';
import { checkBusPath } from '../parkingLot';
import { SAND_HEIGHT, SAND_WIDTH } from '../sandGrid';
import { DAILY_LEVEL_ID_BASE, type LevelDef, PALETTE_COUNT, SAVE_SCHEMA_VERSION } from '../types';

function makeFast320x248Fixture(id: number, bandHeight: number): LevelDef {
  const sandCells = new Uint8Array(SAND_WIDTH * SAND_HEIGHT);
  for (let y = 0; y < SAND_HEIGHT; y++) {
    const color = 1 + (Math.floor(y / bandHeight) % PALETTE_COUNT);
    sandCells.fill(color, y * SAND_WIDTH, (y + 1) * SAND_WIDTH);
  }
  const colorCounts = new Array<number>(PALETTE_COUNT + 1).fill(0);
  for (let i = 0; i < sandCells.length; i++) colorCounts[sandCells[i]!]!++;
  const buses = [
    { id: 'b1', x: 0, y: 0, length: 2 as const, dir: 'N' as const, color: 1, capacity: colorCounts[1]!, kind: 'car' as const },
    { id: 'b2', x: 2, y: 0, length: 2 as const, dir: 'N' as const, color: 2, capacity: colorCounts[2]!, kind: 'car' as const },
    { id: 'b3', x: 4, y: 0, length: 2 as const, dir: 'N' as const, color: 3, capacity: colorCounts[3]!, kind: 'car' as const },
    { id: 'b4', x: 0, y: 2, length: 2 as const, dir: 'S' as const, color: 4, capacity: colorCounts[4]!, kind: 'car' as const },
    { id: 'b5', x: 2, y: 2, length: 2 as const, dir: 'S' as const, color: 5, capacity: colorCounts[5]!, kind: 'car' as const },
    { id: 'b6', x: 4, y: 2, length: 2 as const, dir: 'S' as const, color: 6, capacity: colorCounts[6]!, kind: 'car' as const },
    { id: 'b7', x: 6, y: 0, length: 2 as const, dir: 'N' as const, color: 7, capacity: colorCounts[7]!, kind: 'car' as const },
  ];
  return {
    id,
    name: `Fixture ${id}`,
    width: SAND_WIDTH,
    height: SAND_HEIGHT,
    sandCells,
    buses,
    config: { cols: 8, rows: 4, colorCount: PALETTE_COUNT, maxDockSlots: 5 },
  };
}

describe('Storage, SAND1 codes, feedback, and colorblind marks', () => {
  it('migrates legacy v1 save payloads cleanly with defaults for Scores & Settings', () => {
    const legacyJson = JSON.stringify({
      highestUnlocked: 8,
      completedLevels: [1, 2, 3, 82],
      hapticsEnabled: false,
      bestMovesByLevel: { 1: 12, 2: 14 },
      bestScoreByLevel: { 1: 100, 2: 75 },
    });
    const migrated = parseSaveData(legacyJson);
    expect(migrated.schemaVersion).toBe(SAVE_SCHEMA_VERSION);
    expect(migrated.highestUnlocked).toBe(8);
    expect(migrated.completedLevels).toEqual([1, 2, 3, 82]);
    expect(migrated.perfectLevels).toEqual([1]);
    expect(migrated.hapticsEnabled).toBe(false);
    expect(migrated.iosHapticsEnabled).toBe(true);
    expect(migrated.reducedMotion).toBe(false);
    expect(migrated.bestMovesByLevel).toEqual({ 1: 12, 2: 14 });
    expect(migrated.bestTimeByLevel).toEqual({});
    expect(migrated.bestScoreByLevel).toEqual({ 1: 100, 2: 75 });
    expect(migrated.totalLevelsCleared).toBe(4);
    expect(migrated.highestEndlessCleared).toBe(82);

    // Corrupted JSON falls back cleanly to defaults
    const fallback = parseSaveData('{not-json');
    expect(fallback.highestUnlocked).toBe(1);
    expect(fallback.completedLevels).toEqual([]);
    expect(fallback.perfectLevels).toEqual([]);
  });

  it('builds, formats, and submits feedback payloads with webhook or GitHub fallback', async () => {
    const empty = buildFeedbackPayload('idea', '   ', {
      levelId: 12,
      levelName: 'Lantern Fox',
      clearedPercent: 45,
      viewport: '390x844',
      userAgent: 'TestAgent',
    });
    expect(empty).toBeNull();

    const payload = buildFeedbackPayload(
      'bug',
      '  Vehicles feel great on the road now!  ',
      {
        levelId: 63,
        levelName: 'Colossus Mandala',
        clearedPercent: 42.6,
        viewport: '390x844',
        userAgent: 'TestAgent',
      },
      '2026-12-17T23:00:00.000Z'
    );
    expect(payload).not.toBeNull();
    expect(payload!.message).toBe('Vehicles feel great on the road now!');
    expect(payload!.clearedPercent).toBe(43);

    const text = formatFeedbackText(payload!);
    expect(text).toContain('[Bug] Level 63 (Colossus Mandala) · 43% cleared');
    expect(text).toContain('390x844');

    const issueUrl = buildGitHubIssueUrl(payload!);
    expect(issueUrl).toContain('https://github.com/johnlange123-byte/vague-sand-pic-vehicle-game/issues/new?');
    expect(issueUrl).toContain('title=');
    expect(issueUrl).toContain('body=');

    const fallbackRes = await submitFeedback(payload!, '');
    expect(fallbackRes).toEqual({ ok: false, fallback: true });

    const mockFetch = vi.fn().mockResolvedValue({ ok: true });
    const okRes = await submitFeedback(payload!, 'https://script.google.com/macros/s/test/exec', mockFetch as unknown as typeof fetch);
    expect(okRes).toEqual({ ok: true, fallback: false, unverified: true });
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [calledUrl, init] = mockFetch.mock.calls[0]!;
    expect(calledUrl).toBe('https://script.google.com/macros/s/test/exec');
    expect(init.mode).toBe('no-cors');
    expect(init.headers['Content-Type']).toBe('text/plain;charset=utf-8');
  });

  it('compresses 320x248 sand with RLE, exports/restores active runs, and detects board clear immediately', () => {
    const lv1 = makeFast320x248Fixture(1, 36);
    const rle1 = encodeSandRle(lv1.sandCells);
    expect(rle1.length).toBeLessThan(100_000);
    const decoded1 = decodeSandRle(rle1, lv1.width * lv1.height);
    expect(decoded1).not.toBeNull();
    expect(Array.from(decoded1!)).toEqual(Array.from(lv1.sandCells));

    const lv63 = makeFast320x248Fixture(63, 12);
    const rle63 = encodeSandRle(lv63.sandCells);
    expect(rle63.length).toBeLessThan(100_000);

    // Rejects malformed RLE
    expect(decodeSandRle('', 10)).toBeNull();
    expect(decodeSandRle('1:5,2:3', 10)).toBeNull();
    expect(decodeSandRle('9:10', 10)).toBeNull();
    expect(decodeSandRle('1:abc', 10)).toBeNull();

    // Fresh untouched level exports null
    const engine = new GameEngine(lv1, new HapticsEngine(false));
    expect(engine.exportRunState()).toBeNull();

    // Dispatch unblocked vehicles and advance simulation mid-drain
    for (let k = 0; k < 2; k++) {
      const clear = engine.parkedBuses.find(
        (b) => checkBusPath(b, engine.parkedBuses, lv1.config.cols, lv1.config.rows).unblocked
      );
      expect(clear).toBeDefined();
      expect(engine.tapBus(clear!.id).ok).toBe(true);
    }
    engine.useExtraSlot();
    for (let f = 0; f < 90; f++) {
      engine.update(0.03, f * 30);
    }

    const exported = engine.exportRunState();
    expect(exported).not.toBeNull();
    expect(exported!.levelId).toBe(1);
    expect(exported!.moves).toBe(engine.moves);
    expect(exported!.maxRoadSlots).toBe(6);

    // Restore into a fresh GameEngine instance
    const resumed = new GameEngine(makeFast320x248Fixture(1, 36), new HapticsEngine(false));
    expect(resumed.restoreRunState(exported!)).toBe(true);
    expect(Array.from(resumed.sand.cells)).toEqual(Array.from(engine.sand.cells));
    expect(resumed.parkedBuses).toEqual(engine.parkedBuses);
    expect(resumed.roadVehicles).toEqual(engine.roadVehicles);
    expect(resumed.exitingVehicles).toEqual(engine.exitingVehicles);
    expect(resumed.boosters).toEqual(engine.boosters);
    expect(resumed.moves).toBe(engine.moves);
    expect(resumed.elapsedSeconds).toBeCloseTo(engine.elapsedSeconds, 6);
    expect(resumed.maxRoadSlots).toBe(engine.maxRoadSlots);

    // isBoardCleared returns true as soon as all sand drains even while a vehicle is still on road
    resumed.sand.clear();
    resumed.exitingVehicles = [];
    resumed.roadVehicles = [
      {
        id: 'still-exiting',
        bus: { id: 'still-exiting', x: 0, y: 0, length: 2, dir: 'E', color: 1, capacity: 100, kind: 'car' },
        roadX: 0.7,
        speed: 0.82,
        filled: 100,
        displayFilled: 100,
        completed: true,
        laneProgress: 1,
        vacuumTimer: 0,
        pourStrength: 0,
        pourOffsetX: 0,
        completePopTimer: 0,
        turboPuffTimer: 0,
      },
    ];
    expect(resumed.status).toBe('playing');
    expect(resumed.isBoardCleared()).toBe(true);
    expect(resumed.undo()).toBe(false);
  });

  it('round-trips SAND1 save codes, merges save progress monotonically, and detects in-app WebViews', () => {
    const a = parseSaveData(
      JSON.stringify({
        highestUnlocked: 5,
        completedLevels: [1, 2, 4],
        perfectLevels: [1, 4],
        bestMovesByLevel: { 1: 14, 2: 18 },
        bestTimeByLevel: { 1: 22 },
        bestScoreByLevel: { 1: 100, 2: 75 },
        totalLevelsCleared: 3,
        highestEndlessCleared: 0,
        currentLevelId: 4,
        updatedAt: 1000,
      })
    );
    const b = parseSaveData(
      JSON.stringify({
        highestUnlocked: 8,
        completedLevels: [2, 3, 5, 82],
        perfectLevels: [2, 5],
        bestMovesByLevel: { 1: 12, 2: 20, 5: 25 },
        bestTimeByLevel: { 1: 25, 5: 41 },
        bestScoreByLevel: { 2: 100, 5: 100 },
        totalLevelsCleared: 6,
        highestEndlessCleared: 82,
        hapticsEnabled: false,
        currentLevelId: 7,
        updatedAt: 2000,
      })
    );

    const merged = mergeSaveData(a, b);
    expect(merged.highestUnlocked).toBe(8);
    expect(merged.completedLevels).toEqual([1, 2, 3, 4, 5, 82]);
    expect(merged.perfectLevels).toEqual([1, 2, 4, 5]);
    expect(merged.bestMovesByLevel).toEqual({ 1: 12, 2: 18, 5: 25 });
    expect(merged.bestTimeByLevel).toEqual({ 1: 22, 5: 41 });
    expect(merged.bestScoreByLevel).toEqual({ 1: 100, 2: 100, 5: 100 });
    expect(merged.totalLevelsCleared).toBe(6);
    expect(merged.highestEndlessCleared).toBe(82);
    expect(merged.hapticsEnabled).toBe(false);
    expect(merged.currentLevelId).toBe(7);

    const code = encodeSaveCode(merged);
    expect(code.startsWith('SAND1-')).toBe(true);
    const decoded = decodeSaveCode(code);
    expect(decoded).not.toBeNull();
    expect(decoded!.highestUnlocked).toBe(8);
    expect(decoded!.completedLevels).toEqual([1, 2, 3, 4, 5, 82]);
    expect(decoded!.perfectLevels).toEqual([1, 2, 4, 5]);
    expect(decoded!.bestScoreByLevel).toEqual({ 1: 100, 2: 100, 5: 100 });
    expect(decodeSaveCode('INVALID-CODE')).toBeNull();

    // In-app browser detection vs normal Safari / Chrome
    expect(detectInAppBrowser('Mozilla/5.0 Teams/1415.0.0.1 Mobile Safari/537.36')).toBe('Microsoft Teams');
    expect(detectInAppBrowser('Mozilla/5.0 Slack/24.11.0 iPhone')).toBe('Slack');
    expect(detectInAppBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) FBAN/FBIOS;FBAV/480.0')).toBe('Facebook');
    expect(detectInAppBrowser('Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 Chrome/130.0.0.0')).toBe('in-app browser');
    expect(
      detectInAppBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1')
    ).toBeNull();
    expect(
      detectInAppBrowser('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36')
    ).toBeNull();
  });


  it('hardens SAND1 UTF-8 checksums, RLE bounds, Daily ID isolation, hasSaveChanged, and distinct colorblind marks', () => {
    const save = parseSaveData(
      JSON.stringify({
        highestUnlocked: 5,
        completedLevels: [1, 2, DAILY_LEVEL_ID_BASE + 123],
        bestScoreByLevel: { 1: 150, 2: Number.POSITIVE_INFINITY, [DAILY_LEVEL_ID_BASE + 5]: 100 },
        bestMedalByLevel: { 1: 'gold', 2: 'silver' },
        bestWrapsByLevel: { 1: 0, 2: 3 },
        playerDisplayName: 'Café 🌟',
      })
    );
    expect(save.completedLevels).toEqual([1, 2]);
    expect(save.bestScoreByLevel).toEqual({ 1: 100 });
    expect(save.playerDisplayName).toBe('Café 🌟');

    const code = encodeSaveCode(save);
    expect(code).toMatch(/^SAND1-[A-Za-z0-9\-_]+\.[0-9a-f]{8}$/);
    const decoded = decodeSaveCode(code);
    expect(decoded).not.toBeNull();
    expect(decoded!.playerDisplayName).toBe('Café 🌟');
    expect(decoded!.bestMedalByLevel).toEqual({ 1: 'gold', 2: 'silver' });

    // Rejects tampered checksum, double dot, oversized code
    const tampered = `${code.slice(0, -1)}${code.endsWith('0') ? '1' : '0'}`;
    expect(decodeSaveCode(tampered)).toBeNull();
    expect(decodeSaveCode(`${code}.deadbeef`)).toBeNull();
    expect(decodeSaveCode(`SAND1-${'A'.repeat(60000)}`)).toBeNull();

    // Still accepts legacy un-checksummed v: 1 code
    const legacyB64 = btoa(
      JSON.stringify({ v: 1, h: 4, c: [1, 2], p: [1], m: {}, t: {}, s: { 1: 100 }, n: 2, e: 0 })
    )
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/g, '');
    const legacyDecoded = decodeSaveCode(`SAND1-${legacyB64}`);
    expect(legacyDecoded).not.toBeNull();
    expect(legacyDecoded!.highestUnlocked).toBe(4);

    // RLE bounds rejections
    expect(decodeSandRle('8:10', 10)).toBeNull();
    expect(decodeSandRle('1:0,1:10', 10)).toBeNull();
    expect(decodeSandRle('1:-5', 10)).toBeNull();
    expect(decodeSandRle('1:100', 1_000_000)).toBeNull();

    // hasSaveChanged catches score/time/medal/endless deltas
    const nextScore = { ...save, bestScoreByLevel: { ...save.bestScoreByLevel, 2: 90 } };
    expect(hasSaveChanged(save, nextScore)).toBe(true);
    expect(hasSaveChanged(save, { ...save })).toBe(false);
    expect(medalRank('gold')).toBeGreaterThan(medalRank('silver'));
    expect(medalRank('silver')).toBeGreaterThan(medalRank('bronze'));
    expect(medalRank('bronze')).toBeGreaterThan(medalRank('none'));

    // 7 distinct CVD colorblind mark shapes
    const shapes = new Set<string>();
    for (let c = 1; c <= PALETTE_COUNT; c++) {
      shapes.add(getColorMarkShape(c));
    }
    expect(shapes.size).toBe(PALETTE_COUNT);
  });

  it('does not regress dailyStreak when replaying a past Daily puzzle', () => {
    expect(
      computeNextDailyStreak({ count: 5, lastDate: '2026-12-23' }, '2026-12-20', '2026-12-23')
    ).toEqual({ count: 5, lastDate: '2026-12-23' });
    expect(
      computeNextDailyStreak({ count: 5, lastDate: '2026-12-22' }, '2026-12-23', '2026-12-23')
    ).toEqual({ count: 6, lastDate: '2026-12-23' });
    expect(
      computeNextDailyStreak({ count: 5, lastDate: '2026-12-20' }, '2026-12-23', '2026-12-23')
    ).toEqual({ count: 1, lastDate: '2026-12-23' });
  });

  it('detects settings and currentLevelId deltas in hasSaveChanged during IDB hydration', () => {
    const base = createDefaultSaveData();
    const idbNewer = {
      ...createDefaultSaveData(),
      ironmanMode: true,
      colorblindMarks: true,
      hapticsEnabled: false,
      iosHapticsEnabled: false,
      reducedMotion: true,
      currentLevelId: 3,
      updatedAt: 1000,
    };
    const merged = mergeSaveData(base, idbNewer);
    expect(hasSaveChanged(base, merged)).toBe(true);
    expect(hasSaveChanged(base, { ...base, currentLevelId: 4 })).toBe(true);
  });

  it('does not promote 0-assist 100-score Silver clears into perfectLevels on load', () => {
    const parsed = parseSaveData(
      JSON.stringify({
        schemaVersion: 2,
        highestUnlocked: 2,
        completedLevels: [1],
        perfectLevels: [],
        bestScoreByLevel: { 1: 100 },
        bestMedalByLevel: { 1: 'silver' },
      })
    );
    expect(parsed.perfectLevels).toEqual([]);

    const legacy = parseSaveData(
      JSON.stringify({
        highestUnlocked: 2,
        completedLevels: [1],
        bestScoreByLevel: { 1: 100 },
      })
    );
    expect(legacy.perfectLevels).toEqual([1]);
  });

  it('detects equal-length level-ID array differences in hasSaveChanged', () => {
    const base = {
      ...createDefaultSaveData(),
      completedLevels: [1, 2],
      perfectLevels: [1, 2],
      ironmanClearedLevels: [1, 2],
    };
    expect(hasSaveChanged(base, { ...base, completedLevels: [1, 3] })).toBe(true);
    expect(hasSaveChanged(base, { ...base, perfectLevels: [1, 4] })).toBe(true);
    expect(hasSaveChanged(base, { ...base, ironmanClearedLevels: [1, 5] })).toBe(true);
    expect(
      hasSaveChanged(base, {
        ...base,
        completedLevels: [2, 1],
        perfectLevels: [2, 1],
        ironmanClearedLevels: [2, 1],
      })
    ).toBe(false);
  });

  it('validates and normalizes SavedRunState identically via engineRunState single source', () => {
    const mem = new Map<string, string>();
    const prevLS = (globalThis as { localStorage?: Storage }).localStorage;
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => mem.get(k) ?? null,
        setItem: (k: string, v: string) => {
          mem.set(k, v);
        },
        removeItem: (k: string) => {
          mem.delete(k);
        },
        clear: () => mem.clear(),
        key: (i: number) => Array.from(mem.keys())[i] ?? null,
        get length() {
          return mem.size;
        },
      },
    });
    try {
      const sampleBus = {
        id: 'b1',
        x: 0,
        y: 0,
        length: 2,
        dir: 'N',
        color: 1,
        capacity: 100,
        kind: 'car',
      };
      // Optional FX fields omitted, progress/slots/boosters slightly out-of-range -> normalize, do NOT drop
      mem.set(
        RUN_STORAGE_KEY,
        JSON.stringify({
          levelId: 1,
          width: 40,
          height: 40,
          sandRle: '1:1600',
          parkedBuses: [],
          exitingVehicles: [
            { bus: sampleBus, mode: 'drive', progress: 1.5, duration: 0.4, distanceCells: 4, lastPuffProgress: 0 },
          ],
          roadVehicles: [
            { id: 'b1', bus: sampleBus, roadX: 0.5, filled: 20, completed: false },
          ],
          boosters: { lift: -1, extraSlot: 2, shuffle: 2 },
          maxRoadSlots: 8,
          extraSlotsUsed: 3,
          moves: 1,
          elapsedSeconds: Number.NaN,
          initialGrains: 1600,
        })
      );
      const loaded = loadRunState();
      expect(loaded).not.toBeNull();
      expect(loaded!.exitingVehicles[0]!.progress).toBe(1);
      expect(loaded!.roadVehicles[0]!.vacuumTimer).toBe(0);
      expect(loaded!.roadVehicles[0]!.pourStrength).toBe(0);
      expect(loaded!.roadVehicles[0]!.laneProgress).toBe(0);
      expect(loaded!.boosters.lift).toBe(0);
      expect(loaded!.extraSlotsUsed).toBe(2);

      // Truly invalid structural payloads are still rejected
      mem.set(RUN_STORAGE_KEY, JSON.stringify({ levelId: 0, width: 40, height: 40, sandRle: '1:1600' }));
      expect(loadRunState()).toBeNull();
      mem.set(
        RUN_STORAGE_KEY,
        JSON.stringify({
          levelId: 1,
          width: 40,
          height: 40,
          sandRle: '',
          parkedBuses: [],
          exitingVehicles: [],
          roadVehicles: [],
          boosters: { lift: 2, extraSlot: 2, shuffle: 2 },
          maxRoadSlots: 5,
          extraSlotsUsed: 0,
          moves: 1,
          elapsedSeconds: 1,
          initialGrains: 1600,
        })
      );
      expect(loadRunState()).toBeNull();
    } finally {
      if (prevLS === undefined) {
        delete (globalThis as { localStorage?: Storage }).localStorage;
      } else {
        Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: prevLS });
      }
    }
  });

});
