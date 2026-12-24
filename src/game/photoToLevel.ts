import { PALETTE, perceptualDistSq } from './palette';
import { createRng } from './parkingLot';
import { SAND_HEIGHT, SAND_WIDTH, SandGrid } from './sandGrid';
import { estimateLevelPar, generateSolvableParkingLot } from './solver';
import { type LevelDef, PALETTE_COUNT } from './types';

export type PhotoDifficulty = 'casual' | 'standard' | 'tricky';

export interface PhotoLevelOptions {
  mysteryCount?: number;
  maxDockSlots?: number;
}

function luminance(rgb: readonly [number, number, number]): number {
  return rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114;
}

/**
 * Removes isolated 1-2px dithering speckles using a local 3x3 majority filter
 * while preserving genuine small color accents (unlike global count deletion).
 */
function smoothIsolatedSpeckles(cells: Uint8Array, width: number, height: number): void {
  const src = new Uint8Array(cells);
  const counts = new Uint8Array(PALETTE_COUNT + 1);
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = row + x;
      const cur = src[idx]!;
      counts.fill(0);
      let sameNeighbors = 0;
      let bestColor = cur;
      let bestCount = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const nRow = (y + dy) * width;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nc = src[nRow + x + dx]!;
          if (nc === cur) sameNeighbors++;
          const next = (counts[nc] ?? 0) + 1;
          counts[nc] = next;
          if (next > bestCount) {
            bestCount = next;
            bestColor = nc;
          }
        }
      }
      if (sameNeighbors <= 1 && bestColor > 0 && bestCount >= 5) {
        cells[idx] = bestColor;
      }
    }
  }
}

/**
 * Downscales an arbitrary browser ImageData onto the full-frame 320×248 sand grid,
 * clusters opaque pixels with seeded k-means++ and optimal palette matching,
 * and generates a provably 0-booster solvable level.
 */
export function imageDataToSandLevel(
  imageData: { width: number; height: number; data: Uint8ClampedArray },
  colorCount = 5,
  difficulty: PhotoDifficulty = 'standard',
  name = 'Custom Photo',
  options: PhotoLevelOptions = {}
): LevelDef {
  const k = Math.max(3, Math.min(PALETTE_COUNT, colorCount));
  const srcW = imageData.width;
  const srcH = imageData.height;

  // Center-crop to match SAND_WIDTH : SAND_HEIGHT aspect ratio
  const targetRatio = SAND_WIDTH / SAND_HEIGHT;
  const srcRatio = srcW / Math.max(1, srcH);

  let cropW = srcW;
  let cropH = srcH;
  let cropX = 0;
  let cropY = 0;
  if (srcRatio > targetRatio) {
    cropW = Math.round(srcH * targetRatio);
    cropX = Math.floor((srcW - cropW) * 0.5);
  } else {
    cropH = Math.round(srcW / targetRatio);
    cropY = Math.floor((srcH - cropH) * 0.5);
  }

  // Sample 320×248 RGB pixels
  const sampledRgb: Array<readonly [number, number, number] | null> = new Array(
    SAND_WIDTH * SAND_HEIGHT
  ).fill(null);

  let hash = 2166136261;
  for (let y = 0; y < SAND_HEIGHT; y++) {
    const sy = Math.min(srcH - 1, cropY + Math.floor(((y + 0.5) / SAND_HEIGHT) * cropH));
    for (let x = 0; x < SAND_WIDTH; x++) {
      const sx = Math.min(srcW - 1, cropX + Math.floor(((x + 0.5) / SAND_WIDTH) * cropW));
      const idx = (sy * srcW + sx) * 4;
      const a = imageData.data[idx + 3] ?? 255;
      if (a < 40) {
        sampledRgb[y * SAND_WIDTH + x] = null;
        continue;
      }
      const r = imageData.data[idx] ?? 0;
      const g = imageData.data[idx + 1] ?? 0;
      const b = imageData.data[idx + 2] ?? 0;
      sampledRgb[y * SAND_WIDTH + x] = [r, g, b];
      if (((x + y) & 15) === 0) {
        hash = Math.imul(hash ^ (r + (g << 8) + (b << 16)), 16777619);
      }
    }
  }

  const rand = createRng(hash || 777);

  // Collect opaque RGB points for deterministic D²-weighted k-means++ clustering
  const points: Array<readonly [number, number, number]> = [];
  for (let i = 0; i < sampledRgb.length; i += 2) {
    const p = sampledRgb[i];
    if (p) points.push(p);
  }

  const centroids: Array<[number, number, number]> = [];

  if (points.length > 0) {
    centroids.push([...points[Math.floor(rand() * points.length)]!]);
    const stride = 3;
    while (centroids.length < k) {
      let weightSum = 0;
      const weights: number[] = [];
      for (let i = 0; i < points.length; i += stride) {
        const pt = points[i]!;
        let minD = Infinity;
        for (const c of centroids) {
          const d = perceptualDistSq(pt, c);
          if (d < minD) minD = d;
        }
        weights.push(minD);
        weightSum += minD;
      }
      if (weightSum <= 0) break;
      let target = rand() * weightSum;
      let pickedPt = points[0]!;
      for (let wi = 0; wi < weights.length; wi++) {
        target -= weights[wi]!;
        if (target <= 0) {
          pickedPt = points[wi * stride]!;
          break;
        }
      }
      centroids.push([...pickedPt]);
    }

    // 8 fast k-means iterations for cleaner, truer color region centroids
    for (let iter = 0; iter < 8; iter++) {
      const sums: Array<[number, number, number, number]> = centroids.map(() => [0, 0, 0, 0]);
      for (const pt of points) {
        let bestIdx = 0;
        let bestD = Infinity;
        for (let ci = 0; ci < centroids.length; ci++) {
          const d = perceptualDistSq(pt, centroids[ci]!);
          if (d < bestD) {
            bestD = d;
            bestIdx = ci;
          }
        }
        const bucket = sums[bestIdx]!;
        bucket[0] += pt[0];
        bucket[1] += pt[1];
        bucket[2] += pt[2];
        bucket[3] += 1;
      }
      for (let ci = 0; ci < centroids.length; ci++) {
        const bucket = sums[ci]!;
        const cnt = bucket[3];
        if (cnt > 0) {
          const target = centroids[ci]!;
          target[0] = bucket[0] / cnt;
          target[1] = bucket[1] / cnt;
          target[2] = bucket[2] / cnt;
        }
      }
    }
  }

  // Global minimum-distance bijective pairing (prevents early centroids from stealing optimal hues)
  const centroidToColorId: number[] = new Array(centroids.length).fill(1);
  if (centroids.length > 0) {
    const pairs: Array<{ ci: number; pid: number; d: number }> = [];
    for (let ci = 0; ci < centroids.length; ci++) {
      for (const p of PALETTE) {
        pairs.push({ ci, pid: p.id, d: perceptualDistSq(centroids[ci]!, p.rgb) });
      }
    }
    pairs.sort((a, b) => a.d - b.d);
    const assignedC = new Set<number>();
    const usedPalette = new Set<number>();
    for (const pair of pairs) {
      if (assignedC.has(pair.ci) || usedPalette.has(pair.pid)) continue;
      assignedC.add(pair.ci);
      usedPalette.add(pair.pid);
      centroidToColorId[pair.ci] = pair.pid;
      if (assignedC.size === centroids.length) break;
    }
  }

  // Map transparent backdrop pixels to the lightest selected centroid color so colorCount is never exceeded
  let backdropColorId = 7;
  if (centroids.length > 0) {
    let bestLum = -1;
    for (let ci = 0; ci < centroids.length; ci++) {
      const pid = centroidToColorId[ci]!;
      const pal = PALETTE[pid - 1];
      const lum = pal ? luminance(pal.rgb) : luminance(centroids[ci]!);
      if (lum > bestLum) {
        bestLum = lum;
        backdropColorId = pid;
      }
    }
  }

  // Organic sand-grain ordered dither matrix (used strictly along soft color transitions)
  const BAYER_4X4 = [
    0, 8, 2, 10,
    12, 4, 14, 6,
    3, 11, 1, 9,
    15, 7, 13, 5,
  ] as const;

  const cells = new Uint8Array(SAND_WIDTH * SAND_HEIGHT);
  for (let i = 0; i < sampledRgb.length; i++) {
    const pt = sampledRgb[i];
    if (!pt) {
      cells[i] = backdropColorId;
      continue;
    }

    let bestCi = 0;
    let bestD = Infinity;
    let secondCi = 0;
    let secondD = Infinity;
    for (let ci = 0; ci < centroids.length; ci++) {
      const d = perceptualDistSq(pt, centroids[ci]!);
      if (d < bestD) {
        secondD = bestD;
        secondCi = bestCi;
        bestD = d;
        bestCi = ci;
      } else if (d < secondD) {
        secondD = d;
        secondCi = ci;
      }
    }

    let chosenCi = bestCi;
    // Restrict granular dithering strictly to narrow transition seams so regions stay bold and readable
    if (centroids.length > 1 && secondD < Infinity && bestD > 0) {
      const ratio = Math.sqrt(bestD / secondD); // 0..1 (1 = exact midpoint)
      if (ratio >= 0.8) {
        const y = Math.floor(i / SAND_WIDTH);
        const x = i - y * SAND_WIDTH;
        const bayer = (BAYER_4X4[(y & 3) * 4 + (x & 3)]! + 0.5) / 16;
        const grainHash =
          (Math.imul(x * 374761393 + y * 668265263, 1274126177) >>> 24) / 255;
        const threshold = bayer * 0.65 + grainHash * 0.35;
        const blendProb = ((ratio - 0.8) / 0.2) * 0.42;
        if (threshold < blendProb) {
          chosenCi = secondCi;
        }
      }
    }

    cells[i] = centroidToColorId[chosenCi] ?? backdropColorId;
  }

  // Smooth isolated 1-2px speckles locally so small intentional color accents remain intact
  smoothIsolatedSpeckles(cells, SAND_WIDTH, SAND_HEIGHT);
  // Guard only against degenerate < 32 grain orphan noise (0.04% of 79,360 cells)
  SandGrid.cleanupTinyClusters(cells, SAND_WIDTH, SAND_HEIGHT, 32);

  const grid = new SandGrid(SAND_WIDTH, SAND_HEIGHT, cells, 888, false);
  grid.settleCompletely(160);

  const preset =
    difficulty === 'casual'
      ? { cols: 6, rows: 5, desired: 12, maxDockSlots: 5, mystery: 0, scrambleSwaps: 0, tag: 'chill' as const }
      : difficulty === 'tricky'
        ? { cols: 10, rows: 8, desired: 32, maxDockSlots: 4, mystery: 5, scrambleSwaps: 4, tag: 'tight' as const }
        : { cols: 8, rows: 6, desired: 20, maxDockSlots: 5, mystery: 2, scrambleSwaps: 2, tag: 'standard' as const };

  const maxDockSlots = Math.max(3, Math.min(6, options.maxDockSlots ?? preset.maxDockSlots));
  const mysteryCount = Math.max(0, options.mysteryCount ?? preset.mystery);
  const actualColors = Object.keys(grid.countByColor()).length;
  const buses = generateSolvableParkingLot(
    grid.cells,
    SAND_WIDTH,
    SAND_HEIGHT,
    preset.cols,
    preset.rows,
    (hash >>> 0) || 777,
    preset.desired,
    mysteryCount,
    maxDockSlots,
    {
      scrambleSwaps: preset.scrambleSwaps,
      targetedMystery: mysteryCount > 0,
      maxVerifyStates: difficulty === 'tricky' ? 80 : 40,
    }
  );
  const { parWraps, parTimeSec } = estimateLevelPar(
    grid.totalGrains(),
    buses.length,
    maxDockSlots,
    preset.rows,
    mysteryCount
  );

  return {
    id: 0,
    name,
    isCustom: true,
    width: SAND_WIDTH,
    height: SAND_HEIGHT,
    sandCells: new Uint8Array(grid.cells),
    buses,
    config: {
      cols: preset.cols,
      rows: preset.rows,
      colorCount: Math.max(1, actualColors),
      maxDockSlots,
    },
    parWraps,
    parTimeSec,
    boardKey: 'photo:custom',
    difficultyTag: preset.tag,
  };
}
