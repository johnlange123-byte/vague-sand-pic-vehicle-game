export const DRAIN_ZONE_ROWS = 8;

/**
 * Scales bottom drain-zone thickness proportionally with grid height.
 */
export function computeDrainZoneRows(height: number): number {
  return height <= 124
    ? DRAIN_ZONE_ROWS
    : Math.max(DRAIN_ZONE_ROWS, Math.round(height * 0.045));
}

export interface DrainScratch {
  candIdx: Int32Array;
  candScore: Float32Array;
  heapIdx: Int32Array;
  heapScore: Float32Array;
}

export function createDrainScratch(): DrainScratch {
  return {
    candIdx: new Int32Array(0),
    candScore: new Float32Array(0),
    heapIdx: new Int32Array(0),
    heapScore: new Float32Array(0),
  };
}

function ensureDrainScratch(scratch: DrainScratch, candCap: number, heapCap: number): void {
  if (scratch.candIdx.length < candCap) {
    const next = Math.max(candCap, 512);
    scratch.candIdx = new Int32Array(next);
    scratch.candScore = new Float32Array(next);
  }
  if (scratch.heapIdx.length < heapCap) {
    const next = Math.max(heapCap, 128);
    scratch.heapIdx = new Int32Array(next);
    scratch.heapScore = new Float32Array(next);
  }
}

/**
 * Zero-allocation drain-zone popper used by solver checks.
 * Optionally writes the mutated column span `[minX, maxX]` into `dirtySpan`.
 */
export function popReachableGrainsFastInGrid(
  cells: Uint8Array,
  width: number,
  height: number,
  color: number,
  maxCount: number,
  onPop: (color: number) => void,
  dirtySpan?: Int16Array
): number {
  if (maxCount <= 0) return 0;
  const startY = Math.max(0, height - computeDrainZoneRows(height));
  let popped = 0;
  let minX = width;
  let maxX = -1;

  for (let y = height - 1; y >= startY && popped < maxCount; y--) {
    const row = y * width;
    for (let x = 0; x < width && popped < maxCount; x++) {
      const idx = row + x;
      if (cells[idx] === color) {
        cells[idx] = 0;
        onPop(color);
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        popped++;
      }
    }
  }
  if (dirtySpan && popped > 0) {
    if (minX < dirtySpan[0]!) dirtySpan[0] = minX;
    if (maxX > dirtySpan[1]!) dirtySpan[1] = maxX;
  }
  return popped;
}

/**
 * Returns color IDs currently reachable in the bottom drain zone.
 */
export function getReachableColorsInGrid(
  cells: Uint8Array,
  width: number,
  height: number
): Set<number> {
  const reachable = new Set<number>();
  const drainRows = computeDrainZoneRows(height);
  const startY = Math.max(0, height - drainRows);

  for (let y = startY; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const c = cells[row + x]!;
      if (c > 0) reachable.add(c);
    }
  }

  if (reachable.size === 0) {
    const fallbackStartY = Math.max(0, height - Math.round(drainRows * 1.5));
    for (let x = 0; x < width; x++) {
      for (let y = height - 1; y >= 0; y--) {
        const c = cells[y * width + x]!;
        if (c > 0) {
          if (y >= fallbackStartY) reachable.add(c);
          break;
        }
      }
    }
  }

  return reachable;
}

/**
 * Zero-allocation check for whether `color` sits inside the reachable drain zone.
 */
export function hasReachableColorInGrid(
  cells: Uint8Array,
  width: number,
  height: number,
  color: number
): boolean {
  const drainRows = computeDrainZoneRows(height);
  const startY = Math.max(0, height - drainRows);
  let anyInZone = false;

  for (let y = startY; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const c = cells[row + x]!;
      if (c > 0) {
        anyInZone = true;
        if (c === color) return true;
      }
    }
  }

  if (!anyInZone) {
    const fallbackStartY = Math.max(0, height - Math.round(drainRows * 1.5));
    for (let x = 0; x < width; x++) {
      for (let y = height - 1; y >= 0; y--) {
        const c = cells[y * width + x]!;
        if (c > 0) {
          if (y >= fallbackStartY && c === color) return true;
          break;
        }
      }
    }
  }
  return false;
}

/**
 * Zero-allocation curved parabolic hourglass X-sweep using flat typed-array scratch buffers
 * and bounded max-heap top-K selection. Writes popped grain coordinates and mineral shades into
 * caller-owned typed arrays and returns the number of popped grains.
 */
export function popReachableGrainsNearXIntoGrid(
  cells: Uint8Array,
  shade: Int8Array,
  initVisuals: boolean,
  width: number,
  height: number,
  scratch: DrainScratch,
  color: number,
  maxCount: number,
  centerNormX: number,
  radiusNormX: number,
  outX: Int16Array,
  outY: Int16Array,
  outShade: Int8Array,
  onPop: (color: number) => void
): number {
  const cap = Math.min(maxCount, outX.length, outY.length, outShade.length);
  if (cap <= 0) return 0;

  const startY = Math.max(0, height - computeDrainZoneRows(height));
  const centerX = centerNormX * (width - 1);
  const radiusPx = Math.max(1, radiusNormX * (width - 1));
  const minX = Math.max(0, Math.floor(centerX - radiusPx));
  const maxX = Math.min(width - 1, Math.ceil(centerX + radiusPx));
  const maxCells = (height - startY) * (maxX - minX + 1);

  ensureDrainScratch(scratch, maxCells, cap);
  const candIdx = scratch.candIdx;
  const candScore = scratch.candScore;
  const invRadius = 1 / radiusPx;
  let candCount = 0;

  for (let y = height - 1; y >= startY; y--) {
    const row = y * width;
    const rowFromFloor = height - 1 - y;
    for (let x = minX; x <= maxX; x++) {
      const idx = row + x;
      if (cells[idx] === color) {
        const normDx = Math.abs(x - centerX) * invRadius;
        // Crisp parabolic suction funnel: carves a defined trench centered over the hopper while keeping the floor lip clean
        const score = rowFromFloor * 11.4 + normDx * 2.3 + normDx * normDx * 6.5;
        candIdx[candCount] = idx;
        candScore[candCount] = score;
        candCount++;
      }
    }
  }

  if (candCount === 0) return 0;

  let poppedCount = 0;
  if (candCount <= cap) {
    for (let i = 0; i < candCount; i++) {
      const idx = candIdx[i]!;
      const py = Math.floor(idx / width);
      const px = idx - py * width;
      outX[poppedCount] = px;
      outY[poppedCount] = py;
      outShade[poppedCount] = initVisuals ? shade[idx]! : 0;
      cells[idx] = 0;
      onPop(color);
      poppedCount++;
    }
    return poppedCount;
  }

  // Bounded max-heap of size `cap` keeps the lowest `cap` scores in O(N log K) with zero allocations
  const heapIdx = scratch.heapIdx;
  const heapScore = scratch.heapScore;
  let heapSize = 0;

  for (let i = 0; i < candCount; i++) {
    const idx = candIdx[i]!;
    const score = candScore[i]!;
    if (heapSize < cap) {
      let pos = heapSize++;
      while (pos > 0) {
        const parent = (pos - 1) >> 1;
        if (heapScore[parent]! >= score) break;
        heapIdx[pos] = heapIdx[parent]!;
        heapScore[pos] = heapScore[parent]!;
        pos = parent;
      }
      heapIdx[pos] = idx;
      heapScore[pos] = score;
    } else if (score < heapScore[0]!) {
      // Replace root and sift down
      let pos = 0;
      while (true) {
        const left = (pos << 1) + 1;
        const right = left + 1;
        let largest = pos;
        let largestScore = score;
        if (left < cap && heapScore[left]! > largestScore) {
          largest = left;
          largestScore = heapScore[left]!;
        }
        if (right < cap && heapScore[right]! > largestScore) {
          largest = right;
        }
        if (largest === pos) break;
        heapIdx[pos] = heapIdx[largest]!;
        heapScore[pos] = heapScore[largest]!;
        pos = largest;
      }
      heapIdx[pos] = idx;
      heapScore[pos] = score;
    }
  }

  for (let i = 0; i < heapSize; i++) {
    const idx = heapIdx[i]!;
    const py = Math.floor(idx / width);
    const px = idx - py * width;
    outX[poppedCount] = px;
    outY[poppedCount] = py;
    outShade[poppedCount] = initVisuals ? shade[idx]! : 0;
    cells[idx] = 0;
    onPop(color);
    poppedCount++;
  }

  return poppedCount;
}
