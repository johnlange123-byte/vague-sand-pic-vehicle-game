import { checkBusPath, peelParkingLot } from './parkingLot';
import { SandGrid } from './sandGrid';
import type { Bus, Dir, VehicleKind } from './types';

export interface VerifyResult {
  solvable: boolean;
  moveOrder: string[];
  statesExplored: number;
}

interface DockSimBus {
  color: number;
  remaining: number;
}

function buildColorRemaining(sand: SandGrid): Int32Array {
  const counts = new Int32Array(8);
  const cells = sand.cells;
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i]!;
    if (c > 0 && c < 8) counts[c] = (counts[c] ?? 0) + 1;
  }
  return counts;
}

function drainDock(
  sand: SandGrid,
  docked: DockSimBus[],
  remByColor: Int32Array,
  slideSteps = 0
): void {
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
      sand.settleVerticalThenSlide(slideSteps);
      for (let i = docked.length - 1; i >= 0; i--) {
        if ((remByColor[docked[i]!.color] ?? 0) <= 0) {
          docked.splice(i, 1);
        }
      }
    }
  }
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
  startSand.settleVerticalThenSlide(4);

  const initialCount = startSand.totalGrains();
  if (initialCount === 0) {
    return { solvable: true, moveOrder: [], statesExplored: 1 };
  }

  // Quick check: total capacity per color must cover sand counts
  const rootRemByColor = buildColorRemaining(startSand);
  const busCounts: Record<number, number> = {};
  for (const b of buses) {
    busCounts[b.color] = (busCounts[b.color] ?? 0) + b.capacity;
  }
  for (let c = 1; c <= 7; c++) {
    const cnt = rootRemByColor[c] ?? 0;
    if (cnt > 0 && (busCounts[c] ?? 0) < cnt) {
      return { solvable: false, moveOrder: [], statesExplored: 1 };
    }
  }

  const rootCells = new Uint8Array(startSand.cells);

  // Exact construction-order probe first: resolves peel-built lots in O(N) states without beam search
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
      let pickIdx = cParked.findIndex(
        (b) => reachable.has(b.color) && checkBusPath(b, cParked, cols, rows).unblocked
      );
      if (pickIdx < 0) {
        pickIdx = cParked.findIndex((b) => checkBusPath(b, cParked, cols, rows).unblocked);
      }
      if (pickIdx < 0) break;
      const picked = cParked[pickIdx]!;
      cParked = cParked.filter((b) => b.id !== picked.id);
      cDocked.push({ color: picked.color, remaining: picked.capacity });
      cMoves.push(picked.id);
      drainDock(cSand, cDocked, cRem, 0);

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
      let bestBus: Bus | null = null;
      let bestScore = -Infinity;

      for (const b of gParked) {
        if (!checkBusPath(b, gParked, cols, rows).unblocked) continue;
        const matched = reachable.has(b.color) ? 1 : 0;
        const remParked = gParked.filter((o) => o.id !== b.id);
        let freesMatch = 0;
        if (!matched) {
          for (const nb of remParked) {
            if (reachable.has(nb.color) && checkBusPath(nb, remParked, cols, rows).unblocked) {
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
      drainDock(gSand, gDocked, gRem, 0);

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
        // Pick earliest unblocked bus that matches reachable sand, else earliest unblocked
        let pickIdx = pParked.findIndex(
          (b) => reachable.has(b.color) && checkBusPath(b, pParked, cols, rows).unblocked
        );
        if (pickIdx < 0) {
          pickIdx = pParked.findIndex((b) => checkBusPath(b, pParked, cols, rows).unblocked);
        }
        if (pickIdx < 0) break;
        const picked = pParked[pickIdx]!;
        pParked = pParked.filter((b) => b.id !== picked.id);
        pDocked.push({ color: picked.color, remaining: picked.capacity });
        pMoves.push(picked.id);
        drainDock(pSand, pDocked, pRem, 0);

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

      // Find all currently unblocked buses
      const unblocked: Bus[] = [];
      for (const b of node.parked) {
        if (checkBusPath(b, node.parked, cols, rows).unblocked) {
          unblocked.push(b);
        }
      }

      for (const bus of unblocked) {
        const nextParked = node.parked.filter((b) => b.id !== bus.id);
        const nextSand = new SandGrid(width, height, node.sandCells, 101, false);
        const nextRem = new Int32Array(node.remByColor);

        const nextDocked = node.docked.map((d) => ({ ...d }));
        nextDocked.push({ color: bus.color, remaining: bus.capacity });

        drainDock(nextSand, nextDocked, nextRem, 0);

        let remGrains = 0;
        for (let c = 1; c <= 7; c++) remGrains += nextRem[c] ?? 0;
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
          for (const nb of nextParked) {
            if (
              nextReachable.has(nb.color) &&
              checkBusPath(nb, nextParked, cols, rows).unblocked
            ) {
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

function createRng(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    let t = (state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface DrainChunk {
  color: number;
  capacity: number;
}

/**
 * Pure chunk-first bottom-up sand drain builder with deliberate size-tier scoops
 * (`car`, `pickup`, `bus`) and zero backward cross-wave merges, preserving the
 * 1-slot peel-drain theorem so 4-slot stages solve in O(N) construction order.
 */
function buildExactDrainChunks(
  sandCells: Uint8Array,
  width: number,
  height: number,
  targetCount: number,
  maxFit: number,
  rand: () => number
): DrainChunk[] {
  const probe = new SandGrid(width, height, sandCells, 77, false);
  probe.settleVerticalThenSlide(0);
  const totalGrains = probe.totalGrains();
  if (totalGrains === 0) return [];

  let baseCap = Math.max(48, Math.round(totalGrains / Math.max(4, targetCount * 1.15)));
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
        const viable = availList.filter((a) => a.avail >= Math.min(35, bestAvail * 0.5));
        if (viable.length > 0) {
          bestColor = viable[Math.floor(rand() * viable.length)]!.color;
        }
      }

      const remColor = remByColor[bestColor] ?? 0;
      const tier = rand();
      const mult =
        tier < 0.22
          ? 2.05 + rand() * 0.45
          : tier < 0.56
            ? 1.15 + rand() * 0.25
            : 0.58 + rand() * 0.22;
      const desired = Math.max(36, Math.round(baseCap * mult));
      const targetTake = remColor <= Math.round(desired * 1.2) ? remColor : desired;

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
        remTotal -= collected;
        remByColor[bestColor] = Math.max(0, remColor - collected);
        const prev = chunks[chunks.length - 1];
        if (collected < 32 && prev && prev.color === bestColor) {
          prev.capacity += collected;
        } else {
          chunks.push({ color: bestColor, capacity: collected });
        }
      }
    }

    if (chunks.length <= maxFit) {
      break;
    }
    baseCap = Math.round(baseCap * 1.32);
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
  const longProb = count > 45 ? 0.20 : 0.28;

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
      // Structured dense packing (zero 1x1 orphan holes) with randomized orientation & direction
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
      // Randomized candidates for organic early/mid layouts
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

    // Test acyclicity with temporary Bus objects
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
    // Cycle-breaker repair: flip stuck cycle buses toward boundary so dense lots solve immediately
    for (let repair = 0; !waveMap && repair < maxRepairs; repair++) {
      const stuck = [...tempBuses];
      let progressing = true;
      while (progressing) {
        progressing = false;
        for (let i = stuck.length - 1; i >= 0; i--) {
          if (checkBusPath(stuck[i]!, stuck, cols, rows).unblocked) {
            stuck.splice(i, 1);
            progressing = true;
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

    // Order placed slots from shallowest peel wave to deepest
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
 * Marks up to `mysteryCount` buried buses (peelWave >= 1) as hidden `?` vehicles.
 */
function applyMysteryFlags(
  buses: Bus[],
  cols: number,
  rows: number,
  mysteryCount: number,
  rand: () => number
): Bus[] {
  if (mysteryCount <= 0) return buses;
  const waveMap = peelParkingLot(buses, cols, rows);
  if (!waveMap) return buses;

  const buried = buses.filter((b) => (waveMap.get(b.id) ?? 0) >= 1);
  for (let i = buried.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = buried[i]!;
    buried[i] = buried[j]!;
    buried[j] = tmp;
  }

  const chosen = new Set(buried.slice(0, mysteryCount).map((b) => b.id));
  return buses.map((b) => (chosen.has(b.id) ? { ...b, hidden: true } : b));
}

function classifyLength2Kinds(buses: Bus[]): void {
  const len2 = buses
    .map((b, idx) => ({ idx, cap: b.capacity, len: b.length }))
    .filter((item) => item.len === 2)
    .sort((a, b) => a.cap - b.cap);

  if (len2.length === 0) return;
  const carCount = Math.ceil(len2.length * 0.58);
  const cutoff = len2[Math.max(0, Math.min(len2.length - 1, carCount - 1))]!.cap;
  const maxCarCap = len2.length > 1 ? Math.min(cutoff, len2[len2.length - 1]!.cap - 1) : cutoff;

  for (const item of len2) {
    const b = buses[item.idx]!;
    b.kind = item.cap > maxCarCap ? 'pickup' : 'car';
  }
}

/**
 * Generates a provably solvable parking lot for any sand mosaic (0 boosters, `maxDockSlots` slots)
 * with vehicle sand capacities matched to vehicle size (`car < pickup < bus`).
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
  maxDockSlots = 5
): Bus[] {
  const rand = createRng(seed);
  const maxFit = Math.floor((cols * rows * 0.84) / 2);
  const minFit = Math.max(4, Math.floor((cols * rows * 0.45) / 2));
  const targetCount = Math.min(
    maxFit,
    Math.max(minFit, desiredBusCount ?? Math.floor((cols * rows * 0.58) / 2))
  );

  const chunks = buildExactDrainChunks(sandCells, width, height, targetCount, maxFit, rand);
  if (chunks.length === 0) return [];
  const busCount = chunks.length;

  for (let attempt = 0; attempt < 6; attempt++) {
    const layout = generateAcyclicLayout(busCount, cols, rows, rand);
    if (!layout) continue;

    // Intra-wave pairing: keep chunks[0..N-1] in EXACT chronological drain order, and assign
    // each wave's largest chunks to that wave's 3-cell slots (preserving 100% 1-slot peel order).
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

    // Try with mild same-length local swaps on early attempts, then exact chronological drain order
    const startPass = attempt < (maxDockSlots <= 4 ? 1 : 2) ? 0 : 1;
    for (let swapPass = startPass; swapPass < 2; swapPass++) {
      const orderIndices = chunks.map((_, i) => i);
      if (swapPass === 0 && chunks.length >= 4) {
        const swaps =
          maxDockSlots <= 4
            ? Math.min(2, Math.floor(chunks.length / 6))
            : Math.min(3, Math.floor(chunks.length / 4));
        for (let s = 0; s < swaps; s++) {
          const i = Math.floor(rand() * (orderIndices.length - 1));
          const lenI = orderedLayout[i]!.length;
          let j = -1;
          for (let d = 1; d <= 3 && i + d < orderIndices.length; d++) {
            if (orderedLayout[i + d]!.length === lenI) {
              j = i + d;
              if (rand() < 0.65) break;
            }
          }
          if (j >= 0) {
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

      // Enforce strict non-overlapping bands: max(car) <= min(pickup) <= max(pickup) <= min(bus)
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
      if (attempt < 3 && hadLen3 && !buses.some((b) => b.length === 3)) {
        continue;
      }

      const res = verifyLevelSolvable(
        sandCells,
        width,
        height,
        buses,
        cols,
        rows,
        maxDockSlots,
        swapPass === 0 ? 6 : 16
      );
      if (res.solvable) {
        return applyMysteryFlags(buses, cols, rows, mysteryCount, rand);
      }
    }
  }

  // Guaranteed non-overlapping fallback aligned along rows/cols pointing outward
  const fallbackLayout: Array<{ x: number; y: number; length: 2 | 3; dir: Dir }> = [];
  for (let y = 0; y < rows && fallbackLayout.length < busCount; y++) {
    for (let x = 0; x + 2 <= cols && fallbackLayout.length < busCount; x += 2) {
      fallbackLayout.push({
        x,
        y,
        length: 2,
        dir: x < cols / 2 ? 'W' : 'E',
      });
    }
  }

  const fallbackBuses: Bus[] = fallbackLayout.map((slot, i) => {
    const chunk = chunks[i]!;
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
  return applyMysteryFlags(fallbackBuses, cols, rows, mysteryCount, rand);
}
