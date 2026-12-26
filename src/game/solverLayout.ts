import {
  checkBusPath,
  classifyLength2Kinds,
  findUnblockedIndices,
  peelParkingLot,
} from './parkingLot';
import { type Bus, type Dir } from './types';

export interface LayoutSlot {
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
export function generateAcyclicLayout(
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
export function applyMysteryFlags(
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

export function buildFallbackLayout(busCount: number, cols: number, rows: number): LayoutSlot[] {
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

  // Peel-order fallback slots so outer buses precede inner buses when paired with drain chunks
  const tempBuses: Bus[] = layout.map((s, i) => ({
    id: `fb_${i}`,
    x: s.x,
    y: s.y,
    length: s.length,
    dir: s.dir,
    color: 1,
    capacity: 100,
    kind: 'car',
  }));
  const waveMap = peelParkingLot(tempBuses, cols, rows);
  if (waveMap) {
    const ordered = layout.map((s, i) => ({ ...s, wave: waveMap.get(`fb_${i}`) ?? 0 }));
    ordered.sort((a, b) => a.wave - b.wave);
    return ordered;
  }
  return layout;
}

/**
 * Pairs chunks to layout slots wave-by-wave (largest chunks in each wave get that wave's
 * length-3 slots) and counts how many healthy length-3 buses survive `minBus >= maxLen2`.
 */
export function pairChunksToWaveLayout(
  layout: readonly LayoutSlot[],
  chunks: ReadonlyArray<{ capacity: number }>
): { orderedLayout: LayoutSlot[]; survivingLen3: number } {
  const n = chunks.length;
  const orderedLayout = new Array<LayoutSlot>(n);
  let wStart = 0;
  while (wStart < n) {
    const waveVal = layout[wStart]!.wave;
    let wEnd = wStart + 1;
    while (wEnd < n && layout[wEnd]!.wave === waveVal) wEnd++;

    const waveChunkIds = Array.from({ length: wEnd - wStart }, (_, k) => wStart + k).sort(
      (a, b) => chunks[b]!.capacity - chunks[a]!.capacity
    );
    const waveSlots = layout.slice(wStart, wEnd).sort((a, b) => b.length - a.length);
    for (let k = 0; k < waveSlots.length; k++) {
      orderedLayout[waveChunkIds[k]!] = waveSlots[k]!;
    }
    wStart = wEnd;
  }

  let maxLen2 = -1;
  for (let i = 0; i < n; i++) {
    if (orderedLayout[i]!.length === 2 && chunks[i]!.capacity > maxLen2) {
      maxLen2 = chunks[i]!.capacity;
    }
  }
  let survivingLen3 = 0;
  for (let i = 0; i < n; i++) {
    if (orderedLayout[i]!.length === 3 && chunks[i]!.capacity >= maxLen2) {
      survivingLen3++;
    }
  }
  return { orderedLayout, survivingLen3 };
}

export function keepLength3BandsHealthy(buses: Bus[]): boolean {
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
