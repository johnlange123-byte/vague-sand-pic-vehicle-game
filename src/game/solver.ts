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
  pairChunksToWaveLayout,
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

  const rootSnap = startSand.cloneState();
  const rootCells = rootSnap.cells;
  const rootMinSandY = rootSnap.minSandY;
  const probeSand = new SandGrid(width, height, undefined, 101, false);
  const isRemZero = (rem: Int32Array): boolean => {
    for (let c = 1; c <= PALETTE_COUNT; c++) {
      if ((rem[c] ?? 0) > 0) return false;
    }
    return true;
  };

  // Exact construction-order probe (reachable-first): resolves both unscrambled and scrambled
  // peel-built lots in O(N) states without failing on swapped indices.
  {
    probeSand.restoreSolverSnapshot(rootCells, 101, 0, rootMinSandY);
    const cRem = new Int32Array(rootRemByColor);
    let cParked = buses.map((b) => ({ ...b }));
    const cDocked: DockSimBus[] = [];
    const cMoves: string[] = [];
    let cExplored = 0;

    while (cParked.length > 0 && cDocked.length < dockSlots) {
      cExplored++;
      const reachable = probeSand.getReachableColors();
      const unblocked = findUnblockedIndices(cParked, cols, rows);
      if (unblocked.length === 0) break;
      let pickIdx = unblocked.find((i) => reachable.has(cParked[i]!.color));
      if (pickIdx === undefined) pickIdx = unblocked[0]!;
      const picked = cParked[pickIdx]!;
      cParked = cParked.filter((b) => b.id !== picked.id);
      cDocked.push({ color: picked.color, remaining: picked.capacity });
      cMoves.push(picked.id);
      drainDock(probeSand, cDocked, cRem, 1);

      if (isRemZero(cRem) && cDocked.length === 0) {
        return {
          solvable: true,
          moveOrder: cMoves,
          statesExplored: cExplored,
        };
      }
    }
  }

  // Strict-index construction-order probe: resolves isChunkOrderSolvable-verified lots in exact N steps
  {
    probeSand.restoreSolverSnapshot(rootCells, 101, 0, rootMinSandY);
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
      drainDock(probeSand, oDocked, oRem, 1);

      if (isRemZero(oRem) && oDocked.length === 0) {
        return {
          solvable: true,
          moveOrder: oMoves,
          statesExplored: oExplored,
        };
      }
    }
  }

  // Fast greedy depth-first probe: resolves straightforward routes in O(N) states
  {
    probeSand.restoreSolverSnapshot(rootCells, 101, 0, rootMinSandY);
    const gRem = new Int32Array(rootRemByColor);
    let gParked = buses.map((b) => ({ ...b }));
    const gDocked: DockSimBus[] = [];
    const gMoves: string[] = [];
    let gExplored = 0;

    while (gParked.length > 0 && gDocked.length < dockSlots) {
      gExplored++;
      const reachable = probeSand.getReachableColors();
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
      drainDock(probeSand, gDocked, gRem, 1);

      if (isRemZero(gRem) && gDocked.length === 0) {
        return {
          solvable: true,
          moveOrder: gMoves,
          statesExplored: gExplored,
        };
      }
    }
  }

  // Topological peel-order probe: resolves 100% of strict peel-ordered lots in O(N) states.
  // Skip when `buses` is already non-decreasing by wave (identical order to Probe 2 above).
  {
    const waveMap = peelParkingLot(buses, cols, rows);
    if (waveMap) {
      let alreadyWaveSorted = true;
      for (let i = 1; i < buses.length; i++) {
        if ((waveMap.get(buses[i]!.id) ?? 0) < (waveMap.get(buses[i - 1]!.id) ?? 0)) {
          alreadyWaveSorted = false;
          break;
        }
      }
      if (!alreadyWaveSorted) {
        probeSand.restoreSolverSnapshot(rootCells, 101, 0, rootMinSandY);
        const pRem = new Int32Array(rootRemByColor);
        let pParked = [...buses].sort(
          (a, b) => (waveMap.get(a.id) ?? 0) - (waveMap.get(b.id) ?? 0)
        );
        const pDocked: DockSimBus[] = [];
        const pMoves: string[] = [];
        let pExplored = 0;

        while (pParked.length > 0 && pDocked.length < dockSlots) {
          pExplored++;
          const reachable = probeSand.getReachableColors();
          const unblocked = findUnblockedIndices(pParked, cols, rows);
          if (unblocked.length === 0) break;
          let pickIdx = unblocked.find((i) => reachable.has(pParked[i]!.color));
          if (pickIdx === undefined) pickIdx = unblocked[0]!;
          const picked = pParked[pickIdx]!;
          pParked = pParked.filter((b) => b.id !== picked.id);
          pDocked.push({ color: picked.color, remaining: picked.capacity });
          pMoves.push(picked.id);
          drainDock(probeSand, pDocked, pRem, 1);

          if (isRemZero(pRem) && pDocked.length === 0) {
            return {
              solvable: true,
              moveOrder: pMoves,
              statesExplored: pExplored,
            };
          }
        }
      }
    }
  }

  // When caller asks for O(N) probes only (maxStates <= 1) on multi-bus boards, skip root beam expansion
  if (maxStates <= 1 && buses.length > 1) {
    return { solvable: false, moveOrder: [], statesExplored: 0 };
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
  const maxAttempts = 3;
  const totalGrainsForUnit = sandCells.reduce((s, v) => s + (v > 0 ? 1 : 0), 0);
  const unitCapEst = totalGrainsForUnit / Math.max(4, targetCount * 1.45);
  const desiredLen3Count = chunks.filter((c) => c.capacity >= unitCapEst * 1.95).length;
  const maxChunkCap = Math.max(...chunks.map((c) => c.capacity));
  const minChunkCap = Math.min(...chunks.map((c) => c.capacity));
  const expectsLen3 =
    desiredLen3Count > 0 || (busCount >= 10 && cols >= 6 && maxChunkCap >= minChunkCap * 1.65);
  const targetLongRatio = Math.min(
    0.42,
    Math.max(
      maxDockSlots <= 4 ? 0.26 : 0.24,
      desiredLen3Count / Math.max(1, busCount) + (maxDockSlots <= 4 ? 0.10 : 0.08)
    )
  );

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    // Cheap layout pre-selection (<2ms total): pick a layout whose waves preserve length-3 buses
    // BEFORE paying for expensive sand verification.
    let orderedLayout: LayoutSlot[] | null = null;
    let bestLayoutScore = -1;
    const layoutTries = expectsLen3 || busCount >= 8 ? (attempt === 0 ? 8 : 6) : 1;
    const minTail8Grains = busCount >= 8 ? totalGrainsForUnit * 0.051 : 0;
    const desiredSurviving =
      maxDockSlots <= 4 && attempt === 0 ? Math.min(2, Math.max(1, desiredLen3Count)) : 1;
    for (let lt = 0; lt < layoutTries; lt++) {
      const longRatio = lt === 0 ? targetLongRatio : Math.min(0.42, targetLongRatio + 0.04);
      const candidate = generateAcyclicLayout(busCount, cols, rows, rand, longRatio);
      if (!candidate) continue;
      const paired = pairChunksToWaveLayout(candidate, chunks);
      let tailOk = 1;
      if (minTail8Grains > 0) {
        const probeBuses: Bus[] = paired.orderedLayout.map((slot, i) => ({
          id: `p_${i}`,
          x: slot.x,
          y: slot.y,
          length: slot.length,
          dir: slot.dir,
          color: chunks[i]!.color,
          capacity: chunks[i]!.capacity,
          kind: slot.length === 3 ? 'bus' : 'car',
        }));
        keepLength3BandsHealthy(probeBuses);
        const wMap = peelParkingLot(probeBuses, cols, rows);
        if (wMap) {
          const byWave = [...probeBuses].sort(
            (a, b) => (wMap.get(a.id) ?? 0) - (wMap.get(b.id) ?? 0)
          );
          let tail8Sum = 0;
          for (let k = byWave.length - 8; k < byWave.length; k++) tail8Sum += byWave[k]!.capacity;
          if (tail8Sum < minTail8Grains) tailOk = 0;
        }
      }
      const score = tailOk * 1000 + Math.min(10, paired.survivingLen3);
      if (score > bestLayoutScore) {
        bestLayoutScore = score;
        orderedLayout = paired.orderedLayout;
      }
      if (tailOk === 1 && (!expectsLen3 || paired.survivingLen3 >= desiredSurviving)) break;
    }
    if (!orderedLayout) continue;

    // Try hardest requested scramble budget first, stepping down cleanly to half then chronological
    const swapCounts: number[] =
      scrambleSwaps > 0
        ? attempt === 0
          ? [scrambleSwaps]
          : attempt === 1
            ? [Math.max(1, Math.floor(scrambleSwaps / 2))]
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
      if (attempt < maxAttempts - 1 && lostAllLen3 && swapsToTry > 0) {
        continue;
      }

      // Guard peel-wave tail-8 share invariant (>= 5.05% of board grains) after length-3 adjustments
      if (buses.length >= 8 && totalGrainsForUnit > 0 && attempt < maxAttempts - 1) {
        const postWave = peelParkingLot(buses, cols, rows);
        if (postWave) {
          const byWave = [...buses].sort(
            (a, b) => (postWave.get(a.id) ?? 0) - (postWave.get(b.id) ?? 0)
          );
          let tail8Sum = 0;
          for (let k = byWave.length - 8; k < byWave.length; k++) tail8Sum += byWave[k]!.capacity;
          if (tail8Sum * 100 < totalGrainsForUnit * 5.05) {
            continue;
          }
        }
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
  const tryFallbackChunks = (sourceChunks: readonly DrainChunk[]): Bus[] | null => {
    const usableChunks = fitChunksToFallbackSlots(sourceChunks, fallbackLayout.length);
    if (usableChunks.length > fallbackLayout.length || usableChunks.length === 0) {
      return null;
    }
    const candidateBuses: Bus[] = fallbackLayout.slice(0, usableChunks.length).map((slot, i) => {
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
    classifyLength2Kinds(candidateBuses);
    const verified = verifyLevelSolvable(
      sandCells,
      width,
      height,
      candidateBuses,
      cols,
      rows,
      maxDockSlots,
      Math.min(maxVerifyStates, 40)
    );
    return verified.solvable ? candidateBuses : null;
  };

  const verifiedFallback =
    tryFallbackChunks(chunks) ??
    tryFallbackChunks(
      buildExactDrainChunks(
        sandCells,
        width,
        height,
        Math.min(targetCount, fallbackLayout.length),
        fallbackLayout.length,
        createRng(seed ^ 0x6b43),
        maxDockSlots,
        0
      )
    );
  if (!verifiedFallback) {
    return [];
  }
  return applyMysteryFlags(verifiedFallback, cols, rows, mysteryCount, rand, targetedMystery);
}
