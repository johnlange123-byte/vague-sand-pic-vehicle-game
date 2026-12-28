import {
  computeDrainZoneRows,
  createDrainScratch,
  DRAIN_ZONE_ROWS,
  type DrainScratch,
  getReachableColorsInGrid,
  hasReachableColorInGrid,
  popReachableGrainsFastInGrid,
  popReachableGrainsNearXIntoGrid,
} from './sandDrain';
import { compactSandColumns, stepSandPhysics } from './sandPhysics';
import {
  cleanupTinySandClusters,
  type CompactSandSnapshot,
  decodeCompactSandRle,
  encodeCompactSandRle,
  initSandShade,
} from './sandSnapshot';
import { PALETTE_COUNT } from './types';

export { DRAIN_ZONE_ROWS };
export type { CompactSandSnapshot };

export const SAND_WIDTH = 320;
export const SAND_HEIGHT = 248;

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
  private minSandY = 0;
  private dirtyColSpan = new Int16Array(2);
  private dirtyCompactMinX = 0;
  private dirtyCompactMaxX = -1;
  private rngState: number;
  private colorCounts: Int32Array;
  private totalGrainCount = 0;

  // Pre-allocated flat scratch buffers for zero-allocation top-K hourglass draining
  private drainScratch: DrainScratch = createDrainScratch();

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
    this._stepState = {
      cells: this.cells,
      shade: this.shade,
      width: this.width,
      height: this.height,
      initVisuals: this.initVisuals,
      tickCount: this.tickCount,
      minSandY: this.minSandY,
      rngState: this.rngState,
      dirtyCompactMinX: 0,
      dirtyCompactMaxX: this.width - 1,
    };

    if (initialCells) {
      this.cells.set(initialCells.subarray(0, len));
    }
    this.recount();
    if (initVisuals) {
      this.initShade();
    }
  }

  private initShade(): void {
    if (!this.initVisuals) return;
    initSandShade(this.shade, this.width, this.baseSeed);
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
    let firstNonZeroIdx = -1;
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i]!;
      if (c > 0) {
        if (firstNonZeroIdx < 0) firstNonZeroIdx = i;
        this.colorCounts[c] = (this.colorCounts[c] ?? 0) + 1;
        total++;
      }
    }
    this.totalGrainCount = total;
    this.minSandY =
      firstNonZeroIdx >= 0 ? Math.floor(firstNonZeroIdx / this.width) : Math.max(0, this.height - 1);
    this.dirtyColSpan[0] = 0;
    this.dirtyColSpan[1] = this.width - 1;
    this.dirtyCompactMinX = 0;
    this.dirtyCompactMaxX = this.width - 1;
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
    this.minSandY = Math.max(0, this.height - 1);
    this.dirtyColSpan[0] = this.width;
    this.dirtyColSpan[1] = -1;
    this.dirtyCompactMinX = this.width;
    this.dirtyCompactMaxX = -1;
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

  cloneState(): {
    cells: Uint8Array;
    shade: Int8Array;
    rngState: number;
    tickCount: number;
    minSandY: number;
  } {
    return {
      cells: new Uint8Array(this.cells),
      shade: new Int8Array(this.shade),
      rngState: this.rngState,
      tickCount: this.tickCount,
      minSandY: this.minSandY,
    };
  }

  /**
   * Fast non-visual restore for solver checkpoints (skips O(W*H) color recount when
   * the caller already tracks exact per-color totals externally).
   */
  restoreSolverSnapshot(
    cells: Uint8Array,
    rngState: number,
    tickCount: number,
    minSandY: number
  ): void {
    this.cells.set(cells);
    this.rngState = rngState >>> 0 || 1;
    this.tickCount = Math.max(0, Math.floor(tickCount));
    this.minSandY = Math.max(0, Math.min(this.height - 1, minSandY));
    this.dirtyColSpan[0] = 0;
    this.dirtyColSpan[1] = this.width - 1;
    this.dirtyCompactMinX = 0;
    this.dirtyCompactMaxX = this.width - 1;
    this.lastMovedCount = 0;
  }

  /**
   * Byte-packed RLE snapshot for low-memory Undo history (typically 4–12 KB vs 158 KB raw).
   */
  exportCompactSnapshot(): CompactSandSnapshot {
    return {
      cellsRle: encodeCompactSandRle(this.cells),
      rngState: this.rngState,
      tickCount: this.tickCount,
    };
  }

  restoreCompactSnapshot(snap: CompactSandSnapshot): void {
    if (!decodeCompactSandRle(snap.cellsRle, this.cells)) return;
    this.rngState = snap.rngState >>> 0 || 1;
    this.tickCount = Math.max(0, Math.floor(snap.tickCount));
    this.lastMovedCount = 0;
    this.renderDirty = true;
    this.recount();
    if (this.initVisuals) {
      this.initShade();
    }
  }

  /**
   * Advances cohesive kinetic-sand cellular automata by `substeps` passes.
   */
  stepPhysics(substeps = 2, visual = this.initVisuals): number {
    this._stepState.tickCount = this.tickCount;
    this._stepState.minSandY = this.minSandY;
    this._stepState.rngState = this.rngState;
    this._stepState.dirtyCompactMinX = this.dirtyCompactMinX;
    this._stepState.dirtyCompactMaxX = this.dirtyCompactMaxX;
    const totalMoved = stepSandPhysics(this._stepState, substeps, visual);
    this.tickCount = this._stepState.tickCount;
    this.minSandY = this._stepState.minSandY;
    this.rngState = this._stepState.rngState >>> 0 || 1;
    this.dirtyCompactMinX = this._stepState.dirtyCompactMinX ?? this.width;
    this.dirtyCompactMaxX = this._stepState.dirtyCompactMaxX ?? -1;
    if (totalMoved > 0) {
      this.renderDirty = true;
      this.dirtyColSpan[0] = 0;
      this.dirtyColSpan[1] = this.width - 1;
    }
    this.lastMovedCount = totalMoved;
    return totalMoved;
  }

  private _stepState: {
    cells: Uint8Array;
    shade: Int8Array;
    width: number;
    height: number;
    initVisuals: boolean;
    tickCount: number;
    minSandY: number;
    rngState: number;
    dirtyCompactMinX: number;
    dirtyCompactMaxX: number;
  };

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
    if (this.dirtyColSpan[0]! <= this.dirtyColSpan[1]!) {
      this.minSandY = compactSandColumns(
        this.cells,
        this.shade,
        this.width,
        this.height,
        this.initVisuals,
        this.minSandY,
        this.dirtyColSpan[0]!,
        this.dirtyColSpan[1]!
      );
      this.dirtyColSpan[0] = this.width;
      this.dirtyColSpan[1] = -1;
      this.dirtyCompactMinX = this.width;
      this.dirtyCompactMaxX = -1;
    }
    for (let i = 0; i < slideSteps; i++) {
      if (this.stepPhysics(1, this.initVisuals) === 0) break;
    }
  }

  /**
   * Scales bottom drain-zone thickness proportionally with grid height.
   */
  getDrainZoneRows(): number {
    return computeDrainZoneRows(this.height);
  }

  /**
   * Zero-allocation drain-zone popper used by solver checks.
   */
  popReachableGrainsFast(color: number, maxCount: number): number {
    const popped = popReachableGrainsFastInGrid(
      this.cells,
      this.width,
      this.height,
      color,
      maxCount,
      (c) => this.decrementColor(c),
      this.dirtyColSpan
    );
    if (popped > 0) {
      this.renderDirty = true;
      if (this.dirtyColSpan[0]! < this.dirtyCompactMinX) {
        this.dirtyCompactMinX = this.dirtyColSpan[0]!;
      }
      if (this.dirtyColSpan[1]! > this.dirtyCompactMaxX) {
        this.dirtyCompactMaxX = this.dirtyColSpan[1]!;
      }
    }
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
    return getReachableColorsInGrid(this.cells, this.width, this.height);
  }

  /**
   * Zero-allocation check for whether `color` sits inside the reachable drain zone.
   */
  hasReachableColor(color: number): boolean {
    if (color <= 0 || this.getColorCount(color) === 0) return false;
    return hasReachableColorInGrid(this.cells, this.width, this.height, color);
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
    const popped = popReachableGrainsNearXIntoGrid(
      this.cells,
      this.shade,
      this.initVisuals,
      this.width,
      this.height,
      this.drainScratch,
      color,
      maxCount,
      centerNormX,
      radiusNormX,
      outX,
      outY,
      outShade,
      (c) => this.decrementColor(c)
    );
    if (popped > 0) {
      this.renderDirty = true;
      this.dirtyColSpan[0] = 0;
      this.dirtyColSpan[1] = this.width - 1;
      let pMinX = this.width - 1;
      let pMaxX = 0;
      for (let i = 0; i < popped; i++) {
        const px = outX[i]!;
        if (px < pMinX) pMinX = px;
        if (px > pMaxX) pMaxX = px;
      }
      if (pMinX < this.dirtyCompactMinX) this.dirtyCompactMinX = pMinX;
      if (pMaxX > this.dirtyCompactMaxX) this.dirtyCompactMaxX = pMaxX;
    }
    return popped;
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

  static cleanupTinyClusters = cleanupTinySandClusters;
}
