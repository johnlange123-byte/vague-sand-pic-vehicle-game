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
    let prevNoise = 0;
    for (let i = 0; i < len; i++) {
      const y = Math.floor(i / w);
      const x = i - y * w;
      if (x === 0) prevNoise = 0;
      // Gentle sedimentary bedding wave so hourglass funnel stretching stays visibly legible
      const strata = Math.round(
        Math.sin(y * 0.17 + Math.sin(x * 0.045) * 1.7 + Math.cos(x * 0.019) * 0.8) * 3.5
      );
      const rawNoise = this.nextRand() * 30 - 15; // -15..+15
      const base = Math.round(rawNoise * 0.78 + prevNoise * 0.22);
      prevNoise = rawNoise;
      const r = this.nextRand();
      const fleck =
        r < 0.075
          ? 11 + Math.floor(this.nextRand() * 8)
          : r > 0.925
            ? -(11 + Math.floor(this.nextRand() * 8))
            : 0;
      const val = Math.max(-34, Math.min(34, base + strata + fleck));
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

  private swap(a: number, b: number, markMoved = false, tumbleFacet = false): void {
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
   * Advances cohesive kinetic-sand cellular automata by `substeps` passes.
   * Enforces 1-row vertical steps (zero mid-air tearing), blocked-side diagonal
   * checks (no corner-tunneling), Mullins void diffusion inside packed sand,
   * ~45 deg repose, and same-color cohesion while keeping full-frame packed images at 0% initial slump.
   */
  stepPhysics(substeps = 2, visual = substeps >= 2, decayMoved = true): number {
    const w = this.width;
    const h = this.height;
    const cells = this.cells;
    const trackGlint = this.initVisuals && visual;
    let totalMoved = 0;

    if (decayMoved && trackGlint && this.hasRecentMoved) {
      const rm = this.recentMoved;
      let any = false;
      for (let i = 0; i < rm.length; i++) {
        const v = rm[i]!;
        if (v > 0) {
          const nv = v - 1;
          rm[i] = nv;
          if (nv > 0) any = true;
        }
      }
      this.hasRecentMoved = any;
    }

    let minScanY = 0;
    for (let s = 0; s < substeps; s++) {
      this.tickCount++;
      const leftToRight = (this.tickCount & 1) === 0;
      let moved = 0;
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
            // Mullins kinematic void diffusion inside packed sand: breaks rigid vertical laser-cut
            // shear seams into organic curved hourglass streamlines while keeping color boundaries crisp.
            if (
              trackGlint &&
              x > 0 &&
              x < w - 1 &&
              y > 0 &&
              cells[idx - 1] !== 0 &&
              cells[idx + 1] !== 0 &&
              cells[idx - w] !== 0 &&
              this.nextRand() < 0.22
            ) {
              const leftSame = cells[idx - 1] === c;
              const rightSame = cells[idx + 1] === c;
              let goLeft: boolean;
              if (leftSame && !rightSame) {
                goLeft = this.nextRand() < 0.78;
              } else if (rightSame && !leftSame) {
                goLeft = this.nextRand() >= 0.78;
              } else {
                goLeft = this.nextRand() < 0.5;
              }
              this.swap(idx + (goLeft ? -1 : 1), belowIdx, true, true);
              moved++;
              continue;
            }
            this.swap(idx, belowIdx, trackGlint);
            moved++;
            continue;
          }

          // Fast interior resting skip: both diagonals below occupied -> skip unless exposed top surface
          const belowLeftBlocked = x === 0 || cells[belowIdx - 1] !== 0;
          const belowRightBlocked = x === w - 1 || cells[belowIdx + 1] !== 0;
          if (belowLeftBlocked && belowRightBlocked) {
            if (!trackGlint || y + 2 >= h || (y > 0 && cells[idx - w] !== 0)) {
              continue;
            }
            // Round sharp exposed spikes & steeper-than-45° cliff shoulders into organic dune crests
            const below2Offset = belowOffset + w;
            const roundLeft =
              x >= 2 &&
              cells[idx - 1] === 0 &&
              cells[idx - 2] === 0 &&
              cells[belowIdx - 2] === 0 &&
              cells[below2Offset + x - 2] === 0;
            const roundRight =
              x <= w - 3 &&
              cells[idx + 1] === 0 &&
              cells[idx + 2] === 0 &&
              cells[belowIdx + 2] === 0 &&
              cells[below2Offset + x + 2] === 0;
            if ((roundLeft || roundRight) && this.nextRand() < 0.45) {
              const goLeft = roundLeft && roundRight ? this.nextRand() < 0.5 : roundLeft;
              this.swap(idx, idx + (goLeft ? -1 : 1), true, true);
              moved++;
            }
            continue;
          }

          // Require both side and diagonal-below to be empty (no corner-tunneling, ~45 deg repose)
          const sideLeftBlocked = x === 0 || cells[idx - 1] !== 0;
          const sideRightBlocked = x === w - 1 || cells[idx + 1] !== 0;
          const canLeft = !belowLeftBlocked && !sideLeftBlocked;
          const canRight = !belowRightBlocked && !sideRightBlocked;

          if (canLeft && canRight) {
            const sameAbove = y > 0 && cells[idx - w] === c;
            if (!trackGlint || this.nextRand() < (sameAbove ? 0.78 : 0.94)) {
              let goLeft: boolean;
              if (trackGlint) {
                const leftMatch =
                  (x >= 2 && cells[belowIdx - 2] === c) ||
                  (y + 2 < h && cells[belowOffset + w + x - 1] === c);
                const rightMatch =
                  (x <= w - 3 && cells[belowIdx + 2] === c) ||
                  (y + 2 < h && cells[belowOffset + w + x + 1] === c);
                if (leftMatch && !rightMatch) {
                  goLeft = this.nextRand() < 0.82;
                } else if (rightMatch && !leftMatch) {
                  goLeft = this.nextRand() >= 0.82;
                } else {
                  goLeft = this.nextRand() < 0.5;
                }
              } else {
                goLeft = this.nextRand() < 0.5;
              }
              this.swap(idx, belowIdx + (goLeft ? -1 : 1), trackGlint, trackGlint);
              moved++;
            }
          } else if (canLeft) {
            const sameCling =
              (x < w - 1 && cells[idx + 1] === c) ||
              (y > 0 && cells[idx - w] === c);
            if (!trackGlint || this.nextRand() < (sameCling ? 0.78 : 0.94)) {
              this.swap(idx, belowIdx - 1, trackGlint, trackGlint);
              moved++;
            }
          } else if (canRight) {
            const sameCling =
              (x > 0 && cells[idx - 1] === c) ||
              (y > 0 && cells[idx - w] === c);
            if (!trackGlint || this.nextRand() < (sameCling ? 0.78 : 0.94)) {
              this.swap(idx, belowIdx + 1, trackGlint, trackGlint);
              moved++;
            }
          }
        }
        if (rowHasSand) highestNonZeroY = y;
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
    const cells = this.cells;
    let c1 = 0;
    let c2 = 0;
    let c3 = 0;
    let c4 = 0;
    let c5 = 0;
    let c6 = 0;
    let c7 = 0;
    for (let i = 0; i < cells.length; i++) {
      switch (cells[i]!) {
        case 1: c1++; break;
        case 2: c2++; break;
        case 3: c3++; break;
        case 4: c4++; break;
        case 5: c5++; break;
        case 6: c6++; break;
        case 7: c7++; break;
      }
    }
    const counts: Record<number, number> = {};
    if (c1 > 0) counts[1] = c1;
    if (c2 > 0) counts[2] = c2;
    if (c3 > 0) counts[3] = c3;
    if (c4 > 0) counts[4] = c4;
    if (c5 > 0) counts[5] = c5;
    if (c6 > 0) counts[6] = c6;
    if (c7 > 0) counts[7] = c7;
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
  ): Array<{ x: number; y: number; shade: number }> {
    return this.popReachableGrainsNearX(color, maxCount, targetNormX, 1.5);
  }

  /**
   * Pops up to `maxCount` reachable grains matching `color` whose normalized X
   * sits within `radiusNormX` of `centerNormX`, carving a smooth curved hourglass
   * arch deepest directly above the passing vehicle spout.
   */
  popReachableGrainsNearX(
    color: number,
    maxCount: number,
    centerNormX = 0.5,
    radiusNormX = 0.14
  ): Array<{ x: number; y: number; shade: number }> {
    if (maxCount <= 0) return [];
    const w = this.width;
    const h = this.height;
    const startY = Math.max(0, h - this.getDrainZoneRows());
    const centerX = centerNormX * (w - 1);
    const radiusPx = radiusNormX * (w - 1);
    const minX = Math.max(0, Math.floor(centerX - radiusPx));
    const maxX = Math.min(w - 1, Math.ceil(centerX + radiusPx));

    const candidates: Array<{ idx: number; x: number; y: number; score: number }> = [];
    const tickSalt = Math.imul(this.tickCount + 1, 1442695041);

    for (let y = h - 1; y >= startY; y--) {
      const row = y * w;
      const rowFromFloor = h - 1 - y;
      const ySalt = Math.imul(y + 31, 668265263) ^ tickSalt;
      for (let x = minX; x <= maxX; x++) {
        const idx = row + x;
        if (this.cells[idx] === color) {
          // Curved parabolic hourglass arch + non-repeating spatial jitter for organic granular draw
          const hMix = (Math.imul(Math.imul(x + 17, 374761393) ^ ySalt, 1274126177) >>> 24) / 255;
          const jitter = (hMix - 0.5) * 0.55;
          const dx = Math.abs(x - centerX);
          const score = rowFromFloor * 6.2 + dx * 0.55 + dx * dx * 0.055 + jitter;
          candidates.push({ idx, x, y, score });
        }
      }
    }

    if (candidates.length === 0) return [];
    candidates.sort((a, b) => a.score - b.score);

    const popped: Array<{ x: number; y: number; shade: number }> = [];
    const limit = Math.min(maxCount, candidates.length);
    for (let i = 0; i < limit; i++) {
      const pick = candidates[i]!;
      const grainShade = this.initVisuals ? (this.shade[pick.idx] ?? 0) : 0;
      this.cells[pick.idx] = 0;
      if (this.initVisuals) {
        this.vy[pick.idx] = 0;
        this.dirBias[pick.idx] = 0;
      }
      popped.push({ x: pick.x, y: pick.y, shade: grainShade });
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
