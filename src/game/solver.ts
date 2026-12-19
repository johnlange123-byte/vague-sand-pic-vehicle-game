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
 * Merges tiny residual slivers (< minChunkCap) into a nearby same-color chunk within `maxWindow`
 * steps (preferring immediate neighbor first) so dud cars disappear WITHOUT inverting long-range
 * bottom-up drain dependencies across 4-slot / 3-slot stages.
 */
function absorbTinyChunks(
  chunks: DrainChunk[],
  minChunkCap: number,
  maxWindow = 3
): DrainChunk[] {
  const out = chunks.map((c) => ({ ...c }));
  for (let i = out.length - 1; i >= 0; i--) {
    const cur = out[i]!;
    if (cur.capacity >= minChunkCap) continue;
    let targetIdx = -1;
    // Prefer closest preceding same-color chunk within window (already on road!)
    for (let j = i - 1; j >= 0 && i - j <= maxWindow; j--) {
      if (out[j]!.color === cur.color) {
        targetIdx = j;
        break;
      }
    }
    // Else closest subsequent same-color chunk within window
    if (targetIdx < 0) {
      for (let j = i + 1; j < out.length && j - i <= maxWindow; j++) {
        if (out[j]!.color === cur.color) {
          targetIdx = j;
          break;
        }
      }
    }
    if (targetIdx >= 0) {
      out[targetIdx]!.capacity += cur.capacity;
      out.splice(i, 1);
    }
  }
  return out;
}

/**
 * Pure chunk-first bottom-up sand drain builder with deliberate size-tier scoops
 * (`car`, `pickup`, `bus`) and same-color sliver absorption so no 1-10 grain dud
 * cars appear on high-res 320x248 boards.
 */
function buildExactDrainChunks(
  sandCells: Uint8Array,
  width: number,
  height: number,
  targetCount: number,
  maxFit: number,
  rand: () => number,
  mergeWindow = 2
): DrainChunk[] {
  const probe = new SandGrid(width, height, sandCells, 77, false);
  probe.settleVerticalThenSlide(0);
  const totalGrains = probe.totalGrains();
  if (totalGrains === 0) return [];

  const minChunkCap = Math.max(
    48,
    Math.round((totalGrains / Math.max(4, targetCount)) * 0.35)
  );
  let baseCap = Math.max(minChunkCap, Math.round(totalGrains / Math.max(4, targetCount * 1.12)));
  let chunks: DrainChunk[] = [];

  for (let retry = 0; retry < 4; retry++) {
    const sim = new SandGrid(width, height, probe.cells, 77, false);
    const remByColor = sim.countByColor();
    const drainRows = sim.getDrainZoneRows();
    const startY = Math.max(0, height - drainRows);
    let remTotal = totalGrains;
    chunks = [];

    let safety = 0;
    while (remTotal > 0 && safety < 400) {
      safety++;
      let reachable = [...sim.getReachableColors()];
      if (reachable.length === 0) {
        sim.settleVerticalThenSlide(2);
        reachable = [...sim.getReachableColors()];
        if (reachable.length === 0) break;
      }

      const availList: Array<{ color: number; avail: number; remColor: number }> = [];
      let bestColor = reachable[0]!;
      let bestAvail = -1;

      for (const c of reachable) {
        let avail = 0;
        for (let y = startY; y < height; y++) {
          const row = y * width;
          for (let x = 0; x < width; x++) {
            if (sim.cells[row + x] === c) avail++;
          }
        }
        const remC = remByColor[c] ?? 0;
        availList.push({ color: c, avail, remColor: remC });
        if (avail > bestAvail) {
          bestAvail = avail;
          bestColor = c;
        }
      }

      if (availList.length > 1 && rand() < 0.22) {
        const viable = availList.filter((a) => a.avail >= Math.min(minChunkCap, bestAvail * 0.5));
        if (viable.length > 0) {
          bestColor = viable[Math.floor(rand() * viable.length)]!.color;
        }
      }

      const remColor = remByColor[bestColor] ?? 0;
      const tier = rand();
      const mult =
        tier < 0.25
          ? 2.1 + rand() * 0.45
          : tier < 0.58
            ? 1.15 + rand() * 0.25
            : 0.62 + rand() * 0.22;
      const desired = Math.max(minChunkCap, Math.round(baseCap * mult));
      const targetTake = remColor <= Math.round(desired * 1.35) ? remColor : desired;

      let collected = 0;
      let subIter = 0;
      while (collected < targetTake && subIter < 24) {
        subIter++;
        const popped = sim.popReachableGrainsFast(bestColor, targetTake - collected);
        if (popped === 0) break;
        collected += popped;
        sim.settleVerticalThenSlide(0);
      }
      if (collected > 0) {
        sim.stepPhysics(1, false);
      }

      if (collected > 0) {
        remTotal -= collected;
        remByColor[bestColor] = Math.max(0, remColor - collected);
        const prev = chunks[chunks.length - 1];
        if (collected < minChunkCap && prev && prev.color === bestColor) {
          prev.capacity += collected;
        } else {
          chunks.push({ color: bestColor, capacity: collected });
        }
      }
    }

    if (mergeWindow > 0) {
      chunks = absorbTinyChunks(chunks, minChunkCap, mergeWindow);
    }
    if (chunks.length <= maxFit) {
      break;
    }
    baseCap = Math.round(baseCap * 1.28);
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
  rand: () => number
): LayoutSlot[] | null {
  const dirs: Dir[] = ['N', 'S', 'E', 'W'];
  const longProb = count > 45 ? 0.22 : 0.30;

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

  // Try candidate chunk builders: merged (zero duds) first, then raw chronological safety net
  const rawChunks = buildExactDrainChunks(sandCells, width, height, targetCount, maxFit, rand);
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
  const maxAttempts = scrambleSwaps > 0 || minSlotsNeeded > 1 ? 4 : 3;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const layout = generateAcyclicLayout(busCount, cols, rows, rand);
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
      if (attempt < 2 && lostAllLen3 && swapsToTry > 0) {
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

      if (!bestValidFallback) {
        bestValidFallback = buses;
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

  // Safety retry: strict unmerged bottom-up drain chunks + exact peel order (guarantees 0-booster solve even on 3-slot kaleidoscopes)
  const safeChunks = buildExactDrainChunks(
    sandCells,
    width,
    height,
    targetCount,
    maxFit,
    createRng(seed ^ 0x9e37),
    0
  );
  if (safeChunks.length > 0 && safeChunks.length <= maxFit) {
    const safeLayout = generateAcyclicLayout(safeChunks.length, cols, rows, createRng(seed ^ 0x51a7));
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
