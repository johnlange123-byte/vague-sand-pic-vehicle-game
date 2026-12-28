import { describe, expect, it } from 'vitest';
import { GameEngine } from '../engine';
import { HapticsEngine } from '../haptics';
import { getLevel } from '../levels';
import { checkBusPath } from '../parkingLot';
import { SAND_HEIGHT, SAND_WIDTH, SandGrid } from '../sandGrid';
import { PALETTE_COUNT } from '../types';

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

describe('Sand physics cohesion, bleed guards, and comb regression bounds', () => {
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


  it('enforces smooth ~42-45° cohesive sand, 1px needle-tip crest rounding, viscous slump, and zero cross-color bleed', () => {
    // 1. Cohesive same-color 2-high wall next to a 1-high step settles smoothly to ~42–45°
    const cliffW = 40;
    const cliffH = 24;
    const cliffCells = new Uint8Array(cliffW * cliffH);
    for (let y = cliffH - 6; y < cliffH; y++) {
      for (let x = 10; x < 18; x++) cliffCells[y * cliffW + x] = 2;
    }
    cliffCells[(cliffH - 1) * cliffW + 18] = 2;
    const cliffGrid = new SandGrid(cliffW, cliffH, cliffCells, 7);
    const cliffBefore = new Uint8Array(cliffGrid.cells);
    const wallCells = new Uint8Array(cliffW * cliffH);
    for (let y = cliffH - 2; y < cliffH; y++) wallCells[y * cliffW + 15] = 2;
    wallCells[(cliffH - 1) * cliffW + 16] = 2;
    const wallGrid = new SandGrid(cliffW, cliffH, wallCells, 7);
    expect(wallGrid.stepPhysics(10)).toBeGreaterThan(0);
    expect(wallGrid.cells[(cliffH - 2) * cliffW + 15]).toBe(0);
    expect(wallGrid.cells[(cliffH - 1) * cliffW + 14]).toBe(2);
    expect(wallGrid.totalGrains()).toBe(3);

    // 1b. Solo 1px needle tip perched atop a 3-wide base rolls off cleanly to round the crest
    const needleCells = new Uint8Array(cliffW * cliffH);
    for (let x = 19; x <= 21; x++) needleCells[(cliffH - 1) * cliffW + x] = 3;
    needleCells[(cliffH - 2) * cliffW + 20] = 3;
    const needleGrid = new SandGrid(cliffW, cliffH, needleCells, 13);
    let needleSettled = false;
    for (let i = 0; i < 40; i++) {
      if (needleGrid.stepPhysics(1, true) === 0) {
        needleSettled = true;
        break;
      }
    }
    expect(needleSettled).toBe(true);
    expect(needleGrid.totalGrains()).toBe(4);
    expect(needleGrid.cells[(cliffH - 2) * cliffW + 20]).toBe(0);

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


  it('keeps mid-pull comb noise and dynamic slope steepness cleanly below pre-tuning baselines', () => {
    const measure = (cells: Uint8Array, w: number, h: number) => {
      let iso1px = 0;
      let finger8Plus = 0;
      for (let y = 0; y < h; y++) {
        const row = y * w;
        for (let x = 1; x < w - 1; x++) {
          const c = cells[row + x]!;
          const l = cells[row + x - 1]!;
          const r = cells[row + x + 1]!;
          if (c > 0 && l > 0 && r > 0 && l !== c && r !== c) iso1px++;
        }
      }
      for (let x = 1; x < w - 1; x++) {
        let run = 0;
        for (let y = 0; y < h; y++) {
          const idx = y * w + x;
          const c = cells[idx]!;
          const l = cells[idx - 1]!;
          const r = cells[idx + 1]!;
          if (c > 0 && l > 0 && r > 0 && l !== c && r !== c) {
            run++;
            if (run === 8) finger8Plus++;
          } else {
            run = 0;
          }
        }
      }
      const surfY = new Int16Array(w).fill(h);
      for (let x = 0; x < w; x++) {
        for (let y = 0; y < h; y++) {
          if (cells[y * w + x]! > 0) {
            surfY[x] = y;
            break;
          }
        }
      }
      let steepWindows = 0;
      let totalWindows = 0;
      for (let x = 0; x < w - 8; x++) {
        if (surfY[x]! < h - 5 && surfY[x + 8]! < h - 5) {
          totalWindows++;
          const deg = (Math.atan2(Math.abs(surfY[x + 8]! - surfY[x]!), 8) * 180) / Math.PI;
          if (deg > 52) steepWindows++;
        }
      }
      return {
        iso1px,
        finger8Plus,
        steepPct: (steepWindows / Math.max(1, totalWindows)) * 100,
      };
    };

    const runTo = (levelId: number, targetPct: number) => {
      const lv = getLevel(levelId);
      const eng = new GameEngine(lv, new HapticsEngine(false));
      for (let f = 0; f < 1800; f++) {
        if (f % 18 === 0 && eng.getActiveRoadCount() < eng.maxRoadSlots) {
          const reach = eng.sand.getReachableColors();
          const pick =
            eng.parkedBuses.find(
              (b) =>
                reach.has(b.color) &&
                checkBusPath(b, eng.parkedBuses, lv.config.cols, lv.config.rows).unblocked
            ) ??
            eng.parkedBuses.find(
              (b) => checkBusPath(b, eng.parkedBuses, lv.config.cols, lv.config.rows).unblocked
            );
          if (pick) eng.tapBus(pick.id);
        }
        eng.update(1 / 60, (f * 1000) / 60);
        if (eng.getClearedPercent() >= targetPct) break;
      }
      return measure(eng.sand.cells, eng.sand.width, eng.sand.height);
    };

    const l1 = runTo(1, 30);
    expect(l1.iso1px).toBeLessThan(760);
    expect(l1.finger8Plus).toBeLessThanOrEqual(16);
    expect(l1.steepPct).toBeLessThan(55);

    const l12 = runTo(12, 25);
    expect(l12.iso1px).toBeLessThan(80);
    expect(l12.finger8Plus).toBeLessThanOrEqual(2);
    expect(l12.steepPct).toBeLessThan(35);

    const l45 = runTo(45, 20);
    expect(l45.iso1px).toBeLessThan(4500);
    expect(l45.finger8Plus).toBeLessThanOrEqual(55);
  });

  it('leaves zero vertical air gaps under grains after localized drain and stepPhysics(3, true)', () => {
    const lv = getLevel(1);
    const grid = new SandGrid(lv.width, lv.height, lv.sandCells, 42, true);
    const targetColor =
      lv.sandCells[(lv.height - 1) * lv.width + Math.floor(lv.width * 0.5)]!;
    const popped = grid.popReachableGrainsNearX(targetColor, 200, 0.5, 0.12);
    expect(popped.length).toBeGreaterThan(0);

    grid.stepPhysics(3, true);

    let verticalGaps = 0;
    for (let y = 0; y < grid.height - 1; y++) {
      const row = y * grid.width;
      const below = row + grid.width;
      for (let x = 0; x < grid.width; x++) {
        if (grid.cells[row + x]! > 0 && grid.cells[below + x]! === 0) {
          verticalGaps++;
        }
      }
    }
    expect(verticalGaps).toBe(0);
  });
});
