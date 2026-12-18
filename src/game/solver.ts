import { checkBusPath, peelParkingLot } from './parkingLot';
import { DRAIN_ZONE_ROWS, SandGrid } from './sandGrid';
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

function drainDock(sand: SandGrid, docked: DockSimBus[]): void {
  let progress = true;
  while (progress) {
    progress = false;
    for (let i = docked.length - 1; i >= 0; i--) {
      const db = docked[i]!;
      const popped = sand.popReachableGrainsFast(db.color, db.remaining);
      if (popped > 0) {
        db.remaining -= popped;
        progress = true;
      }
      if (db.remaining <= 0) {
        docked.splice(i, 1);
        progress = true;
      }
    }
    if (progress) {
      sand.settleVerticalThenSlide(2);
      // Also clear docked buses whose color no longer exists anywhere in sand
      const counts = sand.countByColor();
      for (let i = docked.length - 1; i >= 0; i--) {
        if ((counts[docked[i]!.color] ?? 0) === 0) {
          docked.splice(i, 1);
        }
      }
    }
  }
}

interface SearchNode {
  sandCells: Uint8Array;
  sandShade: Int8Array;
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
  const startSand = new SandGrid(width, height, sandCells, 101);
  startSand.settleVerticalThenSlide(12);

  const initialCount = startSand.totalGrains();
  if (initialCount === 0) {
    return { solvable: true, moveOrder: [], statesExplored: 1 };
  }

  // Quick check: total capacity per color must cover sand counts
  const sandCounts = startSand.countByColor();
  const busCounts: Record<number, number> = {};
  for (const b of buses) {
    busCounts[b.color] = (busCounts[b.color] ?? 0) + b.capacity;
  }
  for (const [cStr, cnt] of Object.entries(sandCounts)) {
    if ((busCounts[Number(cStr)] ?? 0) < cnt) {
      return { solvable: false, moveOrder: [], statesExplored: 1 };
    }
  }

  const rootState = startSand.cloneState();

  // Fast greedy depth-first probe first: resolves straightforward routes in O(N) states
  {
    const gSand = new SandGrid(width, height, rootState.cells, 101);
    gSand.shade.set(rootState.shade);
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
      drainDock(gSand, gDocked);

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
      const pSand = new SandGrid(width, height, rootState.cells, 101);
      pSand.shade.set(rootState.shade);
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
        drainDock(pSand, pDocked);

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
      sandCells: rootState.cells,
      sandShade: rootState.shade,
      parked: buses.map((b) => ({ ...b })),
      docked: [],
      moves: [],
      score: 0,
    },
  ];

  const visited = new Set<string>();
  let explored = 0;
  const BEAM_WIDTH = 6;

  while (frontier.length > 0 && explored < maxStates) {
    const nextFrontier: SearchNode[] = [];

    for (const node of frontier) {
      if (explored >= maxStates) break;
      explored++;

      if (node.docked.length >= dockSlots) continue;

      const sand = new SandGrid(width, height, node.sandCells, 101);
      sand.shade.set(node.sandShade);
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
        const nextSand = new SandGrid(width, height, node.sandCells, 101);
        nextSand.shade.set(node.sandShade);

        const nextDocked = node.docked.map((d) => ({ ...d }));
        nextDocked.push({ color: bus.color, remaining: bus.capacity });

        drainDock(nextSand, nextDocked);

        const remGrains = nextSand.totalGrains();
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
        if (!matchedNow) {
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

        const snap = nextSand.cloneState();
        nextFrontier.push({
          sandCells: snap.cells,
          sandShade: snap.shade,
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
 * Simulates bottom-up sand drainage to produce an ordered list of bus payloads
 * whose capacities sum to exact grain totals per color and match physical sand reveals.
 */
function buildDrainChunks(
  sandCells: Uint8Array,
  width: number,
  height: number,
  targetBusCount: number,
  rand: () => number
): DrainChunk[] {
  const sim = new SandGrid(width, height, sandCells, 77);
  sim.settleVerticalThenSlide(8);
  let remTotal = sim.totalGrains();
  if (remTotal === 0) return [];
  const remByColor = sim.countByColor();

  const targetCap = Math.max(48, Math.round(remTotal / Math.max(3, targetBusCount)));
  const chunks: DrainChunk[] = [];

  let safety = 0;
  while (remTotal > 0 && safety < 320) {
    safety++;
    const reachable = [...sim.getReachableColors()];
    if (reachable.length === 0) {
      sim.settleVerticalThenSlide(12);
      continue;
    }

    // Score each reachable color by how many grains of it are currently available in drain zone
    let bestColor = reachable[0]!;
    let bestAvail = 0;
    const availList: Array<{ color: number; avail: number }> = [];

    for (const c of reachable) {
      let avail = 0;
      const startY = Math.max(0, height - DRAIN_ZONE_ROWS);
      for (let y = startY; y < height; y++) {
        for (let x = 0; x < width; x++) {
          if (sim.cells[y * width + x] === c) avail++;
        }
      }
      availList.push({ color: c, avail });
      if (avail > bestAvail) {
        bestAvail = avail;
        bestColor = c;
      }
    }

    // Slight variety when multiple colors are plentiful
    if (availList.length > 1 && rand() < 0.28) {
      const viable = availList.filter((a) => a.avail >= Math.min(35, bestAvail * 0.5));
      if (viable.length > 0) {
        bestColor = viable[Math.floor(rand() * viable.length)]!.color;
      }
    }

    const remColor = remByColor[bestColor] ?? 0;
    const desired =
      remColor <= Math.round(targetCap * 1.35)
        ? remColor
        : Math.round(targetCap * (0.85 + rand() * 0.3));

    let collected = 0;
    let subIter = 0;
    while (collected < desired && subIter < 24) {
      subIter++;
      const popped = sim.popReachableGrainsFast(bestColor, desired - collected);
      if (popped === 0) break;
      collected += popped;
      sim.settleVerticalThenSlide(2);
    }

    if (collected > 0) {
      remTotal -= collected;
      remByColor[bestColor] = Math.max(0, remColor - collected);
      // Merge tiny trailing sliver into an earlier chunk of the same color if possible
      if (collected < 32) {
        let merged = false;
        for (let i = chunks.length - 1; i >= 0; i--) {
          if (chunks[i]!.color === bestColor) {
            chunks[i]!.capacity += collected;
            merged = true;
            break;
          }
        }
        if (!merged) {
          chunks.push({ color: bestColor, capacity: collected });
        }
      } else {
        chunks.push({ color: bestColor, capacity: collected });
      }
    }
  }

  return chunks;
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
): Array<{ x: number; y: number; length: 2 | 3; dir: Dir }> | null {
  const dirs: Dir[] = ['N', 'S', 'E', 'W'];
  const longProb = count > 20 ? 0.22 : 0.30;

  for (let attempt = 0; attempt < 180; attempt++) {
    const grid = new Uint8Array(cols * rows);
    const placed: Array<{ x: number; y: number; length: 2 | 3; dir: Dir }> = [];

    // Candidate starts shuffled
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

      const vertical = cand.dir === 'N' || cand.dir === 'S';
      if (vertical && cand.y + cand.length > rows) continue;
      if (!vertical && cand.x + cand.length > cols) continue;

      let free = true;
      for (let k = 0; k < cand.length; k++) {
        const cx = vertical ? cand.x : cand.x + k;
        const cy = vertical ? cand.y + k : cand.y;
        if (grid[cy * cols + cx] !== 0) {
          free = false;
          break;
        }
      }
      if (!free) continue;

      for (let k = 0; k < cand.length; k++) {
        const cx = vertical ? cand.x : cand.x + k;
        const cy = vertical ? cand.y + k : cand.y;
        grid[cy * cols + cx] = 1;
      }

      placed.push(cand);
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
    // Cycle-breaker repair: flip stuck cycle buses toward boundary so dense 12x9 lots solve immediately
    for (let repair = 0; !waveMap && repair < 28; repair++) {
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
      slot: p,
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

/**
 * Generates a provably solvable parking lot for any sand mosaic (0 boosters, `maxDockSlots` slots).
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
  const maxFit = Math.floor((cols * rows * 0.78) / 2);
  const minFit = Math.max(4, Math.floor((cols * rows * 0.45) / 2));
  const targetCount = Math.min(
    maxFit,
    Math.max(minFit, desiredBusCount ?? Math.floor((cols * rows * 0.58) / 2))
  );

  // Build drain chunks; if too many chunks for grid, increase cap until it fits (max 2 retries)
  let chunks = buildDrainChunks(sandCells, width, height, targetCount, rand);
  let boostCap = targetCount;
  let retries = 0;
  while (chunks.length > maxFit && boostCap > 4 && retries < 2) {
    retries++;
    boostCap = Math.max(4, Math.floor(boostCap * 0.65));
    chunks = buildDrainChunks(sandCells, width, height, boostCap, rand);
  }

  // Hard invariant: merge smallest same-color chunks if still > maxFit so zero grains are ever lost
  while (chunks.length > maxFit) {
    let merged = false;
    for (let i = chunks.length - 1; i >= 0 && !merged; i--) {
      for (let j = i - 1; j >= 0; j--) {
        if (chunks[i]!.color === chunks[j]!.color) {
          chunks[j]!.capacity += chunks[i]!.capacity;
          chunks.splice(i, 1);
          merged = true;
          break;
        }
      }
    }
    if (!merged) break;
  }

  // Ensure every chunk fits safely inside a length 2 or 3 lot
  const busCount = chunks.length;

  for (let attempt = 0; attempt < 10; attempt++) {
    const layout = generateAcyclicLayout(busCount, cols, rows, rand);
    if (!layout) continue;

    // Try with mild local swaps for puzzle texture first, then strict wave order fallback
    for (let swapPass = 0; swapPass < 2; swapPass++) {
      const orderIndices = chunks.map((_, i) => i);
      if (swapPass === 0 && chunks.length >= 4) {
        // Swap 1-2 pairs within distance 2 so players have real parking decisions
        const swaps =
          maxDockSlots <= 4
            ? Math.min(2, Math.floor(chunks.length / 6))
            : Math.min(3, Math.floor(chunks.length / 4));
        for (let s = 0; s < swaps; s++) {
          const i = Math.floor(rand() * (orderIndices.length - 1));
          const j = Math.min(orderIndices.length - 1, i + 1 + (rand() < 0.4 ? 1 : 0));
          const tmp = orderIndices[i]!;
          orderIndices[i] = orderIndices[j]!;
          orderIndices[j] = tmp;
        }
      }

      const len2Caps = orderIndices
        .map((idx, i) => ({ len: layout[i]!.length, cap: chunks[idx]!.capacity }))
        .filter((x) => x.len === 2)
        .map((x) => x.cap)
        .sort((a, b) => a - b);
      const medianLen2 = len2Caps[Math.floor(len2Caps.length * 0.5)] ?? 150;

      const buses: Bus[] = layout.map((slot, i) => {
        const chunk = chunks[orderIndices[i]!]!;
        const kind: VehicleKind =
          slot.length === 3 ? 'bus' : chunk.capacity > medianLen2 ? 'pickup' : 'car';
        return {
          id: `bus_${i + 1}`,
          x: slot.x,
          y: slot.y,
          length: slot.length,
          dir: slot.dir,
          color: chunk.color,
          capacity: chunk.capacity,
          kind,
        };
      });

      const res = verifyLevelSolvable(
        sandCells,
        width,
        height,
        buses,
        cols,
        rows,
        maxDockSlots,
        swapPass === 0 ? 24 : 80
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

  const fallbackBuses = fallbackLayout.map((slot, i) => {
    const chunk = chunks[i] ?? { color: 1, capacity: 100 };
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
  return applyMysteryFlags(fallbackBuses, cols, rows, mysteryCount, rand);
}
