import { describe, expect, it, vi } from 'vitest';
import { SandGrid } from '../sandGrid';
import {
  type ChunkPrefixCheckpoint,
  type DrainChunk,
  rebalanceTinyTailChunksSafe,
} from '../solverChunks';

/**
 * Builds a settled horizontal-band board (bottom-to-top layers) of exact width x totalRows.
 */
function buildLayeredBoard(
  width: number,
  layersBottomToTop: ReadonlyArray<{ color: number; rows: number }>
): { cells: Uint8Array; height: number; totalGrains: number; initialByColor: Record<number, number> } {
  const height = layersBottomToTop.reduce((sum, l) => sum + l.rows, 0);
  const cells = new Uint8Array(width * height);
  const initialByColor: Record<number, number> = {};
  let cursorBottomY = height;
  for (const layer of layersBottomToTop) {
    const startY = cursorBottomY - layer.rows;
    cells.fill(layer.color, startY * width, cursorBottomY * width);
    initialByColor[layer.color] = (initialByColor[layer.color] ?? 0) + layer.rows * width;
    cursorBottomY = startY;
  }
  return { cells, height, totalGrains: width * height, initialByColor };
}

describe('solverChunks rebalanceTinyTailChunksSafe regressions', () => {
  it('preserves attemptedSlivers across successful shifts so failed slivers are not re-tested and do not exhaust maxChecks', () => {
    const width = 10;
    // Total grains = 2980 -> height = 298 -> computeDrainZoneRows(298) = 13 rows (130 grains).
    // With strictFloor = 240, donorMin = 240, maxDockSlots = 1:
    // - Each blocking layer (C2, C3, C4) is 150 grains (15 rows > 13 drain rows), and since
    //   initialByColor[2..4] === 150, they are not slivers themselves.
    // - Every shift delta from C1:400 to C1:50 is in {160, 140} (>= 14 rows > 13 drain rows),
    //   so C1:50 cannot borrow from any of its 3 earlier C1:400 donors (neither shift nor slide
    //   is solvable: 3 donors * 3 probes = 9 checks per attempt on C1:50).
    // - The 4 trailing C5 slivers are trivially boostable from C5:420 (1 probe each).
    const board = buildLayeredBoard(width, [
      { color: 1, rows: 40 }, // 400
      { color: 2, rows: 15 }, // 150
      { color: 1, rows: 40 }, // 400
      { color: 3, rows: 15 }, // 150
      { color: 1, rows: 40 }, // 400
      { color: 4, rows: 15 }, // 150
      { color: 1, rows: 5 }, // 50 (unboostable sliver)
      { color: 5, rows: 128 }, // 420 + 200 + 210 + 220 + 230 = 1280
    ]);

    const chunks: DrainChunk[] = [
      { color: 1, capacity: 400 },
      { color: 2, capacity: 150 },
      { color: 1, capacity: 400 },
      { color: 3, capacity: 150 },
      { color: 1, capacity: 400 },
      { color: 4, capacity: 150 },
      { color: 1, capacity: 50 }, // unboostable sliver (3 donors * 3 probes = 9 checks)
      { color: 5, capacity: 420 },
      { color: 5, capacity: 200 },
      { color: 5, capacity: 210 },
      { color: 5, capacity: 220 },
      { color: 5, capacity: 230 },
    ];

    const trialSim = new SandGrid(width, board.height, undefined, 101, false);
    const restoreSpy = vi.spyOn(trialSim, 'restoreSolverSnapshot');
    const checkpoints: ChunkPrefixCheckpoint[] = [];

    const out = rebalanceTinyTailChunksSafe(
      board.cells,
      board.totalGrains,
      chunks,
      240,
      board.initialByColor,
      1,
      trialSim,
      checkpoints,
      true
    );

    // C1:50 stays unboosted, while all 4 trailing C5 slivers must reach 240.
    // With the old `out = trial` bug, C1:50 was re-tested (9+ checks) after each C5 success,
    // exhausting maxChecks=28 before the last C5 slivers could be boosted.
    expect(out[6]!.capacity).toBe(50);
    expect(out[8]!.capacity).toBeGreaterThanOrEqual(240);
    expect(out[9]!.capacity).toBeGreaterThanOrEqual(240);
    expect(out[10]!.capacity).toBeGreaterThanOrEqual(240);
    expect(out[11]!.capacity).toBeGreaterThanOrEqual(240);

    // 9 probes for C1:50 (once!) + 4 probes for the 4 C5 slivers + <= 5 checkpoint rebuilds.
    expect(restoreSpy.mock.calls.length).toBeLessThan(20);
  });

  it('deduplicates slidePositions when i - j is 2, 3, or 4 while preserving distinct positions for i - j = 5', () => {
    const width = 12;

    const runUnboostableGap = (gap: number): number => {
      const layers: Array<{ color: number; rows: number }> = [{ color: 1, rows: 50 }];
      const chunks: DrainChunk[] = [{ color: 1, capacity: 600 }];
      for (let k = 0; k < gap - 1; k++) {
        const blockingColor = 2 + k;
        layers.push({ color: blockingColor, rows: 34 });
        chunks.push({ color: blockingColor, capacity: 408 });
      }
      layers.push({ color: 1, rows: 10 });
      chunks.push({ color: 1, capacity: 120 });

      const board = buildLayeredBoard(width, layers);
      const trialSim = new SandGrid(width, board.height, undefined, 101, false);
      const restoreSpy = vi.spyOn(trialSim, 'restoreSolverSnapshot');
      const checkpoints: ChunkPrefixCheckpoint[] = [];

      const out = rebalanceTinyTailChunksSafe(
        board.cells,
        board.totalGrains,
        chunks,
        360,
        board.initialByColor,
        1,
        trialSim,
        checkpoints,
        true
      );
      expect(out[out.length - 1]!.capacity).toBe(120);
      // 1 restore for initial ensureCheckpointsFrom + N restores for solvability probes
      return restoreSpy.mock.calls.length - 1;
    };

    // 3 distinct shift deltas + 1 deduplicated slide position = 4 probes for gap in {2, 3, 4}
    expect(runUnboostableGap(2)).toBe(4);
    expect(runUnboostableGap(3)).toBe(4);
    expect(runUnboostableGap(4)).toBe(4);
    // 3 distinct shift deltas + 2 distinct slide positions ([2, 3]) = 5 probes for gap = 5
    expect(runUnboostableGap(5)).toBe(5);
  });
});
