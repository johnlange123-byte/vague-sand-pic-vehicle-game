import { PALETTE, perceptualDistSq } from './palette';
import { SAND_HEIGHT, SAND_WIDTH, SandGrid } from './sandGrid';
import { generateSolvableParkingLot } from './solver';
import type { LevelDef } from './types';

export type PhotoDifficulty = 'casual' | 'standard' | 'tricky';

/**
 * Downscales an arbitrary browser ImageData onto our 160×124 sand grid and maps
 * pixel clusters to high-contrast sunlit palette colors, yielding a 100% solvable level.
 */
export function imageDataToSandLevel(
  imageData: { width: number; height: number; data: Uint8ClampedArray },
  colorCount = 5,
  difficulty: PhotoDifficulty = 'standard',
  name = 'Custom Photo'
): LevelDef {
  const k = Math.max(3, Math.min(7, colorCount));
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

  // Sample 108x84 RGB pixels
  const sampledRgb: Array<readonly [number, number, number] | null> = new Array(
    SAND_WIDTH * SAND_HEIGHT
  ).fill(null);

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
      sampledRgb[y * SAND_WIDTH + x] = [
        imageData.data[idx] ?? 0,
        imageData.data[idx + 1] ?? 0,
        imageData.data[idx + 2] ?? 0,
      ];
    }
  }

  // Collect opaque RGB points for lightweight k-means++ clustering
  const points: Array<readonly [number, number, number]> = [];
  for (let i = 0; i < sampledRgb.length; i += 2) {
    const p = sampledRgb[i];
    if (p) points.push(p);
  }

  const centroids: Array<[number, number, number]> = [];

  if (points.length > 0) {
    centroids.push([...points[Math.floor(points.length * 0.25)]!]);
    while (centroids.length < k) {
      let bestPt = points[0]!;
      let bestDist = -1;
      for (let i = 0; i < points.length; i += 3) {
        const pt = points[i]!;
        let minD = Infinity;
        for (const c of centroids) {
          const d = perceptualDistSq(pt, c);
          if (d < minD) minD = d;
        }
        if (minD > bestDist) {
          bestDist = minD;
          bestPt = pt;
        }
      }
      centroids.push([...bestPt]);
    }

    // 6 fast k-means iterations
    for (let iter = 0; iter < 6; iter++) {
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

  // Bijectively match centroids to distinct PALETTE colors so buses stay clearly distinguishable
  const usedPalette = new Set<number>();
  const centroidToColorId: number[] = new Array(centroids.length).fill(1);
  for (let ci = 0; ci < centroids.length; ci++) {
    let bestId = PALETTE[0]!.id;
    let bestD = Infinity;
    for (const p of PALETTE) {
      if (usedPalette.has(p.id)) continue;
      const d = perceptualDistSq(centroids[ci]!, p.rgb);
      if (d < bestD) {
        bestD = d;
        bestId = p.id;
      }
    }
    usedPalette.add(bestId);
    centroidToColorId[ci] = bestId;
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
      cells[i] = 7; // Cream fill for transparent backdrop pixels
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
    // Soft photo gradients (where pixel sits genuinely between two centroids) get fine granular sand dithering
    if (centroids.length > 1 && secondD < Infinity && bestD > 0) {
      const ratio = Math.sqrt(bestD / secondD); // 0..1 (1 = exact midpoint)
      if (ratio >= 0.72) {
        const y = Math.floor(i / SAND_WIDTH);
        const x = i - y * SAND_WIDTH;
        const bayer = (BAYER_4X4[(y & 3) * 4 + (x & 3)]! + 0.5) / 16;
        const grainHash =
          (Math.imul(x * 374761393 + y * 668265263, 1274126177) >>> 24) / 255;
        const threshold = bayer * 0.65 + grainHash * 0.35;
        // Probability of picking secondCi ramps smoothly from 0 at ratio=0.72 to 0.5 at ratio=1.0
        const blendProb = ((ratio - 0.72) / 0.28) * 0.5;
        if (threshold < blendProb) {
          chosenCi = secondCi;
        }
      }
    }

    cells[i] = centroidToColorId[chosenCi] ?? 1;
  }

  SandGrid.cleanupTinyClusters(cells, SAND_WIDTH, SAND_HEIGHT, 120);

  const grid = new SandGrid(SAND_WIDTH, SAND_HEIGHT, cells, 888, false);
  grid.settleCompletely(160);

  const lotSize =
    difficulty === 'casual'
      ? { cols: 5, rows: 4, desired: 8 }
      : difficulty === 'tricky'
        ? { cols: 7, rows: 6, desired: 15 }
        : { cols: 6, rows: 5, desired: 11 };

  const buses = generateSolvableParkingLot(
    grid.cells,
    SAND_WIDTH,
    SAND_HEIGHT,
    lotSize.cols,
    lotSize.rows,
    (Date.now() & 0xffffff) || 777,
    lotSize.desired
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
      cols: lotSize.cols,
      rows: lotSize.rows,
      colorCount: k,
      maxDockSlots: 5,
    },
  };
}
