export interface SandStepState {
  cells: Uint8Array;
  shade: Int8Array;
  width: number;
  height: number;
  initVisuals: boolean;
  tickCount: number;
  nextRand: () => number;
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
  if (tumbleFacet && cells[b] !== 0 && state.nextRand() < 0.30) {
    const nudge = state.nextRand() < 0.5 ? 6 : -6;
    const nextShade = shade[b]! + nudge;
    shade[b] = nextShade < -34 ? -34 : nextShade > 34 ? 34 : nextShade;
  }
}

function computeStickySlideProb(cling: number, boundaryFriction: boolean): number {
  if (cling >= 3) return 0.64;
  if (cling === 2) return boundaryFriction ? 0.66 : 0.80;
  if (cling === 1) return boundaryFriction ? 0.80 : 0.92;
  return boundaryFriction ? 0.90 : 0.98;
}

/**
 * Advances cohesive kinetic-sand cellular automata by `substeps` passes.
 * Enforces 1-row vertical steps (zero mid-air tearing), blocked-side diagonal
 * checks (no corner-tunneling), sweep-safe 1px vertical spike healing,
 * ~42–45° cohesive dunes with sweep-safe 1px needle-tip crest rounding, viscous slump drag
 * with an exact fixed-point guard, and unified geometric rules across substep counts.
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

  let minScanY = 0;
  for (let s = 0; s < substeps; s++) {
    state.tickCount++;
    const leftToRight = (state.tickCount & 1) === 0;
    let moved = 0;
    let deferredFrom = -1;
    let deferredTo = -1;
    let highestNonZeroY = h;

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
          // Sweep-safe 1px vertical spike healer (zero cross-color bleed in resting sand)
          if (
            trackVisual &&
            x > 0 &&
            x < w - 1 &&
            y > 0 &&
            cells[idx - 1] !== 0 &&
            cells[idx + 1] !== 0 &&
            cells[idx - w] !== 0
          ) {
            const leftC = cells[idx - 1]!;
            const rightC = cells[idx + 1]!;
            if (leftC === rightC && leftC !== c) {
              const nbIdx = leftToRight ? idx - 1 : idx + 1;
              swapSandCells(state, nbIdx, belowIdx, true);
              moved++;
              continue;
            }
          }
          swapSandCells(state, idx, belowIdx, false);
          moved++;
          continue;
        }

        // Fast interior resting skip: both diagonals below occupied -> skip (except solo 1px needle tips)
        const belowLeftBlocked = x === 0 || cells[belowIdx - 1] !== 0;
        const belowRightBlocked = x === w - 1 || cells[belowIdx + 1] !== 0;
        if (belowLeftBlocked && belowRightBlocked) {
          // Sweep-safe 1px needle-tip crest rounding into ~42–45° rounded dune crests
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
                    goLeft = state.nextRand() < 0.88;
                  } else if (rightMatch && !leftMatch) {
                    goLeft = state.nextRand() >= 0.88;
                  } else {
                    goLeft = state.nextRand() < 0.5;
                  }
                } else {
                  goLeft = state.nextRand() < 0.5;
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

        // Cohesive sticky kinetic-sand slump (~42–49° dynamic repose with wall/color-boundary friction)
        const sameBelow = cells[belowIdx] === c;
        const sameAbove = y > 0 && cells[idx - w] === c;
        const sameRight = x < w - 1 && cells[idx + 1] === c;
        const sameLeft = x > 0 && cells[idx - 1] === c;
        const clingLeft = (sameBelow ? 1 : 0) + (sameAbove ? 1 : 0) + (sameRight ? 1 : 0);
        const clingRight = (sameBelow ? 1 : 0) + (sameAbove ? 1 : 0) + (sameLeft ? 1 : 0);
        const touchesWall = x === 0 || x === w - 1;
        const touchesForeign =
          (x > 0 && cells[idx - 1] !== 0 && !sameLeft) ||
          (x < w - 1 && cells[idx + 1] !== 0 && !sameRight);
        const boundaryFriction = touchesWall || touchesForeign;
        const below2EmptyOffset = belowOffset + w;

        if (canLeft && canRight) {
          const clingBoth = (sameBelow ? 1 : 0) + (sameAbove ? 1 : 0);
          const slideProb = computeStickySlideProb(clingBoth, boundaryFriction);
          let goLeft: boolean;
          if (trackVisual) {
            const leftMatch =
              (x >= 2 && cells[belowIdx - 2] === c) ||
              (y + 2 < h && cells[below2EmptyOffset + x - 1] === c);
            const rightMatch =
              (x <= w - 3 && cells[belowIdx + 2] === c) ||
              (y + 2 < h && cells[below2EmptyOffset + x + 1] === c);
            if (leftMatch && !rightMatch) {
              goLeft = true;
            } else if (rightMatch && !leftMatch) {
              goLeft = false;
            } else {
              goLeft = state.nextRand() < 0.5;
            }
          } else {
            goLeft = state.nextRand() < 0.5;
          }
          const targetIdx = belowIdx + (goLeft ? -1 : 1);
          if (!trackVisual || state.nextRand() < slideProb) {
            swapSandCells(state, idx, targetIdx, trackVisual);
            moved++;
          } else if (deferredFrom < 0) {
            deferredFrom = idx;
            deferredTo = targetIdx;
          }
        } else if (canLeft) {
          const slideProb = computeStickySlideProb(clingLeft, boundaryFriction);
          const targetIdx = belowIdx - 1;
          if (!trackVisual || state.nextRand() < slideProb) {
            swapSandCells(state, idx, targetIdx, trackVisual);
            moved++;
          } else if (deferredFrom < 0) {
            deferredFrom = idx;
            deferredTo = targetIdx;
          }
        } else if (canRight) {
          const slideProb = computeStickySlideProb(clingRight, boundaryFriction);
          const targetIdx = belowIdx + 1;
          if (!trackVisual || state.nextRand() < slideProb) {
            swapSandCells(state, idx, targetIdx, trackVisual);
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
      swapSandCells(state, deferredFrom, deferredTo, trackVisual);
      moved = 1;
    }

    if (highestNonZeroY > minScanY && highestNonZeroY < h) {
      minScanY = highestNonZeroY;
    }
    totalMoved += moved;
    if (moved === 0) break;
  }

  return totalMoved;
}

/**
 * Compacts vertical gaps in a single O(W*H) pass.
 */
export function compactSandColumns(
  cells: Uint8Array,
  shade: Int8Array,
  width: number,
  height: number,
  initVisuals: boolean
): void {
  for (let x = 0; x < width; x++) {
    let writeY = height - 1;
    for (let y = height - 1; y >= 0; y--) {
      const readIdx = y * width + x;
      const c = cells[readIdx]!;
      if (c > 0) {
        if (writeY !== y) {
          const writeIdx = writeY * width + x;
          cells[writeIdx] = c;
          if (initVisuals) {
            shade[writeIdx] = shade[readIdx]!;
            shade[readIdx] = 0;
          }
          cells[readIdx] = 0;
        }
        writeY--;
      }
    }
  }
}
