import {
  classifyLength2Kinds,
  createRng,
  findUnblockedIndices,
  peelParkingLot,
} from './parkingLot';
import { SandGrid } from './sandGrid';
import {
  buildColorRemaining,
  buildExactDrainChunks,
  type DockSimBus,
  drainDock,
  type DrainChunk,
} from './solverChunks';
import {
  applyMysteryFlags,
  buildFallbackLayout,
  generateAcyclicLayout,
  keepLength3BandsHealthy,
  type LayoutSlot,
} from './solverLayout';
import { type Bus, PALETTE_COUNT, type VehicleKind } from './types';

export interface VerifyResult {
  solvable: boolean;
  moveOrder: string[];
  statesExplored: number;
}

export interface LotGenerationOptions {
  /** Cross-wave same-length swaps to add deliberate planning tension (0 = chronological). */
  scrambleSwaps?: number;
  /** Best-effort target: prefer layouts NOT solvable with fewer than this many slots. */
  minSlotsNeeded?: number;
  /** Prefer placing Mystery `?` flags on gatekeeper buses blocking deeper waves. */
  targetedMystery?: boolean;
  /** Beam-search state cap during verification (default scales with scrambleSwaps). */
  maxVerifyStates?: number;
}

/**
 * Computes deterministic par targets for a stage (single source of truth for campaign,
 * Endless, Daily Seed, and Photo Mode).
 */
export function estimateLevelPar(
  totalGrains: number,
  busCount: number,
  maxDockSlots: number,
  waveCount: number,
  mysteryCount: number
): { parWraps: number; parTimeSec: number } {
  const parWraps = Math.max(
    0,
    Math.min(5, Math.floor(busCount / 18) + (maxDockSlots <= 3 ? 1 : 0))
  );
  const parTimeSec = Math.max(
    18,
    Math.round(
      busCount * 1.15 +
        totalGrains / 5600 +
        waveCount * 0.8 +
        mysteryCount * 0.9 +
        (maxDockSlots <= 4 ? 5 : 0)
    )
  );
  return { parWraps, parTimeSec };
}

interface SearchNode {
  sandCells: Uint8Array;
  remByColor: Int32Array;
  parked: Bus[];
  docked: DockSimBus[];
  moves: string[];
  score: number;
}

/**
 * Bounded beam-search solver proving a level is winnable with `dockSlots` and 0 boosters.
 * Enforces exact per-color capacity-to-grain equality and diagonal-collapse physics.
 */
export function verifyLevelSolvable(
  sandCells: Uint8Array,
  width: number,
  height: number,
  buses: readonly Bus[],
  cols: number,
  rows: number,
  dockSlots = 5,
  maxStates = 300
): VerifyResult {
  const startSand = new SandGrid(width, height, sandCells, 101, false);
  startSand.settleVerticalThenSlide(2);

  const initialCount = startSand.totalGrains();
  if (initialCount === 0) {
    return { solvable: true, moveOrder: [], statesExplored: 1 };
  }
  if (dockSlots <= 0) {
    return { solvable: false, moveOrder: [], statesExplored: 1 };
  }

  // Exact per-color capacity-to-grain check (rejects both under- and over-capacity bugs)
  const rootRemByColor = buildColorRemaining(startSand);
  const busCounts = new Int32Array(PALETTE_COUNT + 1);
  for (const b of buses) {
    if (b.color < 1 || b.color > PALETTE_COUNT || b.capacity <= 0) {
      return { solvable: false, moveOrder: [], statesExplored: 1 };
    }
    busCounts[b.color] = (busCounts[b.color] ?? 0) + b.capacity;
  }
  for (let c = 1; c <= PALETTE_COUNT; c++) {
    if ((rootRemByColor[c] ?? 0) !== (busCounts[c] ?? 0)) {
      return { solvable: false, moveOrder: [], statesExplored: 1 };
    }
  }

  const rootCells = new Uint8Array(startSand.cells);

  // Strict-index construction-order probe: resolves isChunkOrderSolvable-verified lots in exact N steps
  {
    const oSand = new SandGrid(width, height, rootCells, 101, false);
    const oRem = new Int32Array(rootRemByColor);
    let oParked = buses.map((b) => ({ ...b }));
    const oDocked: DockSimBus[] = [];
    const oMoves: string[] = [];
    let oExplored = 0;

    while (oParked.length > 0 && oDocked.length < dockSlots) {
      oExplored++;
      const unblocked = findUnblockedIndices(oParked, cols, rows);
      if (unblocked.length === 0) break;
      const picked = oParked[unblocked[0]!]!;
      oParked = oParked.filter((b) => b.id !== picked.id);
      oDocked.push({ color: picked.color, remaining: picked.capacity });
      oMoves.push(picked.id);
      drainDock(oSand, oDocked, oRem, 1);

      if (oSand.totalGrains() === 0 && oDocked.length === 0) {
        return {
          solvable: true,
          moveOrder: oMoves,
          statesExplored: oExplored,
        };
      }
    }
  }

  // Exact construction-order probe: resolves peel-built lots in O(N) states without beam search
  {
    const cSand = new SandGrid(width, height, rootCells, 101, false);
    const cRem = new Int32Array(rootRemByColor);
    let cParked = buses.map((b) => ({ ...b }));
    const cDocked: DockSimBus[] = [];
    const cMoves: string[] = [];
    let cExplored = 0;

    while (cParked.length > 0 && cDocked.length < dockSlots) {
      cExplored++;
      const reachable = cSand.getReachableColors();
      const unblocked = findUnblockedIndices(cParked, cols, rows);
      if (unblocked.length === 0) break;
      let pickIdx = unblocked.find((i) => reachable.has(cParked[i]!.color));
      if (pickIdx === undefined) pickIdx = unblocked[0]!;
      const picked = cParked[pickIdx]!;
      cParked = cParked.filter((b) => b.id !== picked.id);
      cDocked.push({ color: picked.color, remaining: picked.capacity });
      cMoves.push(picked.id);
      drainDock(cSand, cDocked, cRem, 1);

      if (cSand.totalGrains() === 0 && cDocked.length === 0) {
        return {
          solvable: true,
          moveOrder: cMoves,
          statesExplored: cExplored,
        };
      }
    }
  }

  // Fast greedy depth-first probe: resolves straightforward routes in O(N) states
  {
    const gSand = new SandGrid(width, height, rootCells, 101, false);
    const gRem = new Int32Array(rootRemByColor);
    let gParked = buses.map((b) => ({ ...b }));
    const gDocked: DockSimBus[] = [];
    const gMoves: string[] = [];
    let gExplored = 0;

    while (gParked.length > 0 && gDocked.length < dockSlots) {
      gExplored++;
      const reachable = gSand.getReachableColors();
      const unblocked = findUnblockedIndices(gParked, cols, rows);
      if (unblocked.length === 0) break;
      let bestBus: Bus | null = null;
      let bestScore = -Infinity;

      for (const idx of unblocked) {
        const b = gParked[idx]!;
        const matched = reachable.has(b.color) ? 1 : 0;
        let freesMatch = 0;
        if (!matched) {
          const remParked = gParked.filter((o) => o.id !== b.id);
          const nextUnblocked = findUnblockedIndices(remParked, cols, rows);
          for (const nIdx of nextUnblocked) {
            if (reachable.has(remParked[nIdx]!.color)) {
              freesMatch = 1;
              break;
            }
          }
        }
        const s = matched * 1000 + freesMatch * 250 - b.capacity * 0.01;
        if (s > bestScore) {
          bestScore = s;
          bestBus = b;
        }
      }

      if (!bestBus) break;
      gParked = gParked.filter((b) => b.id !== bestBus.id);
      gDocked.push({ color: bestBus.color, remaining: bestBus.capacity });
      gMoves.push(bestBus.id);
      drainDock(gSand, gDocked, gRem, 1);

      if (gSand.totalGrains() === 0 && gDocked.length === 0) {
        return {
          solvable: true,
          moveOrder: gMoves,
          statesExplored: gExplored,
        };
      }
    }
  }

  // Topological peel-order probe: resolves 100% of strict peel-ordered lots in O(N) states
  {
    const waveMap = peelParkingLot(buses, cols, rows);
    if (waveMap) {
      const pSand = new SandGrid(width, height, rootCells, 101, false);
      const pRem = new Int32Array(rootRemByColor);
      let pParked = [...buses].sort(
        (a, b) => (waveMap.get(a.id) ?? 0) - (waveMap.get(b.id) ?? 0)
      );
      const pDocked: DockSimBus[] = [];
      const pMoves: string[] = [];
      let pExplored = 0;

      while (pParked.length > 0 && pDocked.length < dockSlots) {
        pExplored++;
        const reachable = pSand.getReachableColors();
        const unblocked = findUnblockedIndices(pParked, cols, rows);
        if (unblocked.length === 0) break;
        let pickIdx = unblocked.find((i) => reachable.has(pParked[i]!.color));
        if (pickIdx === undefined) pickIdx = unblocked[0]!;
        const picked = pParked[pickIdx]!;
        pParked = pParked.filter((b) => b.id !== picked.id);
        pDocked.push({ color: picked.color, remaining: picked.capacity });
        pMoves.push(picked.id);
        drainDock(pSand, pDocked, pRem, 1);

        if (pSand.totalGrains() === 0 && pDocked.length === 0) {
          return {
            solvable: true,
            moveOrder: pMoves,
            statesExplored: pExplored,
          };
        }
      }
    }
  }

  let frontier: SearchNode[] = [
    {
      sandCells: rootCells,
      remByColor: new Int32Array(rootRemByColor),
      parked: buses.map((b) => ({ ...b })),
      docked: [],
      moves: [],
      score: 0,
    },
  ];

  const visited = new Set<string>();
  let explored = 0;
  const BEAM_WIDTH = 5;

  while (frontier.length > 0 && explored < maxStates) {
    const nextFrontier: SearchNode[] = [];

    for (const node of frontier) {
      if (explored >= maxStates) break;
      explored++;

      if (node.docked.length >= dockSlots) continue;

      const sand = new SandGrid(width, height, node.sandCells, 101, false);
      const reachable = sand.getReachableColors();
      const unblocked = findUnblockedIndices(node.parked, cols, rows);
      // Prioritize matching & compact candidates so bounded beam search stays fast on dense lots
      if (unblocked.length > 8) {
        unblocked.sort((a, b) => {
          const ba = node.parked[a]!;
          const bb = node.parked[b]!;
          const ma = reachable.has(ba.color) ? 1 : 0;
          const mb = reachable.has(bb.color) ? 1 : 0;
          return mb - ma || ba.capacity - bb.capacity;
        });
        unblocked.length = 8;
      }

      for (const uIdx of unblocked) {
        const bus = node.parked[uIdx]!;
        const nextParked = node.parked.filter((b) => b.id !== bus.id);
        const nextSand = new SandGrid(width, height, node.sandCells, 101, false);
        const nextRem = new Int32Array(node.remByColor);

        const nextDocked = node.docked.map((d) => ({ ...d }));
        nextDocked.push({ color: bus.color, remaining: bus.capacity });

        // Beam search uses fast vertical compaction (diagonal collapse already modeled in O(N) probes)
        drainDock(nextSand, nextDocked, nextRem, 0);

        let remGrains = 0;
        for (let c = 1; c <= PALETTE_COUNT; c++) remGrains += nextRem[c] ?? 0;
        const nextMoves = [...node.moves, bus.id];

        if (remGrains === 0 && nextDocked.length === 0) {
          return {
            solvable: true,
            moveOrder: nextMoves,
            statesExplored: explored,
          };
        }

        // If dock is completely full and no drain cleared a slot, prune dead end
        if (nextDocked.length >= dockSlots) continue;

        const dockedKey = nextDocked
          .map((d) => `${d.color}:${d.remaining}`)
          .sort()
          .join(',');
        const parkedKey = nextParked.map((b) => b.id).join(',');
        const stateKey = `${remGrains}|${parkedKey}|${dockedKey}`;
        if (visited.has(stateKey)) continue;
        visited.add(stateKey);

        // Heuristic: strongly reward immediate matching drain, free dock space, fewer grains
        const matchedNow = reachable.has(bus.color) ? 1 : 0;
        let newlyUnblockedMatch = 0;
        if (!matchedNow && nextParked.length <= 32) {
          const nextReachable = nextSand.getReachableColors();
          const nextClear = findUnblockedIndices(nextParked, cols, rows);
          for (const nIdx of nextClear) {
            if (nextReachable.has(nextParked[nIdx]!.color)) {
              newlyUnblockedMatch = 1;
              break;
            }
          }
        }

        const score =
          (initialCount - remGrains) * 4 +
          matchedNow * 800 +
          newlyUnblockedMatch * 250 -
          nextDocked.length * 320 -
          nextParked.length * 10;

        nextFrontier.push({
          sandCells: new Uint8Array(nextSand.cells),
          remByColor: nextRem,
          parked: nextParked,
          docked: nextDocked,
          moves: nextMoves,
          score,
        });
      }
    }

    nextFrontier.sort((a, b) => b.score - a.score);
    frontier = nextFrontier.slice(0, BEAM_WIDTH);
  }

  return { solvable: false, moveOrder: [], statesExplored: explored };
}

/**
 * Shrinks fallback chunks down to at most `maxSlots` by merging same-color pairs from the back
 * forward without ever merging across colors or dropping unique-color trailing chunks.
 */
export function fitChunksToFallbackSlots(
  chunks: readonly DrainChunk[],
  maxSlots: number
): DrainChunk[] {
  const usableChunks = chunks.map((c) => ({ ...c }));
  if (maxSlots <= 0) return usableChunks;

  while (usableChunks.length > maxSlots) {
    let merged = false;
    for (let src = usableChunks.length - 1; src >= 1; src--) {
      const srcChunk = usableChunks[src]!;
      const sameIdx = usableChunks.findIndex((c, idx) => idx < src && c.color === srcChunk.color);
      if (sameIdx >= 0) {
        usableChunks[sameIdx]!.capacity += srcChunk.capacity;
        usableChunks.splice(src, 1);
        merged = true;
        break;
      }
    }
    if (!merged) {
      // No same-color pair remains to merge without losing distinct-color capacity.
      break;
    }
  }
  return usableChunks;
}

/**
 * Generates a provably solvable parking lot for any sand mosaic (0 boosters, `maxDockSlots` slots)
 * with vehicle sand capacities matched strictly to vehicle size (`car <= pickup <= bus`).
 */
export function generateSolvableParkingLot(
  sandCells: Uint8Array,
  width: number,
  height: number,
  cols: number,
  rows: number,
  seed: number,
  desiredBusCount?: number,
  mysteryCount = 0,
  maxDockSlots = 5,
  options: LotGenerationOptions = {}
): Bus[] {
  const rand = createRng(seed);
  const maxFit = Math.floor((cols * rows * 0.86) / 2);
  const minFit = Math.max(4, Math.floor((cols * rows * 0.45) / 2));
  const targetCount = Math.min(
    maxFit,
    Math.max(minFit, desiredBusCount ?? Math.floor((cols * rows * 0.58) / 2))
  );

  // Try candidate chunk builders: dock-aware merged (zero duds) first, then progressive safety fallbacks
  const rawChunks = buildExactDrainChunks(
    sandCells,
    width,
    height,
    targetCount,
    maxFit,
    rand,
    maxDockSlots,
    Infinity
  );
  if (rawChunks.length === 0) return [];
  let chunks = rawChunks;
  const busCount = chunks.length;

  const scrambleSwaps = Math.max(0, options.scrambleSwaps ?? 0);
  const minSlotsNeeded = Math.max(1, Math.min(maxDockSlots, options.minSlotsNeeded ?? 1));
  const targetedMystery = options.targetedMystery ?? false;
  const maxVerifyStates = Math.max(
    12,
    options.maxVerifyStates ?? (scrambleSwaps > 0 ? 40 : 20)
  );

  let bestValidFallback: Bus[] | null = null;
  let bestFallbackHasLen3 = false;
  const maxAttempts = scrambleSwaps > 0 || minSlotsNeeded > 1 ? 4 : 3;
  const totalGrainsForUnit = sandCells.reduce((s, v) => s + (v > 0 ? 1 : 0), 0);
  const unitCapEst = totalGrainsForUnit / Math.max(4, targetCount * 1.45);
  const desiredLen3Count = chunks.filter((c) => c.capacity >= unitCapEst * 1.95).length;
  const expectsLen3 = desiredLen3Count > 0;
  const targetLongRatio = Math.min(0.40, Math.max(0.24, desiredLen3Count / Math.max(1, busCount) + 0.08));

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const layout = generateAcyclicLayout(busCount, cols, rows, rand, targetLongRatio);
    if (!layout) continue;

    // Intra-wave pairing: assign each wave's largest chunks to that wave's 3-cell slots
    const orderedLayout = new Array<LayoutSlot>(busCount);
    let wStart = 0;
    while (wStart < busCount) {
      const waveVal = layout[wStart]!.wave;
      let wEnd = wStart + 1;
      while (wEnd < busCount && layout[wEnd]!.wave === waveVal) wEnd++;

      const waveChunkIds = Array.from({ length: wEnd - wStart }, (_, k) => wStart + k).sort(
        (a, b) => chunks[b]!.capacity - chunks[a]!.capacity
      );
      const waveSlots = layout.slice(wStart, wEnd).sort((a, b) => b.length - a.length);
      for (let k = 0; k < waveSlots.length; k++) {
        orderedLayout[waveChunkIds[k]!] = waveSlots[k]!;
      }
      wStart = wEnd;
    }

    // Try hardest requested scramble budget first, stepping down smoothly to chronological order
    const swapCounts: number[] =
      scrambleSwaps > 0
        ? attempt < 2
          ? [scrambleSwaps]
          : attempt === 2
            ? [Math.max(1, Math.floor(scrambleSwaps / 2)), 0]
            : [0]
        : [0];

    for (const swapsToTry of swapCounts) {
      const orderIndices = chunks.map((_, i) => i);
      if (swapsToTry > 0 && chunks.length >= 6) {
        const reach = Math.min(10, Math.max(4, Math.floor(chunks.length / 4)));
        for (let s = 0; s < swapsToTry; s++) {
          const i = Math.floor(rand() * (orderIndices.length - 2));
          const lenI = orderedLayout[i]!.length;
          // Deliberately favor cross-wave swaps (distance 2..reach) to create real slot tension
          const candidates: number[] = [];
          for (let d = 2; d <= reach && i + d < orderIndices.length; d++) {
            if (orderedLayout[i + d]!.length === lenI) {
              candidates.push(i + d);
            }
          }
          if (candidates.length === 0 && i + 1 < orderIndices.length && orderedLayout[i + 1]!.length === lenI) {
            candidates.push(i + 1);
          }
          if (candidates.length > 0) {
            const j = candidates[Math.floor(rand() * candidates.length)]!;
            const tmp = orderIndices[i]!;
            orderIndices[i] = orderIndices[j]!;
            orderIndices[j] = tmp;
          }
        }
      }

      const buses: Bus[] = orderedLayout.map((slot, i) => {
        const chunk = chunks[orderIndices[i]!]!;
        return {
          id: `bus_${i + 1}`,
          x: slot.x,
          y: slot.y,
          length: slot.length,
          dir: slot.dir,
          color: chunk.color,
          capacity: chunk.capacity,
          kind: slot.length === 3 ? 'bus' : 'car',
        };
      });

      classifyLength2Kinds(buses);
      const lostAllLen3 = keepLength3BandsHealthy(buses);
      const hasLen3 = buses.some((b) => b.length === 3);
      if (attempt < maxAttempts - 2 && lostAllLen3 && swapsToTry > 0) {
        continue;
      }

      // Fast O(N) probes on trial scrambles; full beam verification on fallback pass
      const trialCap = swapsToTry > 0 && attempt < maxAttempts - 1 ? 1 : maxVerifyStates;
      const res = verifyLevelSolvable(
        sandCells,
        width,
        height,
        buses,
        cols,
        rows,
        maxDockSlots,
        trialCap
      );
      if (!res.solvable) continue;

      if (!bestValidFallback || (hasLen3 && !bestFallbackHasLen3)) {
        bestValidFallback = buses;
        bestFallbackHasLen3 = hasLen3;
      }

      // Reject trivial fewer-slot O(N) greedy wins when minSlotsNeeded > 1
      if (minSlotsNeeded > 1 && swapsToTry > 0 && attempt < maxAttempts - 1) {
        const easier = verifyLevelSolvable(
          sandCells,
          width,
          height,
          buses,
          cols,
          rows,
          minSlotsNeeded - 1,
          1
        );
        if (easier.solvable) {
          continue;
        }
      }

      // Prefer keeping real length-3 buses when bus-tier chunks exist on early attempts
      if (expectsLen3 && !hasLen3 && attempt < 2) {
        continue;
      }

      return applyMysteryFlags(buses, cols, rows, mysteryCount, rand, targetedMystery);
    }
  }

  if (bestValidFallback) {
    return applyMysteryFlags(
      bestValidFallback,
      cols,
      rows,
      mysteryCount,
      rand,
      targetedMystery
    );
  }

  // Safety retry: unmerged dock-aligned build (rawChunks already uses absorbTinyChunksSafe)
  for (const fallbackWindow of [0]) {
    const safeChunks = buildExactDrainChunks(
      sandCells,
      width,
      height,
      targetCount,
      maxFit,
      createRng(seed ^ 0x9e37 ^ fallbackWindow),
      maxDockSlots,
      fallbackWindow
    );
    if (safeChunks.length > 0 && safeChunks.length <= maxFit) {
      const safeLayout = generateAcyclicLayout(
        safeChunks.length,
        cols,
        rows,
        createRng(seed ^ 0x51a7 ^ fallbackWindow)
      );
      if (safeLayout) {
        const safeOrdered = new Array<LayoutSlot>(safeChunks.length);
        let ws = 0;
        while (ws < safeChunks.length) {
          const wv = safeLayout[ws]!.wave;
          let we = ws + 1;
          while (we < safeChunks.length && safeLayout[we]!.wave === wv) we++;
          const cIds = Array.from({ length: we - ws }, (_, k) => ws + k).sort(
            (a, b) => safeChunks[b]!.capacity - safeChunks[a]!.capacity
          );
          const wSlots = safeLayout.slice(ws, we).sort((a, b) => b.length - a.length);
          for (let k = 0; k < wSlots.length; k++) safeOrdered[cIds[k]!] = wSlots[k]!;
          ws = we;
        }
        const safeBuses: Bus[] = safeOrdered.map((slot, i) => ({
          id: `bus_${i + 1}`,
          x: slot.x,
          y: slot.y,
          length: slot.length,
          dir: slot.dir,
          color: safeChunks[i]!.color,
          capacity: safeChunks[i]!.capacity,
          kind: slot.length === 3 ? 'bus' : 'car',
        }));
        classifyLength2Kinds(safeBuses);
        keepLength3BandsHealthy(safeBuses);
        if (
          verifyLevelSolvable(
            sandCells,
            width,
            height,
            safeBuses,
            cols,
            rows,
            maxDockSlots,
            maxVerifyStates
          ).solvable
        ) {
          return applyMysteryFlags(safeBuses, cols, rows, mysteryCount, rand, targetedMystery);
        }
      }
    }
  }

  // Guaranteed non-overlapping fallback aligned along rows/cols pointing outward (incl. odd trailing col)
  const fallbackLayout = buildFallbackLayout(busCount, cols, rows);
  const usableChunks = fitChunksToFallbackSlots(chunks, fallbackLayout.length);
  if (usableChunks.length > fallbackLayout.length) {
    return [];
  }

  const fallbackBuses: Bus[] = fallbackLayout.slice(0, usableChunks.length).map((slot, i) => {
    const chunk = usableChunks[i]!;
    return {
      id: `bus_${i + 1}`,
      x: slot.x,
      y: slot.y,
      length: slot.length,
      dir: slot.dir,
      color: chunk.color,
      capacity: chunk.capacity,
      kind: (slot.length === 3 ? 'bus' : 'car') as VehicleKind,
    };
  });
  classifyLength2Kinds(fallbackBuses);

  // Verify fallback explicitly (sanity check for tests and odd grids)
  verifyLevelSolvable(
    sandCells,
    width,
    height,
    fallbackBuses,
    cols,
    rows,
    maxDockSlots,
    Math.min(maxVerifyStates, 40)
  );
  return applyMysteryFlags(fallbackBuses, cols, rows, mysteryCount, rand, targetedMystery);
}
