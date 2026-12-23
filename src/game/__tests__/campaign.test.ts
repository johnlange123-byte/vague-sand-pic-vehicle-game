import { describe, expect, it, vi } from 'vitest';
import { getDailyLevel, getChapterMeta, getLevel, isDailyLevelId, CAMPAIGN_LEVEL_COUNT } from '../levels';
import { checkBusPath, classifyLength2Kinds, peelParkingLot } from '../parkingLot';
import { imageDataToSandLevel } from '../photoToLevel';
import { SAND_HEIGHT, SAND_WIDTH, SandGrid } from '../sandGrid';
import { verifyLevelSolvable } from '../solver';
import type { Bus } from '../types';

describe('Parking lot raycast and deadlock detection', () => {
  it('checks N/S/E/W raycasts and detects a 4-bus pinwheel deadlock', () => {
    const pinwheel: Bus[] = [
      { id: 'n', x: 1, y: 1, length: 2, dir: 'E', color: 1, capacity: 50, kind: 'car' },
      { id: 'e', x: 3, y: 1, length: 2, dir: 'S', color: 2, capacity: 50, kind: 'car' },
      { id: 's', x: 2, y: 3, length: 2, dir: 'W', color: 3, capacity: 50, kind: 'car' },
      { id: 'w', x: 1, y: 2, length: 2, dir: 'N', color: 4, capacity: 50, kind: 'car' },
    ];
    for (const b of pinwheel) {
      expect(checkBusPath(b, pinwheel, 5, 5).unblocked).toBe(false);
    }
    expect(peelParkingLot(pinwheel, 5, 5)).toBeNull();
  });

  it('evicts the least-recently-used entry in levelCache (not FIFO)', async () => {
    vi.resetModules();
    const isolatedSand = await import('../sandGrid');
    const isolatedSolver = await import('../solver');
    const isolatedLevels = await import('../levels');
    const settleSpy = vi
      .spyOn(isolatedSand.SandGrid.prototype, 'settleCompletely')
      .mockImplementation(() => 0);
    const genSpy = vi
      .spyOn(isolatedSolver, 'generateSolvableParkingLot')
      .mockImplementation(() => []);
    try {
      // Seed isolated cache with 24 unique IDs (900_001..900_024)
      for (let id = 900_001; id <= 900_024; id++) {
        isolatedLevels.getLevel(id);
      }
      // Touch 900_001 so it becomes most-recently-used; 900_002 is now LRU
      isolatedLevels.getLevel(900_001);
      // Loading 900_025 must evict 900_002 (NOT 900_001)
      isolatedLevels.getLevel(900_025);

      genSpy.mockClear();
      isolatedLevels.getLevel(900_001);
      expect(genSpy, 'Recently accessed level 900_001 must stay cached').toHaveBeenCalledTimes(0);

      isolatedLevels.getLevel(900_002);
      expect(genSpy, 'Least-recently-used level 900_002 must have been evicted').toHaveBeenCalledTimes(1);
    } finally {
      settleSpy.mockRestore();
      genSpy.mockRestore();
      vi.resetModules();
    }
  });
});

function assertLevelCorrelation(
  level: ReturnType<typeof getLevel>,
  grid: SandGrid,
  sandCounts: Record<number, number>,
  label: string
): void {
  const total = grid.totalGrains();
  const avgCap = total / level.buses.length;

  const busByColor = new Map<number, number[]>();
  for (const b of level.buses) {
    const arr = busByColor.get(b.color) ?? [];
    arr.push(b.capacity);
    busByColor.set(b.color, arr);
  }
  for (const [cStr, cnt] of Object.entries(sandCounts)) {
    const c = Number(cStr);
    const caps = busByColor.get(c) ?? [];
    const sum = caps.reduce((a, b) => a + b, 0);
    expect(sum, `${label} color ${c} mismatch`).toBe(cnt);
    if (cnt < avgCap * 0.45) {
      expect(caps.length, `${label} tiny color ${c} must not split into >1 vehicle`).toBe(1);
    }
  }

  const under200 = level.buses.filter((b) => b.capacity < 200).length;
  expect(under200, `${label} has too many tiny <200-grain buses (${under200})`).toBeLessThanOrEqual(
    2
  );

  if (level.buses.length >= 8) {
    const waveMap = peelParkingLot(level.buses, level.config.cols, level.config.rows);
    expect(waveMap, `${label} must be acyclic`).not.toBeNull();
    const byWave = [...level.buses].sort(
      (a, b) => (waveMap!.get(a.id) ?? 0) - (waveMap!.get(b.id) ?? 0)
    );
    const last8Sum = byWave.slice(-8).reduce((s, b) => s + b.capacity, 0);
    const last8Pct = (last8Sum / total) * 100;
    expect(last8Pct, `${label} tail-8 share too small (${last8Pct.toFixed(2)}%)`).toBeGreaterThanOrEqual(
      5
    );
  }
}

const yieldToEventLoop = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

async function assertLevelRangeSolvable(startId: number, endId: number): Promise<void> {
  for (let id = startId; id <= endId; id++) {
    const level = getLevel(id);
    const grid = new SandGrid(level.width, level.height, level.sandCells, 1);
    expect(grid.totalGrains(), `Level ${id} must be packed full-frame`).toBe(
      level.width * level.height
    );
    expect(grid.stepPhysics(4), `Level ${id} must have 0% slump at start`).toBe(0);
    const sandCounts = grid.countByColor();
    expect(level.config.colorCount, `Level ${id} colorCount mismatch`).toBe(
      Object.keys(sandCounts).length
    );

    const busCounts: Record<number, number> = {};
    for (const b of level.buses) {
      busCounts[b.color] = (busCounts[b.color] ?? 0) + b.capacity;
      expect(['car', 'pickup', 'bus']).toContain(b.kind);
    }

    expect(busCounts).toEqual(sandCounts);
    expect(peelParkingLot(level.buses, level.config.cols, level.config.rows)).not.toBeNull();
    assertLevelCorrelation(level, grid, sandCounts, `Level ${id}`);

    const res = verifyLevelSolvable(
      level.sandCells,
      level.width,
      level.height,
      level.buses,
      level.config.cols,
      level.config.rows,
      level.config.maxDockSlots,
      300
    );
    expect(
      res.solvable,
      `Level ${id} (${level.name}) must be solvable in ${level.config.maxDockSlots} slots`
    ).toBe(true);
    await yieldToEventLoop();
  }
}

describe('Campaign, endless, and Photo Mode 0-booster solvability', () => {
  it('verifies Coastal chapter (levels 1..9) 0-booster solvability', async () => {
    expect(CAMPAIGN_LEVEL_COUNT).toBe(81);
    await assertLevelRangeSolvable(1, 9);
  });

  it('verifies Nature & Play chapter (levels 10..18) 0-booster solvability', async () => {
    await assertLevelRangeSolvable(10, 18);
  });

  it('verifies Gallery chapter (levels 19..27) 0-booster solvability', async () => {
    await assertLevelRangeSolvable(19, 27);
  });

  it('verifies Mega Lots chapter (levels 28..36, up to 12x9) 0-booster solvability', async () => {
    await assertLevelRangeSolvable(28, 36);
    const finale = getLevel(36);
    expect(finale.config.cols).toBe(12);
    expect(finale.config.rows).toBe(9);
    expect(finale.buses.length).toBeGreaterThanOrEqual(28);
  });

  it(
    'verifies Master Lots chapter (levels 37..45, including 4-slot challenges) 0-booster solvability',
    async () => {
      await assertLevelRangeSolvable(37, 45);
      for (const id of [37, 39, 41, 44, 45]) {
        expect(getLevel(id).config.maxDockSlots).toBe(4);
      }
      const finale = getLevel(45);
      expect(finale.config.cols).toBe(13);
      expect(finale.config.rows).toBe(10);
      expect(finale.config.colorCount).toBe(7);
    },
    30000
  );

  it(
    'verifies Grand Lots chapter (levels 46..54, 320x248) 0-booster solvability',
    async () => {
      await assertLevelRangeSolvable(46, 54);
      for (const id of [47, 49, 51, 53, 54]) {
        expect(getLevel(id).config.maxDockSlots).toBe(4);
      }
      const finale = getLevel(54);
      expect(finale.width).toBe(SAND_WIDTH);
      expect(finale.height).toBe(SAND_HEIGHT);
      expect(finale.config.cols).toBe(15);
      expect(finale.config.rows).toBe(11);
      expect(finale.buses.length).toBeGreaterThanOrEqual(55);
    },
    30000
  );

  it(
    'verifies Colossus Lots chapter (levels 55..63, 320x248) 0-booster solvability',
    async () => {
      await assertLevelRangeSolvable(55, 63);
      for (const id of [55, 57, 59, 61, 62, 63]) {
        expect(getLevel(id).config.maxDockSlots).toBe(4);
      }
      const finale = getLevel(63);
      expect(finale.width).toBe(SAND_WIDTH);
      expect(finale.height).toBe(SAND_HEIGHT);
      expect(finale.config.cols).toBe(16);
      expect(finale.config.rows).toBe(12);
      expect(finale.buses.length).toBeGreaterThanOrEqual(58);
    },
    45000
  );

  it(
    'verifies Botanicals chapter (levels 64..72, native 320x248) 0-booster solvability',
    async () => {
      await assertLevelRangeSolvable(64, 72);
      expect(getLevel(68).config.maxDockSlots).toBe(3);
      expect(getLevel(72).isBoss).toBe(true);
    },
    30000
  );

  it(
    'verifies Night Markets chapter (levels 73..81, native 320x248) 0-booster solvability',
    async () => {
      await assertLevelRangeSolvable(73, 81);
      expect(getLevel(77).config.maxDockSlots).toBe(3);
      expect(getLevel(81).isBoss).toBe(true);
    },
    30000
  );

  it(
    'verifies Endless Colossus levels (82..86, including 4-slot rounds) 0-booster solvability',
    async () => {
      await assertLevelRangeSolvable(82, 86);
      const lv82 = getLevel(82);
      expect(lv82.width).toBe(SAND_WIDTH);
      expect(lv82.height).toBe(SAND_HEIGHT);
      expect(getLevel(84).config.maxDockSlots).toBe(4);
    },
    30000
  );

  it(
    'matches vehicle sand capacities strictly to vehicle size (car <= pickup <= bus)',
    async () => {
      for (const id of [1, 15, 36, 45, 54, 63, 72, 81]) {
        const level = getLevel(id);
        const cars = level.buses.filter((b) => b.kind === 'car');
        const pickups = level.buses.filter((b) => b.kind === 'pickup');
        const buses = level.buses.filter((b) => b.kind === 'bus');

        expect(cars.length).toBeGreaterThan(0);
        expect(pickups.length).toBeGreaterThan(0);
        const maxCar = Math.max(...cars.map((b) => b.capacity));
        const minPickup = Math.min(...pickups.map((b) => b.capacity));
        const maxPickup = Math.max(...pickups.map((b) => b.capacity));
        expect(minPickup).toBeGreaterThanOrEqual(maxCar);

        const avgCar = cars.reduce((s, b) => s + b.capacity, 0) / cars.length;
        const avgPickup = pickups.reduce((s, b) => s + b.capacity, 0) / pickups.length;
        expect(avgPickup).toBeGreaterThan(avgCar);

        if (buses.length > 0) {
          const minBus = Math.min(...buses.map((b) => b.capacity));
          const avgBus = buses.reduce((s, b) => s + b.capacity, 0) / buses.length;
          expect(minBus).toBeGreaterThanOrEqual(maxPickup);
          expect(avgBus).toBeGreaterThanOrEqual(avgCar * 1.5);
        }
        await yieldToEventLoop();
      }
    },
    35000
  );

  it('converts a synthetic photo ImageData into a solvable level', () => {
    const w = 120;
    const h = 96;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (y < 32) {
          data[i] = 225;
          data[i + 1] = 80;
          data[i + 2] = 75;
        } else if (y < 64) {
          data[i] = 45;
          data[i + 1] = 120;
          data[i + 2] = 200;
        } else {
          data[i] = 235;
          data[i + 1] = 175;
          data[i + 2] = 35;
        }
        data[i + 3] = 255;
      }
    }

    const level = imageDataToSandLevel({ width: w, height: h, data }, 4, 'standard', 'Sunset');
    const res = verifyLevelSolvable(
      level.sandCells,
      level.width,
      level.height,
      level.buses,
      level.config.cols,
      level.config.rows,
      5,
      300
    );
    expect(res.solvable).toBe(true);
  });
});


describe('Solver adversarial checks, Daily Seed, Photo Mode, and sizing', () => {
  it('rejects unsolvable boards, pinwheels, and capacity shortfalls in verifyLevelSolvable', () => {
    const sand = new Uint8Array(32 * 24).fill(1);
    const pinwheel: Bus[] = [
      { id: 'n', x: 1, y: 1, length: 2, dir: 'E', color: 1, capacity: 192, kind: 'car' },
      { id: 'e', x: 3, y: 1, length: 2, dir: 'S', color: 1, capacity: 192, kind: 'car' },
      { id: 's', x: 2, y: 3, length: 2, dir: 'W', color: 1, capacity: 192, kind: 'car' },
      { id: 'w', x: 1, y: 2, length: 2, dir: 'N', color: 1, capacity: 192, kind: 'car' },
    ];
    expect(verifyLevelSolvable(sand, 32, 24, pinwheel, 5, 5, 5, 100).solvable).toBe(false);

    // Capacity mismatch (too few or too many grains)
    const shortfall: Bus[] = [
      { id: 'a', x: 0, y: 0, length: 2, dir: 'W', color: 1, capacity: 100, kind: 'car' },
    ];
    expect(verifyLevelSolvable(sand, 32, 24, shortfall, 5, 5, 5, 50).solvable).toBe(false);
    const surplus: Bus[] = [
      { id: 'a', x: 0, y: 0, length: 2, dir: 'W', color: 1, capacity: 900, kind: 'car' },
    ];
    expect(verifyLevelSolvable(sand, 32, 24, surplus, 5, 5, 5, 50).solvable).toBe(false);

    // Tight 1-slot trap: sky color 2 blocks bottom color 1
    const layered = new Uint8Array(20 * 20);
    for (let y = 0; y < 10; y++) {
      for (let x = 0; x < 20; x++) layered[y * 20 + x] = 2;
    }
    for (let y = 10; y < 20; y++) {
      for (let x = 0; x < 20; x++) layered[y * 20 + x] = 1;
    }
    const trapped: Bus[] = [
      { id: 'front', x: 2, y: 0, length: 2, dir: 'E', color: 2, capacity: 200, kind: 'car' },
      { id: 'back', x: 0, y: 0, length: 2, dir: 'E', color: 1, capacity: 200, kind: 'car' },
    ];
    expect(verifyLevelSolvable(layered, 20, 20, trapped, 5, 3, 1, 80).solvable).toBe(false);
  });


  it('exposes 9 chapters (81 stages), deterministic Daily Seed, accurate colorCount, and clean transparent Photo Mode', () => {
    const chapters = getChapterMeta();
    expect(chapters).toHaveLength(9);
    expect(chapters.reduce((sum, ch) => sum + ch.count, 0)).toBe(CAMPAIGN_LEVEL_COUNT);

    // Per-stage colorCount across all 81 campaign stages (+ Endless 82..86) is verified inside
    // assertLevelRangeSolvable to avoid synchronously regenerating all 81 stages in one worker tick.

    // Daily Seed determinism + invariants + solvability
    const d1 = getDailyLevel('2026-12-19');
    const d2 = getDailyLevel('2026-12-19');
    expect(isDailyLevelId(d1.id)).toBe(true);
    expect(d1.boardKey).toBe('daily:2026-12-19');
    expect(d1.sandCells).toEqual(d2.sandCells);
    expect(d1.buses).toEqual(d2.buses);
    const dg = new SandGrid(d1.width, d1.height, d1.sandCells, 1);
    expect(dg.totalGrains()).toBe(d1.width * d1.height);
    expect(dg.stepPhysics(4)).toBe(0);
    expect(d1.config.colorCount).toBe(Object.keys(dg.countByColor()).length);
    expect(
      verifyLevelSolvable(
        d1.sandCells,
        d1.width,
        d1.height,
        d1.buses,
        d1.config.cols,
        d1.config.rows,
        d1.config.maxDockSlots,
        300
      ).solvable
    ).toBe(true);

    // Photo Mode transparent border with k=3 never injects spurious 4th Cream color
    const pw = 96;
    const ph = 72;
    const data = new Uint8ClampedArray(pw * ph * 4);
    for (let y = 0; y < ph; y++) {
      for (let x = 0; x < pw; x++) {
        const i = (y * pw + x) * 4;
        if (x < 12) {
          data[i + 3] = 0; // transparent margin
        } else if (y < 24) {
          data[i] = 224;
          data[i + 1] = 82;
          data[i + 2] = 75;
          data[i + 3] = 255;
        } else if (y < 48) {
          data[i] = 46;
          data[i + 1] = 116;
          data[i + 2] = 192;
          data[i + 3] = 255;
        } else {
          data[i] = 47;
          data[i + 1] = 158;
          data[i + 2] = 102;
          data[i + 3] = 255;
        }
      }
    }
    const photo = imageDataToSandLevel({ width: pw, height: ph, data }, 3, 'tricky', 'Transparent');
    const photoColors = new Set<number>();
    for (let i = 0; i < photo.sandCells.length; i++) {
      if (photo.sandCells[i]! > 0) photoColors.add(photo.sandCells[i]!);
    }
    expect(photoColors.size).toBeLessThanOrEqual(3);
    expect(photo.config.colorCount).toBe(photoColors.size);
    expect(
      verifyLevelSolvable(
        photo.sandCells,
        photo.width,
        photo.height,
        photo.buses,
        photo.config.cols,
        photo.config.rows,
        photo.config.maxDockSlots,
        300
      ).solvable
    ).toBe(true);
  }, 45000);


  it('correlates bus capacities tightly to remaining sand on Daily Seed and Photo Mode', () => {
    const daily = getDailyLevel('2026-12-20');
    const dailyGrid = new SandGrid(daily.width, daily.height, daily.sandCells, 1, false);
    assertLevelCorrelation(daily, dailyGrid, dailyGrid.countByColor(), 'Daily 2026-12-20');

    const w = 120;
    const h = 96;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        data[i] = y < 32 ? 225 : y < 64 ? 45 : 235;
        data[i + 1] = y < 32 ? 80 : y < 64 ? 120 : 175;
        data[i + 2] = y < 32 ? 75 : y < 64 ? 200 : 35;
        data[i + 3] = 255;
      }
    }
    const photo = imageDataToSandLevel({ width: w, height: h, data }, 4, 'standard', 'Sunset');
    const photoGrid = new SandGrid(photo.width, photo.height, photo.sandCells, 1, false);
    assertLevelCorrelation(photo, photoGrid, photoGrid.countByColor(), 'Photo Sunset');
  });


  it('snaps gap-aware classifyLength2Kinds onto quantized car vs pickup capacity boundaries', () => {
    const sample: Bus[] = [1000, 1020, 1050, 1520, 1560, 1600].map((cap, idx) => ({
      id: `b_${idx}`,
      x: idx,
      y: 0,
      length: 2,
      dir: 'N',
      color: 1,
      capacity: cap,
      kind: 'car',
    }));
    classifyLength2Kinds(sample);

    const cars = sample.filter((b) => b.kind === 'car');
    const pickups = sample.filter((b) => b.kind === 'pickup');
    expect(cars.map((b) => b.capacity)).toEqual([1000, 1020, 1050]);
    expect(pickups.map((b) => b.capacity)).toEqual([1520, 1560, 1600]);
    expect(Math.min(...pickups.map((b) => b.capacity))).toBeGreaterThan(
      Math.max(...cars.map((b) => b.capacity))
    );
  });

});
