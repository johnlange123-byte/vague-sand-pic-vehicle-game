export const SAND_WIDTH = 320;
export const SAND_HEIGHT = 248;
export const SAND_WIDTH_GRAND = SAND_WIDTH;
export const SAND_HEIGHT_GRAND = SAND_HEIGHT;
export const SAND_WIDTH_COLOSSUS = SAND_WIDTH;
export const SAND_HEIGHT_COLOSSUS = SAND_HEIGHT;
export const DRAIN_ZONE_ROWS = 8;

export class SandGrid {
  readonly width: number;
  readonly height: number;
  readonly initVisuals: boolean;
  cells: Uint8Array;
  shade: Int8Array;
  vy: Uint8Array;
  dirBias: Int8Array;
  recentMoved: Uint8Array;
  lastMovedCount = 0;
  renderDirty = true;
  private hasRecentMoved = false;
  private tickCount = 0;
  private rngState: number;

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
    this.vy = initVisuals ? new Uint8Array(len) : new Uint8Array(0);
    this.dirBias = initVisuals ? new Int8Array(len) : new Int8Array(0);
    this.recentMoved = initVisuals ? new Uint8Array(len) : new Uint8Array(0);
    this.rngState = seed >>> 0 || 1;

    if (initialCells) {
      this.cells.set(initialCells.subarray(0, len));
    }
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
    const w = this.width;
    const len = this.cells.length;
    for (let i = 0; i < len; i++) {
      const y = Math.floor(i / w);
      const x = i - y * w;
      const strata = Math.round(Math.sin(y * 0.22 + Math.sin(x * 0.05) * 1.4) * 2.5);
      const base = Math.floor(this.nextRand() * 23) - 11; // -11..+11
      const r = this.nextRand();
      const fleck =
        r < 0.06 ? 10 + Math.floor(this.nextRand() * 5) : r > 0.95 ? -(8 + Math.floor(this.nextRand() * 5)) : 0;
      const val = Math.max(-20, Math.min(20, base + strata + fleck));
      this.shade[i] = val;
    }
  }

  loadCells(source: Uint8Array, seed = 1337): void {
    this.cells.fill(0);
    this.cells.set(source.subarray(0, this.cells.length));
    if (this.initVisuals) {
      this.vy.fill(0);
      this.dirBias.fill(0);
      this.recentMoved.fill(0);
    }
    this.hasRecentMoved = false;
    this.rngState = seed >>> 0 || 1;
    this.lastMovedCount = 0;
    this.tickCount = 0;
    this.renderDirty = true;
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
    if (this.initVisuals && shade.length === this.shade.length) {
      this.shade.set(shade);
      this.vy.fill(0);
      this.dirBias.fill(0);
      this.recentMoved.fill(0);
    }
    this.hasRecentMoved = false;
    this.lastMovedCount = 0;
    this.renderDirty = true;
  }

  private swap(a: number, b: number, markMoved = false): void {
    const tmpCell = this.cells[a]!;
    this.cells[a] = this.cells[b]!;
    this.cells[b] = tmpCell;

    if (!this.initVisuals) return;

    const tmpShade = this.shade[a]!;
    this.shade[a] = this.shade[b]!;
    this.shade[b] = tmpShade;

    const tmpVy = this.vy[a]!;
    this.vy[a] = this.vy[b]!;
    this.vy[b] = tmpVy;

    const tmpBias = this.dirBias[a]!;
    this.dirBias[a] = this.dirBias[b]!;
    this.dirBias[b] = tmpBias;

    if (markMoved) {
      if (this.cells[b] !== 0) {
        this.recentMoved[b] = 4;
        this.hasRecentMoved = true;
      }
      if (this.cells[a] !== 0) {
        this.recentMoved[a] = 4;
        this.hasRecentMoved = true;
      }
    }
  }

  /**
   * Advances loose beach-sand cellular automata by `substeps` passes.
   * Includes gravity acceleration (`vy`), landing momentum scatter, and
   * dry beach-sand shallow dune relaxation (~26-28 deg repose) while
   * keeping full-frame packed images at 0% initial slump.
   */
  stepPhysics(substeps = 2): number {
    const w = this.width;
    const h = this.height;
    const trackGlint = this.initVisuals && substeps >= 2;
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
            if (trackGlint) {
              const curVy = Math.min(5, (this.vy[idx] ?? 0) + 1);
              this.vy[idx] = curVy;
              let dropY = y + 1;
              while (
                dropY < h - 1 &&
                dropY - y < curVy &&
                this.cells[(dropY + 1) * w + x] === 0
              ) {
                dropY++;
              }
              const destIdx = dropY * w + x;
              // Loose beach landing scatter when striking sand below at speed
              if (curVy >= 2 && dropY < h - 1 && this.cells[(dropY + 1) * w + x] !== 0) {
                const belowLandRow = (dropY + 1) * w;
                const openL = x > 0 && this.cells[belowLandRow + x - 1] === 0;
                const openR = x < w - 1 && this.cells[belowLandRow + x + 1] === 0;
                if ((openL || openR) && this.nextRand() < 0.25) {
                  this.dirBias[idx] =
                    openL && openR ? (this.nextRand() < 0.5 ? -1 : 1) : openL ? -1 : 1;
                }
              }
              this.swap(idx, destIdx, true);
            } else {
              if (this.initVisuals) this.vy[idx] = 0;
              this.swap(idx, belowIdx, false);
            }
            moved++;
            continue;
          }

          // Fast interior resting skip: surrounded on bottom & sides -> cannot slide
          const belowLeftBlocked = x === 0 || this.cells[belowIdx - 1] !== 0;
          const belowRightBlocked = x === w - 1 || this.cells[belowIdx + 1] !== 0;
          const sideLeftBlocked = x === 0 || this.cells[idx - 1] !== 0;
          const sideRightBlocked = x === w - 1 || this.cells[idx + 1] !== 0;
          if (belowLeftBlocked && belowRightBlocked && sideLeftBlocked && sideRightBlocked) {
            if (this.initVisuals) {
              this.vy[idx] = 0;
              this.dirBias[idx] = 0;
            }
            continue;
          }

          // Impact impulse when a falling grain hits support below
          if (trackGlint && this.vy[idx]! > 0) {
            this.vy[idx] = 0;
            if (this.dirBias[idx] === 0) {
              this.dirBias[idx] = this.nextRand() < 0.5 ? -1 : 1;
            }
          }

          const canLeft = !belowLeftBlocked;
          const canRight = !belowRightBlocked;

          if (canLeft && canRight) {
            const bias = this.initVisuals ? this.dirBias[idx]! : 0;
            const goLeft =
              bias !== 0 && this.nextRand() < 0.7 ? bias < 0 : this.nextRand() < 0.5;
            if (this.initVisuals) {
              this.dirBias[idx] = goLeft ? -1 : 1;
              this.vy[idx] = trackGlint ? 1 : 0;
            }
            this.swap(idx, belowIdx + (goLeft ? -1 : 1), trackGlint);
            moved++;
          } else if (canLeft) {
            if (this.initVisuals) {
              this.dirBias[idx] = -1;
              this.vy[idx] = trackGlint ? 1 : 0;
            }
            this.swap(idx, belowIdx - 1, trackGlint);
            moved++;
          } else if (canRight) {
            if (this.initVisuals) {
              this.dirBias[idx] = 1;
              this.vy[idx] = trackGlint ? 1 : 0;
            }
            this.swap(idx, belowIdx + 1, trackGlint);
            moved++;
          } else if (trackGlint) {
            // Loose dry beach-sand shallow dune repose (~26-28 deg)
            const rollLeft2 =
              x >= 2 &&
              !sideLeftBlocked &&
              this.cells[belowOffset + x - 2] === 0;
            const rollRight2 =
              x <= w - 3 &&
              !sideRightBlocked &&
              this.cells[belowOffset + x + 2] === 0;

            if ((rollLeft2 || rollRight2) && this.nextRand() < 0.74) {
              const bias = this.dirBias[idx]!;
              const goLeft =
                rollLeft2 && rollRight2
                  ? bias !== 0 && this.nextRand() < 0.7
                    ? bias < 0
                    : this.nextRand() < 0.5
                  : rollLeft2;
              this.dirBias[idx] = goLeft ? -1 : 1;
              this.swap(idx, rowOffset + x + (goLeft ? -1 : 1), true);
              moved++;
              continue;
            }

            // 3-step gentle beach toe/crest softening on exposed surface grains
            const surfaceExposed = y === 0 || this.cells[(y - 1) * w + x] === 0;
            if (surfaceExposed) {
              const rollLeft3 =
                x >= 3 &&
                !sideLeftBlocked &&
                this.cells[rowOffset + x - 2] === 0 &&
                this.cells[belowOffset + x - 3] === 0;
              const rollRight3 =
                x <= w - 4 &&
                !sideRightBlocked &&
                this.cells[rowOffset + x + 2] === 0 &&
                this.cells[belowOffset + x + 3] === 0;
              if ((rollLeft3 || rollRight3) && this.nextRand() < 0.38) {
                const bias = this.dirBias[idx]!;
                const goLeft =
                  rollLeft3 && rollRight3
                    ? bias !== 0 && this.nextRand() < 0.7
                      ? bias < 0
                      : this.nextRand() < 0.5
                    : rollLeft3;
                this.dirBias[idx] = goLeft ? -1 : 1;
                this.swap(idx, rowOffset + x + (goLeft ? -1 : 1), true);
                moved++;
                continue;
              }
            }

            this.dirBias[idx] = 0;
          }
        }
      }

      totalMoved += moved;
    }

    if (totalMoved > 0) this.renderDirty = true;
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
            if (this.initVisuals) this.shade[writeIdx] = this.shade[readIdx]!;
            this.cells[readIdx] = 0;
          }
          writeY--;
        }
      }
    }
    if (this.initVisuals) {
      this.vy.fill(0);
      this.dirBias.fill(0);
    }
    for (let i = 0; i < slideSteps; i++) {
      if (this.stepPhysics(1) === 0) break;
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
          popped++;
        }
      }
    }
    if (popped > 0) this.renderDirty = true;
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
          // Strong floor-lip priority draws cleanly from the bottom hourglass spout first
          const jitter = (((x * 7 + y * 13) & 3) - 1.5) * 0.22;
          const score = (h - 1 - y) * 6.0 + Math.abs(x - centerX) * 0.85 + jitter;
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
      if (this.initVisuals) {
        this.vy[pick.idx] = 0;
        this.dirBias[pick.idx] = 0;
      }
      popped.push({ x: pick.x, y: pick.y });
    }
    if (popped.length > 0) this.renderDirty = true;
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
