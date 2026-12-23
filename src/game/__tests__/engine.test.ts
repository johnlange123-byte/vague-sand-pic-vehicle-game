import { describe, expect, it } from 'vitest';
import { computeLevelScore, computeMedalTier, computeRunScore, GameEngine } from '../engine';
import { HapticsEngine } from '../haptics';
import { getLevel } from '../levels';
import { checkBusPath, rebalanceAndShuffleParkedBuses } from '../parkingLot';
import { verifyLevelSolvable } from '../solver';
import { SCORE_PENALTIES } from '../types';

describe('GameEngine gameplay, scoring, shuffle, and Ironman', () => {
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
  }, 15_000);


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

    // Unified isValidBus rejects float capacity and non-boolean hidden flags
    expect(
      fresh.restoreRunState({
        ...validSnap,
        parkedBuses: [{ ...validSnap.parkedBuses[0]!, capacity: 12.5 }],
      })
    ).toBe(false);
    expect(
      fresh.restoreRunState({
        ...validSnap,
        parkedBuses: [
          { ...validSnap.parkedBuses[0]!, hidden: 'yes' as unknown as boolean },
        ],
      })
    ).toBe(false);
  });

  it('reloads untouched stage state cleanly on Ironman toggle (slots, boosters, runSeed)', async () => {
    const lv1 = getLevel(1);
    const eng = new GameEngine(lv1, new HapticsEngine(false), { ironman: false });
    const stdSlots = eng.baseRoadSlots;
    const stdSeed = eng.runSeed;
    expect(eng.maxRoadSlots).toBe(stdSlots);
    expect(eng.boosters).toEqual({ lift: 2, extraSlot: 2, shuffle: 2 });

    eng.loadLevel(eng.level, { ironman: true });
    expect(eng.ironman).toBe(true);
    expect(eng.maxRoadSlots).toBe(Math.max(3, stdSlots - 1));
    expect(eng.boosters).toEqual({ lift: 0, extraSlot: 0, shuffle: 0 });
    expect(eng.runSeed).not.toBe(stdSeed);

    eng.loadLevel(eng.level, { ironman: false });
    expect(eng.ironman).toBe(false);
    expect(eng.maxRoadSlots).toBe(stdSlots);
    expect(eng.boosters).toEqual({ lift: 2, extraSlot: 2, shuffle: 2 });
    expect(eng.runSeed).toBe(stdSeed);

    // settingsModal must reload the stage instead of calling partial setIronman()
    const fsSpec = 'node:fs';
    const fsMod = (await import(/* @vite-ignore */ fsSpec)) as {
      readFileSync(p: URL, enc: string): string;
    };
    const settingsSrc = fsMod.readFileSync(
      new URL('../../ui/settingsModal.ts', import.meta.url),
      'utf8'
    );
    expect(settingsSrc).not.toContain('setIronman(');
    expect(settingsSrc).toContain(
      'deps.engine.loadLevel(deps.engine.level, { ironman: Boolean(save.ironmanMode) })'
    );
  });

  it('completes a depleted-color road vehicle even while another color is actively draining', () => {
    const lv1 = getLevel(1);
    const width = 40;
    const height = 40;
    const cells = new Uint8Array(width * height);
    cells.fill(1);
    const customLevel = {
      ...lv1,
      id: 999998,
      width,
      height,
      sandCells: cells,
      config: { cols: 4, rows: 4, colorCount: 2, maxDockSlots: 4 },
      buses: [
        { id: 'c1', x: 0, y: 0, length: 2 as const, dir: 'N' as const, color: 1, capacity: 1600, kind: 'car' as const },
        { id: 'c2', x: 2, y: 0, length: 2 as const, dir: 'N' as const, color: 2, capacity: 10, kind: 'car' as const },
      ],
    };
    const eng = new GameEngine(customLevel, new HapticsEngine(false));
    expect(eng.tapBus('c1').ok).toBe(true);
    expect(eng.tapBus('c2').ok).toBe(true);
    let t = 16;
    while (eng.roadVehicles.length < 2 && t < 3000) {
      eng.update(1 / 60, t);
      t += 16;
    }
    expect(eng.roadVehicles.length).toBe(2);
    const v1 = eng.roadVehicles.find((v) => v.id === 'c1')!;
    const v2 = eng.roadVehicles.find((v) => v.id === 'c2')!;
    v1.roadX = 0.5;
    v1.completed = false;
    v2.roadX = 0.2;
    v2.completed = false;
    eng.update(1 / 60, t + 16);
    expect(v1.filled).toBeGreaterThan(0);
    expect(v2.completed).toBe(true);
  });

});
