import { SandGrid } from './sandGrid';
import { PALETTE_COUNT } from './types';

export interface DockSimBus {
  color: number;
  remaining: number;
}

export function buildColorRemaining(sand: SandGrid): Int32Array {
  const counts = new Int32Array(PALETTE_COUNT + 1);
  const cells = sand.cells;
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i]!;
    if (c > 0 && c <= PALETTE_COUNT) counts[c] = (counts[c] ?? 0) + 1;
  }
  return counts;
}

export function drainDock(
  sand: SandGrid,
  docked: DockSimBus[],
  remByColor: Int32Array,
  slideSteps = 1
): void {
  let didSlide = false;
  let progress = true;
  while (progress && docked.length > 0) {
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

export interface DrainChunk {
  color: number;
  capacity: number;
}

export interface ChunkPrefixCheckpoint {
  cells: Uint8Array;
  rem: Int32Array;
  docked: DockSimBus[];
  rngState: number;
  tickCount: number;
  minSandY: number;
}

const CP_STRIDE = 4;

function isRemEmpty(rem: Int32Array): boolean {
  for (let c = 1; c <= PALETTE_COUNT; c++) {
    if ((rem[c] ?? 0) > 0) return false;
  }
  return true;
}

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
  if (!alreadySettled) sim.settleVerticalThenSlide(2);
  const rem = buildColorRemaining(sim);
  const docked: DockSimBus[] = [];

  for (const ch of chunks) {
    if (docked.length >= dockSlots) return false;
    docked.push({ color: ch.color, remaining: ch.capacity });
    drainDock(sim, docked, rem, 1);
  }
  return isRemEmpty(rem) && docked.length === 0;
}

/**
 * Builds or incrementally extends strided prefix checkpoints from `fromIdx` onward so local
 * edits near index `j` reuse all earlier checkpoints bit-for-bit without re-simulating `0..j`.
 */
function ensureCheckpointsFrom(
  checkpoints: ChunkPrefixCheckpoint[],
  sim: SandGrid,
  sandCells: Uint8Array,
  chunks: readonly DrainChunk[],
  fromIdx: number,
  dockSlots: number,
  alreadySettled = false
): ChunkPrefixCheckpoint[] {
  const keepCp =
    checkpoints.length > 0
      ? Math.min(checkpoints.length - 1, Math.max(0, Math.floor(fromIdx / CP_STRIDE)))
      : -1;

  let startI = 0;
  let rem: Int32Array;
  let docked: DockSimBus[];

  if (keepCp >= 0) {
    checkpoints.length = keepCp + 1;
    const base = checkpoints[keepCp]!;
    sim.restoreSolverSnapshot(base.cells, base.rngState, base.tickCount, base.minSandY);
    rem = new Int32Array(base.rem);
    docked = base.docked.map((d) => ({ ...d }));
    startI = keepCp * CP_STRIDE;
  } else {
    checkpoints.length = 0;
    sim.restoreSolverSnapshot(sandCells, 101, 0, 0);
    if (!alreadySettled) sim.settleVerticalThenSlide(2);
    rem = buildColorRemaining(sim);
    docked = [];
  }

  for (let i = startI; i <= chunks.length; i++) {
    if (i % CP_STRIDE === 0 && (keepCp < 0 || i > startI)) {
      const snap = sim.cloneState();
      checkpoints.push({
        cells: snap.cells,
        rem: new Int32Array(rem),
        docked: docked.map((d) => ({ ...d })),
        rngState: snap.rngState,
        tickCount: snap.tickCount,
        minSandY: snap.minSandY,
      });
    }
    if (i === chunks.length || docked.length >= dockSlots) break;
    const ch = chunks[i]!;
    docked.push({ color: ch.color, remaining: ch.capacity });
    drainDock(sim, docked, rem, 1);
  }

  return checkpoints;
}

function isChunkOrderSolvableFromCheckpoint(
  sim: SandGrid,
  checkpoints: readonly ChunkPrefixCheckpoint[],
  chunks: readonly DrainChunk[],
  fromIdx: number,
  dockSlots: number
): boolean {
  if (dockSlots <= 0 || checkpoints.length === 0) return false;
  const cpIdx = Math.min(checkpoints.length - 1, Math.max(0, Math.floor(fromIdx / CP_STRIDE)));
  const cp = checkpoints[cpIdx]!;
  sim.restoreSolverSnapshot(cp.cells, cp.rngState, cp.tickCount, cp.minSandY);
  const rem = new Int32Array(cp.rem);
  const docked: DockSimBus[] = cp.docked.map((d) => ({ ...d }));

  for (let i = cpIdx * CP_STRIDE; i < chunks.length; i++) {
    if (docked.length >= dockSlots) return false;
    const ch = chunks[i]!;
    docked.push({ color: ch.color, remaining: ch.capacity });
    drainDock(sim, docked, rem, 1);
  }
  return isRemEmpty(rem) && docked.length === 0;
}

/**
 * Checks whether `color` still has any grains sitting in the upper region (`y < cutoffY`).
 * Fast top-down scan returning on the first match.
 */
function hasColorAboveRow(cells: Uint8Array, width: number, cutoffY: number, color: number): boolean {
  const limit = Math.max(0, cutoffY) * width;
  for (let i = 0; i < limit; i++) {
    if (cells[i] === color) return true;
  }
  return false;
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
 * `isChunkOrderSolvable(..., maxDockSlots)` true using strided prefix checkpoints.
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
  trialSim: SandGrid,
  checkpoints: ChunkPrefixCheckpoint[],
  alreadySettled = false
): DrainChunk[] {
  const allMerged = absorbTinyChunks(chunks, strictFloor, initialByColor, Infinity, softMaxCap);
  if (
    allMerged.length === chunks.length ||
    isChunkOrderSolvable(sandCells, width, height, allMerged, maxDockSlots, alreadySettled)
  ) {
    checkpoints.length = 0;
    return allMerged;
  }

  let out = chunks.map((c) => ({ ...c }));
  const selectiveFloor = Math.min(strictFloor, 360);
  let dirtyFrom = 0;
  let checksUsed = 0;
  const maxChecks = 8;

  while (checksUsed < maxChecks) {
    const tinyIndices: number[] = [];
    for (let i = 0; i < out.length; i++) {
      const cur = out[i]!;
      const colorFloor = Math.min(selectiveFloor, initialByColor[cur.color] ?? selectiveFloor);
      if (cur.capacity < colorFloor) tinyIndices.push(i);
    }
    if (tinyIndices.length === 0) break;
    tinyIndices.sort((a, b) => out[a]!.capacity - out[b]!.capacity);

    if (dirtyFrom < Infinity) {
      ensureCheckpointsFrom(checkpoints, trialSim, sandCells, out, dirtyFrom, maxDockSlots, alreadySettled);
      dirtyFrom = Infinity;
    }

    let mergedAny = false;
    for (const src of tinyIndices) {
      if (checksUsed >= maxChecks) break;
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

      for (const cand of candidates.slice(0, 3)) {
        if (checksUsed >= maxChecks) break;
        checksUsed++;
        const trial = out.map((c) => ({ ...c }));
        trial[cand.dst]!.capacity += trial[src]!.capacity;
        trial.splice(src, 1);
        const fromIdx = Math.min(src, cand.dst);
        if (isChunkOrderSolvableFromCheckpoint(trialSim, checkpoints, trial, fromIdx, maxDockSlots)) {
          out = trial;
          dirtyFrom = fromIdx;
          mergedAny = true;
          break;
        }
      }
      if (mergedAny) break;
    }

    if (!mergedAny) break;
  }

  if (dirtyFrom < Infinity) {
    checkpoints.length = Math.min(checkpoints.length, Math.floor(dirtyFrom / CP_STRIDE) + 1);
  }
  return out;
}

/**
 * Solvability-checked forward capacity rebalancing: boosts any remaining `<420`-grain sliver
 * (and, if the last 8 chunks total `<5.3%` of board grains, lifts the thinnest tail chunk)
 * by shifting grains from preceding same-color donors using incremental prefix checkpoints.
 */
export function rebalanceTinyTailChunksSafe(
  sandCells: Uint8Array,
  totalGrains: number,
  chunks: DrainChunk[],
  strictFloor: number,
  initialByColor: Record<number, number>,
  maxDockSlots: number,
  trialSim: SandGrid,
  checkpoints: ChunkPrefixCheckpoint[],
  alreadySettled = false
): DrainChunk[] {
  const safeTargetCap = Math.min(strictFloor, 360);
  const minTail8Grains = chunks.length >= 8 ? Math.ceil(totalGrains * 0.0535) : 0;
  const computeTail8 = (arr: readonly DrainChunk[]): number => {
    let s = 0;
    for (let k = Math.max(0, arr.length - 8); k < arr.length; k++) s += arr[k]!.capacity;
    return s;
  };
  const hasSliver = chunks.some(
    (c) => c.capacity < Math.min(safeTargetCap, initialByColor[c.color] ?? safeTargetCap)
  );
  if (!hasSliver && computeTail8(chunks) >= minTail8Grains) return chunks;

  const out = chunks.map((c) => ({ ...c }));
  let dirtyFrom = checkpoints.length === 0 ? 0 : Math.max(0, (checkpoints.length - 1) * CP_STRIDE);
  let checksUsed = 0;
  const maxChecks = 28;

  const tryBoostIndex = (i: number, targetFloor: number, allowSlide: boolean): boolean => {
    const color = out[i]!.color;
    if (out[i]!.capacity >= targetFloor) return false;
    const donorMin = Math.min(strictFloor, Math.max(305, Math.round(strictFloor * 0.50)));
    let donorsChecked = 0;
    let anyShifted = false;

    for (let j = i - 1; j >= 0 && donorsChecked < 8 && checksUsed < maxChecks; j--) {
      const donor = out[j]!;
      if (donor.color !== color || donor.capacity <= donorMin + 25) continue;
      donorsChecked++;

      const maxGive = donor.capacity - donorMin;
      const needForTarget = Math.min(maxGive, targetFloor - out[i]!.capacity);
      if (needForTarget <= 0) continue;

      const min315Need = Math.min(maxGive, Math.max(0, 315 - out[i]!.capacity));
      const rawDeltas = allowSlide
        ? [min315Need, needForTarget, Math.min(needForTarget, 140)]
        : [needForTarget, Math.min(needForTarget, 220), Math.min(needForTarget, 120)];
      const deltas: number[] = [];
      for (const d of rawDeltas) {
        if (d > 0 && !deltas.includes(d)) deltas.push(d);
      }

      if (dirtyFrom < Infinity) {
        ensureCheckpointsFrom(checkpoints, trialSim, sandCells, out, dirtyFrom, maxDockSlots, alreadySettled);
        dirtyFrom = Infinity;
      }

      let shifted = false;
      for (const delta of deltas) {
        if (checksUsed >= maxChecks) break;
        checksUsed++;
        const trial = out.map((c) => ({ ...c }));
        trial[j]!.capacity -= delta;
        trial[i]!.capacity += delta;
        if (isChunkOrderSolvableFromCheckpoint(trialSim, checkpoints, trial, j, maxDockSlots)) {
          out[j]!.capacity -= delta;
          out[i]!.capacity += delta;
          dirtyFrom = j;
          shifted = true;
          anyShifted = true;
          break;
        }
      }

      if (!shifted && allowSlide && out[i]!.capacity < 305 && i - j >= 2 && checksUsed < maxChecks) {
        const slideDelta = min315Need > 0 ? min315Need : needForTarget;
        const midPos = Math.floor((j + i) / 2);
        const nearPos = Math.max(j + 1, i - 2);
        const slidePositions = midPos === nearPos ? [midPos] : [midPos, nearPos];
        for (const insertPos of slidePositions) {
          if (insertPos >= i || checksUsed >= maxChecks) continue;
          checksUsed++;
          const trial = out.map((c) => ({ ...c }));
          trial[j]!.capacity -= slideDelta;
          const movedTrial = { color: trial[i]!.color, capacity: trial[i]!.capacity + slideDelta };
          trial.splice(i, 1);
          trial.splice(insertPos, 0, movedTrial);
          if (isChunkOrderSolvableFromCheckpoint(trialSim, checkpoints, trial, j, maxDockSlots)) {
            out[j]!.capacity -= slideDelta;
            const moved = out[i]!;
            moved.capacity += slideDelta;
            out.splice(i, 1);
            out.splice(insertPos, 0, moved);
            dirtyFrom = j;
            return true;
          }
        }
      }

      if (out[i]!.capacity >= targetFloor) return true;
    }
    return anyShifted;
  };

  // Fix smallest slivers first so larger 240-359 chunks never starve critical <200 tails
  const attemptedSlivers = new Set<DrainChunk>();
  while (checksUsed < maxChecks) {
    let targetIdx = -1;
    let smallestCap = Infinity;
    for (let i = 0; i < out.length; i++) {
      const ch = out[i]!;
      if (attemptedSlivers.has(ch)) continue;
      const colorFloor = Math.min(safeTargetCap, initialByColor[ch.color] ?? safeTargetCap);
      if (ch.capacity < colorFloor && ch.capacity < smallestCap) {
        smallestCap = ch.capacity;
        targetIdx = i;
      }
    }
    if (targetIdx < 0) break;
    const ch = out[targetIdx]!;
    attemptedSlivers.add(ch);
    const colorFloor = Math.min(safeTargetCap, initialByColor[ch.color] ?? safeTargetCap);
    tryBoostIndex(targetIdx, colorFloor, true);
  }

  if (minTail8Grains > 0) {
    let tailSum = computeTail8(out);
    for (let pass = 0; pass < 6 && tailSum < minTail8Grains && checksUsed < maxChecks; pass++) {
      const start = Math.max(0, out.length - 8);
      const tailOrder = Array.from({ length: out.length - start }, (_, k) => start + k).sort(
        (a, b) => out[a]!.capacity - out[b]!.capacity
      );
      let boostedAny = false;
      for (const idx of tailOrder) {
        if (checksUsed >= maxChecks || tailSum >= minTail8Grains) break;
        const need = Math.min(
          Math.max(strictFloor, Math.round(minTail8Grains / 6)),
          out[idx]!.capacity + (minTail8Grains - tailSum) + 140
        );
        if (tryBoostIndex(idx, need, false)) {
          tailSum = computeTail8(out);
          boostedAny = true;
        }
      }
      if (!boostedAny) break;
    }
  }

  return out;
}

function splitOversizedChunksSafe(
  sandCells: Uint8Array,
  chunks: DrainChunk[],
  maxChunkCap: number,
  minChunkCap: number,
  maxFit: number,
  maxDockSlots: number,
  verifySolvable: boolean,
  trialSim: SandGrid,
  checkpoints: ChunkPrefixCheckpoint[],
  alreadySettled = false
): DrainChunk[] {
  let out = chunks.map((c) => ({ ...c }));
  const splitThreshold = Math.round(maxChunkCap * 1.15);
  const minSplittable = Math.round(minChunkCap * 2.2);
  let dirtyFrom = checkpoints.length === 0 ? 0 : Math.max(0, (checkpoints.length - 1) * CP_STRIDE);
  const skipped = new Set<number>();

  while (out.length < maxFit) {
    let largestIdx = -1;
    let largestCap = -1;
    for (let i = 0; i < out.length; i++) {
      if (skipped.has(i)) continue;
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
    const trial = out.map((c) => ({ ...c }));
    trial.splice(
      largestIdx,
      1,
      { color: chunk.color, capacity: first },
      { color: chunk.color, capacity: second }
    );

    if (verifySolvable) {
      if (dirtyFrom < Infinity) {
        ensureCheckpointsFrom(checkpoints, trialSim, sandCells, out, dirtyFrom, maxDockSlots, alreadySettled);
        dirtyFrom = Infinity;
      }
      if (!isChunkOrderSolvableFromCheckpoint(trialSim, checkpoints, trial, largestIdx, maxDockSlots)) {
        skipped.add(largestIdx);
        continue;
      }
      dirtyFrom = largestIdx;
    }

    out = trial;
    skipped.clear();
  }

  if (dirtyFrom < Infinity) {
    checkpoints.length = Math.min(checkpoints.length, Math.floor(dirtyFrom / CP_STRIDE) + 1);
  }
  return out;
}

function runSingleDrainRollout(
  probeCells: Uint8Array,
  initialByColor: Record<number, number>,
  totalGrains: number,
  width: number,
  height: number,
  baseCap: number,
  minChunkCap: number,
  strictFloor: number,
  maxChunkCap: number,
  maxDockSlots: number,
  rand: () => number,
  useTailGuard = true
): DrainChunk[] {
  const sim = new SandGrid(width, height, probeCells, 101, false);
  const remByColor = sim.countByColor();
  const drainRows = sim.getDrainZoneRows();
  const startY = Math.max(0, height - drainRows);
  const sliverFloor = Math.min(340, strictFloor);
  // Single-stage tail guard (~520..680 on 320x248): keeps buried colors from draining into
  // tiny <300 tails while > maxDockSlots colors remain, without deferring all colors to the end.
  const guardFloor = Math.min(
    Math.round(maxChunkCap * 0.55),
    Math.max(Math.min(580, Math.round(minChunkCap * 1.12)), Math.round(minChunkCap * 0.84))
  );
  const availCounts = new Int32Array(PALETTE_COUNT + 1);

  let remTotal = totalGrains;
  const chunks: DrainChunk[] = [];
  const openSlots: Array<{ chunkIdx: number; color: number; collected: number; target: number }> =
    [];

  const countDistinctRemaining = (): number => {
    let n = 0;
    for (let c = 1; c <= PALETTE_COUNT; c++) {
      if ((remByColor[c] ?? 0) > 0) n++;
    }
    return n;
  };

  const getUpperCutoffY = (): number => {
    const avgPileH = Math.ceil(remTotal / Math.max(1, width));
    return Math.max(0, height - Math.max(drainRows * 2, Math.floor(avgPileH * 0.55)));
  };

  const pickEvictIndex = (): number => {
    let bestIdx = 0;
    let bestScore = -1;
    for (let i = 0; i < openSlots.length; i++) {
      const sl = openSlots[i]!;
      const cFloor = Math.min(minChunkCap, initialByColor[sl.color] ?? minChunkCap);
      const cSliver = Math.min(sliverFloor, initialByColor[sl.color] ?? sliverFloor);
      const remC = remByColor[sl.color] ?? 0;
      const cleanSplit = sl.collected >= cFloor && remC >= cFloor ? 1 : 0;
      const safeSplit = sl.collected >= cSliver && remC >= cSliver ? 1 : 0;
      const noSliverTail = remC === 0 || remC >= cSliver ? 1 : 0;
      const noSliverHere = sl.collected >= cSliver ? 1 : 0;
      const sc =
        cleanSplit * 100_000_000 +
        safeSplit * 10_000_000 +
        (noSliverTail && noSliverHere ? 1_000_000 : 0) +
        noSliverTail * 100_000 +
        Math.min(sl.collected, remC);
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
    while (progress && openSlots.length > 0) {
      progress = false;
      const distinctRem = countDistinctRemaining();
      const upperCutoffY = distinctRem > maxDockSlots ? getUpperCutoffY() : 0;
      for (let i = openSlots.length - 1; i >= 0; i--) {
        const sl = openSlots[i]!;
        const remC = remByColor[sl.color] ?? 0;
        let need = sl.target - sl.collected;

        // Pigeonhole tail guard: while more distinct colors remain than dock slots exist,
        // stop a buried color cleanly at `guardFloor` (~540+) instead of stranding a <300 tail.
        if (
          useTailGuard &&
          need > 0 &&
          distinctRem > maxDockSlots &&
          remC > guardFloor &&
          remC - need < guardFloor &&
          hasColorAboveRow(sim.cells, width, upperCutoffY, sl.color)
        ) {
          const safeTake = remC - guardFloor;
          const cSliver = Math.min(sliverFloor, initialByColor[sl.color] ?? sliverFloor);
          if (safeTake > 0 && sl.collected + safeTake >= cSliver) {
            sl.target = sl.collected + safeTake;
            need = safeTake;
          }
        }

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
    availCounts.fill(0);
    for (let y = startY; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        const c = sim.cells[row + x]!;
        if (c > 0 && c <= PALETTE_COUNT) availCounts[c] = (availCounts[c] ?? 0) + 1;
      }
    }
    const availList: Array<{ color: number; avail: number; remColor: number }> = [];
    for (const c of reachable) {
      if (openColors.has(c)) continue;
      availList.push({ color: c, avail: availCounts[c] ?? 0, remColor: remByColor[c] ?? 0 });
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

    const distinctRem = countDistinctRemaining();
    const upperCutoffY = distinctRem > maxDockSlots ? getUpperCutoffY() : 0;

    // When > maxDockSlots colors remain, prioritize colors that can cleanly retire right now
    // (dropping distinctRem toward <= maxDockSlots) without deferring normal chunks to the tail.
    let activeList = availList;
    if (useTailGuard && distinctRem > maxDockSlots) {
      const cleanFinishers = availList.filter(
        (a) => a.remColor <= maxChunkCap && !hasColorAboveRow(sim.cells, width, upperCutoffY, a.color)
      );
      if (cleanFinishers.length > 0) {
        activeList = cleanFinishers;
      }
    }

    // Prefer colors with a healthy vein or a final completable remainder over tiny stray nibbles
    const substantial = activeList.filter(
      (a) => a.avail >= Math.min(minChunkCap * 0.3, a.remColor) || a.remColor <= maxChunkCap
    );
    const pool = substantial.length > 0 ? substantial : activeList;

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

  return chunks.filter((c) => c.capacity > 0);
}

function countSliversAndMin(
  chunks: readonly DrainChunk[],
  initialByColor: Record<number, number>,
  threshold = 300
): { slivers: number; minCap: number; tail8Sum: number } {
  let slivers = 0;
  let minCap = Infinity;
  for (const c of chunks) {
    if (c.capacity < minCap) minCap = c.capacity;
    const colorCap = Math.min(threshold, initialByColor[c.color] ?? threshold);
    if (c.capacity < colorCap) slivers++;
  }
  const tailStart = Math.max(0, chunks.length - 8);
  let tail8Sum = 0;
  for (let i = tailStart; i < chunks.length; i++) tail8Sum += chunks[i]!.capacity;
  return { slivers, minCap, tail8Sum };
}

/**
 * Dock-aware bottom-up sand drain builder (`openSlots.length <= maxDockSlots`) with deliberate
 * size-tier scoops (`car`, `pickup`, `bus`), pigeonhole tail-reserve guards, smart slot eviction,
 * mid-level slot hygiene, cheap multi-rollout selection, prefix-checkpointed tiny-sliver
 * absorption + tail rebalancing, and solvability-checked oversized splitting.
 */
export function buildExactDrainChunks(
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
  const softMaxCap = Math.round(maxChunkCap * 1.15);
  let baseCap = Math.max(minChunkCap, Math.round(unitCap));
  let bestRaw: DrainChunk[] = [];

  for (let retry = 0; retry < 4; retry++) {
    const raw = runSingleDrainRollout(
      probe.cells, initialByColor, totalGrains, width, height,
      baseCap, minChunkCap, strictFloor, maxChunkCap, maxDockSlots, rand, true
    );
    bestRaw = raw;
    if (raw.length <= maxFit) break;
    baseCap = Math.round(baseCap * 1.24);
  }

  const minTail8Target = bestRaw.length >= 8 ? Math.ceil(totalGrains * 0.0525) : 0;
  if (mergeWindow === Infinity && strictFloor >= 300) {
    let bestStats = countSliversAndMin(bestRaw, initialByColor, 300);
    for (let alt = 0; alt < 2 && (bestStats.slivers > 0 || bestStats.tail8Sum < minTail8Target); alt++) {
      const altRaw = runSingleDrainRollout(
        probe.cells, initialByColor, totalGrains, width, height,
        baseCap, minChunkCap, strictFloor, maxChunkCap, maxDockSlots, rand, true
      );
      if (altRaw.length > maxFit) continue;
      const altStats = countSliversAndMin(altRaw, initialByColor, 300);
      const bestTailOk = bestStats.tail8Sum >= minTail8Target ? 1 : 0;
      const altTailOk = altStats.tail8Sum >= minTail8Target ? 1 : 0;
      if (
        altStats.slivers < bestStats.slivers ||
        (altStats.slivers === bestStats.slivers &&
          (altTailOk > bestTailOk || (altTailOk === bestTailOk && altStats.minCap > bestStats.minCap)))
      ) {
        bestRaw = altRaw;
        bestStats = altStats;
      }
    }
  }

  const trialSim = new SandGrid(width, height, undefined, 101, false);
  const postProcess = (rawInput: DrainChunk[]): DrainChunk[] => {
    const cp: ChunkPrefixCheckpoint[] = [];
    let out = rawInput;
    if (mergeWindow === Infinity) {
      out = absorbTinyChunksSafe(
        probe.cells, width, height, out, strictFloor, initialByColor, maxDockSlots, softMaxCap, trialSim, cp, true
      );
    } else if (mergeWindow > 0) {
      out = absorbTinyChunks(out, strictFloor, initialByColor, mergeWindow, softMaxCap);
    }
    out = splitOversizedChunksSafe(
      probe.cells, out, maxChunkCap, minChunkCap, maxFit, maxDockSlots, mergeWindow === Infinity, trialSim, cp, true
    );
    if (mergeWindow === Infinity) {
      out = rebalanceTinyTailChunksSafe(
        probe.cells, totalGrains, out, strictFloor, initialByColor, maxDockSlots, trialSim, cp, true
      );
    }
    return out;
  };

  let chunks = postProcess(bestRaw);

  if (mergeWindow === Infinity && minTail8Target > 0) {
    const curStats = countSliversAndMin(chunks, initialByColor, 300);
    if (curStats.tail8Sum < minTail8Target) {
      const backupRaw = runSingleDrainRollout(
        probe.cells, initialByColor, totalGrains, width, height,
        Math.round(baseCap * 1.12), minChunkCap, strictFloor, maxChunkCap, maxDockSlots, rand, false
      );
      if (backupRaw.length <= maxFit) {
        const backup = postProcess(backupRaw);
        const bkStats = countSliversAndMin(backup, initialByColor, 300);
        if (bkStats.tail8Sum > curStats.tail8Sum && backup.filter((c) => c.capacity < 200).length <= 2) {
          chunks = backup;
        }
      }
    } else if (curStats.slivers >= 1 && strictFloor >= 300) {
      const altRaw = runSingleDrainRollout(
        probe.cells, initialByColor, totalGrains, width, height,
        baseCap, minChunkCap, strictFloor, maxChunkCap, maxDockSlots, rand, true
      );
      if (altRaw.length <= maxFit) {
        const alt = postProcess(altRaw);
        const altStats = countSliversAndMin(alt, initialByColor, 300);
        if (
          altStats.tail8Sum >= minTail8Target &&
          alt.filter((c) => c.capacity < 200).length <= 2 &&
          (altStats.slivers < curStats.slivers ||
            (altStats.slivers === curStats.slivers && altStats.minCap > curStats.minCap))
        ) {
          chunks = alt;
        }
      }
    }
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
