import { describe, expect, it, vi } from 'vitest';
import {
  buildFeedbackPayload,
  buildGitHubIssueUrl,
  formatFeedbackText,
  submitFeedback,
} from '../../ui/feedback';
import {
  decodeSandRle,
  decodeSaveCode,
  detectInAppBrowser,
  encodeSandRle,
  encodeSaveCode,
  hasSaveChanged,
  medalRank,
  mergeSaveData,
  parseSaveData,
} from '../../ui/storage';
import {
  computeLevelScore,
  computeMedalTier,
  computeRunScore,
  GameEngine,
} from '../engine';
import {
  computeExitPathMetrics,
  easeExitProgress,
  EXIT_EASE_KNEE,
  sampleExitPose,
  sampleExitTailpipe,
} from '../exitKinematics';
import { HapticsEngine } from '../haptics';
import {
  CAMPAIGN_LEVEL_COUNT,
  getChapterMeta,
  getDailyLevel,
  getLevel,
  isDailyLevelId,
} from '../levels';
import { getColorMarkShape } from '../palette';
import {
  checkBusPath,
  classifyLength2Kinds,
  peelParkingLot,
  rebalanceAndShuffleParkedBuses,
} from '../parkingLot';
import { imageDataToSandLevel } from '../photoToLevel';
import {
  computeParkedVehicleOverlayBounds,
  computeStageExitPads,
  computeStageLayout,
  getVehicleCellGutter,
} from '../renderer';
import { SAND_HEIGHT, SAND_WIDTH, SandGrid } from '../sandGrid';
import { verifyLevelSolvable } from '../solver';
import {
  DAILY_LEVEL_ID_BASE,
  PALETTE_COUNT,
  SAVE_SCHEMA_VERSION,
  SCORE_PENALTIES,
} from '../types';
import type { Bus } from '../types';

describe('SandGrid falling-sand physics & localized sweep drain', () => {
  it('conserves grains and settles to the floor with non-empty reachability', () => {
    const cells = new Uint8Array(SAND_WIDTH * SAND_HEIGHT);
    for (let y = 10; y < 24; y++) {
      for (let x = 50; x < 90; x++) cells[y * SAND_WIDTH + x] = 1;
    }
    for (let y = SAND_HEIGHT - 16; y < SAND_HEIGHT; y++) {
      for (let x = 40; x < SAND_WIDTH - 40; x++) cells[y * SAND_WIDTH + x] = 2;
    }

    const grid = new SandGrid(SAND_WIDTH, SAND_HEIGHT, cells, 42);
    const initialTotal = grid.totalGrains();
    grid.settleCompletely(180);

    expect(grid.totalGrains()).toBe(initialTotal);
    const reachable = grid.getReachableColors();
    expect(reachable.size).toBeGreaterThan(0);
    expect(reachable.has(2)).toBe(true);
  });

  it('prevents popping upper layers until lower layers drain and drop', () => {
    const cells = new Uint8Array(SAND_WIDTH * SAND_HEIGHT);
    const botStart = SAND_HEIGHT - 12;
    const topStart = SAND_HEIGHT - 24;
    for (let y = botStart; y < SAND_HEIGHT; y++) {
      for (let x = 0; x < SAND_WIDTH; x++) cells[y * SAND_WIDTH + x] = 2;
    }
    for (let y = topStart; y < botStart; y++) {
      for (let x = 50; x < SAND_WIDTH - 50; x++) cells[y * SAND_WIDTH + x] = 1;
    }

    const grid = new SandGrid(SAND_WIDTH, SAND_HEIGHT, cells, 7);
    grid.settleCompletely(60);

    expect(grid.popReachableGrains(1, 50, 0.5)).toHaveLength(0);
    let drained = 0;
    while (true) {
      const p = grid.popReachableGrains(2, 220, 0.5);
      if (p.length === 0) break;
      drained += p.length;
      grid.settleCompletely(40);
    }
    expect(drained).toBe(12 * SAND_WIDTH);
    expect(grid.getReachableColors().has(1)).toBe(true);
    expect(grid.popReachableGrains(1, 20, 0.5).length).toBeGreaterThan(0);
  });

  it('vacuums sand locally only near the passing vehicle X coordinate', () => {
    const cells = new Uint8Array(SAND_WIDTH * SAND_HEIGHT);
    const rightStart = SAND_WIDTH - 45;
    for (let y = SAND_HEIGHT - 6; y < SAND_HEIGHT; y++) {
      for (let x = 0; x < 45; x++) cells[y * SAND_WIDTH + x] = 1;
      for (let x = rightStart; x < SAND_WIDTH; x++) cells[y * SAND_WIDTH + x] = 2;
    }
    const grid = new SandGrid(SAND_WIDTH, SAND_HEIGHT, cells, 9);

    expect(grid.popReachableGrainsNearX(2, 10, 0.15, 0.14)).toHaveLength(0);
    const popped = grid.popReachableGrainsNearX(2, 10, 0.85, 0.14);
    expect(popped).toHaveLength(10);
    for (const g of popped) {
      expect(g.x).toBeGreaterThanOrEqual(rightStart);
    }
  });

  it('keeps full-frame Level 1 and Level 2 mosaics packed edge-to-edge with zero initial slump', () => {
    for (const id of [1, 2]) {
      const level = getLevel(id);
      const grid = new SandGrid(level.width, level.height, level.sandCells, 1);
      expect(grid.totalGrains()).toBe(SAND_WIDTH * SAND_HEIGHT);
      expect(grid.stepPhysics(2)).toBe(0);
    }
  });
});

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

describe('GameEngine animations, mystery vehicles, and full sweep win', () => {
  it('supports mystery ? vehicles (never unblocked at start), reveal pop, and undo restoration', () => {
    const level = getLevel(12);
    const engine = new GameEngine(level, new HapticsEngine(false));

    const hiddenBuses = engine.parkedBuses.filter((b) => b.hidden);
    expect(hiddenBuses.length).toBeGreaterThan(0);

    // No unblocked bus should ever start hidden
    for (const hb of hiddenBuses) {
      const path = checkBusPath(hb, engine.parkedBuses, level.config.cols, level.config.rows);
      expect(path.unblocked).toBe(false);
    }

    // Dispatch unblocked buses until a hidden bus gets uncovered
    const hiddenIds = new Set(hiddenBuses.map((b) => b.id));
    let revealedId: string | null = null;
    for (let step = 0; step < level.buses.length && !revealedId; step++) {
      for (let f = 0; f < 2000; f++) {
        if (engine.getActiveRoadCount() < engine.maxRoadSlots) break;
        engine.update(0.03, f * 30);
      }
      const nextClear = engine.parkedBuses.find(
        (b) => checkBusPath(b, engine.parkedBuses, level.config.cols, level.config.rows).unblocked
      );
      if (!nextClear) break;
      expect(engine.tapBus(nextClear.id).ok).toBe(true);
      for (const hid of hiddenIds) {
        const targetNow = engine.parkedBuses.find((b) => b.id === hid);
        if (targetNow && !targetNow.hidden) {
          revealedId = hid;
          expect(engine.revealPops.some((r) => r.busId === hid)).toBe(true);
          break;
        }
      }
    }
    expect(revealedId).not.toBeNull();

    // Undo restores hidden: true cleanly
    expect(engine.undo()).toBe(true);
    expect(engine.parkedBuses.find((b) => b.id === revealedId)?.hidden).toBe(true);
  });

  it('triggers blockerNudges on blocked taps and celebrationParticles on road completion & win', () => {
    const level = getLevel(1);
    const solution = verifyLevelSolvable(
      level.sandCells,
      level.width,
      level.height,
      level.buses,
      level.config.cols,
      level.config.rows,
      5,
      300
    );
    expect(solution.solvable).toBe(true);

    const engine = new GameEngine(level, new HapticsEngine(false));

    const blockedBus = engine.parkedBuses.find(
      (b) => !checkBusPath(b, engine.parkedBuses, level.config.cols, level.config.rows).unblocked
    );
    if (blockedBus) {
      const path = checkBusPath(
        blockedBus,
        engine.parkedBuses,
        level.config.cols,
        level.config.rows
      );
      expect(engine.tapBus(blockedBus.id)).toEqual({ ok: false, reason: 'blocked' });
      expect(engine.blockedBumps.some((b) => b.busId === blockedBus.id)).toBe(true);
      if (path.blockerId) {
        expect(engine.blockerNudges.some((n) => n.busId === path.blockerId)).toBe(true);
      }
    }

    let sawPopCelebration = false;
    for (const busId of solution.moveOrder) {
      for (let f = 0; f < 4000; f++) {
        if (engine.getActiveRoadCount() < engine.maxRoadSlots) break;
        engine.update(0.03, f * 30);
        if (engine.celebrationParticles.length > 0) sawPopCelebration = true;

        const active = engine.roadVehicles.filter((v) => !v.completed);
        for (let i = 0; i < active.length; i++) {
          for (let j = i + 1; j < active.length; j++) {
            const dist = Math.abs(active[i]!.roadX - active[j]!.roadX);
            expect(dist).toBeGreaterThan(0.14);
          }
        }
      }
      expect(engine.tapBus(busId).ok).toBe(true);
    }

    for (let f = 0; f < 2400 && engine.status === 'playing'; f++) {
      engine.update(0.03, f * 30);
      if (engine.celebrationParticles.length > 0) sawPopCelebration = true;
    }

    expect(sawPopCelebration).toBe(true);
    expect(engine.sand.totalGrains()).toBe(0);
    expect(engine.status).toBe('won');
    expect(engine.celebrationParticles.length).toBeGreaterThan(0);
  });

  it('scales lot cellSize cleanly across viewports without overflowing lotFrame or clipping road lanes', () => {
    const cases = [
      { w: 390, h: 724, cols: 7, rows: 5 },
      { w: 390, h: 724, cols: 12, rows: 9 },
      { w: 390, h: 724, cols: 13, rows: 10 },
      { w: 390, h: 724, cols: 15, rows: 11 },
      { w: 390, h: 724, cols: 16, rows: 12 },
      { w: 360, h: 520, cols: 13, rows: 10 },
      { w: 360, h: 520, cols: 16, rows: 12 },
      { w: 360, h: 440, cols: 12, rows: 9 },
      { w: 440, h: 740, cols: 7, rows: 5 },
    ];

    const layouts = cases.map((c) => computeStageLayout(c.w, c.h, c.cols, c.rows, true));
    // Early 7x5 lot scales substantially larger than 12x9 Mega Lot on the same phone viewport
    expect(layouts[0]!.cellSize).toBeGreaterThanOrEqual(34);
    expect(layouts[0]!.cellSize).toBeGreaterThan(layouts[1]!.cellSize);

    for (let i = 0; i < cases.length; i++) {
      const c = cases[i]!;
      const l = layouts[i]!;
      const vehThick = Math.max(10, l.cellSize - l.gutter);
      const midRoadY = l.roadZone.y + l.roadZone.h * 0.5;

      // Grid stays strictly inside lotFrame
      expect(l.lotGridOrigin.x).toBeGreaterThanOrEqual(l.lotFrame.x);
      expect(l.lotGridOrigin.x + c.cols * l.cellSize).toBeLessThanOrEqual(
        l.lotFrame.x + l.lotFrame.w
      );
      expect(l.lotGridOrigin.y).toBeGreaterThanOrEqual(l.lotFrame.y);
      expect(l.lotGridOrigin.y + c.rows * l.cellSize).toBeLessThanOrEqual(
        l.lotFrame.y + l.lotFrame.h
      );

      // Upper and lower road lanes stay cleanly between curbs and center dashed divider
      expect(l.upperLaneY - vehThick * 0.5).toBeGreaterThanOrEqual(l.roadZone.y + l.roadCurbH);
      expect(l.upperLaneY + vehThick * 0.5).toBeLessThanOrEqual(midRoadY);
      expect(l.lowerLaneY - vehThick * 0.5).toBeGreaterThanOrEqual(midRoadY);
      expect(l.lowerLaneY + vehThick * 0.5).toBeLessThanOrEqual(
        l.roadZone.y + l.roadZone.h - l.roadCurbH
      );

      // Road count pill never overlaps vehicles in the lower passing lane
      expect(l.roadPillRect.y).toBeGreaterThanOrEqual(l.lowerLaneY + vehThick * 0.5);
    }
  });

  it('keeps North row-0 exits continuous with zero downward snap and exact tailpipe alignment', () => {
    expect(easeExitProgress(0)).toBe(0);
    expect(easeExitProgress(1)).toBe(1);
    // C1 slope continuity across EXIT_EASE_KNEE
    const eps = 1e-4;
    const slopeLeft =
      (easeExitProgress(EXIT_EASE_KNEE) - easeExitProgress(EXIT_EASE_KNEE - eps)) / eps;
    const slopeRight =
      (easeExitProgress(EXIT_EASE_KNEE + eps) - easeExitProgress(EXIT_EASE_KNEE)) / eps;
    expect(Math.abs(slopeLeft - slopeRight)).toBeLessThan(0.01);

    const gridCases = [
      { w: 390, h: 724, cols: 7, rows: 5 },
      { w: 360, h: 440, cols: 12, rows: 9 },
    ];

    for (const gc of gridCases) {
      const layout = computeStageLayout(gc.w, gc.h, gc.cols, gc.rows, false);
      const pads = computeStageExitPads(layout, gc.cols, gc.rows);

      for (const length of [2, 3] as const) {
        const bus: Bus = {
          id: `n-row0-${length}`,
          x: 0,
          y: 0,
          length,
          dir: 'N',
          color: 1,
          capacity: 200,
          kind: length === 3 ? 'bus' : 'car',
        };
        const metrics = computeExitPathMetrics(bus, gc.cols, gc.rows, pads);
        expect(metrics.d1).toBeGreaterThan(0);

        const p0 = sampleExitPose(bus, 0, gc.cols, gc.rows, pads);
        expect(p0.gx).toBeCloseTo(metrics.startGx, 6);
        expect(p0.gy).toBeCloseTo(metrics.startGy, 6);
        expect(p0.angle).toBeCloseTo(0, 6);

        let prev = p0;
        for (let step = 1; step <= 100; step++) {
          const t = step / 100;
          const cur = sampleExitPose(bus, t, gc.cols, gc.rows, pads);
          // Never snaps downward (gy must be non-increasing) and never moves right
          expect(cur.gy).toBeLessThanOrEqual(prev.gy + 1e-6);
          expect(cur.gx).toBeLessThanOrEqual(prev.gx + 1e-6);

          // Tailpipe stays locked exactly length * 0.48 cells behind vehicle center
          const tail = sampleExitTailpipe(bus, t, gc.cols, gc.rows, pads);
          const dist = Math.hypot(tail.gx - cur.gx, tail.gy - cur.gy);
          expect(dist).toBeCloseTo(length * 0.48, 5);
          prev = cur;
        }
      }
    }
  });

  it('maintains length-aware zero-overlap spacing and smooth wrapping for 6 full-length buses', () => {
    const level = getLevel(1);
    const engine = new GameEngine(level, new HapticsEngine(false));
    const layout = computeStageLayout(390, 724, 7, 5, true);
    engine.setStageMetrics(
      layout.cellSize / Math.max(160, layout.sandInner.w),
      computeStageExitPads(layout, 7, 5)
    );
    engine.useExtraSlot();
    expect(engine.maxRoadSlots).toBe(6);

    // Pick a sand color present in the upper sky (not reachable at the bottom yet)
    // so all 6 buses loop continuously without auto-completing
    const reachable = engine.sand.getReachableColors();
    const presentCounts = engine.sand.countByColor();
    const nonReachableColor =
      Number(Object.keys(presentCounts).find((c) => !reachable.has(Number(c)))) || 1;
    expect(presentCounts[nonReachableColor]).toBeGreaterThan(0);
    expect(reachable.has(nonReachableColor)).toBe(false);

    // Inject 6 non-matching 3-cell buses so all 6 loop continuously without completing
    engine.roadVehicles = [];
    for (let i = 0; i < 6; i++) {
      const bus: Bus = {
        id: `big-bus-${i}`,
        x: 0,
        y: 0,
        length: 3,
        dir: 'E',
        color: nonReachableColor,
        capacity: 500,
        kind: 'bus',
      };
      const gap = engine.getMinPairGap(bus, bus);
      engine.roadVehicles.push({
        id: bus.id,
        bus,
        roadX: -0.25 - i * gap,
        speed: 0.42,
        filled: 0,
        displayFilled: 0,
        completed: false,
        laneProgress: 0,
        vacuumTimer: 0,
        pourStrength: 0,
        pourOffsetX: 0,
        completePopTimer: 0,
        turboPuffTimer: 0,
      });
    }

    let wrapCount = 0;
    let prevFirstX = engine.roadVehicles[0]!.roadX;

    for (let f = 0; f < 600; f++) {
      engine.update(0.03, f * 30);
      const active = engine.roadVehicles.filter((v) => !v.completed);
      expect(active).toHaveLength(6);

      const firstX = active[0]!.roadX;
      if (firstX < prevFirstX - 0.5) wrapCount++;
      prevFirstX = firstX;

      for (let i = 0; i < active.length; i++) {
        for (let j = i + 1; j < active.length; j++) {
          const minReq = engine.getMinPairGap(active[i]!.bus, active[j]!.bus);
          const dist = Math.abs(active[i]!.roadX - active[j]!.roadX);
          expect(dist).toBeGreaterThanOrEqual(minReq - 1e-4);
        }
      }
    }

    // Convoy wraps smoothly across multiple full laps without stalling
    expect(wrapCount).toBeGreaterThanOrEqual(2);
  });

  it('triggers staggered shuffleTweens and restores cleanly on Undo', () => {
    const level = getLevel(4);
    const engine = new GameEngine(level, new HapticsEngine(false));
    const beforeColors = engine.parkedBuses.map((b) => b.color);

    expect(engine.useShuffle()).toBe(true);
    expect(engine.shuffleTweens).toHaveLength(engine.parkedBuses.length);

    // Advance midway through wave, then finish
    for (let f = 0; f < 25; f++) {
      engine.update(0.03, f * 30);
    }
    expect(engine.shuffleTweens).toHaveLength(0);

    // Undo restores pre-shuffle colors and clears any active tweens
    expect(engine.undo()).toBe(true);
    expect(engine.parkedBuses.map((b) => b.color)).toEqual(beforeColors);
    expect(engine.shuffleTweens).toHaveLength(0);
  });

  it('activates vertical funnel pourStrength & hopperSplashes over matching sand and relaxes slopes cleanly to rest', () => {
    // Verify shallow-slope relaxation conserves grains and settles to exact 0 moved without oscillation
    const pile = new Uint8Array(SAND_WIDTH * SAND_HEIGHT);
    for (let y = SAND_HEIGHT - 30; y < SAND_HEIGHT; y++) {
      for (let x = 70; x < 90; x++) pile[y * SAND_WIDTH + x] = 1;
    }
    const grid = new SandGrid(SAND_WIDTH, SAND_HEIGHT, pile, 99);
    const total = grid.totalGrains();
    let settled = false;
    for (let i = 0; i < 200; i++) {
      if (grid.stepPhysics(3) === 0) {
        settled = true;
        break;
      }
    }
    expect(settled).toBe(true);
    expect(grid.totalGrains()).toBe(total);

    // Verify full-frame Level 1 still has 0 movement even with substeps=3 shallow-slope rule
    const lv1 = getLevel(1);
    const fullGrid = new SandGrid(lv1.width, lv1.height, lv1.sandCells, 1);
    expect(fullGrid.stepPhysics(3)).toBe(0);

    // Verify pouring activates pourStrength, particles, and landing hopperSplashes on matching vehicle
    const engine = new GameEngine(lv1, new HapticsEngine(false));
    const reachable = engine.sand.getReachableColors();
    const matchBus = engine.parkedBuses.find(
      (b) =>
        reachable.has(b.color) &&
        checkBusPath(b, engine.parkedBuses, lv1.config.cols, lv1.config.rows).unblocked
    );
    expect(matchBus).toBeDefined();
    expect(engine.tapBus(matchBus!.id).ok).toBe(true);

    let sawPour = false;
    let sawSplash = false;
    for (let f = 0; f < 260; f++) {
      engine.update(0.03, f * 30);
      if (engine.roadVehicles.some((v) => v.pourStrength > 0.2)) sawPour = true;
      if (engine.hopperSplashes.length > 0) sawSplash = true;
    }
    expect(sawPour).toBe(true);
    expect(sawSplash).toBe(true);
    // Remaining avalanches settle cleanly to rest without losing grains
    const grainsBeforeSettle = engine.sand.getTotalGrainsFast();
    let settledAfterPour = false;
    for (let f = 0; f < 600; f++) {
      if (engine.sand.stepPhysics(4) === 0) {
        settledAfterPour = true;
        break;
      }
    }
    expect(settledAfterPour).toBe(true);
    expect(engine.sand.getTotalGrainsFast()).toBe(grainsBeforeSettle);
    expect(engine.sand.totalGrains()).toBe(grainsBeforeSettle);
  });

  it('keeps falling columns packed without tearing, blocks corner tunneling, forms ~60-65° sticky kinetic dunes, and tightens pour dispersion', () => {
    // 1. Zero mid-air column tearing: contiguous 20-grain vertical column stays 100% intact across falls
    const colFallCells = new Uint8Array(SAND_WIDTH * SAND_HEIGHT);
    for (let y = 40; y < 60; y++) {
      colFallCells[y * SAND_WIDTH + 80] = 2;
    }
    const fallGrid = new SandGrid(SAND_WIDTH, SAND_HEIGHT, colFallCells, 11);
    for (let step = 0; step < 5; step++) {
      fallGrid.stepPhysics(4);
      expect(fallGrid.totalGrains()).toBe(20);
      let minY = SAND_HEIGHT;
      let maxY = -1;
      for (let y = 0; y < SAND_HEIGHT; y++) {
        if (fallGrid.cells[y * SAND_WIDTH + 80] === 2) {
          minY = Math.min(minY, y);
          maxY = Math.max(maxY, y);
        }
      }
      expect(maxY - minY + 1).toBe(20);
    }

    // 2. Zero diagonal corner-tunneling across a blocked horizontal neighbor
    const tunnelCells = new Uint8Array(SAND_WIDTH * SAND_HEIGHT);
    tunnelCells[(SAND_HEIGHT - 2) * SAND_WIDTH + (SAND_WIDTH - 2)] = 1;
    tunnelCells[(SAND_HEIGHT - 2) * SAND_WIDTH + (SAND_WIDTH - 1)] = 2;
    tunnelCells[(SAND_HEIGHT - 1) * SAND_WIDTH + (SAND_WIDTH - 1)] = 1;
    const tunnelGrid = new SandGrid(SAND_WIDTH, SAND_HEIGHT, tunnelCells, 22);
    tunnelGrid.stepPhysics(1);
    expect(tunnelGrid.cells[(SAND_HEIGHT - 1) * SAND_WIDTH + (SAND_WIDTH - 2)]).toBe(1);
    expect(tunnelGrid.cells[(SAND_HEIGHT - 2) * SAND_WIDTH + (SAND_WIDTH - 1)]).toBe(2);

    // 3. Cohesive ~60–65° sticky kinetic repose (wider than the 8px column, steeper than runny ~45° dunes)
    const colCells = new Uint8Array(SAND_WIDTH * SAND_HEIGHT);
    for (let y = SAND_HEIGHT - 24; y < SAND_HEIGHT; y++) {
      for (let x = 76; x < 84; x++) colCells[y * SAND_WIDTH + x] = 3;
    }
    const duneGrid = new SandGrid(SAND_WIDTH, SAND_HEIGHT, colCells, 33);
    const duneTotal = duneGrid.totalGrains();
    let duneSettled = false;
    for (let i = 0; i < 400; i++) {
      if (duneGrid.stepPhysics(4) === 0) {
        duneSettled = true;
        break;
      }
    }
    expect(duneSettled).toBe(true);
    expect(duneGrid.totalGrains()).toBe(duneTotal);

    let minFloorX = SAND_WIDTH;
    let maxFloorX = -1;
    for (let x = 0; x < SAND_WIDTH; x++) {
      if (duneGrid.cells[(SAND_HEIGHT - 1) * SAND_WIDTH + x]! > 0) {
        minFloorX = Math.min(minFloorX, x);
        maxFloorX = Math.max(maxFloorX, x);
      }
    }
    let peakY = SAND_HEIGHT;
    for (let y = 0; y < SAND_HEIGHT; y++) {
      for (let x = 0; x < SAND_WIDTH; x++) {
        if (duneGrid.cells[y * SAND_WIDTH + x]! > 0) {
          peakY = Math.min(peakY, y);
        }
      }
    }
    const baseWidth = maxFloorX - minFloorX + 1;
    const duneHeight = SAND_HEIGHT - peakY;
    expect(baseWidth).toBeGreaterThan(8);
    expect(baseWidth).toBeGreaterThanOrEqual(Math.round(duneHeight * 0.85));
    expect(baseWidth).toBeLessThanOrEqual(Math.round(duneHeight * 1.5));

    // 4. Floor-lip hourglass drain prioritizes bottom floor row across spout before upper rows
    const spoutCells = new Uint8Array(SAND_WIDTH * SAND_HEIGHT);
    const cx = Math.floor(SAND_WIDTH * 0.5);
    for (let y = SAND_HEIGHT - 6; y < SAND_HEIGHT; y++) {
      for (let x = cx - 10; x <= cx + 10; x++) spoutCells[y * SAND_WIDTH + x] = 1;
    }
    const spoutGrid = new SandGrid(SAND_WIDTH, SAND_HEIGHT, spoutCells, 55);
    const popped = spoutGrid.popReachableGrainsNearX(1, 21, 0.5, 0.08);
    expect(popped).toHaveLength(21);
    for (const g of popped) {
      expect(g.y).toBeGreaterThanOrEqual(SAND_HEIGHT - 2);
    }

    // 5. Tight pour particle & splash dispersion during active Level 1 pouring
    const lv1 = getLevel(1);
    const pourEngine = new GameEngine(lv1, new HapticsEngine(false));
    const reachable = pourEngine.sand.getReachableColors();
    const matchBus = pourEngine.parkedBuses.find(
      (b) =>
        reachable.has(b.color) &&
        checkBusPath(b, pourEngine.parkedBuses, lv1.config.cols, lv1.config.rows).unblocked
    );
    expect(matchBus).toBeDefined();
    expect(pourEngine.tapBus(matchBus!.id).ok).toBe(true);

    let checkedParticles = 0;
    let checkedSplashes = 0;
    for (let f = 0; f < 260; f++) {
      pourEngine.update(0.03, f * 30);
      for (const pt of pourEngine.particles) {
        const tv = pourEngine.roadVehicles.find((v) => v.id === pt.targetVehicleId);
        const hopperCenter = tv
          ? Math.max(0, Math.min(1, pourEngine.getVehicleHopperCenterRoadX(tv)))
          : pt.fallbackTx;
        expect(Math.abs(pt.sx - hopperCenter)).toBeLessThanOrEqual(0.06);
        expect(Math.abs(pt.arcOffset)).toBeLessThanOrEqual(1.0);
        checkedParticles++;
      }
      for (const sp of pourEngine.hopperSplashes) {
        expect(Math.hypot(sp.vx, sp.vy)).toBeLessThanOrEqual(16);
        checkedSplashes++;
      }
    }
    expect(checkedParticles).toBeGreaterThan(0);
    expect(checkedSplashes).toBeGreaterThan(0);
  });

  it('scores 100 Gold with 0 assists, deducts slot/assist penalties, and never launders Undo', () => {
    expect(computeLevelScore(0)).toEqual({
      score: 100,
      perfect: true,
      extraSlotsUsed: 0,
      medal: 'gold',
      assists: { extraSlots: 0, lifts: 0, shuffles: 0, undos: 0 },
    });
    expect(computeLevelScore(1)).toEqual({
      score: 75,
      perfect: false,
      extraSlotsUsed: 1,
      medal: 'bronze',
      assists: { extraSlots: 1, lifts: 0, shuffles: 0, undos: 0 },
    });
    expect(computeLevelScore(2)).toEqual({
      score: 50,
      perfect: false,
      extraSlotsUsed: 2,
      medal: 'bronze',
      assists: { extraSlots: 2, lifts: 0, shuffles: 0, undos: 0 },
    });

    // Standard 5-slot level: 5 -> 6 -> 7 max
    const lv1 = getLevel(1);
    const engine = new GameEngine(lv1, new HapticsEngine(false));
    expect(engine.maxRoadSlots).toBe(5);
    expect(engine.getLevelScore().score).toBe(100);
    expect(engine.getLevelScore().medal).toBe('gold');

    expect(engine.useExtraSlot()).toBe(true);
    expect(engine.maxRoadSlots).toBe(6);
    expect(engine.getLevelScore().score).toBe(75);
    expect(engine.getLevelScore().perfect).toBe(false);

    expect(engine.useExtraSlot()).toBe(true);
    expect(engine.maxRoadSlots).toBe(7);
    expect(engine.getLevelScore().score).toBe(50);
    expect(engine.useExtraSlot()).toBe(false);

    // Undo restores road slot count but NEVER launders assists.extraSlots, assists.undos, or Gold eligibility
    expect(engine.undo()).toBe(true);
    expect(engine.maxRoadSlots).toBe(6);
    expect(engine.assists).toEqual({ extraSlots: 2, lifts: 0, shuffles: 0, undos: 1 });
    expect(engine.getLevelScore().score).toBe(
      100 - 2 * SCORE_PENALTIES.extraSlot - SCORE_PENALTIES.undo
    );
    expect(engine.getLevelScore().medal).toBe('bronze');

    expect(engine.undo()).toBe(true);
    expect(engine.maxRoadSlots).toBe(5);
    expect(engine.assists).toEqual({ extraSlots: 2, lifts: 0, shuffles: 0, undos: 2 });
    expect(engine.getLevelScore().score).toBe(
      100 - 2 * SCORE_PENALTIES.extraSlot - 2 * SCORE_PENALTIES.undo
    );
    expect(engine.getLevelScore().perfect).toBe(false);
    expect(engine.getLevelScore().medal).toBe('bronze');

    // 4-slot Master stage expands 4 -> 5 -> 6 max and triggers snap animations on tap
    const lv37 = getLevel(37);
    const masterEngine = new GameEngine(lv37, new HapticsEngine(false));
    expect(masterEngine.maxRoadSlots).toBe(4);
    expect(masterEngine.useExtraSlot()).toBe(true);
    expect(masterEngine.maxRoadSlots).toBe(5);
    expect(masterEngine.useExtraSlot()).toBe(true);
    expect(masterEngine.maxRoadSlots).toBe(6);
    expect(masterEngine.useExtraSlot()).toBe(false);

    const clearBus = masterEngine.parkedBuses.find(
      (b) => checkBusPath(b, masterEngine.parkedBuses, lv37.config.cols, lv37.config.rows).unblocked
    );
    expect(clearBus).toBeDefined();
    expect(masterEngine.tapBus(clearBus!.id).ok).toBe(true);
    expect(masterEngine.vacatedBays).toHaveLength(1);
    expect(masterEngine.exhaustPuffs.length).toBeGreaterThanOrEqual(1);
  });

  it('drives lotIntroTimer, roadPillShakeTimer, roadPillPopTimer, and winFlashTimer cleanly', () => {
    const lv1 = getLevel(1);
    const engine = new GameEngine(lv1, new HapticsEngine(false));
    expect(engine.lotIntroTimer).toBe(0);
    engine.update(0.04, 40);
    expect(engine.lotIntroTimer).toBeGreaterThan(0);

    // Extra slot pop
    expect(engine.useExtraSlot()).toBe(true);
    expect(engine.roadPillPopTimer).toBeGreaterThan(0);

    // Fill road to trigger road_full shake
    while (engine.getActiveRoadCount() < engine.maxRoadSlots) {
      const b = engine.parkedBuses.find(
        (bus) => checkBusPath(bus, engine.parkedBuses, lv1.config.cols, lv1.config.rows).unblocked
      );
      if (!b) break;
      expect(engine.tapBus(b.id).ok).toBe(true);
    }
    const anyParked = engine.parkedBuses[0]!;
    expect(engine.tapBus(anyParked.id)).toEqual({ ok: false, reason: 'road_full' });
    expect(engine.roadPillShakeTimer).toBeGreaterThan(0);

    // Undo skips lot intro replay
    expect(engine.undo()).toBe(true);
    expect(engine.lotIntroTimer).toBeGreaterThanOrEqual(99);
    expect(engine.roadPillShakeTimer).toBe(0);
  });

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
    const lv1 = getLevel(1);
    const rle1 = encodeSandRle(lv1.sandCells);
    expect(rle1.length).toBeLessThan(100_000);
    const decoded1 = decodeSandRle(rle1, lv1.width * lv1.height);
    expect(decoded1).not.toBeNull();
    expect(Array.from(decoded1!)).toEqual(Array.from(lv1.sandCells));

    const lv63 = getLevel(63);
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
    const resumed = new GameEngine(getLevel(1), new HapticsEngine(false));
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

  it('keeps exact 60Hz/120Hz/144Hz full-engine parity, carves parabolic hourglass spouts, and dithers Photo Mode gradients', () => {
    // 1. Exact fixed-120Hz parity across 60Hz, 120Hz, and 144Hz over 2.5s elapsed time
    const lv1 = getLevel(1);
    const engine60 = new GameEngine(lv1, new HapticsEngine(false));
    const engine120 = new GameEngine(lv1, new HapticsEngine(false));
    const engine144 = new GameEngine(lv1, new HapticsEngine(false));
    const reachable = engine60.sand.getReachableColors();
    const targetBus = engine60.parkedBuses.find(
      (b) =>
        reachable.has(b.color) &&
        checkBusPath(b, engine60.parkedBuses, lv1.config.cols, lv1.config.rows).unblocked
    );
    expect(targetBus).toBeDefined();
    expect(engine60.tapBus(targetBus!.id).ok).toBe(true);
    expect(engine120.tapBus(targetBus!.id).ok).toBe(true);
    expect(engine144.tapBus(targetBus!.id).ok).toBe(true);

    for (let f = 0; f < 150; f++) {
      engine60.update(1 / 60, (f * 1000) / 60);
    }
    for (let f = 0; f < 300; f++) {
      engine120.update(1 / 120, (f * 1000) / 120);
    }
    for (let f = 0; f < 360; f++) {
      engine144.update(1 / 144, (f * 1000) / 144);
    }

    const drained60 = engine60.initialGrains - engine60.sand.getTotalGrainsFast();
    const drained120 = engine120.initialGrains - engine120.sand.getTotalGrainsFast();
    const drained144 = engine144.initialGrains - engine144.sand.getTotalGrainsFast();
    expect(drained60).toBeGreaterThan(200);
    expect(drained60).toBe(drained120);
    expect(drained60).toBe(drained144);
    expect(engine60.roadVehicles[0]?.filled).toBe(engine120.roadVehicles[0]?.filled);
    expect(engine60.roadVehicles[0]?.filled).toBe(engine144.roadVehicles[0]?.filled);
    expect(engine60.roadVehicles[0]?.roadX).toBeCloseTo(engine120.roadVehicles[0]?.roadX ?? -99, 6);
    expect(engine60.roadVehicles[0]?.roadX).toBeCloseTo(engine144.roadVehicles[0]?.roadX ?? -99, 6);

    // 2. Parabolic hourglass spout carves deeper at center than shoulders and carries valid mineral shade
    const block = new Uint8Array(SAND_WIDTH * SAND_HEIGHT);
    const cx = Math.floor(SAND_WIDTH * 0.5);
    for (let y = SAND_HEIGHT - 10; y < SAND_HEIGHT; y++) {
      for (let x = cx - 22; x <= cx + 22; x++) block[y * SAND_WIDTH + x] = 2;
    }
    const funnelGrid = new SandGrid(SAND_WIDTH, SAND_HEIGHT, block, 77);
    const popped = funnelGrid.popReachableGrainsNearX(2, 95, 0.5, 0.08);
    expect(popped).toHaveLength(95);
    let minCenterY = SAND_HEIGHT;
    let minShoulderY = SAND_HEIGHT;
    for (const g of popped) {
      expect(g.shade).toBeGreaterThanOrEqual(-34);
      expect(g.shade).toBeLessThanOrEqual(34);
      if (Math.abs(g.x - cx) <= 2) minCenterY = Math.min(minCenterY, g.y);
      if (Math.abs(g.x - cx) >= 13) minShoulderY = Math.min(minShoulderY, g.y);
    }
    expect(minCenterY).toBeLessThan(minShoulderY);

    // 3. Tall pillar settles cleanly to 0 moved with zero-mean facet tumbling (no uniform white-streak shift)
    const pillar = new Uint8Array(SAND_WIDTH * SAND_HEIGHT);
    for (let y = SAND_HEIGHT - 36; y < SAND_HEIGHT; y++) {
      for (let x = 157; x < 163; x++) pillar[y * SAND_WIDTH + x] = 4;
    }
    const pillarGrid = new SandGrid(SAND_WIDTH, SAND_HEIGHT, pillar, 88);
    const beforeCount = pillarGrid.totalGrains();
    let sumBefore = 0;
    for (let i = 0; i < pillarGrid.cells.length; i++) {
      if (pillarGrid.cells[i]! > 0) sumBefore += pillarGrid.shade[i]!;
    }
    let settled = false;
    for (let i = 0; i < 240; i++) {
      if (pillarGrid.stepPhysics(4) === 0) {
        settled = true;
        break;
      }
    }
    expect(settled).toBe(true);
    expect(pillarGrid.totalGrains()).toBe(beforeCount);
    let sumAfter = 0;
    for (let i = 0; i < pillarGrid.cells.length; i++) {
      if (pillarGrid.cells[i]! > 0) sumAfter += pillarGrid.shade[i]!;
    }
    const meanShift = Math.abs(sumAfter / beforeCount - sumBefore / beforeCount);
    expect(meanShift).toBeLessThan(3.5);

    // 4. Photo Mode organic grain dithering blends smooth gradients while preserving 0-booster solvability
    const gw = 160;
    const gh = 124;
    const gradData = new Uint8ClampedArray(gw * gh * 4);
    for (let y = 0; y < gh; y++) {
      const t = y / (gh - 1);
      for (let x = 0; x < gw; x++) {
        const i = (y * gw + x) * 4;
        gradData[i] = Math.round(224 * (1 - t) + 46 * t);
        gradData[i + 1] = Math.round(82 * (1 - t) + 116 * t);
        gradData[i + 2] = Math.round(75 * (1 - t) + 192 * t);
        gradData[i + 3] = 255;
      }
    }
    const photoLevel = imageDataToSandLevel(
      { width: gw, height: gh, data: gradData },
      3,
      'casual',
      'Gradient Sky'
    );
    // Count horizontal color transitions across the middle band — dithering creates organic granular transitions
    let transitions = 0;
    for (let y = 40; y < SAND_HEIGHT - 40; y++) {
      const row = y * SAND_WIDTH;
      for (let x = 1; x < SAND_WIDTH; x++) {
        if (photoLevel.sandCells[row + x] !== photoLevel.sandCells[row + x - 1]) {
          transitions++;
        }
      }
    }
    expect(transitions).toBeGreaterThan(200);
    const photoCheck = verifyLevelSolvable(
      photoLevel.sandCells,
      photoLevel.width,
      photoLevel.height,
      photoLevel.buses,
      photoLevel.config.cols,
      photoLevel.config.rows,
      5,
      300
    );
    expect(photoCheck.solvable).toBe(true);
  });
});

describe('Wave 1+2 regressions, adversarial bounds, and competitive foundation', () => {
  it('rebalances Shuffle strictly within length tiers on #45 and #81', () => {
    for (const id of [45, 81]) {
      const level = getLevel(id);
      const needed: Record<number, number> = {};
      for (const b of level.buses) needed[b.color] = (needed[b.color] ?? 0) + b.capacity;
      const shuffled = rebalanceAndShuffleParkedBuses(
        level.buses,
        needed,
        level.config.cols,
        level.config.rows,
        new Set([1, 2, 3, 4, 5, 6, 7]),
        id * 97 + 13
      );
      const after: Record<number, number> = {};
      for (const b of shuffled) after[b.color] = (after[b.color] ?? 0) + b.capacity;
      expect(after).toEqual(needed);

      const cars = shuffled.filter((b) => b.kind === 'car');
      const pickups = shuffled.filter((b) => b.kind === 'pickup');
      const buses = shuffled.filter((b) => b.kind === 'bus');
      if (cars.length > 0 && pickups.length > 0) {
        expect(Math.min(...pickups.map((b) => b.capacity))).toBeGreaterThanOrEqual(
          Math.max(...cars.map((b) => b.capacity))
        );
      }
      if (pickups.length > 0 && buses.length > 0) {
        expect(Math.min(...buses.map((b) => b.capacity))).toBeGreaterThanOrEqual(
          Math.max(...pickups.map((b) => b.capacity))
        );
      }
    }
  });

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

  it('prevents cross-color Mullins bleed, keeps incremental counts exact, and compacts undo snapshots', () => {
    // 1. Vertical stripe void: Mullins diffusion must never pull foreign color across the boundary
    const w = 40;
    const h = 40;
    const stripe = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        stripe[y * w + x] = x < 20 ? 1 : 2;
      }
    }
    // Carve 1-cell cavity at column 19 bottom (blocks 45° side-slide so only Mullins could cross seam)
    stripe[(h - 1) * w + 19] = 0;
    const g = new SandGrid(w, h, stripe, 7);
    g.stepPhysics(40);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < 20; x++) {
        const c = g.cells[y * w + x]!;
        expect(c === 0 || c === 1).toBe(true);
      }
      for (let x = 20; x < w; x++) {
        expect(g.cells[y * w + x]).toBe(2);
      }
    }

    // 2. Spire rounding conserves mass symmetrically across mirrored towers
    const spire = new Uint8Array(60 * 30);
    for (let y = 20; y < 30; y++) {
      spire[y * 60 + 15] = 3;
      spire[y * 60 + 44] = 3;
    }
    const sg = new SandGrid(60, 30, spire, 19);
    sg.settleCompletely(100);
    expect(sg.getTotalGrainsFast()).toBe(20);
    expect(sg.totalGrains()).toBe(20);

    // 3. Incremental color counts + compact RLE undo snapshot (< 16 KB on Level 1)
    const lv1 = getLevel(1);
    const grid = new SandGrid(lv1.width, lv1.height, lv1.sandCells, 42);
    const snap = grid.exportCompactSnapshot();
    expect(snap.cellsRle.byteLength).toBeLessThan(16_384);

    const midFloorColor =
      lv1.sandCells[(lv1.height - 1) * lv1.width + Math.floor(lv1.width * 0.5)]!;
    const popped = grid.popReachableGrainsNearX(midFloorColor, 120, 0.5, 0.1);
    expect(popped.length).toBeGreaterThan(0);
    expect(grid.getTotalGrainsFast()).toBe(grid.totalGrains());
    const fullCounts = grid.countByColor();
    for (let c = 1; c <= PALETTE_COUNT; c++) {
      expect(grid.getColorCount(c)).toBe(fullCounts[c] ?? 0);
    }

    grid.restoreCompactSnapshot(snap);
    expect(Array.from(grid.cells)).toEqual(Array.from(lv1.sandCells));
    expect(grid.getTotalGrainsFast()).toBe(lv1.width * lv1.height);
    grid.clear();
    expect(grid.getTotalGrainsFast()).toBe(0);
    expect(grid.totalGrains()).toBe(0);
  });

  it('enforces Ironman mode, Lift + non-laundering Undo, deterministic Shuffle, gridlock, and restoreRunState validation', () => {
    const lv1 = getLevel(1);
    // Ironman: -1 slot (floor 3), 0 boosters, Undo/Lift/Shuffle/ExtraSlot disabled
    const iron = new GameEngine(lv1, new HapticsEngine(false), { ironman: true });
    expect(iron.ironman).toBe(true);
    expect(iron.maxRoadSlots).toBe(Math.max(3, lv1.config.maxDockSlots - 1));
    expect(iron.boosters).toEqual({ lift: 0, extraSlot: 0, shuffle: 0 });
    expect(iron.useExtraSlot()).toBe(false);
    expect(iron.toggleLiftMode()).toBe(false);
    expect(iron.useShuffle()).toBe(false);
    const firstClear = iron.parkedBuses.find(
      (b) => checkBusPath(b, iron.parkedBuses, lv1.config.cols, lv1.config.rows).unblocked
    )!;
    expect(iron.tapBus(firstClear.id).ok).toBe(true);
    expect(iron.undo()).toBe(false);

    // 4-slot level in Ironman drops to floor 3
    const lv37Iron = new GameEngine(getLevel(37), new HapticsEngine(false), { ironman: true });
    expect(lv37Iron.maxRoadSlots).toBe(3);

    // Lift on a blocked bus + Undo preserves elapsedSeconds, assists.lifts & assists.undos
    const liftEngine = new GameEngine(lv1, new HapticsEngine(false));
    const blocked = liftEngine.parkedBuses.find(
      (b) => !checkBusPath(b, liftEngine.parkedBuses, lv1.config.cols, lv1.config.rows).unblocked
    )!;
    liftEngine.update(0.05, 50);
    liftEngine.update(0.05, 100);
    const elapsedBeforeUndo = liftEngine.elapsedSeconds;
    expect(liftEngine.toggleLiftMode()).toBe(true);
    expect(liftEngine.tapBus(blocked.id).ok).toBe(true);
    expect(liftEngine.boosters.lift).toBe(1);
    expect(liftEngine.assists.lifts).toBe(1);
    expect(liftEngine.undo()).toBe(true);
    expect(liftEngine.boosters.lift).toBe(2);
    expect(liftEngine.elapsedSeconds).toBeCloseTo(elapsedBeforeUndo, 6);
    expect(liftEngine.assists.lifts).toBe(1);
    expect(liftEngine.assists.undos).toBe(1);
    expect(liftEngine.getLevelScore().medal).toBe('bronze');

    // Deterministic Shuffle across two fresh engines
    const s1 = new GameEngine(getLevel(4), new HapticsEngine(false));
    const s2 = new GameEngine(getLevel(4), new HapticsEngine(false));
    expect(s1.useShuffle()).toBe(true);
    expect(s2.useShuffle()).toBe(true);
    expect(s1.parkedBuses).toEqual(s2.parkedBuses);

    // Compute score & medal boundaries
    expect(computeRunScore({ extraSlots: 5, lifts: 5, shuffles: 5, undos: 5 })).toBe(
      SCORE_PENALTIES.minScore
    );
    expect(computeMedalTier({}, 0)).toBe('gold');
    expect(computeMedalTier({}, 1)).toBe('silver');
    expect(computeMedalTier({ undos: 1 }, 0)).toBe('silver');
    expect(computeMedalTier({ undos: 2 }, 0)).toBe('bronze');
    expect(computeMedalTier({ extraSlots: 1 }, 0)).toBe('bronze');

    // Gridlock 1: all-parked pinwheel deadlock
    const pinLevel = {
      ...lv1,
      id: 999999,
      config: { cols: 5, rows: 5, colorCount: 4, maxDockSlots: 5 },
      buses: [
        { id: 'n', x: 1, y: 1, length: 2 as const, dir: 'E' as const, color: 1, capacity: 100, kind: 'car' as const },
        { id: 'e', x: 3, y: 1, length: 2 as const, dir: 'S' as const, color: 2, capacity: 100, kind: 'car' as const },
        { id: 's', x: 2, y: 3, length: 2 as const, dir: 'W' as const, color: 3, capacity: 100, kind: 'car' as const },
        { id: 'w', x: 1, y: 2, length: 2 as const, dir: 'N' as const, color: 4, capacity: 100, kind: 'car' as const },
      ],
    };
    const pinEngine = new GameEngine(pinLevel, new HapticsEngine(false));
    for (let f = 0; f < 160 && pinEngine.status === 'playing'; f++) {
      pinEngine.update(0.05, f * 50);
    }
    expect(pinEngine.status).toBe('gridlocked');

    // restoreRunState rejects wrong levelId / bad bus items and clamps NaN / negatives / over-cap slots
    const validEngine = new GameEngine(lv1, new HapticsEngine(false));
    expect(validEngine.tapBus(firstClear.id).ok).toBe(true);
    const validSnap = validEngine.exportRunState()!;
    const fresh = new GameEngine(lv1, new HapticsEngine(false));
    expect(fresh.restoreRunState({ ...validSnap, levelId: 2 })).toBe(false);
    expect(
      fresh.restoreRunState({
        ...validSnap,
        parkedBuses: [{ ...validSnap.parkedBuses[0]!, color: 99 }],
      })
    ).toBe(false);
    expect(fresh.restoreRunState({ ...validSnap, elapsedSeconds: Number.NaN })).toBe(true);
    expect(fresh.elapsedSeconds).toBe(0);
    expect(
      fresh.restoreRunState({
        ...validSnap,
        maxRoadSlots: validEngine.baseRoadSlots + 3,
        boosters: { lift: -1, extraSlot: 2, shuffle: 2 },
      })
    ).toBe(true);
    expect(fresh.maxRoadSlots).toBe(validEngine.baseRoadSlots + 2);
    expect(fresh.boosters.lift).toBe(0);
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

  it('enforces sticky kinetic sand cohesion, steep ~2:1 cliffs, viscous slump, and exact fixed-point convergence', () => {
    // 1. Cohesive same-color 2:1 step stays locked (does not melt flat to 45°)
    const cliffW = 40;
    const cliffH = 24;
    const cliffCells = new Uint8Array(cliffW * cliffH);
    for (let y = cliffH - 6; y < cliffH; y++) {
      for (let x = 10; x < 18; x++) cliffCells[y * cliffW + x] = 2;
    }
    // Single stair step (1-row rise, 1-row open diagonal): same-color clinging grain must NOT slide
    cliffCells[(cliffH - 1) * cliffW + 18] = 2;
    const cliffGrid = new SandGrid(cliffW, cliffH, cliffCells, 7);
    const cliffBefore = new Uint8Array(cliffGrid.cells);
    // Test a 2-high same-color wall next to a 1-high step (1-row diagonal drop only, no 2-row drop)
    const wallCells = new Uint8Array(cliffW * cliffH);
    for (let y = cliffH - 2; y < cliffH; y++) wallCells[y * cliffW + 15] = 2;
    wallCells[(cliffH - 1) * cliffW + 16] = 2;
    const wallGrid = new SandGrid(cliffW, cliffH, wallCells, 7);
    expect(wallGrid.stepPhysics(10)).toBe(0);
    expect(wallGrid.cells[(cliffH - 2) * cliffW + 15]).toBe(2);

    // 2. Isolated non-clinging foreign grain perched on a different color still slides at 45°
    const isoCells = new Uint8Array(cliffW * cliffH);
    isoCells[(cliffH - 2) * cliffW + 15] = 1;
    isoCells[(cliffH - 1) * cliffW + 15] = 2;
    const isoGrid = new SandGrid(cliffW, cliffH, isoCells, 7);
    isoGrid.stepPhysics(10);
    expect(isoGrid.cells[(cliffH - 2) * cliffW + 15]).toBe(0);
    expect(isoGrid.cells[(cliffH - 1) * cliffW + 14] === 1 || isoGrid.cells[(cliffH - 1) * cliffW + 16] === 1).toBe(true);
    expect(cliffGrid.totalGrains()).toBe(cliffBefore.filter((v) => v > 0).length);

    // 3. Viscous visual diagonal slump moves slower per substep than deterministic vertical fall
    const visCells = new Uint8Array(80 * 40);
    for (let y = 30; y < 40; y++) {
      for (let x = 35; x < 45; x++) visCells[y * 80 + x] = 3;
    }
    const visGrid = new SandGrid(80, 40, visCells, 11, true);
    const geomGrid = new SandGrid(80, 40, visCells, 11, false);
    const visStep1 = visGrid.stepPhysics(1, true);
    const geomStep1 = geomGrid.stepPhysics(1, false);
    expect(visStep1).toBeLessThanOrEqual(geomStep1);
    const massBefore = visGrid.totalGrains();
    let visSettled = false;
    for (let i = 0; i < 400; i++) {
      if (visGrid.stepPhysics(2, true) === 0) {
        visSettled = true;
        break;
      }
    }
    expect(visSettled).toBe(true);
    expect(visGrid.totalGrains()).toBe(massBefore);

    // 4. Vertical color boundary stays strictly bleed-free during sticky slump
    const seamCells = new Uint8Array(40 * 30);
    for (let y = 0; y < 30; y++) {
      for (let x = 0; x < 40; x++) seamCells[y * 40 + x] = x < 20 ? 1 : 2;
    }
    seamCells[29 * 40 + 19] = 0;
    const seamGrid = new SandGrid(40, 30, seamCells, 19);
    seamGrid.stepPhysics(40);
    for (let y = 0; y < 30; y++) {
      for (let x = 0; x < 20; x++) {
        const c = seamGrid.cells[y * 40 + x]!;
        expect(c === 0 || c === 1).toBe(true);
      }
      for (let x = 20; x < 40; x++) {
        expect(seamGrid.cells[y * 40 + x]).toBe(2);
      }
    }
  });

  it('fires iOS switch fallback on unblock/reveal, deduplicates direct touch, and keeps background cues silent', () => {
    const clickSpy = vi.fn();
    const fakeLabel = { click: clickSpy } as unknown as HTMLLabelElement;
    const fakeInput = {
      type: '',
      id: '',
      tabIndex: 0,
      setAttribute: vi.fn(),
    };
    const fakeWrap = {
      style: { cssText: '' },
      setAttribute: vi.fn(),
      appendChild: vi.fn(),
    };
    const fakeBody = {
      contains: () => true,
      appendChild: vi.fn(),
    };
    const origDocument = globalThis.document;
    const origNavigator = globalThis.navigator;

    vi.stubGlobal('document', {
      body: fakeBody,
      getElementById: () => fakeInput,
      querySelector: () => fakeLabel,
      createElement: (tag: string) =>
        tag === 'label' ? fakeLabel : tag === 'input' ? fakeInput : fakeWrap,
    });
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X)',
      platform: 'iPhone',
      maxTouchPoints: 5,
    });

    try {
      const h = new HapticsEngine(true, true);
      expect(h.isSupported()).toBe(false);
      expect(h.isIosSwitchFallbackActive()).toBe(true);
      expect(h.isLikelyIosTouch()).toBe(true);

      // Previously suppressed unblock/reveal now fire iOS switch fallback
      h.unblockChime();
      h.revealPop();
      expect(clickSpy).toHaveBeenCalledTimes(2);

      // Direct-touch switch tap suppresses duplicate programmatic label.click() within 250ms
      clickSpy.mockClear();
      h.markDirectIosTouchHandled(Date.now());
      h.tapDispatch();
      expect(clickSpy).not.toHaveBeenCalled();

      // Pending pointerdown tap flushes cleanly on trusted click
      clickSpy.mockClear();
      h.markDirectIosTouchHandled(Date.now() - 1000);
      h.tapDispatch();
      expect(clickSpy).toHaveBeenCalledTimes(1);
      h.flushPendingIosClickTap();
      expect(clickSpy).toHaveBeenCalledTimes(2);

      // Background cues remain strictly silent on iOS fallback
      clickSpy.mockClear();
      h.sandTick(1000, 0.5);
      h.busFull();
      h.levelWin();
      expect(clickSpy).not.toHaveBeenCalled();
    } finally {
      vi.stubGlobal('document', origDocument);
      vi.stubGlobal('navigator', origNavigator);
    }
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

  it('prevents non-canvas click taps from leaving a phantom pendingClickTap and gates test haptic availability', () => {
    const clickSpy = vi.fn();
    const fakeWrap = { style: { cssText: '' }, setAttribute: vi.fn(), appendChild: vi.fn() };
    const fakeInput = {
      type: '',
      id: '',
      tabIndex: 0,
      setAttribute: vi.fn(),
    };
    const fakeLabel = { htmlFor: '', setAttribute: vi.fn(), click: clickSpy };
    const fakeBody = { contains: () => true, appendChild: vi.fn() };
    const origDocument = globalThis.document;
    const origNavigator = globalThis.navigator;
    vi.stubGlobal('document', {
      body: fakeBody,
      getElementById: () => fakeInput,
      querySelector: () => fakeLabel,
      createElement: (tag: string) =>
        tag === 'label' ? fakeLabel : tag === 'input' ? fakeInput : fakeWrap,
    });
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X)',
      platform: 'iPhone',
      maxTouchPoints: 5,
    });

    try {
      const h = new HapticsEngine(true, true);
      expect(h.canTestTapHaptic()).toBe(true);

      // Non-canvas click (e.g. btnRestart) fires immediately without queuing a phantom canvas click tap
      h.tapClick();
      expect(clickSpy).toHaveBeenCalledTimes(1);
      h.flushPendingIosClickTap();
      expect(clickSpy).toHaveBeenCalledTimes(1);

      // Direct-touch dedup still suppresses duplicate overlaid button click
      clickSpy.mockClear();
      h.markDirectIosTouchHandled(Date.now());
      h.tapClick();
      expect(clickSpy).not.toHaveBeenCalled();

      // Pointerdown tap cleared by a fresh pointerdown does not replay on next click
      clickSpy.mockClear();
      h.markDirectIosTouchHandled(Date.now() - 1000);
      h.tapDispatch();
      expect(clickSpy).toHaveBeenCalledTimes(1);
      h.clearPendingIosClickTap();
      h.flushPendingIosClickTap();
      expect(clickSpy).toHaveBeenCalledTimes(1);

      // canTestTapHaptic tracks both master and experimental iOS toggles
      h.setIosExperimentalEnabled(false);
      expect(h.canTestTapHaptic()).toBe(false);
      h.setIosExperimentalEnabled(true);
      h.setEnabled(false);
      expect(h.canTestTapHaptic()).toBe(false);
    } finally {
      vi.stubGlobal('document', origDocument);
      vi.stubGlobal('navigator', origNavigator);
    }
  });

  it('keeps parked vehicle arrows, colorblind marks, and bus AC pods non-overlapping for cellSize 12..34', () => {
    const cellSizes = [12, 13, 14, 15, 16, 18, 20, 24, 30, 34];
    for (const cellSize of cellSizes) {
      const gutter = getVehicleCellGutter(cellSize);
      const w = Math.max(10, cellSize - gutter);
      for (const kind of ['car', 'pickup', 'bus'] as const) {
        const length = kind === 'bus' ? 3 : 2;
        const h = Math.max(18, cellSize * length - gutter);
        const inset = kind === 'car' ? Math.max(1.2, Math.round(w * 0.08)) : kind === 'pickup' ? 0.5 : 0;
        const vw = Math.max(10, w - inset * 2);
        const vh = Math.max(18, h - inset * 2);
        const bodyBot = vh * 0.5;
        for (const colorblindMarks of [false, true]) {
          const b = computeParkedVehicleOverlayBounds({ kind, vw, vh, colorblindMarks });
          expect(
            b.arrowTop,
            `${kind} cellSize=${cellSize} cb=${colorblindMarks} arrowTop vs wsBot`
          ).toBeGreaterThanOrEqual(b.wsBot + 0.6);

          if (colorblindMarks) {
            expect(
              b.arrowBot,
              `${kind} cellSize=${cellSize} arrowBot vs markTop`
            ).toBeLessThanOrEqual(b.markTop - 0.3);
            expect(
              b.markBot,
              `${kind} cellSize=${cellSize} markBot vs bodyBot`
            ).toBeLessThanOrEqual(bodyBot - 0.5);
          }

          if (kind === 'bus') {
            for (const pod of b.acPods) {
              expect(
                pod.top,
                `bus cellSize=${cellSize} cb=${colorblindMarks} pod.top vs roofTop`
              ).toBeGreaterThanOrEqual(b.roofTop + 0.8);
              expect(
                pod.bottom,
                `bus cellSize=${cellSize} cb=${colorblindMarks} pod.bottom vs roofBot`
              ).toBeLessThanOrEqual(b.roofBot - 0.8);
              const overlapsArrow = pod.bottom > b.arrowTop && pod.top < b.arrowBot;
              expect(overlapsArrow, `bus cellSize=${cellSize} cb=${colorblindMarks} pod overlaps arrow`).toBe(false);
              if (colorblindMarks) {
                const overlapsMark = pod.bottom > b.markTop && pod.top < b.markBot;
                expect(overlapsMark, `bus cellSize=${cellSize} pod overlaps mark`).toBe(false);
              }
            }
          }
        }
      }
    }
  });
});
