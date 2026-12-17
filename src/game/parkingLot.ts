import type { Bus, Dir } from './types';

export interface PathCheckResult {
  unblocked: boolean;
  blockerId: string | null;
  clearSteps: number;
  exitCell: { x: number; y: number };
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

export function checkBusPath(
  bus: Bus,
  parkedBuses: readonly Bus[],
  cols: number,
  rows: number
): PathCheckResult {
  const occupied = new Map<string, string>();
  for (const other of parkedBuses) {
    if (other.id === bus.id) continue;
    for (const c of getBusCells(other)) {
      occupied.set(`${c.x},${c.y}`, other.id);
    }
  }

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
    const hitId = occupied.get(`${nx},${ny}`);
    if (hitId) {
      return {
        unblocked: false,
        blockerId: hitId,
        clearSteps: steps,
        exitCell: { x: cx, y: cy },
      };
    }
    cx = nx;
    cy = ny;
    steps++;
  }
}

/**
 * Iteratively peels unblocked buses.
 * Returns map of busId -> peel wave depth (0 = immediately clear), or null if circular deadlock exists.
 */
export function peelParkingLot(
  buses: readonly Bus[],
  cols: number,
  rows: number
): Map<string, number> | null {
  const remaining = [...buses];
  const waveMap = new Map<string, number>();
  let wave = 0;

  while (remaining.length > 0) {
    const ready: Bus[] = [];
    for (const b of remaining) {
      if (checkBusPath(b, remaining, cols, rows).unblocked) {
        ready.push(b);
      }
    }

    if (ready.length === 0) {
      return null; // Circular deadlock
    }

    const readyIds = new Set(ready.map((b) => b.id));
    for (const b of ready) {
      waveMap.set(b.id, wave);
    }

    for (let i = remaining.length - 1; i >= 0; i--) {
      if (readyIds.has(remaining[i]!.id)) {
        remaining.splice(i, 1);
      }
    }
    wave++;
  }

  return waveMap;
}

/**
 * Shuffles colors & capacities across remaining parked buses (preserving total capacity
 * needed per color and ensuring at least one unblocked bus matches an exposed color).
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

  let state = seed >>> 0 || 1;
  const rand = (): number => {
    let t = (state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  // Clone buses
  const clones = parkedBuses.map((b) => ({ ...b }));

  // Check if any bus is unblocked right now
  const unblockedIndices: number[] = [];
  for (let i = 0; i < clones.length; i++) {
    if (checkBusPath(clones[i]!, clones, cols, rows).unblocked) {
      unblockedIndices.push(i);
    }
  }

  // Collect exact (color, capacity) tokens currently on parked buses so exact totals never drift
  const payloads = clones.map((b) => ({ color: b.color, capacity: b.capacity }));

  // Also ensure total payloads match neededByColor if there was any rounding, otherwise keep exact payloads
  const sumExisting: Record<number, number> = {};
  for (const p of payloads) {
    sumExisting[p.color] = (sumExisting[p.color] ?? 0) + p.capacity;
  }

  const exactMatch = Object.entries(neededByColor).every(
    ([cStr, need]) => (sumExisting[Number(cStr)] ?? 0) === need
  );

  // Shuffle payloads across parked buses, prioritizing an exposed color onto an unblocked bus
  for (let attempt = 0; attempt < 24; attempt++) {
    for (let i = payloads.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = payloads[i]!;
      payloads[i] = payloads[j]!;
      payloads[j] = tmp;
    }

    if (unblockedIndices.length > 0 && exposedColors.size > 0) {
      const hasExposedOnClear = unblockedIndices.some((idx) =>
        exposedColors.has(payloads[idx]!.color)
      );
      if (!hasExposedOnClear) {
        const exposedIdx = payloads.findIndex((p) => exposedColors.has(p.color));
        if (exposedIdx >= 0) {
          const targetClearIdx = unblockedIndices[Math.floor(rand() * unblockedIndices.length)]!;
          const tmp = payloads[targetClearIdx]!;
          payloads[targetClearIdx] = payloads[exposedIdx]!;
          payloads[exposedIdx] = tmp;
        }
      }
    }

    // Verify we actually changed at least one bus if > 1 bus
    const changed =
      clones.length <= 1 ||
      clones.some(
        (b, i) => b.color !== payloads[i]!.color || b.capacity !== payloads[i]!.capacity
      );
    if (changed) break;
  }

  if (exactMatch) {
    for (let i = 0; i < clones.length; i++) {
      clones[i]!.color = payloads[i]!.color;
      clones[i]!.capacity = payloads[i]!.capacity;
      if (clones[i]!.length === 2) {
        clones[i]!.kind = payloads[i]!.capacity > 180 ? 'pickup' : 'car';
      }
    }
  } else {
    for (let i = 0; i < clones.length; i++) {
      clones[i]!.color = payloads[i]!.color;
      clones[i]!.capacity = payloads[i]!.capacity;
      if (clones[i]!.length === 2) {
        clones[i]!.kind = payloads[i]!.capacity > 180 ? 'pickup' : 'car';
      }
    }
  }

  return clones;
}
