export interface SandStepState {
  cells: Uint8Array;
  shade: Int8Array;
  width: number;
  height: number;
  initVisuals: boolean;
  tickCount: number;
  minSandY: number;
  rngState: number;
  dirtyCompactMinX?: number;
  dirtyCompactMaxX?: number;
}

function nextStepRand(state: SandStepState): number {
  let t = (state.rngState += 0x6d2b79f5);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function swapSandCells(
  state: SandStepState,
  a: number,
  b: number,
  tumbleFacet: boolean
): void {
  const { cells, shade, initVisuals } = state;
  const tmpCell = cells[a]!;
  cells[a] = cells[b]!;
  cells[b] = tmpCell;

  if (!initVisuals) return;

  const tmpShade = shade[a]!;
  shade[a] = shade[b]!;
  shade[b] = tmpShade;

  // Zero-mean quartz facet rotation on rolling grains (alive sparkle without bright diagonal streaks)
  if (tumbleFacet && cells[b] !== 0 && nextStepRand(state) < 0.30) {
    const nudge = nextStepRand(state) < 0.5 ? 6 : -6;
    const nextShade = shade[b]! + nudge;
    shade[b] = nextShade < -34 ? -34 : nextShade > 34 ? 34 : nextShade;
  }
}

function computeStickySlideProb(cling: number, boundaryFriction: boolean): number {
  const base =
    cling >= 3 ? 0.48 : cling === 2 ? 0.64 : cling === 1 ? 0.80 : 0.94;
  return boundaryFriction ? base * 0.84 : base;
}

/**
 * Advances cohesive kinetic-sand cellular automata by `substeps` passes.
 * Compacts vertical voids cohesively per column before diagonal avalanching
 * (eliminating stacked-hole sawtooth tearing and 1px barcode shredding),
 * enforces 1-row diagonal steps with blocked-side checks (no corner-tunneling),
 * applies unified same-color ~63° cliff cling (higher overall stickiness),
 * sweep-safe 1px needle-tip crest rounding, and viscous slump drag with an
 * exact fixed-point guard.
 */
export function stepSandPhysics(
  state: SandStepState,
  substeps = 2,
  visual = state.initVisuals
): number {
  const w = state.width;
  const h = state.height;
  const cells = state.cells;
  const trackVisual = state.initVisuals && visual;
  let totalMoved = 0;

  let minScanY = Math.max(0, Math.min(h - 1, state.minSandY));
  let postCompactMinX = w;
  let postCompactMaxX = -1;
  for (let s = 0; s < substeps; s++) {
    state.tickCount++;
    const leftToRight = (state.tickCount & 1) === 0;
    let moved = 0;
    let deferredFrom = -1;
    let deferredTo = -1;
    let highestNonZeroY = h;

    // Cohesive column compaction closes drained pockets on substep 0 and any column that received a floating drop
    if (trackVisual) {
      let cMinX = postCompactMinX;
      let cMaxX = postCompactMaxX;
      if (s === 0) {
        const hasSpan =
          state.dirtyCompactMinX !== undefined && state.dirtyCompactMaxX !== undefined;
        cMinX = hasSpan ? state.dirtyCompactMinX! : 0;
        cMaxX = hasSpan ? state.dirtyCompactMaxX! : w - 1;
        if (hasSpan) {
          state.dirtyCompactMinX = w;
          state.dirtyCompactMaxX = -1;
        }
      }
      if (cMinX <= cMaxX) {
        const compactedMoved = compactSandColumnsCount(
          cells,
          state.shade,
          w,
          h,
          state.initVisuals,
          minScanY,
          cMinX,
          cMaxX
        );
        moved += compactedMoved.moved;
        minScanY =
          cMinX === 0 && cMaxX === w - 1
            ? compactedMoved.topY
            : Math.min(minScanY, compactedMoved.topY);
      }
      postCompactMinX = w;
      postCompactMaxX = -1;
    }

    for (let y = h - 2; y >= minScanY; y--) {
      const rowOffset = y * w;
      const belowOffset = rowOffset + w;
      let rowHasSand = false;
      let skipIdx = -1;

      for (let i = 0; i < w; i++) {
        const x = leftToRight ? i : w - 1 - i;
        const idx = rowOffset + x;
        if (idx === skipIdx) continue;
        const c = cells[idx]!;
        if (c === 0) continue;
        rowHasSand = true;

        const belowIdx = belowOffset + x;
        if (cells[belowIdx] === 0) {
          swapSandCells(state, idx, belowIdx, false);
          moved++;
          continue;
        }

        // Fast interior resting skip: both diagonals below occupied -> skip (except solo 1px needle tips)
        const belowLeftBlocked = x === 0 || cells[belowIdx - 1] !== 0;
        const belowRightBlocked = x === w - 1 || cells[belowIdx + 1] !== 0;
        if (belowLeftBlocked && belowRightBlocked) {
          // Sweep-safe 1px needle-tip crest rounding into smooth rounded dune crests
          if (
            (y === 0 || cells[idx - w] === 0) &&
            x > 0 &&
            x < w - 1 &&
            cells[idx - 1] === 0 &&
            cells[idx + 1] === 0
          ) {
            const rollLeft = x >= 2 && cells[idx - 2] === 0 && cells[belowIdx - 2] === 0;
            const rollRight = x <= w - 3 && cells[idx + 2] === 0 && cells[belowIdx + 2] === 0;
            if (rollLeft || rollRight) {
              let goLeft: boolean;
              if (rollLeft && rollRight) {
                if (trackVisual) {
                  const leftMatch =
                    cells[belowIdx - 1] === c || (y + 2 < h && cells[belowIdx + w - 2] === c);
                  const rightMatch =
                    cells[belowIdx + 1] === c || (y + 2 < h && cells[belowIdx + w + 2] === c);
                  if (leftMatch && !rightMatch) {
                    goLeft = true;
                  } else if (rightMatch && !leftMatch) {
                    goLeft = false;
                  } else {
                    goLeft = leftToRight;
                  }
                } else {
                  goLeft = leftToRight;
                }
              } else {
                goLeft = rollLeft;
              }
              const targetIdx = idx + (goLeft ? -1 : 1);
              swapSandCells(state, idx, targetIdx, trackVisual);
              skipIdx = targetIdx;
              moved++;
            }
          }
          continue;
        }

        // Require both side and diagonal-below to be empty (no corner-tunneling)
        const sideLeftBlocked = x === 0 || cells[idx - 1] !== 0;
        const sideRightBlocked = x === w - 1 || cells[idx + 1] !== 0;
        const canLeft = !belowLeftBlocked && !sideLeftBlocked;
        const canRight = !belowRightBlocked && !sideRightBlocked;
        if (!canLeft && !canRight) continue;

        if (!trackVisual) {
          if (canLeft && canRight) {
            const targetIdx = belowIdx + (nextStepRand(state) < 0.5 ? -1 : 1);
            swapSandCells(state, idx, targetIdx, false);
            moved++;
          } else if (canLeft) {
            swapSandCells(state, idx, belowIdx - 1, false);
            moved++;
          } else if (canRight) {
            swapSandCells(state, idx, belowIdx + 1, false);
            moved++;
          }
          continue;
        }

        // Live-play stickiness: grains bonded on 3+ sides to their own color hold steeper
        // cohesive ridges (~63°) while exposed corners/pockets still slump reliably into the drain zone.
        const sameBelow = cells[belowIdx] === c;
        const sameAbove = y > 0 && cells[idx - w] === c;
        const sameRight = x < w - 1 && cells[idx + 1] === c;
        const sameLeft = x > 0 && cells[idx - 1] === c;
        const cling4 =
          (sameBelow ? 1 : 0) + (sameAbove ? 1 : 0) + (sameLeft ? 1 : 0) + (sameRight ? 1 : 0);
        if (cling4 >= 3) {
          const twoDropLeft = canLeft && (y + 2 >= h || cells[belowIdx + w - 1] === 0);
          const twoDropRight = canRight && (y + 2 >= h || cells[belowIdx + w + 1] === 0);
          if (!twoDropLeft && !twoDropRight) continue;
        }

        const below2EmptyOffset = belowOffset + w;
        let targetIdx: number;
        if (canLeft && canRight) {
          const leftMatch =
            (x >= 2 && cells[belowIdx - 2] === c) ||
            (y + 2 < h && cells[below2EmptyOffset + x - 1] === c);
          const rightMatch =
            (x <= w - 3 && cells[belowIdx + 2] === c) ||
            (y + 2 < h && cells[below2EmptyOffset + x + 1] === c);
          let goLeft: boolean;
          if (leftMatch && !rightMatch) {
            goLeft = true;
          } else if (rightMatch && !leftMatch) {
            goLeft = false;
          } else {
            goLeft = leftToRight;
          }
          targetIdx = belowIdx + (goLeft ? -1 : 1);
        } else {
          targetIdx = canLeft ? belowIdx - 1 : belowIdx + 1;
        }

        // Viscous sticky slump drag (moves together in cohesive sheets; exact fixed-point guard below)
        const touchesWall = x === 0 || x === w - 1;
        const touchesForeign =
          (x > 0 && cells[idx - 1] !== 0 && !sameLeft) ||
          (x < w - 1 && cells[idx + 1] !== 0 && !sameRight);
        const slideProb = computeStickySlideProb(cling4, touchesWall || touchesForeign);
        if (nextStepRand(state) < slideProb) {
          swapSandCells(state, idx, targetIdx, true);
          if (y + 2 < h && cells[targetIdx + w] === 0) {
            const tx = targetIdx - belowOffset;
            if (tx < postCompactMinX) postCompactMinX = tx;
            if (tx > postCompactMaxX) postCompactMaxX = tx;
          }
          moved++;
        } else if (deferredFrom < 0) {
          deferredFrom = idx;
          deferredTo = targetIdx;
        }
      }
      if (rowHasSand) highestNonZeroY = y;
    }

    // Exact fixed-point guard: never report settled while a geometrically valid viscous slide remains
    if (moved === 0 && deferredFrom >= 0) {
      swapSandCells(state, deferredFrom, deferredTo, trackVisual);
      moved = 1;
      const sx = deferredFrom % w;
      const tx = deferredTo % w;
      if (sx < postCompactMinX) postCompactMinX = sx;
      if (sx > postCompactMaxX) postCompactMaxX = sx;
      if (tx < postCompactMinX) postCompactMinX = tx;
      if (tx > postCompactMaxX) postCompactMaxX = tx;
    }

    if (highestNonZeroY > minScanY && highestNonZeroY < h) {
      minScanY = highestNonZeroY;
    } else if (highestNonZeroY === h) {
      minScanY = h - 1;
    }
    totalMoved += moved;
    if (moved === 0) break;
  }

  // Close any floating-drop or deferred-swap gap only in the affected column span
  if (trackVisual && postCompactMinX <= postCompactMaxX) {
    const post = compactSandColumnsCount(
      cells,
      state.shade,
      w,
      h,
      state.initVisuals,
      minScanY,
      postCompactMinX,
      postCompactMaxX
    );
    minScanY = Math.min(minScanY, post.topY);
  }

  state.minSandY = minScanY;
  return totalMoved;
}

let compactWriteYBuf = new Int16Array(0);
const compactResult = { topY: 0, moved: 0 };

function compactSandColumnsCount(
  cells: Uint8Array,
  shade: Int8Array,
  width: number,
  height: number,
  initVisuals: boolean,
  minScanY = 0,
  minX = 0,
  maxX = width - 1
): { topY: number; moved: number } {
  const startY = height - 1;
  const x0 = Math.max(0, minX);
  const x1 = Math.min(width - 1, maxX);
  if (x0 > x1) {
    compactResult.topY = minScanY;
    compactResult.moved = 0;
    return compactResult;
  }

  if (compactWriteYBuf.length < width) {
    compactWriteYBuf = new Int16Array(width);
  }
  const writeYs = compactWriteYBuf;
  const topLimit = Math.max(0, Math.min(startY, minScanY));
  for (let x = x0; x <= x1; x++) {
    writeYs[x] = startY;
  }
  const fullWidth = x0 === 0 && x1 === width - 1;
  let topWrittenY = fullWidth ? startY : topLimit;
  let moved = 0;

  if (initVisuals) {
    for (let y = startY; y >= topLimit; y--) {
      const rowOffset = y * width;
      for (let x = x0; x <= x1; x++) {
        const readIdx = rowOffset + x;
        const c = cells[readIdx]!;
        if (c > 0) {
          const wy = writeYs[x]!;
          if (fullWidth && wy < topWrittenY) topWrittenY = wy;
          if (wy !== y) {
            const writeIdx = wy * width + x;
            cells[writeIdx] = c;
            shade[writeIdx] = shade[readIdx]!;
            shade[readIdx] = 0;
            cells[readIdx] = 0;
            moved++;
          }
          writeYs[x] = wy - 1;
        }
      }
    }
    compactResult.topY = topWrittenY;
    compactResult.moved = moved;
    return compactResult;
  }

  for (let y = startY; y >= topLimit; y--) {
    const rowOffset = y * width;
    for (let x = x0; x <= x1; x++) {
      const readIdx = rowOffset + x;
      const c = cells[readIdx]!;
      if (c > 0) {
        const wy = writeYs[x]!;
        if (fullWidth && wy < topWrittenY) topWrittenY = wy;
        if (wy !== y) {
          cells[wy * width + x] = c;
          cells[readIdx] = 0;
          moved++;
        }
        writeYs[x] = wy - 1;
      }
    }
  }
  compactResult.topY = topWrittenY;
  compactResult.moved = moved;
  return compactResult;
}

/**
 * Compacts vertical gaps in a single cache-friendly row-major O(W*H) pass
 * (bit-for-bit identical to column-wise bottom-up compaction) and returns the
 * new topmost non-empty row (`height - 1` when only floor/empty remains).
 */
export function compactSandColumns(
  cells: Uint8Array,
  shade: Int8Array,
  width: number,
  height: number,
  initVisuals: boolean,
  minScanY = 0,
  minX = 0,
  maxX = width - 1
): number {
  return compactSandColumnsCount(
    cells,
    shade,
    width,
    height,
    initVisuals,
    minScanY,
    minX,
    maxX
  ).topY;
}
