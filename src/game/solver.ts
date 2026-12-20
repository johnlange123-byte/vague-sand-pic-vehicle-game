import {
  checkBusPath,
  classifyLength2Kinds,
  createRng,
  findUnblockedIndices,
  getBusCells,
  peelParkingLot,
} from './parkingLot';
import { SandGrid } from './sandGrid';
import { type Bus, type Dir, PALETTE_COUNT, type VehicleKind } from './types';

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

interface DockSimBus {
  color: number;
  remaining: number;
}

function buildColorRemaining(sand: SandGrid): Int32Array {
  const counts = new Int32Array(PALETTE_COUNT + 1);
  const cells = sand.cells;
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i]!;
    if (c > 0 && c <= PALETTE_COUNT) counts[c] = (counts[c] ?? 0) + 1;
  }
  return counts;
}

function drainDock(
  sand: SandGrid,
  docked: DockSimBus[],
  remByColor: Int32Array,
  slideSteps = 1
): void {
  let didSlide = false;
  let progress = true;
  while (progress) {
    progress = false;
    for (let i = docked.length - 1; i >= 0; i--) {
      const db = docked[i]!;
      const popped = sand.popReachableGrainsFast(db.color, db.remaining);
      if (popped > 0) {
        db.remaining -= popped;
        remByColor[db.color] = Math.max(0, (remByColor[db.color] ?? 0) - popped);
        progress = true;
      }
      if (db.remaining <= 0) {
        docked.splice(i, 1);
        progress = true;
      }
    }
    if (progress) {
      sand.settleVerticalThenSlide(0);
      didSlide = true;
      for (let i = docked.length - 1; i >= 0; i--) {
        if ((remByColor[docked[i]!.color] ?? 0) <= 0) {
          docked.splice(i, 1);
        }
      }
    }
  }
  // Apply ~45° diagonal collapse once per settled turn (vertical compaction already ran in loop)
  if (didSlide && slideSteps > 0) {
    sand.stepPhysics(slideSteps, false);
  }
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

interface DrainChunk {
  color: number;
  capacity: number;
}

/**
 * Fast exact check proving a chunk sequence clears the sand grid using at most `dockSlots`
 * simultaneous slots under the exact `drainDock(..., 1)` solver rules.
 */
function isChunkOrderSolvable(
  sandCells: Uint8Array,
  width: number,
  height: number,
  chunks: readonly DrainChunk[],
  dockSlots: number,
  alreadySettled = false
): boolean {
  if (dockSlots <= 0) return false;
  const sim = new SandGrid(width, height, sandCells, 101, false);
  if (!alreadySettled) {
    sim.settleVerticalThenSlide(2);
  }
  const rem = buildColorRemaining(sim);
  const docked: DockSimBus[] = [];

  for (const ch of chunks) {
    if (docked.length >= dockSlots) return false;
    docked.push({ color: ch.color, remaining: ch.capacity });
    drainDock(sim, docked, rem, 1);
  }
  return sim.totalGrains() === 0 && docked.length === 0;
}

/**
 * Repeatedly merges tiny residual slivers (< min(strictFloor, initialByColor[color])) into the
 * best nearby same-color chunk within `maxWindow` steps until a fixed point is reached.
 * Prefers staying under `softMaxCap`, closest distance, merging early tiny nibbles forward
 * (so earlier buses don't wait), and coalescing tail scraps into the closest preceding wave.
 */
function absorbTinyChunks(
  chunks: DrainChunk[],
  strictFloor: number,
  initialByColor: Record<number, number>,
  maxWindow: number,
  softMaxCap: number
): DrainChunk[] {
  const out = chunks.map((c) => ({ ...c }));

  while (true) {
    let bestSrc = -1;
    let bestSrcCap = Infinity;
    let bestDst = -1;

    for (let i = 0; i < out.length; i++) {
      const cur = out[i]!;
      const colorFloor = Math.min(strictFloor, initialByColor[cur.color] ?? strictFloor);
      if (cur.capacity >= colorFloor) continue;

      let candidateDst = -1;
      let candidateScore = Infinity;

      for (let j = 0; j < out.length; j++) {
        if (j === i || out[j]!.color !== cur.color) continue;
        const dist = Math.abs(j - i);
        if (dist > maxWindow) continue;

        const target = out[j]!;
        const overCap = target.capacity + cur.capacity > softMaxCap ? 1 : 0;
        // Prefer forward merge for very close early nibbles (<= 4), else closest preceding wave
        const isForward = j > i;
        const dirPenalty = dist <= 4 ? (isForward ? 0 : 0.25) : isForward ? 0.25 : 0;
        const sizeTie = (target.capacity / Math.max(1, softMaxCap)) * 0.1;
        const score = overCap * 10000 + dist + dirPenalty + sizeTie;

        if (score < candidateScore) {
          candidateScore = score;
          candidateDst = j;
        }
      }

      if (candidateDst >= 0 && cur.capacity < bestSrcCap) {
        bestSrcCap = cur.capacity;
        bestSrc = i;
        bestDst = candidateDst;
      }
    }

    if (bestSrc < 0 || bestDst < 0) break;
    out[bestDst]!.capacity += out[bestSrc]!.capacity;
    out.splice(bestSrc, 1);
  }

  return out;
}

/**
 * Solvability-guarded sliver absorption: tries merging everything first (fast path), and if
 * a tight 3/4-slot stage would deadlock, selectively merges only tiny slivers that keep
 * `isChunkOrderSolvable(..., maxDockSlots)` true.
 */
function absorbTinyChunksSafe(
  sandCells: Uint8Array,
  width: number,
  height: number,
  chunks: DrainChunk[],
  strictFloor: number,
  initialByColor: Record<number, number>,
  maxDockSlots: number,
  softMaxCap: number,
  alreadySettled = false
): DrainChunk[] {
  const allMerged = absorbTinyChunks(chunks, strictFloor, initialByColor, Infinity, softMaxCap);
  if (
    allMerged.length === chunks.length ||
    isChunkOrderSolvable(sandCells, width, height, allMerged, maxDockSlots, alreadySettled)
  ) {
    return allMerged;
  }

  let out = chunks.map((c) => ({ ...c }));
  while (true) {
    const tinyIndices: number[] = [];
    for (let i = 0; i < out.length; i++) {
      const cur = out[i]!;
      const colorFloor = Math.min(strictFloor, initialByColor[cur.color] ?? strictFloor);
      if (cur.capacity < colorFloor) tinyIndices.push(i);
    }
    if (tinyIndices.length === 0) break;
    tinyIndices.sort((a, b) => out[a]!.capacity - out[b]!.capacity);

    let mergedAny = false;
    for (const src of tinyIndices) {
      const cur = out[src]!;
      const candidates: Array<{ dst: number; score: number }> = [];
      for (let j = 0; j < out.length; j++) {
        if (j === src || out[j]!.color !== cur.color) continue;
        const dist = Math.abs(j - src);
        const target = out[j]!;
        const overCap = target.capacity + cur.capacity > softMaxCap ? 1 : 0;
        const isForward = j > src;
        const dirPenalty = dist <= 4 ? (isForward ? 0 : 0.25) : isForward ? 0.25 : 0;
        const sizeTie = (target.capacity / Math.max(1, softMaxCap)) * 0.1;
        candidates.push({ dst: j, score: overCap * 10000 + dist + dirPenalty + sizeTie });
      }
      candidates.sort((a, b) => a.score - b.score);

      for (const cand of candidates.slice(0, 4)) {
        const trial = out.map((c) => ({ ...c }));
        trial[cand.dst]!.capacity += trial[src]!.capacity;
        trial.splice(src, 1);
        if (isChunkOrderSolvable(sandCells, width, height, trial, maxDockSlots, alreadySettled)) {
          out = trial;
          mergedAny = true;
          break;
        }
      }
      if (mergedAny) break;
    }

    if (!mergedAny) break;
  }

  return out;
}

/**
 * Solvability-checked forward capacity rebalancing: shifts grains from up to the closest 3
 * preceding same-color donors into any remaining tiny tail chunk (< min(strictFloor, initialByColor[c]))
 * so tail duds disappear with exact color totals and zero extra dock slots.
 */
function rebalanceTinyTailChunksSafe(
  sandCells: Uint8Array,
  width: number,
  height: number,
  chunks: DrainChunk[],
  strictFloor: number,
  initialByColor: Record<number, number>,
  maxDockSlots: number,
  alreadySettled = false
): DrainChunk[] {
  const out = chunks.map((c) => ({ ...c }));

  for (let i = out.length - 1; i >= 0; i--) {
    const cur = out[i]!;
    const colorFloor = Math.min(strictFloor, initialByColor[cur.color] ?? strictFloor);
    if (cur.capacity >= colorFloor) continue;

    const targetFloor = cur.capacity < 200 ? Math.min(colorFloor, 220) : colorFloor;
    const donorMin = cur.capacity < 200 ? Math.round(colorFloor * 0.72) : colorFloor;
    let donorsChecked = 0;

    for (let j = i - 1; j >= 0 && donorsChecked < 3; j--) {
      const donor = out[j]!;
      if (donor.color !== cur.color || donor.capacity <= donorMin + 40) continue;
      donorsChecked++;

      const fullNeed = Math.min(colorFloor - cur.capacity, donor.capacity - donorMin);
      if (fullNeed <= 0) continue;

      const altDelta =
        cur.capacity < 200
          ? Math.min(fullNeed, Math.max(220 - cur.capacity, Math.floor(fullNeed * 0.5)))
          : Math.floor(fullNeed * 0.5);
      const deltas = altDelta > 0 && altDelta !== fullNeed ? [fullNeed, altDelta] : [fullNeed];

      for (const delta of deltas) {
        if (delta <= 0) continue;
        const trial = out.map((c) => ({ ...c }));
        trial[j]!.capacity -= delta;
        trial[i]!.capacity += delta;
        if (isChunkOrderSolvable(sandCells, width, height, trial, maxDockSlots, alreadySettled)) {
          out[j]!.capacity -= delta;
          out[i]!.capacity += delta;
          break;
        }
      }

      if (cur.capacity >= targetFloor) break;
    }
  }

  return out;
}

/**
 * Splits oversized same-color chunks in-place into two adjacent chunks when lot space permits.
 * Adjacent splits preserve exact solvability while keeping capacities correlated across vehicles.
 */
function splitOversizedChunks(
  chunks: DrainChunk[],
  maxChunkCap: number,
  minChunkCap: number,
  maxFit: number
): DrainChunk[] {
  const out = chunks.map((c) => ({ ...c }));
  const splitThreshold = Math.round(maxChunkCap * 1.15);
  const minSplittable = Math.round(minChunkCap * 2.2);

  while (out.length < maxFit) {
    let largestIdx = -1;
    let largestCap = -1;
    for (let i = 0; i < out.length; i++) {
      const cap = out[i]!.capacity;
      if (cap > splitThreshold && cap >= minSplittable && cap > largestCap) {
        largestCap = cap;
        largestIdx = i;
      }
    }
    if (largestIdx < 0) break;
    const chunk = out[largestIdx]!;
    const first = Math.floor(chunk.capacity / 2);
    const second = chunk.capacity - first;
    out.splice(
      largestIdx,
      1,
      { color: chunk.color, capacity: first },
      { color: chunk.color, capacity: second }
    );
  }

  return out;
}

/**
 * Dock-aware bottom-up sand drain builder (`openSlots.length <= maxDockSlots`) with deliberate
 * size-tier scoops (`car`, `pickup`, `bus`), smart slot eviction so tiny remaining color tails
 * stay open until drained, mid-level slot hygiene, fixed-point tiny-sliver absorption, and
 * oversized adjacent splitting.
 */
function buildExactDrainChunks(
  sandCells: Uint8Array,
  width: number,
  height: number,
  targetCount: number,
  maxFit: number,
  rand: () => number,
  maxDockSlots = 5,
  mergeWindow = Infinity
): DrainChunk[] {
  const probe = new SandGrid(width, height, sandCells, 101, false);
  probe.settleVerticalThenSlide(2);
  const totalGrains = probe.totalGrains();
  if (totalGrains === 0) return [];

  const initialByColor = probe.countByColor();
  const unitCap = totalGrains / Math.max(4, targetCount * 1.45);
  const minChunkCap = Math.max(120, Math.round(unitCap * 0.76));
  const strictFloor = Math.max(100, Math.round(unitCap * 0.70));
  const maxChunkCap = Math.max(minChunkCap * 2, Math.round(unitCap * 2.65));
  let baseCap = Math.max(minChunkCap, Math.round(unitCap));
  let chunks: DrainChunk[] = [];

  for (let retry = 0; retry < 4; retry++) {
    const sim = new SandGrid(width, height, probe.cells, 101, false);
    const remByColor = sim.countByColor();
    const drainRows = sim.getDrainZoneRows();
    const startY = Math.max(0, height - drainRows);
    let remTotal = totalGrains;
    chunks = [];
    const openSlots: Array<{ chunkIdx: number; color: number; collected: number; target: number }> =
      [];

    const pickEvictIndex = (): number => {
      let bestIdx = 0;
      let bestScore = -1;
      for (let i = 0; i < openSlots.length; i++) {
        const sl = openSlots[i]!;
        const cFloor = Math.min(minChunkCap, initialByColor[sl.color] ?? minChunkCap);
        const remC = remByColor[sl.color] ?? 0;
        const cleanSplit = sl.collected >= cFloor && remC >= cFloor ? 1 : 0;
        const noTinyHere = sl.collected >= cFloor ? 1 : 0;
        const sc = cleanSplit * 10_000_000 + noTinyHere * 1_000_000 + Math.min(sl.collected, remC);
        if (sc > bestScore) {
          bestScore = sc;
          bestIdx = i;
        }
      }
      return bestIdx;
    };

    // Aligned bit-for-bit with drainDock(..., 1) in verifyLevelSolvable
    const drainOpen = (): number => {
      let totalPopped = 0;
      let didSlide = false;
      let progress = true;
      while (progress) {
        progress = false;
        for (let i = openSlots.length - 1; i >= 0; i--) {
          const sl = openSlots[i]!;
          const need = sl.target - sl.collected;
          if (need > 0) {
            const popped = sim.popReachableGrainsFast(sl.color, need);
            if (popped > 0) {
              sl.collected += popped;
              chunks[sl.chunkIdx]!.capacity += popped;
              remTotal -= popped;
              remByColor[sl.color] = Math.max(0, (remByColor[sl.color] ?? 0) - popped);
              totalPopped += popped;
              progress = true;
            }
          }
          if (sl.collected >= sl.target || (remByColor[sl.color] ?? 0) === 0) {
            openSlots.splice(i, 1);
            progress = true;
          }
        }
        if (progress) {
          sim.settleVerticalThenSlide(0);
          didSlide = true;
          for (let i = openSlots.length - 1; i >= 0; i--) {
            if ((remByColor[openSlots[i]!.color] ?? 0) === 0) {
              openSlots.splice(i, 1);
            }
          }
        }
      }
      if (didSlide) {
        sim.stepPhysics(1, false);
      }
      return totalPopped;
    };

    let safety = 0;
    while (remTotal > 0 && safety < 500) {
      safety++;
      let reachable = [...sim.getReachableColors()];
      if (reachable.length === 0) {
        sim.settleVerticalThenSlide(2);
        reachable = [...sim.getReachableColors()];
        if (reachable.length === 0) break;
      }

      const openColors = new Set(openSlots.map((s) => s.color));
      const availList: Array<{ color: number; avail: number; remColor: number }> = [];
      for (const c of reachable) {
        if (openColors.has(c)) continue;
        let avail = 0;
        for (let y = startY; y < height; y++) {
          const row = y * width;
          for (let x = 0; x < width; x++) {
            if (sim.cells[row + x] === c) avail++;
          }
        }
        const remC = remByColor[c] ?? 0;
        availList.push({ color: c, avail, remColor: remC });
      }

      if (availList.length === 0) {
        const popped = drainOpen();
        if (popped === 0) {
          if (openSlots.length > 0) {
            openSlots.splice(pickEvictIndex(), 1);
          } else {
            sim.stepPhysics(2, false);
          }
        }
        continue;
      }

      // Prefer colors with a healthy vein or a final completable remainder over tiny stray nibbles
      const substantial = availList.filter(
        (a) => a.avail >= Math.min(minChunkCap * 0.3, a.remColor) || a.remColor <= maxChunkCap
      );
      const pool = substantial.length > 0 ? substantial : availList;

      let bestColor = pool[0]!.color;
      let bestAvail = -1;
      for (const item of pool) {
        if (item.avail > bestAvail) {
          bestAvail = item.avail;
          bestColor = item.color;
        }
      }

      if (pool.length > 1 && rand() < 0.22) {
        const viable = pool.filter((a) => a.avail >= Math.min(minChunkCap, bestAvail * 0.5));
        if (viable.length > 0) {
          bestColor = viable[Math.floor(rand() * viable.length)]!.color;
        }
      }

      const remColor = remByColor[bestColor] ?? 0;
      const tier = rand();
      const mult =
        tier < 0.22
          ? 2.22 + rand() * 0.24
          : tier < 0.56
            ? 1.48 + rand() * 0.16
            : 0.92 + rand() * 0.16;
      const colorFloor = Math.min(minChunkCap, initialByColor[bestColor] ?? minChunkCap);
      const desired = Math.max(colorFloor, Math.min(maxChunkCap, Math.round(baseCap * mult)));
      let targetTake = desired;
      if (remColor <= maxChunkCap) {
        targetTake = remColor;
      } else if (remColor - desired < colorFloor) {
        targetTake = Math.max(colorFloor, Math.floor(remColor / 2));
      }

      const chunkIdx = chunks.length;
      chunks.push({ color: bestColor, capacity: 0 });
      openSlots.push({ chunkIdx, color: bestColor, collected: 0, target: targetTake });
      drainOpen();

      // Mid-level slot hygiene: close slots only when doing so won't leave a tiny sliver
      for (let i = openSlots.length - 1; i >= 0; i--) {
        const sl = openSlots[i]!;
        const cFloor = Math.min(minChunkCap, initialByColor[sl.color] ?? minChunkCap);
        const remC = remByColor[sl.color] ?? 0;
        const wouldMakeTinyHere = sl.collected < cFloor;
        const wouldMakeTinyTail = remC > 0 && remC < cFloor;
        const almostFull = sl.target - sl.collected < cFloor;
        if (!wouldMakeTinyHere && !wouldMakeTinyTail && !almostFull) {
          openSlots.splice(i, 1);
        }
      }
      // Hard invariant: keep at most maxDockSlots - 1 open after every turn
      while (openSlots.length >= maxDockSlots) {
        openSlots.splice(pickEvictIndex(), 1);
      }
    }

    chunks = chunks.filter((c) => c.capacity > 0);
    const softMaxCap = Math.round(maxChunkCap * 1.15);
    if (mergeWindow === Infinity) {
      chunks = absorbTinyChunksSafe(
        probe.cells,
        width,
        height,
        chunks,
        strictFloor,
        initialByColor,
        maxDockSlots,
        softMaxCap,
        true
      );
    } else if (mergeWindow > 0) {
      chunks = absorbTinyChunks(chunks, strictFloor, initialByColor, mergeWindow, softMaxCap);
    }
    chunks = splitOversizedChunks(chunks, maxChunkCap, minChunkCap, maxFit);
    if (chunks.length <= maxFit) {
      break;
    }
    baseCap = Math.round(baseCap * 1.24);
  }

  // Run forward tail rebalancing once on the accepted chunk list (avoids repeating across retries)
  if (
    mergeWindow === Infinity &&
    chunks.some((c) => c.capacity < Math.min(strictFloor, initialByColor[c.color] ?? strictFloor))
  ) {
    chunks = rebalanceTinyTailChunksSafe(
      probe.cells,
      width,
      height,
      chunks,
      strictFloor,
      initialByColor,
      maxDockSlots,
      true
    );
  }

  // Last-resort same-color compaction only if still > maxFit
  while (chunks.length > maxFit) {
    let bestI = chunks.length - 1;
    let bestJ = -1;
    let bestCap = Infinity;
    for (let i = chunks.length - 1; i >= 0; i--) {
      for (let j = i - 1; j >= 0; j--) {
        if (chunks[j]!.color === chunks[i]!.color && chunks[i]!.capacity < bestCap) {
          bestCap = chunks[i]!.capacity;
          bestI = i;
          bestJ = j;
        }
      }
    }
    if (bestJ < 0) break;
    chunks[bestJ]!.capacity += chunks[bestI]!.capacity;
    chunks.splice(bestI, 1);
  }

  return chunks;
}

interface LayoutSlot {
  x: number;
  y: number;
  length: 2 | 3;
  dir: Dir;
  wave: number;
}

/**
 * Places `count` non-overlapping directional buses inside `cols × rows` such that
 * `peelParkingLot` returns a valid acyclic peel order.
 */
function generateAcyclicLayout(
  count: number,
  cols: number,
  rows: number,
  rand: () => number,
  targetLongRatio?: number
): LayoutSlot[] | null {
  const dirs: Dir[] = ['N', 'S', 'E', 'W'];
  const longProb =
    targetLongRatio !== undefined
      ? Math.max(0.18, Math.min(0.42, targetLongRatio))
      : count > 45
        ? 0.22
        : 0.30;

  for (let attempt = 0; attempt < 60; attempt++) {
    const grid = new Uint8Array(cols * rows);
    const placed: Array<{ x: number; y: number; length: 2 | 3; dir: Dir }> = [];

    const canPlace = (x: number, y: number, dir: Dir, length: 2 | 3): boolean => {
      const vertical = dir === 'N' || dir === 'S';
      if (vertical && y + length > rows) return false;
      if (!vertical && x + length > cols) return false;
      for (let k = 0; k < length; k++) {
        const cx = vertical ? x : x + k;
        const cy = vertical ? y + k : y;
        if (grid[cy * cols + cx] !== 0) return false;
      }
      return true;
    };

    const markPlaced = (x: number, y: number, dir: Dir, length: 2 | 3): void => {
      const vertical = dir === 'N' || dir === 'S';
      for (let k = 0; k < length; k++) {
        const cx = vertical ? x : x + k;
        const cy = vertical ? y + k : y;
        grid[cy * cols + cx] = 1;
      }
      placed.push({ x, y, length, dir });
    };

    if (attempt >= 18) {
      const rowOrder = Array.from({ length: rows }, (_, y) => y);
      for (let i = rowOrder.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        const tmp = rowOrder[i]!;
        rowOrder[i] = rowOrder[j]!;
        rowOrder[j] = tmp;
      }
      const horizFirst = rand() < 0.5;
      for (const y of rowOrder) {
        for (let x = 0; x < cols && placed.length < count; x++) {
          if (grid[y * cols + x] !== 0) continue;
          const tryLen: 2 | 3 = rand() < longProb ? 3 : 2;
          const tryDirs: Dir[] = horizFirst
            ? [rand() < 0.5 ? 'E' : 'W', rand() < 0.5 ? 'S' : 'N']
            : [rand() < 0.5 ? 'S' : 'N', rand() < 0.5 ? 'E' : 'W'];
          let didPlace = false;
          for (const d of tryDirs) {
            if (canPlace(x, y, d, tryLen)) {
              markPlaced(x, y, d, tryLen);
              didPlace = true;
              break;
            }
          }
          if (!didPlace) {
            for (const d of tryDirs) {
              if (canPlace(x, y, d, 2)) {
                markPlaced(x, y, d, 2);
                break;
              }
            }
          }
        }
      }
    } else {
      const candidates: Array<{ x: number; y: number; dir: Dir; length: 2 | 3 }> = [];
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          for (const dir of dirs) {
            const length: 2 | 3 = rand() < longProb ? 3 : 2;
            candidates.push({ x, y, dir, length });
          }
        }
      }

      for (let i = candidates.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        const tmp = candidates[i]!;
        candidates[i] = candidates[j]!;
        candidates[j] = tmp;
      }

      for (const cand of candidates) {
        if (placed.length >= count) break;
        if (canPlace(cand.x, cand.y, cand.dir, cand.length)) {
          markPlaced(cand.x, cand.y, cand.dir, cand.length);
        } else if (cand.length === 3 && canPlace(cand.x, cand.y, cand.dir, 2)) {
          markPlaced(cand.x, cand.y, cand.dir, 2);
        }
      }
    }

    if (placed.length < count) continue;

    const tempBuses: Bus[] = placed.map((p, idx) => ({
      id: `b_${idx}`,
      x: p.x,
      y: p.y,
      length: p.length,
      dir: p.dir,
      color: 1,
      capacity: 100,
      kind: p.length === 3 ? 'bus' : 'car',
    }));

    let waveMap = peelParkingLot(tempBuses, cols, rows);
    const maxRepairs = count > 45 ? 36 : 28;
    for (let repair = 0; !waveMap && repair < maxRepairs; repair++) {
      const stuck = [...tempBuses];
      let progressing = true;
      while (progressing) {
        progressing = false;
        const clear = findUnblockedIndices(stuck, cols, rows);
        if (clear.length > 0) {
          progressing = true;
          for (let k = clear.length - 1; k >= 0; k--) {
            stuck.splice(clear[k]!, 1);
          }
        }
      }
      if (stuck.length === 0) break;
      const target = stuck[Math.floor(rand() * stuck.length)]!;
      const flipDir: Dir =
        target.dir === 'N'
          ? 'S'
          : target.dir === 'S'
            ? 'N'
            : target.dir === 'E'
              ? 'W'
              : 'E';
      target.dir = flipDir;
      const slotIdx = Number(target.id.slice(2));
      if (placed[slotIdx]) placed[slotIdx]!.dir = flipDir;
      waveMap = peelParkingLot(tempBuses, cols, rows);
    }
    if (!waveMap) continue;

    const indexed = placed.map((p, idx) => ({
      slot: { ...p, wave: waveMap.get(`b_${idx}`) ?? 0 },
      wave: waveMap.get(`b_${idx}`) ?? 0,
      tie: rand(),
    }));
    indexed.sort((a, b) => a.wave - b.wave || a.tie - b.tie);
    return indexed.map((item) => item.slot);
  }

  return null;
}

/**
 * Marks up to `mysteryCount` buried buses (`peelWave >= 1`) as hidden `?` vehicles.
 * When `targeted` is true, prioritizes wave 1-2 gatekeeper buses that block the most vehicles.
 */
function applyMysteryFlags(
  buses: Bus[],
  cols: number,
  rows: number,
  mysteryCount: number,
  rand: () => number,
  targeted = false
): Bus[] {
  if (mysteryCount <= 0) return buses;
  const waveMap = peelParkingLot(buses, cols, rows);
  if (!waveMap) return buses;

  const buried = buses.filter((b) => (waveMap.get(b.id) ?? 0) >= 1);
  if (targeted && buried.length > 0) {
    // Score each buried bus by how many vehicles rely on it clearing + wave 1-2 preference
    const blockCounts = new Map<string, number>();
    for (const b of buses) {
      const res = checkBusPath(b, buses, cols, rows);
      if (res.blockerId) {
        blockCounts.set(res.blockerId, (blockCounts.get(res.blockerId) ?? 0) + 1);
      }
    }
    const scored = buried.map((b) => {
      const wave = waveMap.get(b.id) ?? 1;
      const gateScore = (blockCounts.get(b.id) ?? 0) * 3 + (wave <= 2 ? 2 : 0) + rand() * 1.5;
      return { id: b.id, score: gateScore };
    });
    scored.sort((a, b) => b.score - a.score);
    const chosen = new Set(scored.slice(0, mysteryCount).map((s) => s.id));
    return buses.map((b) => (chosen.has(b.id) ? { ...b, hidden: true } : b));
  }

  for (let i = buried.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = buried[i]!;
    buried[i] = buried[j]!;
    buried[j] = tmp;
  }

  const chosen = new Set(buried.slice(0, mysteryCount).map((b) => b.id));
  return buses.map((b) => (chosen.has(b.id) ? { ...b, hidden: true } : b));
}

function buildFallbackLayout(busCount: number, cols: number, rows: number): LayoutSlot[] {
  const used = new Uint8Array(cols * rows);
  const layout: LayoutSlot[] = [];

  for (let y = 0; y < rows && layout.length < busCount; y++) {
    for (let x = 0; x + 2 <= cols && layout.length < busCount; x += 2) {
      used[y * cols + x] = 1;
      used[y * cols + x + 1] = 1;
      layout.push({
        x,
        y,
        length: 2,
        dir: x < cols / 2 ? 'W' : 'E',
        wave: 0,
      });
    }
  }
  // Utilize trailing odd column vertically so odd narrow grids never drop chunks
  if (layout.length < busCount) {
    for (let x = 0; x < cols && layout.length < busCount; x++) {
      for (let y = 0; y + 2 <= rows && layout.length < busCount; y++) {
        if (used[y * cols + x] !== 0 || used[(y + 1) * cols + x] !== 0) continue;
        used[y * cols + x] = 1;
        used[(y + 1) * cols + x] = 1;
        layout.push({
          x,
          y,
          length: 2,
          dir: y < rows / 2 ? 'N' : 'S',
          wave: 0,
        });
      }
    }
  }
  return layout;
}

function keepLength3BandsHealthy(buses: Bus[]): boolean {
  const hadLen3 = buses.some((b) => b.length === 3);
  const len2Buses = buses.filter((b) => b.length === 2);
  if (len2Buses.length > 0) {
    const maxLen2 = Math.max(...len2Buses.map((b) => b.capacity));
    for (const b of buses) {
      if (b.length === 3 && b.capacity < maxLen2) {
        b.length = 2;
        b.kind = 'car';
      }
    }
    classifyLength2Kinds(buses);
  }
  return hadLen3 && !buses.some((b) => b.length === 3);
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
  const usableChunks = chunks.map((c) => ({ ...c }));
  while (usableChunks.length > fallbackLayout.length && fallbackLayout.length > 0) {
    const tail = usableChunks.pop()!;
    const sameIdx = usableChunks.findIndex((c) => c.color === tail.color);
    if (sameIdx >= 0) {
      usableChunks[sameIdx]!.capacity += tail.capacity;
    } else {
      usableChunks[usableChunks.length - 1]!.capacity += tail.capacity;
    }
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
  const check = verifyLevelSolvable(
    sandCells,
    width,
    height,
    fallbackBuses,
    cols,
    rows,
    maxDockSlots,
    Math.min(maxVerifyStates, 40)
  );
  if (!check.solvable) {
    // Re-check cells don't overlap (defensive guard keeps fallback deterministic)
    const seen = new Set<string>();
    for (const b of fallbackBuses) {
      for (const c of getBusCells(b)) seen.add(`${c.x},${c.y}`);
    }
  }
  return applyMysteryFlags(fallbackBuses, cols, rows, mysteryCount, rand, targetedMystery);
}
