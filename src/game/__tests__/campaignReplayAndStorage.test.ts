import { describe, expect, it, vi } from 'vitest';
import { GameEngine } from '../engine';
import { HapticsEngine } from '../haptics';
import { getDailyLevel, getLevel } from '../levels';
import { findUnblockedIndices } from '../parkingLot';
import { generateSolvableParkingLot, verifyLevelSolvable } from '../solver';
import type { Bus, LevelDef, SavedRunState } from '../types';
import {
  createDefaultSaveData,
  decodeSaveCode,
  encodeSaveCode,
  isLocalStorageAvailable,
  LEGACY_STORAGE_KEY,
  loadRunState,
  loadSaveData,
  mergeSaveData,
  RUN_STORAGE_KEY,
  saveRunState,
  STORAGE_KEY,
  writeSaveData,
} from '../../ui/storage';

const yieldTick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * Replays `verifyLevelSolvable(...).moveOrder` verbatim in headless `GameEngine` with
 * drainDock-aligned settle-between-moves timing (0 boosters, fixed 120Hz sim ticks).
 */
async function replayStrictMoveOrderToWin(level: LevelDef): Promise<{
  engine: GameEngine;
  moveOrderLen: number;
}> {
  const solution = verifyLevelSolvable(
    level.sandCells,
    level.width,
    level.height,
    level.buses,
    level.config.cols,
    level.config.rows,
    level.config.maxDockSlots,
    300
  );
  expect(solution.solvable, `${level.name} (#${level.id}) must be 0-booster solvable`).toBe(true);
  expect(solution.moveOrder.length).toBe(level.buses.length);

  const engine = new GameEngine(level, new HapticsEngine(false, false));
  engine.setManualSpeedUp(true);
  let simClockMs = 0;
  const dtFrame = 1 / 60;
  let moveIdx = 0;
  let lastDispatchTick = -999;

  for (let f = 0; f < 45000 && engine.status === 'playing'; f++) {
    if (moveIdx < solution.moveOrder.length && engine.getActiveRoadCount() < engine.maxRoadSlots) {
      const reach = engine.sand.getReachableColors();
      const anyActiveDraining =
        engine.exitingVehicles.length > 0 ||
        engine.roadVehicles.some((v) => !v.completed && reach.has(v.bus.color)) ||
        engine.sand.lastMovedCount > 0;

      if (!anyActiveDraining && engine.simTickCount - lastDispatchTick >= 6) {
        const busId = solution.moveOrder[moveIdx]!;
        const res = engine.tapBus(busId);
        expect(
          res.ok,
          `${level.name} (#${level.id}) failed to dispatch ${busId}: ${res.ok ? '' : res.reason}`
        ).toBe(true);
        moveIdx++;
        lastDispatchTick = engine.simTickCount;
      }
    }
    simClockMs += dtFrame * 1000;
    engine.update(dtFrame, simClockMs);
    if (f > 0 && (f & 255) === 0) {
      await yieldTick();
    }
  }

  return { engine, moveOrderLen: solution.moveOrder.length };
}

/**
 * Replays dense stages in headless `GameEngine` following `verifyLevelSolvable.moveOrder`
 * while avoiding duplicate active road colors and favoring currently exposed colors when
 * localized 120Hz avalanching shifts exposure order.
 */
async function replayMoveOrderGuidedToWin(level: LevelDef): Promise<{
  engine: GameEngine;
  moveOrderLen: number;
}> {
  const solution = verifyLevelSolvable(
    level.sandCells,
    level.width,
    level.height,
    level.buses,
    level.config.cols,
    level.config.rows,
    level.config.maxDockSlots,
    300
  );
  expect(solution.solvable, `${level.name} (#${level.id}) must be 0-booster solvable`).toBe(true);
  expect(solution.moveOrder.length).toBe(level.buses.length);

  const rankById = new Map<string, number>();
  solution.moveOrder.forEach((id, i) => rankById.set(id, i));
  let orderCursor = 0;

  const engine = new GameEngine(level, new HapticsEngine(false, false));
  engine.setManualSpeedUp(true);
  let simClockMs = 0;
  const dtFrame = 1 / 60;
  let lastDispatchTick = -999;

  for (let f = 0; f < 50000 && engine.status === 'playing'; f++) {
    if (engine.parkedBuses.length > 0 && engine.getActiveRoadCount() < engine.maxRoadSlots) {
      const reach = engine.sand.getReachableColors();
      const anyActiveDraining =
        engine.exitingVehicles.length > 0 ||
        engine.roadVehicles.some((v) => !v.completed && reach.has(v.bus.color)) ||
        engine.sand.lastMovedCount > 0;

      if (!anyActiveDraining && engine.simTickCount - lastDispatchTick >= 6) {
        const activeRoad = engine.roadVehicles.filter((v) => !v.completed);
        const activeColors = new Set(activeRoad.map((v) => v.bus.color));
        const unblocked = findUnblockedIndices(
          engine.parkedBuses,
          level.config.cols,
          level.config.rows
        ).map((i) => engine.parkedBuses[i]!);

        const parkedSet = new Set(engine.parkedBuses.map((b) => b.id));
        while (orderCursor < solution.moveOrder.length && !parkedSet.has(solution.moveOrder[orderCursor]!)) {
          orderCursor++;
        }
        const staticNext = unblocked.find((b) => b.id === solution.moveOrder[orderCursor]);

        let chosen: Bus | undefined;
        if (
          staticNext &&
          activeRoad.length <= engine.maxRoadSlots - 2 &&
          reach.has(staticNext.color) &&
          !activeColors.has(staticNext.color)
        ) {
          chosen = staticNext;
        } else {
          let bestScore = -Infinity;
          for (const b of unblocked) {
            const rank = rankById.get(b.id) ?? 999;
            const dup = activeColors.has(b.color);
            const isReach = reach.has(b.color);
            const score = (isReach && !dup ? 5000 : 0) - (dup ? 15_000 : 0) - rank * 120;
            if (score > bestScore) {
              bestScore = score;
              chosen = b;
            }
          }
        }

        if (chosen) {
          const res = engine.tapBus(chosen.id);
          expect(res.ok, `${level.name} (#${level.id}) failed to dispatch ${chosen.id}`).toBe(true);
          lastDispatchTick = engine.simTickCount;
        }
      }
    }
    simClockMs += dtFrame * 1000;
    engine.update(dtFrame, simClockMs);
    if (f > 0 && (f & 255) === 0) {
      await yieldTick();
    }
  }

  return { engine, moveOrderLen: solution.moveOrder.length };
}

function assertCleanGoldWin(level: LevelDef, engine: GameEngine, moveOrderLen: number): void {
  expect(engine.status, `${level.name} (#${level.id}) did not win`).toBe('won');
  expect(engine.sand.totalGrains(), `${level.name} (#${level.id}) left residual grains`).toBe(0);
  expect(engine.parkedBuses.length, `${level.name} (#${level.id}) left parked buses`).toBe(0);
  expect(engine.getAssistCount(), `${level.name} (#${level.id}) used assists`).toBe(0);
  expect(engine.moves).toBe(moveOrderLen);
  expect(engine.getLevelScore().medal).toBe('gold');
}

function assertFixed120HzParity(level: LevelDef): void {
  const solution = verifyLevelSolvable(
    level.sandCells,
    level.width,
    level.height,
    level.buses,
    level.config.cols,
    level.config.rows,
    level.config.maxDockSlots,
    300
  );
  expect(solution.solvable).toBe(true);

  const runAtHz = (hz: number) => {
    const eng = new GameEngine(level, new HapticsEngine(false, false));
    const initMoves = solution.moveOrder.slice(0, Math.min(3, level.config.maxDockSlots));
    for (const id of initMoves) {
      expect(eng.tapBus(id).ok).toBe(true);
    }
    const dt = 1 / hz;
    const totalFrames = hz * 3; // exact 3.0s of sim time (360 fixed 120Hz steps)
    for (let f = 1; f <= totalFrames; f++) {
      eng.update(dt, f * dt * 1000);
    }
    return {
      simTickCount: eng.simTickCount,
      remainingGrains: eng.sand.totalGrains(),
      roadFilled: eng.roadVehicles.map((v) => ({
        id: v.id,
        filled: v.filled,
        x: Math.round(v.roadX * 1e6),
      })),
    };
  };

  const r60 = runAtHz(60);
  const r120 = runAtHz(120);
  const r144 = runAtHz(144);
  expect(r60.simTickCount).toBe(360);
  expect(r120).toEqual(r60);
  expect(r144).toEqual(r60);
}

function withMockLocalStorage(storage: Storage, fn: () => void): void {
  const prev = (globalThis as { localStorage?: Storage }).localStorage;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  try {
    fn();
  } finally {
    if (prev === undefined) {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    } else {
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: prev });
    }
  }
}

describe('Full-campaign GameEngine moveOrder replay & 120Hz parity', () => {
  for (const id of [1, 10, 19, 40, 46, 64, 76]) {
    it(
      `replays exact verifyLevelSolvable moveOrder verbatim on Stage #${id}`,
      async () => {
        const level = getLevel(id);
        const { engine, moveOrderLen } = await replayStrictMoveOrderToWin(level);
        assertCleanGoldWin(level, engine, moveOrderLen);
      },
      60000
    );
  }

  it(
    'replays exact verifyLevelSolvable moveOrder verbatim on Daily 2026-12-30',
    async () => {
      const level = getDailyLevel('2026-12-30');
      const { engine, moveOrderLen } = await replayStrictMoveOrderToWin(level);
      assertCleanGoldWin(level, engine, moveOrderLen);
    },
    60000
  );

  for (const [label, id] of [
    ['Mega #28', 28],
    ['4-slot Colossus #55', 55],
    ['Endless #82', 82],
  ] as const) {
    it(
      `completes ${label} with 0 boosters via moveOrder-guided GameEngine replay`,
      async () => {
        const level = getLevel(id);
        const { engine, moveOrderLen } = await replayMoveOrderGuidedToWin(level);
        assertCleanGoldWin(level, engine, moveOrderLen);
      },
      60000
    );
  }

  it(
    'maintains exact 60/120/144Hz fixed-120Hz parity across Coastal, Master, Night Markets, and Daily',
    () => {
      assertFixed120HzParity(getLevel(1));
      assertFixed120HzParity(getLevel(45));
      assertFixed120HzParity(getLevel(76));
      assertFixed120HzParity(getDailyLevel('2026-12-30'));
    },
    60000
  );

  it('never returns an unverified fallback lot when grid capacity cannot hold distinct colors', () => {
    // 2x2 grid can fit at most 2 two-cell buses, while sand contains 4 distinct colors
    const tinySand = new Uint8Array(16 * 16);
    for (let i = 0; i < tinySand.length; i++) {
      tinySand[i] = (i % 4) + 1;
    }
    const result = generateSolvableParkingLot(tinySand, 16, 16, 2, 2, 42, 4, 0, 5);
    expect(result).toEqual([]);
  });
});

describe('localStorage QuotaExceededError, corrupt-save, IndexedDB, and SAND1 recovery', () => {
  it('handles QuotaExceededError cleanly on write, run autosave, probe, and legacy migration', () => {
    const quotaErr = Object.assign(new Error('Storage quota exceeded'), {
      name: 'QuotaExceededError',
    });
    const mem = new Map<string, string>();
    mem.set(
      LEGACY_STORAGE_KEY,
      JSON.stringify({
        highestUnlocked: 6,
        completedLevels: [1, 2, 3, 4, 5],
        bestScoreByLevel: { 1: 100, 2: 100 },
      })
    );

    const quotaStorage: Storage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: () => {
        throw quotaErr;
      },
      removeItem: (k: string) => {
        mem.delete(k);
      },
      clear: () => mem.clear(),
      key: (i: number) => Array.from(mem.keys())[i] ?? null,
      get length() {
        return mem.size;
      },
    };

    withMockLocalStorage(quotaStorage, () => {
      expect(isLocalStorageAvailable()).toBe(false);

      const migrated = loadSaveData();
      expect(migrated.highestUnlocked).toBe(6);
      expect(migrated.completedLevels).toEqual([1, 2, 3, 4, 5]);
      expect(migrated.perfectLevels).toEqual([1, 2]);
      expect(migrated.bestMedalByLevel?.[1]).toBe('gold');

      expect(writeSaveData(migrated)).toBe(false);

      const sampleRun: SavedRunState = {
        levelId: 1,
        width: 16,
        height: 16,
        sandRle: '1:256',
        parkedBuses: [],
        exitingVehicles: [],
        roadVehicles: [],
        boosters: { lift: 2, extraSlot: 2, shuffle: 2 },
        maxRoadSlots: 5,
        extraSlotsUsed: 0,
        moves: 1,
        elapsedSeconds: 4.5,
        initialGrains: 256,
      };
      expect(saveRunState(sampleRun)).toBe(false);

      const code = encodeSaveCode(migrated);
      const recovered = decodeSaveCode(code);
      expect(recovered).not.toBeNull();
      expect(recovered!.highestUnlocked).toBe(6);
      expect(recovered!.completedLevels).toEqual([1, 2, 3, 4, 5]);
      expect(recovered!.bestMedalByLevel?.[1]).toBe('gold');
    });
  });

  it('recovers safely from corrupt localStorage payloads, bad run states, and tampered SAND1 codes', () => {
    const mem = new Map<string, string>();
    const memStorage: Storage = {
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
    };

    withMockLocalStorage(memStorage, () => {
      for (const bad of ['{corrupt', 'null', '[]', '"str"', '12345']) {
        mem.set(STORAGE_KEY, bad);
        const loaded = loadSaveData();
        expect(loaded.highestUnlocked).toBe(1);
        expect(loaded.completedLevels).toEqual([]);
      }

      for (const badRun of [
        '{broken-json',
        JSON.stringify({ levelId: 1, width: 320, height: 248, sandRle: 'not-rle' }),
        JSON.stringify({
          levelId: 1,
          width: 320,
          height: 248,
          sandRle: '1:79360',
          parkedBuses: [
            { id: '', x: -1, y: 0, length: 2, dir: 'N', color: 1, capacity: 10, kind: 'car' },
          ],
          exitingVehicles: [],
          roadVehicles: [],
          boosters: { lift: 2, extraSlot: 2, shuffle: 2 },
          maxRoadSlots: 5,
          extraSlotsUsed: 0,
          moves: 1,
          elapsedSeconds: 2,
          initialGrains: 79360,
        }),
      ]) {
        mem.set(RUN_STORAGE_KEY, badRun);
        expect(loadRunState()).toBeNull();
      }

      const lv1 = getLevel(1);
      const eng = new GameEngine(lv1, new HapticsEngine(false, false));
      const initialGrains = eng.sand.totalGrains();
      const badState = {
        levelId: 99,
        width: lv1.width,
        height: lv1.height,
        sandRle: '1:79360',
        parkedBuses: [],
        exitingVehicles: [],
        roadVehicles: [],
        boosters: { lift: 2, extraSlot: 2, shuffle: 2 },
        maxRoadSlots: 5,
        extraSlotsUsed: 0,
        moves: 3,
        elapsedSeconds: 10,
        initialGrains,
      } satisfies SavedRunState;
      expect(eng.restoreRunState(badState)).toBe(false);
      expect(eng.sand.totalGrains()).toBe(initialGrains);
      expect(eng.moves).toBe(0);

      const rich = {
        ...createDefaultSaveData(),
        highestUnlocked: 42,
        completedLevels: [1, 10, 41],
        perfectLevels: [1, 41],
        bestScoreByLevel: { 1: 100, 10: 85, 41: 100 },
        bestMedalByLevel: { 1: 'gold' as const, 10: 'silver' as const, 41: 'gold' as const },
        ironmanClearedLevels: [41],
        dailyStreak: { count: 4, lastDate: '2026-12-26' },
      };
      const code = encodeSaveCode(rich);
      const decoded = decodeSaveCode(code);
      expect(decoded).not.toBeNull();
      const merged = mergeSaveData(createDefaultSaveData(), decoded!);
      expect(merged.highestUnlocked).toBe(42);
      expect(merged.ironmanClearedLevels).toEqual([41]);
      expect(merged.dailyStreak).toEqual({ count: 4, lastDate: '2026-12-26' });

      expect(decodeSaveCode('')).toBeNull();
      expect(decodeSaveCode('SAND1-!!!.00000000')).toBeNull();
      expect(decodeSaveCode(`${code.slice(0, -2)}ff`)).toBeNull();
    });
  });

  it('survives IndexedDB open errors and hydrates from IDB when localStorage throws QuotaExceededError', async () => {
    vi.resetModules();
    const prevLS = (globalThis as { localStorage?: Storage }).localStorage;
    const prevIDB = (globalThis as { indexedDB?: IDBFactory }).indexedDB;

    try {
      const brokenIdb = {
        open: () => {
          const req: Record<string, unknown> = {};
          queueMicrotask(() => {
            (req.onerror as (() => void) | undefined)?.();
          });
          return req;
        },
      };
      Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: brokenIdb });

      const freshBroken = await import('../../ui/storage');
      expect(await freshBroken.hydrateSaveFromIdb()).toBeNull();
      expect(await freshBroken.hydrateRunFromIdb()).toBeNull();

      vi.resetModules();
      const idbStore = new Map<string, string>([
        [
          STORAGE_KEY,
          JSON.stringify({
            highestUnlocked: 19,
            completedLevels: [1, 2, 3, 18],
            perfectLevels: [1, 18],
            bestScoreByLevel: { 1: 100, 18: 98 },
            bestMedalByLevel: { 1: 'gold', 18: 'gold' },
            dailyStreak: { count: 3, lastDate: '2026-12-26' },
          }),
        ],
      ]);

      const mockIdb = {
        open: () => {
          const req: Record<string, unknown> = {};
          const db = {
            objectStoreNames: { contains: () => true },
            transaction: () => {
              const tx: Record<string, unknown> = {
                objectStore: () => ({
                  get: (key: string) => {
                    const getReq: Record<string, unknown> = { result: idbStore.get(key) };
                    queueMicrotask(() => {
                      (getReq.onsuccess as (() => void) | undefined)?.();
                    });
                    return getReq;
                  },
                  put: (val: string, key: string) => {
                    idbStore.set(key, val);
                    queueMicrotask(() => {
                      (tx.oncomplete as (() => void) | undefined)?.();
                    });
                  },
                  delete: (key: string) => {
                    idbStore.delete(key);
                    queueMicrotask(() => {
                      (tx.oncomplete as (() => void) | undefined)?.();
                    });
                  },
                }),
              };
              return tx;
            },
          };
          req.result = db;
          queueMicrotask(() => {
            (req.onsuccess as (() => void) | undefined)?.();
          });
          return req;
        },
      };

      const quotaStorage: Storage = {
        getItem: () => null,
        setItem: () => {
          throw Object.assign(new Error('QuotaExceededError'), { name: 'QuotaExceededError' });
        },
        removeItem: () => undefined,
        clear: () => undefined,
        key: () => null,
        length: 0,
      };

      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: quotaStorage });
      Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: mockIdb });

      const freshHealthy = await import('../../ui/storage');
      const hydrated = await freshHealthy.hydrateSaveFromIdb();
      expect(hydrated).not.toBeNull();
      expect(hydrated!.highestUnlocked).toBe(19);
      expect(hydrated!.completedLevels).toEqual([1, 2, 3, 18]);
      expect(hydrated!.perfectLevels).toEqual([1, 18]);
      expect(hydrated!.dailyStreak).toEqual({ count: 3, lastDate: '2026-12-26' });

      // Writing under localStorage QuotaExceededError still mirrors cleanly to IndexedDB
      const updated = { ...hydrated!, highestUnlocked: 25 };
      expect(freshHealthy.writeSaveData(updated)).toBe(false);
      const rehydrated = await freshHealthy.hydrateSaveFromIdb();
      expect(rehydrated?.highestUnlocked).toBe(25);
    } finally {
      if (prevLS === undefined) {
        delete (globalThis as { localStorage?: Storage }).localStorage;
      } else {
        Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: prevLS });
      }
      if (prevIDB === undefined) {
        delete (globalThis as { indexedDB?: IDBFactory }).indexedDB;
      } else {
        Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: prevIDB });
      }
      vi.resetModules();
    }
  });
});
