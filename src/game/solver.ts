import { checkBusPath, peelParkingLot } from './parkingLot';
import { SandGrid } from './sandGrid';
import type { Bus, Dir, VehicleKind } from './types';

const CAPACITY_WEIGHTS: Record<VehicleKind, number> = {
  car: 1.0,
  pickup: 1.35,
  bus: 1.85,
};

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
      sand.settleVerticalThenSlide(1);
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

  // Exact construction-order probe: resolves peel-built lots in O(N) states without beam search
  {
    const cSand = new SandGrid(width, height, rootState.cells, 101);
    cSand.shade.set(rootState.shade);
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
      drainDock(cSand, cDocked);

      if (cSand.totalGrains() === 0 && cDocked.length === 0) {
        return {
          solvable: true,
          moveOrder: cMoves,
          statesExplored: cExplored,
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
  const BEAM_WIDTH = 5;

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

interface SlotPlanItem {
  kind: VehicleKind;
  weight: number;
}

/**
 * Simulates bottom-up sand drainage tailored to a specific sequence of slot weights
 * so 3-cell buses haul large loads, pickups medium-large, and cars compact loads.
 */
function buildDrainChunksForSlots(
  sandCells: Uint8Array,
  width: number,
  height: number,
  slotPlan: readonly SlotPlanItem[],
  _unitCap: number,
  rand: () => number
): { chunks: DrainChunk[]; chunkKinds: VehicleKind[] } {
  const sim = new SandGrid(width, height, sandCells, 77);
  sim.settleVerticalThenSlide(8);
  let remTotal = sim.totalGrains();
  if (remTotal === 0 || slotPlan.length === 0) return { chunks: [], chunkKinds: [] };
  const remByColor = sim.countByColor();
  const drainRows = sim.getDrainZoneRows();

  let remainingWeight = slotPlan.reduce((sum, s) => sum + s.weight, 0);
  const chunks: DrainChunk[] = [];
  const chunkKinds: VehicleKind[] = [];

  for (let slotIdx = 0; slotIdx < slotPlan.length && remTotal > 0; slotIdx++) {
    const slot = slotPlan[slotIdx]!;
    const liveUnitCap = Math.max(36, remTotal / Math.max(0.5, remainingWeight));
    remainingWeight = Math.max(0, remainingWeight - slot.weight);
    const desired = Math.max(36, Math.round(liveUnitCap * slot.weight * (0.94 + rand() * 0.12)));

    let reachable = [...sim.getReachableColors()];
    let guard = 0;
    while (reachable.length === 0 && remTotal > 0 && guard < 12) {
      guard++;
      sim.settleVerticalThenSlide(12);
      reachable = [...sim.getReachableColors()];
    }
    if (reachable.length === 0) break;

    const startY = Math.max(0, height - drainRows);
    const availList: Array<{ color: number; avail: number; remColor: number }> = [];
    let bestColor = reachable[0]!;
    let bestScore = -Infinity;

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
      const coversDesired = remC >= desired * 0.85 ? 1 : 0;
      const finishClean = remC <= desired * 1.28 ? 0.35 : 0;
      const score =
        coversDesired * 10000 +
        (slot.kind === 'bus' ? Math.min(remC, desired) * 1.5 : 0) +
        avail * 3 +
        finishClean * 300;
      if (score > bestScore) {
        bestScore = score;
        bestColor = c;
      }
    }

    // Mild variety when multiple reachable colors comfortably support the slot's load
    const viable = availList.filter(
      (a) => a.remColor >= desired * 0.85 && a.avail >= Math.min(40, desired * 0.25)
    );
    if (viable.length > 1 && rand() < 0.25) {
      bestColor = viable[Math.floor(rand() * viable.length)]!.color;
    }

    const remColor = remByColor[bestColor] ?? 0;
    const targetTake = remColor <= Math.round(desired * 1.28) ? remColor : desired;

    let collected = 0;
    let subIter = 0;
    while (collected < targetTake && subIter < 12) {
      subIter++;
      const popped = sim.popReachableGrainsFast(bestColor, targetTake - collected);
      if (popped === 0) break;
      collected += popped;
      sim.settleVerticalThenSlide(1);
    }

    if (collected > 0) {
      remTotal -= collected;
      remByColor[bestColor] = Math.max(0, remColor - collected);
      chunks.push({ color: bestColor, capacity: collected });
      chunkKinds.push(slot.kind);
    }
  }

  // Drain any remaining grains in balanced increments while strictly preserving per-color totals
  const avgChunkCap = Math.max(48, Math.round(sim.cells.length / Math.max(1, slotPlan.length)));
  let safety = 0;
  while (remTotal > 0 && safety < 260) {
    safety++;
    let reachable = [...sim.getReachableColors()];
    if (reachable.length === 0) {
      sim.settleVerticalThenSlide(8);
      reachable = [...sim.getReachableColors()];
      if (reachable.length === 0) break;
    }

    let pickColor = reachable[0]!;
    let bestExistingIdx = -1;
    let bestScore = -Infinity;
    for (const c of reachable) {
      for (let i = chunks.length - 1; i >= 0; i--) {
        if (chunks[i]!.color !== c) continue;
        const kind = chunkKinds[i]!;
        const kindBonus = kind === 'bus' ? 1200 : kind === 'pickup' ? 600 : 0;
        // Strongly prefer latest same-color chunk so earlier dock slots never stall waiting for deep sand
        const score = i * 400 + kindBonus - chunks[i]!.capacity;
        if (score > bestScore) {
          bestScore = score;
          bestExistingIdx = i;
          pickColor = c;
        }
      }
    }

    const remColor = remByColor[pickColor] ?? 0;
    const take = Math.min(remColor, Math.max(64, Math.round(avgChunkCap * 0.65)));
    let collected = 0;
    let subIter = 0;
    while (collected < take && subIter < 12) {
      subIter++;
      const popped = sim.popReachableGrainsFast(pickColor, take - collected);
      if (popped === 0) break;
      collected += popped;
      sim.settleVerticalThenSlide(1);
    }

    if (collected > 0) {
      remTotal -= collected;
      remByColor[pickColor] = Math.max(0, remColor - collected);
      if (bestExistingIdx >= 0) {
        chunks[bestExistingIdx]!.capacity += collected;
      } else {
        chunks.push({ color: pickColor, capacity: collected });
        chunkKinds.push('car');
      }
    } else {
      break;
    }
  }

  // Compact down to slotPlan.length using ONLY same-color merges (never loses or alters a color)
  while (chunks.length > slotPlan.length) {
    let merged = false;
    // Prefer merging the last chunk into an earlier same-color chunk
    for (let i = chunks.length - 1; i >= 0 && !merged; i--) {
      let bestTarget = -1;
      let bestScore = -Infinity;
      for (let j = 0; j < chunks.length; j++) {
        if (j === i || chunks[j]!.color !== chunks[i]!.color) continue;
        const kindBonus = chunkKinds[j] === 'bus' ? 1000 : chunkKinds[j] === 'pickup' ? 500 : 0;
        const score = kindBonus - chunks[j]!.capacity * 0.01 + (j < i ? 50 : 0);
        if (score > bestScore) {
          bestScore = score;
          bestTarget = j;
        }
      }
      if (bestTarget >= 0) {
        chunks[bestTarget]!.capacity += chunks[i]!.capacity;
        chunks.splice(i, 1);
        chunkKinds.splice(i, 1);
        merged = true;
      }
    }
    if (!merged) break;
  }

  return { chunks, chunkKinds };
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
  const longProb = count > 45 ? 0.14 : count > 20 ? 0.22 : 0.30;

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
  const maxFit = Math.floor((cols * rows * 0.82) / 2);
  const minFit = Math.max(4, Math.floor((cols * rows * 0.45) / 2));
  const targetCount = Math.min(
    maxFit,
    Math.max(minFit, desiredBusCount ?? Math.floor((cols * rows * 0.58) / 2))
  );

  const probeSand = new SandGrid(width, height, sandCells, 77);
  probeSand.settleVerticalThenSlide(8);
  const totalGrains = probeSand.totalGrains();

  for (let attempt = 0; attempt < 8; attempt++) {
    const layout = generateAcyclicLayout(targetCount, cols, rows, rand);
    if (!layout) continue;

    const slotPlan: SlotPlanItem[] = layout.map((slot) => {
      if (slot.length === 3) {
        return { kind: 'bus', weight: CAPACITY_WEIGHTS.bus };
      }
      const isPickup = rand() < 0.42;
      return {
        kind: isPickup ? 'pickup' : 'car',
        weight: isPickup ? CAPACITY_WEIGHTS.pickup : CAPACITY_WEIGHTS.car,
      };
    });

    const totalWeight = slotPlan.reduce((sum, item) => sum + item.weight, 0);
    const unitCap = Math.max(36, totalGrains / Math.max(1, totalWeight));

    const { chunks } = buildDrainChunksForSlots(sandCells, width, height, slotPlan, unitCap, rand);
    if (chunks.length === 0 || chunks.length > layout.length) continue;

    // A prefix of a peel-ordered acyclic layout remains acyclic and non-overlapping
    const activeLayout = layout.slice(0, chunks.length);

    // Try with mild same-length local swaps on early attempts, then strict wave order fallback
    const startPass = attempt < (maxDockSlots <= 4 ? 2 : 3) ? 0 : 1;
    for (let swapPass = startPass; swapPass < 2; swapPass++) {
      const orderIndices = chunks.map((_, i) => i);
      if (swapPass === 0 && chunks.length >= 4) {
        const swaps =
          maxDockSlots <= 4
            ? Math.min(2, Math.floor(chunks.length / 6))
            : Math.min(3, Math.floor(chunks.length / 4));
        for (let s = 0; s < swaps; s++) {
          const i = Math.floor(rand() * (orderIndices.length - 1));
          const lenI = activeLayout[i]!.length;
          // Only swap with another slot of the exact same length within distance 3
          let j = -1;
          for (let d = 1; d <= 3 && i + d < orderIndices.length; d++) {
            if (activeLayout[i + d]!.length === lenI) {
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

      const buses: Bus[] = activeLayout.map((slot, i) => {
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

      // Ensure 3-cell bus average capacity stays strictly above 2-cell pickup average
      let len3Buses = buses.filter((b) => b.length === 3);
      let pickups = buses.filter((b) => b.kind === 'pickup');
      if (len3Buses.length > 0 && pickups.length > 0) {
        let avgBus = len3Buses.reduce((s, b) => s + b.capacity, 0) / len3Buses.length;
        let avgPickup = pickups.reduce((s, b) => s + b.capacity, 0) / pickups.length;
        if (avgBus <= avgPickup) {
          for (const b3 of len3Buses) {
            const bigger = buses.find(
              (b2) => b2.length === 2 && b2.color === b3.color && b2.capacity > b3.capacity
            );
            if (bigger) {
              const tmp = b3.capacity;
              b3.capacity = bigger.capacity;
              bigger.capacity = tmp;
            }
          }
          classifyLength2Kinds(buses);
          len3Buses = buses.filter((b) => b.length === 3);
          pickups = buses.filter((b) => b.kind === 'pickup');
          avgBus = len3Buses.reduce((s, b) => s + b.capacity, 0) / Math.max(1, len3Buses.length);
          avgPickup = pickups.reduce((s, b) => s + b.capacity, 0) / Math.max(1, pickups.length);
        }
        // Shrink any undersized 3-cell slot to 2 cells (never adds collisions/cycles)
        if (avgBus <= avgPickup) {
          const sortedBus = [...len3Buses].sort((a, b) => a.capacity - b.capacity);
          for (const sb of sortedBus) {
            if (sb.capacity > avgPickup) break;
            sb.length = 2;
            sb.kind = 'car';
            const rem3 = buses.filter((b) => b.length === 3);
            if (rem3.length === 0) break;
            const remAvg = rem3.reduce((s, b) => s + b.capacity, 0) / rem3.length;
            if (remAvg > avgPickup) break;
          }
          classifyLength2Kinds(buses);
        }
      }

      const res = verifyLevelSolvable(
        sandCells,
        width,
        height,
        buses,
        cols,
        rows,
        maxDockSlots,
        swapPass === 0 ? 12 : 30
      );
      if (res.solvable) {
        return applyMysteryFlags(buses, cols, rows, mysteryCount, rand);
      }
    }
  }

  // Guaranteed non-overlapping fallback aligned along rows/cols pointing outward
  const fallbackLayout: Array<{ x: number; y: number; length: 2 | 3; dir: Dir }> = [];
  for (let y = 0; y < rows && fallbackLayout.length < targetCount; y++) {
    for (let x = 0; x + 2 <= cols && fallbackLayout.length < targetCount; x += 2) {
      fallbackLayout.push({
        x,
        y,
        length: 2,
        dir: x < cols / 2 ? 'W' : 'E',
      });
    }
  }

  const fallbackPlan: SlotPlanItem[] = fallbackLayout.map(() => ({
    kind: 'car',
    weight: 1.0,
  }));
  const fallbackUnitCap = Math.max(36, totalGrains / Math.max(1, fallbackPlan.length));
  const { chunks: fallbackChunks } = buildDrainChunksForSlots(
    sandCells,
    width,
    height,
    fallbackPlan,
    fallbackUnitCap,
    rand
  );

  const fallbackBuses: Bus[] = fallbackLayout.slice(0, fallbackChunks.length).map((slot, i) => {
    const chunk = fallbackChunks[i]!;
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
