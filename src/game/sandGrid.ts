export const SAND_WIDTH = 160;
export const SAND_HEIGHT = 124;
export const SAND_WIDTH_GRAND = 192;
export const SAND_HEIGHT_GRAND = 148;
export const SAND_WIDTH_COLOSSUS = 224;
export const SAND_HEIGHT_COLOSSUS = 172;
export const DRAIN_ZONE_ROWS = 8;

export class SandGrid {
  readonly width: number;
  readonly height: number;
  cells: Uint8Array;
  shade: Int8Array;
  recentMoved: Uint8Array;
  lastMovedCount = 0;
  private hasRecentMoved = false;
  private tickCount = 0;
  private rngState: number;

  constructor(
    width = SAND_WIDTH,
    height = SAND_HEIGHT,
    initialCells?: Uint8Array,
    seed = 1337
  ) {
    this.width = width;
    this.height = height;
    const len = width * height;
    this.cells = new Uint8Array(len);
    this.shade = new Int8Array(len);
    this.recentMoved = new Uint8Array(len);
    this.rngState = seed >>> 0 || 1;

    if (initialCells) {
      this.cells.set(initialCells.subarray(0, len));
    }
    this.initShade();
  }

  private nextRand(): number {
    let t = (this.rngState += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  private initShade(): void {
    const w = this.width;
    const len = this.cells.length;
    for (let i = 0; i < len; i++) {
      const y = Math.floor(i / w);
      const strata = Math.round(Math.sin(y * 0.45) * 3);
      const base = Math.floor(this.nextRand() * 27) - 13; // -13..+13
      const fleck = this.nextRand() < 0.07 ? 15 + Math.floor(this.nextRand() * 6) : 0;
      const val = Math.max(-24, Math.min(24, base + strata + fleck));
      this.shade[i] = val;
    }
  }

  loadCells(source: Uint8Array, seed = 1337): void {
    this.cells.fill(0);
    this.cells.set(source.subarray(0, this.cells.length));
    this.recentMoved.fill(0);
    this.hasRecentMoved = false;
    this.rngState = seed >>> 0 || 1;
    this.lastMovedCount = 0;
    this.tickCount = 0;
    this.initShade();
  }

  cloneState(): { cells: Uint8Array; shade: Int8Array } {
    return {
      cells: new Uint8Array(this.cells),
      shade: new Int8Array(this.shade),
    };
  }

  restoreState(cells: Uint8Array, shade: Int8Array): void {
    this.cells.set(cells);
    this.shade.set(shade);
    this.recentMoved.fill(0);
    this.hasRecentMoved = false;
    this.lastMovedCount = 0;
  }

  private swap(a: number, b: number, markMoved = false): void {
    const tmpCell = this.cells[a]!;
    this.cells[a] = this.cells[b]!;
    this.cells[b] = tmpCell;

    const tmpShade = this.shade[a]!;
    this.shade[a] = this.shade[b]!;
    this.shade[b] = tmpShade;

    if (markMoved) {
      if (this.cells[b] !== 0) {
        this.recentMoved[b] = 3;
        this.hasRecentMoved = true;
      }
      if (this.cells[a] !== 0) {
        this.recentMoved[a] = 3;
        this.hasRecentMoved = true;
      }
    }
  }

  /**
   * Advances falling-sand cellular automata by `substeps` passes.
   * Grains fall straight down, or slide diagonally to settle at a natural slope.
   */
  stepPhysics(substeps = 2): number {
    const w = this.width;
    const h = this.height;
    const trackGlint = substeps >= 2;
    let totalMoved = 0;

    if (trackGlint && this.hasRecentMoved) {
      let any = false;
      for (let i = 0; i < this.recentMoved.length; i++) {
        const v = this.recentMoved[i]!;
        if (v > 0) {
          const nv = v - 1;
          this.recentMoved[i] = nv;
          if (nv > 0) any = true;
        }
      }
      this.hasRecentMoved = any;
    }

    for (let s = 0; s < substeps; s++) {
      this.tickCount++;
      const leftToRight = (this.tickCount & 1) === 0;
      let moved = 0;

      for (let y = h - 2; y >= 0; y--) {
        const rowOffset = y * w;
        const belowOffset = (y + 1) * w;

        for (let i = 0; i < w; i++) {
          const x = leftToRight ? i : w - 1 - i;
          const idx = rowOffset + x;
          if (this.cells[idx] === 0) continue;

          const belowIdx = belowOffset + x;
          if (this.cells[belowIdx] === 0) {
            this.swap(idx, belowIdx, trackGlint);
            moved++;
            continue;
          }

          const canLeft = x > 0 && this.cells[belowOffset + x - 1] === 0;
          const canRight = x < w - 1 && this.cells[belowOffset + x + 1] === 0;

          if (canLeft && canRight) {
            const goLeft = this.nextRand() < 0.5;
            this.swap(idx, belowOffset + x + (goLeft ? -1 : 1), trackGlint);
            moved++;
          } else if (canLeft) {
            this.swap(idx, belowOffset + x - 1, trackGlint);
            moved++;
          } else if (canRight) {
            this.swap(idx, belowOffset + x + 1, trackGlint);
            moved++;
          } else if (substeps >= 2) {
            // Gentle shallow-slope relaxation (~32 deg natural dune repose) without breaking 0% stability
            const rollLeft =
              x >= 2 &&
              this.cells[rowOffset + x - 1] === 0 &&
              this.cells[belowOffset + x - 2] === 0;
            const rollRight =
              x <= w - 3 &&
              this.cells[rowOffset + x + 1] === 0 &&
              this.cells[belowOffset + x + 2] === 0;
            if ((rollLeft || rollRight) && this.nextRand() < 0.42) {
              if (rollLeft && rollRight) {
                this.swap(idx, rowOffset + x + (this.nextRand() < 0.5 ? -1 : 1), trackGlint);
              } else if (rollLeft) {
                this.swap(idx, rowOffset + x - 1, trackGlint);
              } else {
                this.swap(idx, rowOffset + x + 1, trackGlint);
              }
              moved++;
            }
          }
        }
      }

      totalMoved += moved;
    }

    this.lastMovedCount = totalMoved;
    return totalMoved;
  }

  /**
   * Runs physics until grains settle (or maxSteps reached). Useful for solvers/level setup.
   */
  settleCompletely(maxSteps = 160): void {
    for (let i = 0; i < maxSteps; i++) {
      const moved = this.stepPhysics(1);
      if (moved === 0) break;
    }
  }

  /**
   * Compacts vertical gaps in a single O(W*H) pass followed by short diagonal avalanching.
   */
  settleVerticalThenSlide(slideSteps = 6): void {
    const w = this.width;
    const h = this.height;
    for (let x = 0; x < w; x++) {
      let writeY = h - 1;
      for (let y = h - 1; y >= 0; y--) {
        const readIdx = y * w + x;
        const c = this.cells[readIdx]!;
        if (c > 0) {
          if (writeY !== y) {
            const writeIdx = writeY * w + x;
            this.cells[writeIdx] = c;
            this.shade[writeIdx] = this.shade[readIdx]!;
            this.cells[readIdx] = 0;
          }
          writeY--;
        }
      }
    }
    for (let i = 0; i < slideSteps; i++) {
      if (this.stepPhysics(1) === 0) break;
    }
  }

  /**
   * Scales bottom drain-zone thickness proportionally with grid height.
   */
  getDrainZoneRows(): number {
    return this.height <= SAND_HEIGHT
      ? DRAIN_ZONE_ROWS
      : Math.max(DRAIN_ZONE_ROWS, Math.round(this.height * 0.068));
  }

  /**
   * Zero-allocation drain-zone popper used by solver checks.
   */
  popReachableGrainsFast(color: number, maxCount: number): number {
    if (maxCount <= 0) return 0;
    const w = this.width;
    const h = this.height;
    const startY = Math.max(0, h - this.getDrainZoneRows());
    let popped = 0;

    for (let y = h - 1; y >= startY && popped < maxCount; y--) {
      const row = y * w;
      for (let x = 0; x < w && popped < maxCount; x++) {
        const idx = row + x;
        if (this.cells[idx] === color) {
          this.cells[idx] = 0;
          popped++;
        }
      }
    }
    return popped;
  }

  totalGrains(): number {
    let count = 0;
    for (let i = 0; i < this.cells.length; i++) {
      if (this.cells[i]! > 0) count++;
    }
    return count;
  }

  countByColor(): Record<number, number> {
    const counts: Record<number, number> = {};
    for (let i = 0; i < this.cells.length; i++) {
      const c = this.cells[i]!;
      if (c > 0) {
        counts[c] = (counts[c] ?? 0) + 1;
      }
    }
    return counts;
  }

  /**
   * Returns color IDs currently reachable in the bottom drain zone.
   * When settled, any remaining sand sits on the floor row, guaranteeing non-empty
   * output whenever `totalGrains() > 0`.
   */
  getReachableColors(): Set<number> {
    const reachable = new Set<number>();
    const w = this.width;
    const h = this.height;
    const drainRows = this.getDrainZoneRows();
    const startY = Math.max(0, h - drainRows);

    for (let y = startY; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const c = this.cells[row + x]!;
        if (c > 0) reachable.add(c);
      }
    }

    // Also include the lowest exposed grain in each column within the lower drain lip
    // so sparse edges remain clean without letting upper floating layers leak early.
    if (reachable.size === 0) {
      const fallbackStartY = Math.max(0, h - Math.round(drainRows * 1.5));
      for (let x = 0; x < w; x++) {
        for (let y = h - 1; y >= 0; y--) {
          const c = this.cells[y * w + x]!;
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
   * Pops up to `maxCount` reachable grains matching `color`, prioritizing
   * bottom-most rows and horizontal proximity to `targetNormX` (0..1).
   */
  popReachableGrains(
    color: number,
    maxCount: number,
    targetNormX = 0.5
  ): Array<{ x: number; y: number }> {
    return this.popReachableGrainsNearX(color, maxCount, targetNormX, 1.5);
  }

  /**
   * Pops up to `maxCount` reachable grains matching `color` whose normalized X
   * sits within `radiusNormX` of `centerNormX`, prioritizing deepest row first
   * and closest X to the passing vehicle.
   */
  popReachableGrainsNearX(
    color: number,
    maxCount: number,
    centerNormX = 0.5,
    radiusNormX = 0.14
  ): Array<{ x: number; y: number }> {
    if (maxCount <= 0) return [];
    const w = this.width;
    const h = this.height;
    const startY = Math.max(0, h - this.getDrainZoneRows());
    const centerX = centerNormX * (w - 1);
    const radiusPx = radiusNormX * (w - 1);
    const minX = Math.max(0, Math.floor(centerX - radiusPx));
    const maxX = Math.min(w - 1, Math.ceil(centerX + radiusPx));

    const candidates: Array<{ idx: number; x: number; y: number; score: number }> = [];

    for (let y = h - 1; y >= startY; y--) {
      const row = y * w;
      for (let x = minX; x <= maxX; x++) {
        const idx = row + x;
        if (this.cells[idx] === color) {
          // Balanced funnel score carves a natural hourglass dimple directly over the open hopper
          const score = (h - 1 - y) * 1.45 + Math.abs(x - centerX) * 0.95;
          candidates.push({ idx, x, y, score });
        }
      }
    }

    if (candidates.length === 0) return [];
    candidates.sort((a, b) => a.score - b.score);

    const popped: Array<{ x: number; y: number }> = [];
    const limit = Math.min(maxCount, candidates.length);
    for (let i = 0; i < limit; i++) {
      const pick = candidates[i]!;
      this.cells[pick.idx] = 0;
      popped.push({ x: pick.x, y: pick.y });
    }
    return popped;
  }

  /**
   * Merges tiny isolated pixel clusters (< minGrains) into their nearest majority neighbor
   * so custom photos never create frustrating 3-grain stray colors.
   */
  static cleanupTinyClusters(
    cells: Uint8Array,
    width: number,
    height: number,
    minGrains = 25
  ): void {
    const counts = new Map<number, number>();
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i]!;
      if (c > 0) counts.set(c, (counts.get(c) ?? 0) + 1);
    }

    const tinyColors = new Set<number>();
    for (const [c, cnt] of counts.entries()) {
      if (cnt < minGrains) tinyColors.add(c);
    }
    if (tinyColors.size === 0) return;

    // Replace tiny color pixels with nearest non-tiny neighbor color
    const copy = new Uint8Array(cells);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = y * width + x;
        const c = copy[idx]!;
        if (c === 0 || !tinyColors.has(c)) continue;

        let replacement = 0;
        for (let r = 1; r <= 6 && replacement === 0; r++) {
          for (let dy = -r; dy <= r && replacement === 0; dy++) {
            const ny = y + dy;
            if (ny < 0 || ny >= height) continue;
            for (let dx = -r; dx <= r; dx++) {
              const nx = x + dx;
              if (nx < 0 || nx >= width) continue;
              const nc = copy[ny * width + nx]!;
              if (nc > 0 && !tinyColors.has(nc)) {
                replacement = nc;
                break;
              }
            }
          }
        }
        if (replacement > 0) {
          cells[idx] = replacement;
        } else {
          cells[idx] = 0;
        }
      }
    }
  }
}
