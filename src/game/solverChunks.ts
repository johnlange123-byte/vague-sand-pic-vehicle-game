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

export interface DrainChunk {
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
