import { describe, expect, it } from 'vitest';
import { GameEngine } from '../engine';
import { HapticsEngine } from '../haptics';
import { CAMPAIGN_LEVEL_COUNT, getLevel } from '../levels';
import { checkBusPath, peelParkingLot } from '../parkingLot';
import { imageDataToSandLevel } from '../photoToLevel';
import { SAND_HEIGHT, SAND_WIDTH, SandGrid } from '../sandGrid';
import { verifyLevelSolvable } from '../solver';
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

function assertLevelRangeSolvable(startId: number, endId: number): void {
  for (let id = startId; id <= endId; id++) {
    const level = getLevel(id);
    const grid = new SandGrid(level.width, level.height, level.sandCells, 1);
    const sandCounts = grid.countByColor();

    const busCounts: Record<number, number> = {};
    for (const b of level.buses) {
      busCounts[b.color] = (busCounts[b.color] ?? 0) + b.capacity;
      expect(['car', 'pickup', 'bus']).toContain(b.kind);
    }

    expect(busCounts).toEqual(sandCounts);
    expect(peelParkingLot(level.buses, level.config.cols, level.config.rows)).not.toBeNull();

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
    expect(res.solvable, `Level ${id} (${level.name}) must be solvable`).toBe(true);
  }
}

describe('Campaign, endless, and Photo Mode 0-booster solvability', () => {
  it('verifies Coastal chapter (levels 1..9) 0-booster 5-slot solvability', () => {
    expect(CAMPAIGN_LEVEL_COUNT).toBe(36);
    assertLevelRangeSolvable(1, 9);
  });

  it('verifies Nature & Play chapter (levels 10..18) 0-booster 5-slot solvability', () => {
    assertLevelRangeSolvable(10, 18);
  });

  it('verifies Gallery chapter (levels 19..27) 0-booster 5-slot solvability', () => {
    assertLevelRangeSolvable(19, 27);
  });

  it('verifies Mega Lots chapter (levels 28..36, up to 12x9) 0-booster 5-slot solvability', () => {
    assertLevelRangeSolvable(28, 36);
    const finale = getLevel(36);
    expect(finale.config.cols).toBe(12);
    expect(finale.config.rows).toBe(9);
    expect(finale.buses.length).toBeGreaterThanOrEqual(28);
  });

  it('verifies Endless Mega Lot levels (37..41) 0-booster 5-slot solvability', () => {
    assertLevelRangeSolvable(37, 41);
  });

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
    const targetHiddenId = hiddenBuses[0]!.id;
    let revealed = false;
    for (let step = 0; step < 12 && !revealed; step++) {
      for (let f = 0; f < 250; f++) {
        if (engine.getActiveRoadCount() < engine.maxRoadSlots) break;
        engine.update(0.03, f * 30);
      }
      const nextClear = engine.parkedBuses.find(
        (b) => checkBusPath(b, engine.parkedBuses, level.config.cols, level.config.rows).unblocked
      );
      if (!nextClear) break;
      expect(engine.tapBus(nextClear.id).ok).toBe(true);
      const targetNow = engine.parkedBuses.find((b) => b.id === targetHiddenId);
      if (targetNow && !targetNow.hidden) {
        revealed = true;
        expect(engine.revealPops.some((r) => r.busId === targetHiddenId)).toBe(true);
      }
    }
    expect(revealed).toBe(true);

    // Undo restores hidden: true cleanly
    expect(engine.undo()).toBe(true);
    expect(engine.parkedBuses.find((b) => b.id === targetHiddenId)?.hidden).toBe(true);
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
      for (let f = 0; f < 800; f++) {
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

    for (let f = 0; f < 1200 && engine.status === 'playing'; f++) {
      engine.update(0.03, f * 30);
      if (engine.celebrationParticles.length > 0) sawPopCelebration = true;
    }

    expect(sawPopCelebration).toBe(true);
    expect(engine.sand.totalGrains()).toBe(0);
    expect(engine.status).toBe('won');
    expect(engine.celebrationParticles.length).toBeGreaterThan(0);
  });
});
