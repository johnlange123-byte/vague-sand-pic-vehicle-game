import type { Bus, Dir } from './types';

export interface PathCheckResult {
  unblocked: boolean;
  blockerId: string | null;
  clearSteps: number;
  exitCell: { x: number; y: number };
}

export function createRng(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    let t = (state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function getDirDelta(dir: Dir): { dx: number; dy: number } {
  switch (dir) {
    case 'N':
      return { dx: 0, dy: -1 };
    case 'S':
      return { dx: 0, dy: 1 };
    case 'E':
      return { dx: 1, dy: 0 };
    case 'W':
      return { dx: -1, dy: 0 };
  }
}

export function getBusCells(bus: Pick<Bus, 'x' | 'y' | 'length' | 'dir'>): Array<{ x: number; y: number }> {
  const cells: Array<{ x: number; y: number }> = [];
  const vertical = bus.dir === 'N' || bus.dir === 'S';
  for (let i = 0; i < bus.length; i++) {
    cells.push({
      x: vertical ? bus.x : bus.x + i,
      y: vertical ? bus.y + i : bus.y,
    });
  }
  return cells;
}

export function getBusNoseCell(bus: Pick<Bus, 'x' | 'y' | 'length' | 'dir'>): { x: number; y: number } {
  switch (bus.dir) {
    case 'N':
      return { x: bus.x, y: bus.y };
    case 'S':
      return { x: bus.x, y: bus.y + bus.length - 1 };
    case 'W':
      return { x: bus.x, y: bus.y };
    case 'E':
      return { x: bus.x + bus.length - 1, y: bus.y };
  }
}

/**
 * Assigns `'car'` vs `'pickup'` across length-2 vehicles using gap-aware split detection
 * around the 56% mark so `max(car) < min(pickup)` snaps cleanly onto quantized tier boundaries
 * at any grid resolution (falls back to percentile only if all capacities match).
 */
export function classifyLength2Kinds(buses: Bus[]): void {
  const len2 = buses
    .map((b, idx) => ({ idx, cap: b.capacity, len: b.length }))
    .filter((item) => item.len === 2)
    .sort((a, b) => a.cap - b.cap);

  const n = len2.length;
  if (n === 0) return;
  if (n === 1) {
    buses[len2[0]!.idx]!.kind = 'car';
    return;
  }

  let bestK = -1;
  let bestScore = -Infinity;
  const minK = Math.max(1, Math.floor(n * 0.35));
  const maxK = Math.min(n - 1, Math.ceil(n * 0.78));

  for (let k = minK; k <= maxK; k++) {
    const prevCap = len2[k - 1]!.cap;
    const curCap = len2[k]!.cap;
    if (curCap <= prevCap) continue;
    const relGap = (curCap - prevCap) / Math.max(1, prevCap);
    const score = relGap - Math.abs(k / n - 0.56) * 0.12;
    if (score > bestScore) {
      bestScore = score;
      bestK = k;
    }
  }

  if (bestK > 0) {
    const pickupFloor = len2[bestK]!.cap;
    for (const item of len2) {
      buses[item.idx]!.kind = item.cap >= pickupFloor ? 'pickup' : 'car';
    }
    return;
  }

  const carCount = Math.ceil(n * 0.58);
  const cutoff = len2[Math.max(0, Math.min(n - 1, carCount - 1))]!.cap;
  const maxCarCap = Math.min(cutoff, len2[n - 1]!.cap - 1);
  for (const item of len2) {
    buses[item.idx]!.kind = item.cap > maxCarCap ? 'pickup' : 'car';
  }
}

export function writeBusOccupancy(grid: Int16Array, bus: Bus, cols: number, rows: number, val: number): void {
  const vertical = bus.dir === 'N' || bus.dir === 'S';
  for (let i = 0; i < bus.length; i++) {
    const cx = vertical ? bus.x : bus.x + i;
    const cy = vertical ? bus.y + i : bus.y;
    if (cx >= 0 && cx < cols && cy >= 0 && cy < rows) {
      grid[cy * cols + cx] = val;
    }
  }
}

function checkRayAgainstGrid(
  bus: Bus,
  grid: Int16Array,
  buses: readonly Bus[],
  cols: number,
  rows: number
): PathCheckResult {
  const { dx, dy } = getDirDelta(bus.dir);
  const nose = getBusNoseCell(bus);
  let cx = nose.x;
  let cy = nose.y;
  let steps = 0;

  while (true) {
    const nx = cx + dx;
    const ny = cy + dy;
    if (nx < 0 || nx >= cols || ny < 0 || ny >= rows) {
      return {
        unblocked: true,
        blockerId: null,
        clearSteps: steps,
        exitCell: { x: cx, y: cy },
      };
    }
    const hitIdx = grid[ny * cols + nx]!;
    if (hitIdx >= 0) {
      return {
        unblocked: false,
        blockerId: buses[hitIdx]?.id ?? null,
        clearSteps: steps,
        exitCell: { x: cx, y: cy },
      };
    }
    cx = nx;
    cy = ny;
    steps++;
  }
}

export function isRayClearInGrid(bus: Bus, grid: Int16Array, cols: number, rows: number): boolean {
  const { dx, dy } = getDirDelta(bus.dir);
  const nose = getBusNoseCell(bus);
  let nx = nose.x + dx;
  let ny = nose.y + dy;
  while (nx >= 0 && nx < cols && ny >= 0 && ny < rows) {
    if (grid[ny * cols + nx]! >= 0) return false;
    nx += dx;
    ny += dy;
  }
  return true;
}

export function buildOccupancyGrid(
  parkedBuses: readonly Bus[],
  cols: number,
  rows: number,
  out?: Int16Array
): Int16Array {
  const size = cols * rows;
  const grid = out && out.length === size ? out : new Int16Array(size);
  grid.fill(-1);
  for (let i = 0; i < parkedBuses.length; i++) {
    writeBusOccupancy(grid, parkedBuses[i]!, cols, rows, i);
  }
  return grid;
}

export function checkBusPath(
  bus: Bus,
  parkedBuses: readonly Bus[],
  cols: number,
  rows: number
): PathCheckResult {
  const grid = new Int16Array(cols * rows);
  grid.fill(-1);
  for (let i = 0; i < parkedBuses.length; i++) {
    const other = parkedBuses[i]!;
    if (other.id === bus.id) continue;
    writeBusOccupancy(grid, other, cols, rows, i);
  }
  return checkRayAgainstGrid(bus, grid, parkedBuses, cols, rows);
}

/**
 * Iteratively peels unblocked buses using a single reused flat Int16Array occupancy grid.
 * Returns map of busId -> peel wave depth (0 = immediately clear), or null if circular deadlock exists.
 */
export function peelParkingLot(
  buses: readonly Bus[],
  cols: number,
  rows: number
): Map<string, number> | null {
  const n = buses.length;
  if (n === 0) return new Map();

  const grid = buildOccupancyGrid(buses, cols, rows);
  const alive = new Uint8Array(n);
  alive.fill(1);
  const readyIdx = new Int16Array(n);
  const waveMap = new Map<string, number>();
  let remaining = n;
  let wave = 0;

  while (remaining > 0) {
    let readyLen = 0;
    for (let i = 0; i < n; i++) {
      if (alive[i] === 0) continue;
      if (isRayClearInGrid(buses[i]!, grid, cols, rows)) {
        readyIdx[readyLen++] = i;
      }
    }

    if (readyLen === 0) {
      return null; // Circular deadlock
    }

    for (let r = 0; r < readyLen; r++) {
      const idx = readyIdx[r]!;
      alive[idx] = 0;
      writeBusOccupancy(grid, buses[idx]!, cols, rows, -1);
      waveMap.set(buses[idx]!.id, wave);
      remaining--;
    }
    wave++;
  }

  return waveMap;
}

/**
 * Returns indices of buses currently unblocked (single occupancy-grid build).
 */
export function findUnblockedIndices(
  buses: readonly Bus[],
  cols: number,
  rows: number
): number[] {
  const grid = buildOccupancyGrid(buses, cols, rows);
  const out: number[] = [];
  for (let i = 0; i < buses.length; i++) {
    if (isRayClearInGrid(buses[i]!, grid, cols, rows)) {
      out.push(i);
    }
  }
  return out;
}

/**
 * Returns true when every bus in `buses` is blocked by another bus (single grid build + early exit).
 */
export function areAllBusesBlocked(
  buses: readonly Bus[],
  cols: number,
  rows: number
): boolean {
  if (buses.length === 0) return false;
  const grid = buildOccupancyGrid(buses, cols, rows);
  for (let i = 0; i < buses.length; i++) {
    if (isRayClearInGrid(buses[i]!, grid, cols, rows)) {
      return false;
    }
  }
  return true;
}

function shuffleTier<T>(items: T[], rand: () => number): void {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = items[i]!;
    items[i] = items[j]!;
    items[j] = tmp;
  }
}

/**
 * Shuffles colors & capacities within matching vehicle-length tiers so total capacity
 * per color never drifts and `car <= pickup <= bus` bands remain intact across resolutions.
 */
export function rebalanceAndShuffleParkedBuses(
  parkedBuses: Bus[],
  neededByColor: Record<number, number>,
  cols: number,
  rows: number,
  exposedColors: Set<number>,
  seed = Date.now()
): Bus[] {
  if (parkedBuses.length === 0) return [];

  const rand = createRng(seed);
  const clones = parkedBuses.map((b) => ({ ...b }));
  const unblockedIndices = findUnblockedIndices(clones, cols, rows);
  const unblockedSet = new Set(unblockedIndices);

  // Separate indices by vehicle length tier so capacities never invert car <= pickup <= bus
  const len2Indices: number[] = [];
  const len3Indices: number[] = [];
  for (let i = 0; i < clones.length; i++) {
    if (clones[i]!.length === 3) len3Indices.push(i);
    else len2Indices.push(i);
  }

  const origPayloads = clones.map((b) => ({ color: b.color, capacity: b.capacity }));
  const tierIndicesList = [len2Indices, len3Indices];

  // Try up to 24 permutations within tiers until at least one bus changes & an unblocked bus matches exposed sand
  for (let attempt = 0; attempt < 24; attempt++) {
    const nextPayloads = origPayloads.map((p) => ({ ...p }));

    for (const tier of tierIndicesList) {
      if (tier.length <= 1) continue;
      const tierPayloads = tier.map((idx) => nextPayloads[idx]!);
      shuffleTier(tierPayloads, rand);
      for (let k = 0; k < tier.length; k++) {
        nextPayloads[tier[k]!] = tierPayloads[k]!;
      }
    }

    // Ensure at least one unblocked bus carries an exposed sand color when available
    if (unblockedIndices.length > 0 && exposedColors.size > 0) {
      const hasExposedOnClear = unblockedIndices.some((idx) =>
        exposedColors.has(nextPayloads[idx]!.color)
      );
      if (!hasExposedOnClear) {
        let swapped = false;
        // Prefer same-tier swap to preserve length-tier capacity bands
        for (const tier of tierIndicesList) {
          const clearInTier = tier.filter((idx) => unblockedSet.has(idx));
          const exposedInTier = tier.filter((idx) => exposedColors.has(nextPayloads[idx]!.color));
          if (clearInTier.length > 0 && exposedInTier.length > 0) {
            const dst = clearInTier[Math.floor(rand() * clearInTier.length)]!;
            const src = exposedInTier[Math.floor(rand() * exposedInTier.length)]!;
            const tmp = nextPayloads[dst]!;
            nextPayloads[dst] = nextPayloads[src]!;
            nextPayloads[src] = tmp;
            swapped = true;
            break;
          }
        }
        // Fallback only if exposed colors exist exclusively on a tier with zero clear exits
        if (!swapped) {
          const exposedIdx = nextPayloads.findIndex((p) => exposedColors.has(p.color));
          if (exposedIdx >= 0) {
            const targetClearIdx = unblockedIndices[Math.floor(rand() * unblockedIndices.length)]!;
            const tmp = nextPayloads[targetClearIdx]!;
            nextPayloads[targetClearIdx] = nextPayloads[exposedIdx]!;
            nextPayloads[exposedIdx] = tmp;
          }
        }
      }
    }

    const changed =
      clones.length <= 1 ||
      clones.some(
        (b, i) => b.color !== nextPayloads[i]!.color || b.capacity !== nextPayloads[i]!.capacity
      );
    if (changed || attempt === 23) {
      for (let i = 0; i < clones.length; i++) {
        clones[i]!.color = nextPayloads[i]!.color;
        clones[i]!.capacity = nextPayloads[i]!.capacity;
      }
      break;
    }
  }

  // Reconcile any color-sum drift against neededByColor so shuffle never leaves impossible totals
  const sumExisting: Record<number, number> = {};
  for (const b of clones) {
    sumExisting[b.color] = (sumExisting[b.color] ?? 0) + b.capacity;
  }
  for (const [cStr, need] of Object.entries(neededByColor)) {
    const c = Number(cStr);
    const diff = need - (sumExisting[c] ?? 0);
    if (diff === 0) continue;
    const candidates = clones.filter((b) => b.color === c).sort((a, b) => b.capacity - a.capacity);
    if (candidates.length > 0) {
      const target = candidates[0]!;
      target.capacity = Math.max(1, target.capacity + diff);
      sumExisting[c] = (sumExisting[c] ?? 0) + diff;
    }
  }

  classifyLength2Kinds(clones);
  return clones;
}
