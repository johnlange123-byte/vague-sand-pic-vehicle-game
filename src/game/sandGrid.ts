import { PALETTE_COUNT } from './types';

export const SAND_WIDTH = 320;
export const SAND_HEIGHT = 248;
/** @deprecated Alias kept temporarily for level imports; all stages use SAND_WIDTH. */
export const SAND_WIDTH_GRAND = SAND_WIDTH;
/** @deprecated Alias kept temporarily for level imports; all stages use SAND_HEIGHT. */
export const SAND_HEIGHT_GRAND = SAND_HEIGHT;
/** @deprecated Alias kept temporarily for level imports; all stages use SAND_WIDTH. */
export const SAND_WIDTH_COLOSSUS = SAND_WIDTH;
/** @deprecated Alias kept temporarily for level imports; all stages use SAND_HEIGHT. */
export const SAND_HEIGHT_COLOSSUS = SAND_HEIGHT;
export const DRAIN_ZONE_ROWS = 8;

export interface CompactSandSnapshot {
  cellsRle: Uint8Array;
  rngState: number;
  tickCount: number;
}

export class SandGrid {
  readonly width: number;
  readonly height: number;
  readonly initVisuals: boolean;
  cells: Uint8Array;
  shade: Int8Array;
  lastMovedCount = 0;
  renderDirty = true;

  private baseSeed: number;
  private tickCount = 0;
  private rngState: number;
  private colorCounts: Int32Array;
  private totalGrainCount = 0;

  // Pre-allocated flat scratch buffers for zero-allocation top-K hourglass draining
  private candIdx: Int32Array = new Int32Array(0);
  private candScore: Float32Array = new Float32Array(0);
  private heapIdx: Int32Array = new Int32Array(0);
  private heapScore: Float32Array = new Float32Array(0);

  constructor(
    width = SAND_WIDTH,
    height = SAND_HEIGHT,
    initialCells?: Uint8Array,
    seed = 1337,
    initVisuals = true
  ) {
    this.width = width;
    this.height = height;
    this.initVisuals = initVisuals;
    const len = width * height;
    this.cells = new Uint8Array(len);
    this.shade = initVisuals ? new Int8Array(len) : new Int8Array(0);
    this.baseSeed = seed >>> 0 || 1;
    this.rngState = this.baseSeed;
    this.colorCounts = new Int32Array(PALETTE_COUNT + 1);

    if (initialCells) {
      this.cells.set(initialCells.subarray(0, len));
    }
    this.recount();
    if (initVisuals) {
      this.initShade();
    }
  }

  private nextRand(): number {
    let t = (this.rngState += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  private initShade(): void {
    if (!this.initVisuals) return;
    // Dedicated local RNG so shade generation stays 100% deterministic without perturbing physics RNG
    let shadeState = this.baseSeed >>> 0 || 1;
    const rand = (): number => {
      let t = (shadeState += 0x6d2b79f5);
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    const w = this.width;
    const len = this.cells.length;
    let prevNoise = 0;
    for (let i = 0; i < len; i++) {
      const y = Math.floor(i / w);
      const x = i - y * w;
      if (x === 0) prevNoise = 0;
      const strata = Math.round(
        Math.sin(y * 0.17 + Math.sin(x * 0.045) * 1.7 + Math.cos(x * 0.019) * 0.8) * 3.5
      );
      const rawNoise = rand() * 30 - 15; // -15..+15
      const base = Math.round(rawNoise * 0.78 + prevNoise * 0.22);
      prevNoise = rawNoise;
      const r = rand();
      const fleck =
        r < 0.075
          ? 11 + Math.floor(rand() * 8)
          : r > 0.925
            ? -(11 + Math.floor(rand() * 8))
            : 0;
      const val = Math.max(-34, Math.min(34, base + strata + fleck));
      this.shade[i] = val;
    }
  }

  /**
   * Rebuilds incremental grain totals from `this.cells`.
   */
  recount(): void {
    let maxColor = this.colorCounts.length - 1;
    const cells = this.cells;
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i]!;
      if (c > maxColor) maxColor = c;
    }
    if (maxColor >= this.colorCounts.length) {
      this.colorCounts = new Int32Array(maxColor + 1);
    } else {
      this.colorCounts.fill(0);
    }
    let total = 0;
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i]!;
      if (c > 0) {
        this.colorCounts[c] = (this.colorCounts[c] ?? 0) + 1;
        total++;
      }
    }
    this.totalGrainCount = total;
  }

  private decrementColor(color: number): void {
    if (color <= 0) return;
    if (color < this.colorCounts.length && this.colorCounts[color]! > 0) {
      this.colorCounts[color] = this.colorCounts[color]! - 1;
    }
    if (this.totalGrainCount > 0) {
      this.totalGrainCount--;
    }
  }

  clear(): void {
    this.cells.fill(0);
    this.colorCounts.fill(0);
    this.totalGrainCount = 0;
    this.lastMovedCount = 0;
    this.renderDirty = true;
  }

  loadCells(source: Uint8Array, seed = 1337): void {
    this.cells.fill(0);
    this.cells.set(source.subarray(0, this.cells.length));
    this.baseSeed = seed >>> 0 || 1;
    this.rngState = this.baseSeed;
    this.lastMovedCount = 0;
    this.tickCount = 0;
    this.renderDirty = true;
    this.recount();
    this.initShade();
  }

  cloneState(): { cells: Uint8Array; shade: Int8Array; rngState: number; tickCount: number } {
    return {
      cells: new Uint8Array(this.cells),
      shade: new Int8Array(this.shade),
      rngState: this.rngState,
      tickCount: this.tickCount,
    };
  }

  restoreState(
    cells: Uint8Array,
    shade: Int8Array,
    rngState?: number,
    tickCount?: number
  ): void {
    this.cells.set(cells);
    if (this.initVisuals && shade.length === this.shade.length) {
      this.shade.set(shade);
    }
    if (typeof rngState === 'number' && Number.isFinite(rngState)) {
      this.rngState = rngState >>> 0 || 1;
    }
    if (typeof tickCount === 'number' && Number.isFinite(tickCount)) {
      this.tickCount = Math.max(0, Math.floor(tickCount));
    }
    this.lastMovedCount = 0;
    this.renderDirty = true;
    this.recount();
  }

  /**
   * Byte-packed RLE snapshot for low-memory Undo history (typically 4–12 KB vs 158 KB raw).
   * Header byte: 1 = [value, runLen(1..255)] pairs; 0 = raw fallback if checkerboard exceeds raw size.
   */
  exportCompactSnapshot(): CompactSandSnapshot {
    const cells = this.cells;
    const len = cells.length;
    const buf: number[] = [1];
    let i = 0;
    let overflowed = false;
    while (i < len) {
      const val = cells[i]!;
      let count = 1;
      while (i + count < len && count < 255 && cells[i + count] === val) {
        count++;
      }
      buf.push(val, count);
      i += count;
      if (buf.length > len + 1) {
        overflowed = true;
        break;
      }
    }
    let cellsRle: Uint8Array;
    if (overflowed) {
      cellsRle = new Uint8Array(len + 1);
      cellsRle[0] = 0;
      cellsRle.set(cells, 1);
    } else {
      cellsRle = Uint8Array.from(buf);
    }
    return {
      cellsRle,
      rngState: this.rngState,
      tickCount: this.tickCount,
    };
  }

  restoreCompactSnapshot(snap: CompactSandSnapshot): void {
    const rle = snap.cellsRle;
    const cells = this.cells;
    const len = cells.length;
    if (rle.length === 0) return;

    if (rle[0] === 0 && rle.length >= len + 1) {
      cells.set(rle.subarray(1, len + 1));
    } else if (rle[0] === 1) {
      let out = 0;
      for (let i = 1; i + 1 < rle.length && out < len; i += 2) {
        const val = rle[i]!;
        const count = rle[i + 1]!;
        const end = Math.min(len, out + count);
        if (val === 0) {
          cells.fill(0, out, end);
        } else {
          cells.fill(val, out, end);
        }
        out = end;
      }
      if (out < len) cells.fill(0, out, len);
    } else {
      return;
    }

    this.rngState = snap.rngState >>> 0 || 1;
    this.tickCount = Math.max(0, Math.floor(snap.tickCount));
    this.lastMovedCount = 0;
    this.renderDirty = true;
    this.recount();
    if (this.initVisuals) {
      this.initShade();
    }
  }

  private swap(a: number, b: number, tumbleFacet = false): void {
    const tmpCell = this.cells[a]!;
    this.cells[a] = this.cells[b]!;
    this.cells[b] = tmpCell;

    if (!this.initVisuals) return;

    const tmpShade = this.shade[a]!;
    this.shade[a] = this.shade[b]!;
    this.shade[b] = tmpShade;

    // Zero-mean quartz facet rotation on rolling grains (alive sparkle without bright diagonal streaks)
    if (tumbleFacet && this.cells[b] !== 0 && this.nextRand() < 0.26) {
      const nudge = this.nextRand() < 0.5 ? 5 : -5;
      const nextShade = this.shade[b]! + nudge;
      this.shade[b] = nextShade < -34 ? -34 : nextShade > 34 ? 34 : nextShade;
    }
  }

  /**
   * Advances cohesive sticky kinetic-sand cellular automata by `substeps` passes.
   * Enforces 1-row vertical steps (zero mid-air tearing), blocked-side diagonal
   * checks (no corner-tunneling), same-color strata-preserving void collapse,
   * ~63° same-color cliff cling (2-row drop requirement when clinging), viscous slump drag
   * with an exact fixed-point guard, and unified geometric rules across substep counts.
   */
  stepPhysics(substeps = 2, visual = this.initVisuals): number {
    const w = this.width;
    const h = this.height;
    const cells = this.cells;
    const trackVisual = this.initVisuals && visual;
    let totalMoved = 0;

    let minScanY = 0;
    for (let s = 0; s < substeps; s++) {
      this.tickCount++;
      const leftToRight = (this.tickCount & 1) === 0;
      let moved = 0;
      let deferredFrom = -1;
      let deferredTo = -1;
      let highestNonZeroY = h;

      for (let y = h - 2; y >= minScanY; y--) {
        const rowOffset = y * w;
        const belowOffset = rowOffset + w;
        let rowHasSand = false;

        for (let i = 0; i < w; i++) {
          const x = leftToRight ? i : w - 1 - i;
          const idx = rowOffset + x;
          const c = cells[idx]!;
          if (c === 0) continue;
          rowHasSand = true;

          const belowIdx = belowOffset + x;
          if (cells[belowIdx] === 0) {
            // Sweep-safe strata-preserving void collapse (zero spontaneous cross-color swapping in resting sand):
            // - At a horizontal color boundary, slide a matching side neighbor into the void instead of
            //   pulling the different color straight down vertically into 1px barcode streaks.
            // - When a 1px vertical spike sits between identical flanking colors, let the flank close
            //   the void beneath rather than telescoping a needle downward through the band.
            if (
              trackVisual &&
              x > 0 &&
              x < w - 1 &&
              y > 0 &&
              cells[idx - 1] !== 0 &&
              cells[idx + 1] !== 0 &&
              cells[idx - w] !== 0
            ) {
              const nbIdx = leftToRight ? idx - 1 : idx + 1;
              const aboveC = cells[idx - w]!;
              if (aboveC !== c && cells[nbIdx] === c && cells[nbIdx - w] !== c) {
                this.swap(nbIdx, belowIdx, true);
                moved++;
                continue;
              }
              const leftC = cells[idx - 1]!;
              const rightC = cells[idx + 1]!;
              if (leftC === rightC && leftC !== c) {
                this.swap(nbIdx, belowIdx, true);
                moved++;
                continue;
              }
            }
            this.swap(idx, belowIdx, false);
            moved++;
            continue;
          }

          // Fast interior resting skip: both diagonals below occupied -> skip so sculpted ridges hold
          const belowLeftBlocked = x === 0 || cells[belowIdx - 1] !== 0;
          const belowRightBlocked = x === w - 1 || cells[belowIdx + 1] !== 0;
          if (belowLeftBlocked && belowRightBlocked) {
            continue;
          }

          // Require both side and diagonal-below to be empty (no corner-tunneling)
          const sideLeftBlocked = x === 0 || cells[idx - 1] !== 0;
          const sideRightBlocked = x === w - 1 || cells[idx + 1] !== 0;
          let canLeft = !belowLeftBlocked && !sideLeftBlocked;
          let canRight = !belowRightBlocked && !sideRightBlocked;
          if (!canLeft && !canRight) continue;

          // Unified geometric ~63° sticky cliff rule (applies identically to solver and live play)
          const sameBelow = cells[belowIdx] === c;
          const sameAbove = y > 0 && cells[idx - w] === c;
          const sameRight = x < w - 1 && cells[idx + 1] === c;
          const sameLeft = x > 0 && cells[idx - 1] === c;
          const clingLeft = (sameBelow ? 1 : 0) + (sameAbove ? 1 : 0) + (sameRight ? 1 : 0);
          const clingRight = (sameBelow ? 1 : 0) + (sameAbove ? 1 : 0) + (sameLeft ? 1 : 0);
          const below2EmptyOffset = belowOffset + w;
          if (canLeft && clingLeft >= 1) {
            canLeft = y + 2 < h && cells[below2EmptyOffset + x - 1] === 0;
          }
          if (canRight && clingRight >= 1) {
            canRight = y + 2 < h && cells[below2EmptyOffset + x + 1] === 0;
          }

          if (canLeft && canRight) {
            const clingBoth = (sameBelow ? 1 : 0) + (sameAbove ? 1 : 0);
            const slideProb = clingBoth >= 2 ? 0.30 : clingBoth === 1 ? 0.46 : 0.82;
            let goLeft: boolean;
            if (trackVisual) {
              const leftMatch =
                (x >= 2 && cells[belowIdx - 2] === c) ||
                (y + 2 < h && cells[below2EmptyOffset + x - 1] === c);
              const rightMatch =
                (x <= w - 3 && cells[belowIdx + 2] === c) ||
                (y + 2 < h && cells[below2EmptyOffset + x + 1] === c);
              if (leftMatch && !rightMatch) {
                goLeft = this.nextRand() < 0.88;
              } else if (rightMatch && !leftMatch) {
                goLeft = this.nextRand() >= 0.88;
              } else {
                goLeft = this.nextRand() < 0.5;
              }
            } else {
              goLeft = this.nextRand() < 0.5;
            }
            const targetIdx = belowIdx + (goLeft ? -1 : 1);
            if (!trackVisual || this.nextRand() < slideProb) {
              this.swap(idx, targetIdx, trackVisual);
              moved++;
            } else if (deferredFrom < 0) {
              deferredFrom = idx;
              deferredTo = targetIdx;
            }
          } else if (canLeft) {
            const slideProb = clingLeft >= 2 ? 0.30 : clingLeft === 1 ? 0.46 : 0.82;
            const targetIdx = belowIdx - 1;
            if (!trackVisual || this.nextRand() < slideProb) {
              this.swap(idx, targetIdx, trackVisual);
              moved++;
            } else if (deferredFrom < 0) {
              deferredFrom = idx;
              deferredTo = targetIdx;
            }
          } else if (canRight) {
            const slideProb = clingRight >= 2 ? 0.30 : clingRight === 1 ? 0.46 : 0.82;
            const targetIdx = belowIdx + 1;
            if (!trackVisual || this.nextRand() < slideProb) {
              this.swap(idx, targetIdx, trackVisual);
              moved++;
            } else if (deferredFrom < 0) {
              deferredFrom = idx;
              deferredTo = targetIdx;
            }
          }
        }
        if (rowHasSand) highestNonZeroY = y;
      }

      // Exact fixed-point guard: never report settled while a geometrically valid viscous slide remains
      if (moved === 0 && deferredFrom >= 0) {
        this.swap(deferredFrom, deferredTo, trackVisual);
        moved = 1;
      }

      if (highestNonZeroY > minScanY && highestNonZeroY < h) {
        minScanY = highestNonZeroY;
      }
      totalMoved += moved;
      if (moved === 0) break;
    }

    if (totalMoved > 0) this.renderDirty = true;
    this.lastMovedCount = totalMoved;
    return totalMoved;
  }

  /**
   * Runs physics until grains settle (or maxSteps reached). Uses unified rules matching live play.
   */
  settleCompletely(maxSteps = 160): void {
    for (let i = 0; i < maxSteps; i++) {
      const moved = this.stepPhysics(1, this.initVisuals);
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
            if (this.initVisuals) {
              this.shade[writeIdx] = this.shade[readIdx]!;
              this.shade[readIdx] = 0;
            }
            this.cells[readIdx] = 0;
          }
          writeY--;
        }
      }
    }
    for (let i = 0; i < slideSteps; i++) {
      if (this.stepPhysics(1, this.initVisuals) === 0) break;
    }
  }

  /**
   * Scales bottom drain-zone thickness proportionally with grid height.
   */
  getDrainZoneRows(): number {
    return this.height <= 124
      ? DRAIN_ZONE_ROWS
      : Math.max(DRAIN_ZONE_ROWS, Math.round(this.height * 0.045));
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
          this.decrementColor(color);
          popped++;
        }
      }
    }
    if (popped > 0) this.renderDirty = true;
    return popped;
  }

  getTotalGrainsFast(): number {
    return this.totalGrainCount;
  }

  getColorCount(color: number): number {
    return color > 0 && color < this.colorCounts.length ? (this.colorCounts[color] ?? 0) : 0;
  }

  totalGrains(): number {
    return this.totalGrainCount;
  }

  countByColor(): Record<number, number> {
    const counts: Record<number, number> = {};
    for (let c = 1; c < this.colorCounts.length; c++) {
      const cnt = this.colorCounts[c]!;
      if (cnt > 0) counts[c] = cnt;
    }
    return counts;
  }

  /**
   * Returns color IDs currently reachable in the bottom drain zone.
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
   * Zero-allocation check for whether `color` sits inside the reachable drain zone.
   */
  hasReachableColor(color: number): boolean {
    if (color <= 0 || this.getColorCount(color) === 0) return false;
    const w = this.width;
    const h = this.height;
    const drainRows = this.getDrainZoneRows();
    const startY = Math.max(0, h - drainRows);
    let anyInZone = false;

    for (let y = startY; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const c = this.cells[row + x]!;
        if (c > 0) {
          anyInZone = true;
          if (c === color) return true;
        }
      }
    }

    if (!anyInZone) {
      const fallbackStartY = Math.max(0, h - Math.round(drainRows * 1.5));
      for (let x = 0; x < w; x++) {
        for (let y = h - 1; y >= 0; y--) {
          const c = this.cells[y * w + x]!;
          if (c > 0) {
            if (y >= fallbackStartY && c === color) return true;
            break;
          }
        }
      }
    }
    return false;
  }

  private ensureScratch(candCap: number, heapCap: number): void {
    if (this.candIdx.length < candCap) {
      const next = Math.max(candCap, 512);
      this.candIdx = new Int32Array(next);
      this.candScore = new Float32Array(next);
    }
    if (this.heapIdx.length < heapCap) {
      const next = Math.max(heapCap, 128);
      this.heapIdx = new Int32Array(next);
      this.heapScore = new Float32Array(next);
    }
  }

  /**
   * Zero-allocation curved parabolic hourglass X-sweep using flat typed-array scratch buffers
   * and bounded max-heap top-K selection. Writes popped grain coordinates and mineral shades into
   * caller-owned typed arrays and returns the number of popped grains.
   */
  popReachableGrainsNearXInto(
    color: number,
    maxCount: number,
    centerNormX: number,
    radiusNormX: number,
    outX: Int16Array,
    outY: Int16Array,
    outShade: Int8Array
  ): number {
    if (maxCount <= 0 || this.getColorCount(color) === 0) return 0;
    const cap = Math.min(maxCount, outX.length, outY.length, outShade.length);
    if (cap <= 0) return 0;

    const w = this.width;
    const h = this.height;
    const startY = Math.max(0, h - this.getDrainZoneRows());
    const centerX = centerNormX * (w - 1);
    const radiusPx = Math.max(1, radiusNormX * (w - 1));
    const minX = Math.max(0, Math.floor(centerX - radiusPx));
    const maxX = Math.min(w - 1, Math.ceil(centerX + radiusPx));
    const maxCells = (h - startY) * (maxX - minX + 1);

    this.ensureScratch(maxCells, cap);
    const candIdx = this.candIdx;
    const candScore = this.candScore;
    const tickSalt = Math.imul(this.tickCount + 1, 1442695041);
    const invRadius = 1 / radiusPx;
    let candCount = 0;

    for (let y = h - 1; y >= startY; y--) {
      const row = y * w;
      const rowFromFloor = h - 1 - y;
      const ySalt = Math.imul(y + 31, 668265263) ^ tickSalt;
      for (let x = minX; x <= maxX; x++) {
        const idx = row + x;
        if (this.cells[idx] === color) {
          const hMix = (Math.imul(Math.imul(x + 17, 374761393) ^ ySalt, 1274126177) >>> 24) / 255;
          const jitter = (hMix - 0.5) * 0.2;
          const normDx = Math.abs(x - centerX) * invRadius;
          // Smooth broad parabolic bowl: deeper at center than shoulders without single-column straws
          const score = rowFromFloor * 8.0 + normDx * 4.5 + normDx * normDx * 12.0 + jitter;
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
        const py = Math.floor(idx / w);
        const px = idx - py * w;
        outX[poppedCount] = px;
        outY[poppedCount] = py;
        outShade[poppedCount] = this.initVisuals ? this.shade[idx]! : 0;
        this.cells[idx] = 0;
        this.decrementColor(color);
        poppedCount++;
      }
      this.renderDirty = true;
      return poppedCount;
    }

    // Bounded max-heap of size `cap` keeps the lowest `cap` scores in O(N log K) with zero allocations
    const heapIdx = this.heapIdx;
    const heapScore = this.heapScore;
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
      const py = Math.floor(idx / w);
      const px = idx - py * w;
      outX[poppedCount] = px;
      outY[poppedCount] = py;
      outShade[poppedCount] = this.initVisuals ? this.shade[idx]! : 0;
      this.cells[idx] = 0;
      this.decrementColor(color);
      poppedCount++;
    }

    if (poppedCount > 0) this.renderDirty = true;
    return poppedCount;
  }

  /**
   * Pops up to `maxCount` reachable grains matching `color`, prioritizing
   * bottom-most rows and horizontal proximity to `targetNormX` (0..1).
   */
  popReachableGrains(
    color: number,
    maxCount: number,
    targetNormX = 0.5
  ): Array<{ x: number; y: number; shade: number }> {
    return this.popReachableGrainsNearX(color, maxCount, targetNormX, 1.5);
  }

  /**
   * Convenience wrapper returning grain objects for callers/tests.
   * Hot engine loops should use `popReachableGrainsNearXInto`.
   */
  popReachableGrainsNearX(
    color: number,
    maxCount: number,
    centerNormX = 0.5,
    radiusNormX = 0.14
  ): Array<{ x: number; y: number; shade: number }> {
    if (maxCount <= 0) return [];
    const outX = new Int16Array(maxCount);
    const outY = new Int16Array(maxCount);
    const outShade = new Int8Array(maxCount);
    const n = this.popReachableGrainsNearXInto(
      color,
      maxCount,
      centerNormX,
      radiusNormX,
      outX,
      outY,
      outShade
    );
    const popped: Array<{ x: number; y: number; shade: number }> = new Array(n);
    for (let i = 0; i < n; i++) {
      popped[i] = { x: outX[i]!, y: outY[i]!, shade: outShade[i]! };
    }
    return popped;
  }

  /**
   * Merges tiny isolated pixel clusters (< minGrains) into their nearest Euclidean
   * majority neighbor so custom photos never create frustrating stray colors or empty holes.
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
    let dominantColor = 0;
    let dominantCount = -1;
    for (const [c, cnt] of counts.entries()) {
      if (cnt < minGrains) {
        tinyColors.add(c);
      } else if (cnt > dominantCount) {
        dominantCount = cnt;
        dominantColor = c;
      }
    }
    if (tinyColors.size === 0 || dominantColor === 0) return;

    const copy = new Uint8Array(cells);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = y * width + x;
        const c = copy[idx]!;
        if (c === 0 || !tinyColors.has(c)) continue;

        let replacement = 0;
        let bestDistSq = Infinity;
        for (let r = 1; r <= 6; r++) {
          if (r * r > bestDistSq) break;
          for (let dy = -r; dy <= r; dy++) {
            const ny = y + dy;
            if (ny < 0 || ny >= height) continue;
            for (let dx = -r; dx <= r; dx++) {
              if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
              const nx = x + dx;
              if (nx < 0 || nx >= width) continue;
              const nc = copy[ny * width + nx]!;
              if (nc > 0 && !tinyColors.has(nc)) {
                const distSq = dx * dx + dy * dy;
                if (distSq < bestDistSq) {
                  bestDistSq = distSq;
                  replacement = nc;
                }
              }
            }
          }
        }
        cells[idx] = replacement > 0 ? replacement : dominantColor;
      }
    }
  }
}
