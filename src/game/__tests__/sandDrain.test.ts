import { describe, expect, it } from 'vitest';
import { GameEngine } from '../engine';
import { HapticsEngine } from '../haptics';
import { getLevel } from '../levels';
import { checkBusPath } from '../parkingLot';
import { imageDataToSandLevel } from '../photoToLevel';
import { SAND_HEIGHT, SAND_WIDTH, SandGrid } from '../sandGrid';
import { verifyLevelSolvable } from '../solver';

describe('Sand drain funnels, parity, and edge sweep', () => {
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
    for (let f = 0; f < 800; f++) {
      if (engine.sand.stepPhysics(4) === 0) {
        settledAfterPour = true;
        break;
      }
    }
    expect(settledAfterPour).toBe(true);
    expect(engine.sand.getTotalGrainsFast()).toBe(grainsBeforeSettle);
    expect(engine.sand.totalGrains()).toBe(grainsBeforeSettle);
  });

  it('keeps falling columns packed without tearing, blocks corner tunneling, forms ~42-45° smooth cohesive dunes, and widens pour dispersion', () => {
    // 1. Zero mid-air column tearing: contiguous 20-grain vertical column stays 100% intact across falls
    const colFallCells = new Uint8Array(SAND_WIDTH * SAND_HEIGHT);
    for (let y = 40; y < 60; y++) {
      colFallCells[y * SAND_WIDTH + 80] = 2;
    }
    const fallGrid = new SandGrid(SAND_WIDTH, SAND_HEIGHT, colFallCells, 11);
    // 1. Falling columns land cohesively without mid-air gaps/tearing (no empty cell beneath any grain)
    for (let step = 0; step < 5; step++) {
      fallGrid.stepPhysics(4);
      expect(fallGrid.totalGrains()).toBe(20);
      for (let x = 75; x <= 85; x++) {
        let seenEmpty = false;
        for (let y = SAND_HEIGHT - 1; y >= 0; y--) {
          if (fallGrid.cells[y * SAND_WIDTH + x] === 0) {
            seenEmpty = true;
          } else {
            expect(seenEmpty).toBe(false);
          }
        }
      }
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

    // 3. Smooth cohesive ~42–45° dune repose (no 63° jagged alpine spires)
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
    expect(baseWidth).toBeGreaterThanOrEqual(Math.round(duneHeight * 1.4));
    expect(baseWidth).toBeLessThanOrEqual(Math.round(duneHeight * 2.7));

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
        expect(Math.abs(pt.sx - hopperCenter)).toBeLessThanOrEqual(0.095);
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

  it('sweeps edge-corner slivers on both left and right walls in a single pass', () => {
    const cells = new Uint8Array(SAND_WIDTH * SAND_HEIGHT);
    for (let y = SAND_HEIGHT - 12; y < SAND_HEIGHT; y++) {
      for (let x = 0; x <= 8; x++) cells[y * SAND_WIDTH + x] = 1;
      for (let x = SAND_WIDTH - 9; x < SAND_WIDTH; x++) cells[y * SAND_WIDTH + x] = 2;
    }
    const level = {
      id: 999001,
      name: 'Edge Corners',
      isCustom: true,
      width: SAND_WIDTH,
      height: SAND_HEIGHT,
      sandCells: cells,
      buses: [
        { id: 'c1', x: 0, y: 0, length: 2 as const, dir: 'N' as const, color: 1, capacity: 108, kind: 'car' as const },
        { id: 'c2', x: 2, y: 0, length: 2 as const, dir: 'N' as const, color: 2, capacity: 108, kind: 'car' as const },
      ],
      config: { cols: 4, rows: 3, colorCount: 2, maxDockSlots: 4 },
    };
    const eng = new GameEngine(level, new HapticsEngine(false));
    expect(eng.tapBus('c1').ok).toBe(true);
    expect(eng.tapBus('c2').ok).toBe(true);
    for (let f = 0; f < 400; f++) {
      eng.update(1 / 60, (f * 1000) / 60);
      if (eng.status === 'won') break;
    }
    expect(eng.sand.getColorCount(1)).toBe(0);
    expect(eng.sand.getColorCount(2)).toBe(0);
    expect(eng.roadWraps).toBe(0);
    expect(eng.status).toBe('won');
  });

});
